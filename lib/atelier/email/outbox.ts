import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SITE_URL } from '@/lib/content/brand';
import { RESPONSE_PROMISE } from '@/lib/email/content';
import { MAX_SEND_ATTEMPTS } from '@/lib/email/delivery';
import type { MailAttachment, OutgoingMail } from '@/lib/email/transport';
import { atelierConfig, type AtelierConfig } from '../config';
import { atelierCopy } from '../content';
import { atelierDb } from '../db';
import { termsHref } from '../terms';
import { calendarUrl, createTicketToken, ticketPageUrl } from '../ticket-link';
import { parseScheduleChangeNote } from './changes';
import { drainOutbox, staleReason, type DrainResult, type OutboxRow, type OutboxStore, type Prepared } from './outbox-logic';
import { qrPngBase64 } from './qr';
import { sendEmail } from './transport';
import * as T from './templates';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * Drains atelier.email_outbox (decisions: ./outbox-logic.ts).
 *
 * A row is claimed by a compare-and-set update (pending/failed and due, or
 * `sending` for more than 10 minutes), so two drains never send the same
 * row concurrently; the provider's Idempotency-Key (`atelier-<row id>`)
 * covers the window between "accepted" and "marked sent".
 *
 * Content is rendered at send time from the database — the outbox stores
 * references, not personal data. EVERY Supabase `{ error }` is checked: an
 * unreadable order is a transient failure that is retried with backoff,
 * never a reason to drop the ticket email (A-03). Only a genuine "nothing to
 * send" — order no longer paid, no valid tickets, stale — suppresses, and
 * says why in `last_error`.
 * ══════════════════════════════════════════════════════════════════════════
 */

type Row = Record<string, any>;
type Db = SupabaseClient<any, 'atelier', any>;

class TransientError extends Error {}

/** Every query goes through here: an `{ error }` becomes a retryable failure. */
async function q<T>(promise: PromiseLike<{ data: T; error: { message: string } | null }>, what: string): Promise<T> {
  const { data, error } = await promise;
  if (error) throw new TransientError(`${what}: ${error.message}`.slice(0, 160));
  return data;
}

/* ── The Supabase store ─────────────────────────────────────────────────── */

export function supabaseOutboxStore(db: Db): OutboxStore {
  return {
    async candidates(now, limit) {
      const nowIso = now.toISOString();
      const staleBefore = new Date(now.getTime() - 10 * 60_000).toISOString();
      const data = await q(
        db
          .from('email_outbox')
          .select('id, kind, status, attempts, order_id, ref_id, note, created_at, claimed_at, next_attempt_at, delivery_state')
          .or(`and(status.in.(pending,failed),or(next_attempt_at.is.null,next_attempt_at.lte.${nowIso})),and(status.eq.sending,claimed_at.lt.${staleBefore})`)
          .lt('attempts', MAX_SEND_ATTEMPTS)
          .order('created_at')
          .limit(limit),
        'outbox read',
      );
      return (data ?? []) as OutboxRow[];
    },
    async claim(row, now) {
      // Compare-and-set on the observed status and claim time: a concurrent
      // drain that claimed first changes both, so this update matches nothing.
      // Not an `or=(status…)` filter — PostgREST evaluates a logic filter on
      // an UPDATE against the updated row as well, so it would never match.
      let claim = db
        .from('email_outbox')
        .update({ status: 'sending', claimed_at: now.toISOString(), delivery_state: 'processing' })
        .eq('id', row.id)
        .eq('status', row.status);
      claim = row.claimed_at === null ? claim.is('claimed_at', null) : claim.eq('claimed_at', row.claimed_at);
      const data = await q(claim.select('*').maybeSingle(), 'outbox claim');
      return (data as OutboxRow | null) ?? null;
    },
    async update(id, patch) {
      await q(db.from('email_outbox').update(patch).eq('id', id), 'outbox update');
    },
  };
}

/* ── Rendering from the database ────────────────────────────────────────── */

function emailOrder(o: Row): T.EmailOrder {
  return {
    orderNumber: o.order_number,
    firstName: o.first_name,
    lastName: o.last_name,
    email: o.email,
    quantity: o.quantity,
    totalCents: o.total_cents,
    vatRateBp: o.vat_rate_bp,
    locale: o.locale === 'en' ? 'en' : 'de',
    amountReceivedCents: o.amount_received_cents ?? null,
    refundedCents: o.refunded_cents ?? 0,
  };
}

function emailEdition(e: Row, l: 'de' | 'en', format?: Row | null): T.EmailEdition {
  const includes = Array.isArray(format?.includes)
    ? (format!.includes as Row[]).map((i) => (l === 'en' ? i.en || i.de : i.de)).filter((s): s is string => typeof s === 'string' && s.trim() !== '')
    : [];
  return {
    title: l === 'en' ? e.title_en || e.title_de : e.title_de,
    theme: (l === 'en' ? e.theme_en || e.theme_de : e.theme_de) || null,
    slug: e.slug,
    doorsAt: e.doors_at,
    startsAt: e.starts_at,
    endsAt: e.ends_at,
    minimumAge: e.minimum_age ?? null,
    includes,
  };
}

interface RenderEnv {
  db: Db;
  config: AtelierConfig;
  siteUrl: string;
  now: Date;
}

async function mailContext(env: RenderEnv, orderId: string): Promise<T.AtelierMailContext> {
  // atelierConfig().ticketLinkSecret: a usable secret (≥ 32 characters, not
  // reused) or undefined. Absent → the email carries no ticket-page link.
  const secret = env.config.ticketLinkSecret;
  let links: T.AtelierMailContext['links'] = null;
  if (secret) {
    try {
      const token = await createTicketToken(orderId, secret);
      links = { page: ticketPageUrl(env.siteUrl, token), calendar: calendarUrl(env.siteUrl, token) };
    } catch {
      links = null; // a too-short secret: no link rather than a broken one
    }
  }
  const setting = await q(env.db.from('settings').select('value').eq('key', 'sales.terms_url').maybeSingle(), 'settings read');
  return { siteUrl: env.siteUrl, links, termsUrl: termsHref((setting as Row | null)?.value) };
}

async function ticketsWithQr(env: RenderEnv, orderId: string, only: 'valid' | 'checked_in' = 'valid'): Promise<{ tickets: T.EmailTicket[]; attachments: MailAttachment[] }> {
  const rows = ((await q(env.db.from('tickets').select('seq,code,status').eq('order_id', orderId).order('seq'), 'tickets read')) ?? []) as Row[];
  const valid = rows.filter((t) => (only === 'valid' ? t.status !== 'void' : t.status === 'checked_in'));
  const tickets = valid.map((t) => ({ seq: t.seq as number, code: t.code as string, cid: `ticket-${t.seq}@atelier` }));
  const attachments = await Promise.all(
    tickets.map(async (t) => ({ filename: `ticket-${t.seq}.png`, content: await qrPngBase64(t.code), contentId: t.cid, contentType: 'image/png' })),
  );
  return { tickets, attachments };
}

function notifyOrBlocked(env: RenderEnv): string | null {
  return env.config.email.notify ?? null;
}

const nothing = (reason: string): Prepared => ({ outcome: 'nothing', reason });
const blocked = (reason: string): Prepared => ({ outcome: 'blocked', reason });

export async function prepareRow(row: OutboxRow, env: RenderEnv): Promise<Prepared> {
  const { db } = env;
  const key = `atelier-${row.id}`;
  const base = { idempotencyKey: key, tags: { division: 'atelier', kind: row.kind } };

  /* Internal alert: the note carries the alert; no guest. */
  if (row.kind === 'internal_alert') {
    const notify = notifyOrBlocked(env);
    if (!notify) return blocked('notify_address_missing');
    let alert: T.InternalAlert | null = null;
    try {
      const v = JSON.parse(row.note ?? '') as Partial<T.InternalAlert>;
      if (typeof v.reference === 'string' && typeof v.title === 'string' && typeof v.reason === 'string') alert = v as T.InternalAlert;
    } catch {
      alert = null;
    }
    if (!alert) return blocked('invalid_note');
    return { outcome: 'send', mail: { to: notify, ...T.internalAlert(alert, { siteUrl: env.siteUrl }), ...base, correlationId: alert.reference } };
  }

  if (row.order_id) {
    const o = (await q(db.from('orders').select('*').eq('id', row.order_id).maybeSingle(), 'order read')) as Row | null;
    if (!o) return nothing('order_not_found');
    const e = (await q(db.from('editions').select('*').eq('id', o.edition_id).maybeSingle(), 'edition read')) as Row | null;
    if (!e) return nothing('edition_not_found');
    const order = emailOrder(o);
    const l = order.locale;
    const stale = staleReason(row.kind, { createdAt: row.created_at, startsAt: e.starts_at, endsAt: e.ends_at }, env.now);
    if (stale) return nothing(stale);
    const withOrder = { ...base, correlationId: o.order_number as string };
    const paidLike = o.status === 'paid' || o.status === 'partially_refunded';

    switch (row.kind) {
      case 'order_confirmation':
      case 'reminder': {
        if (!paidLike) return nothing(`order_${o.status}`);
        if (row.kind === 'reminder' && e.status !== 'published') return nothing(`edition_${e.status}`);
        const format = (await q(db.from('formats').select('includes').eq('code', e.format_code).maybeSingle(), 'format read')) as Row | null;
        const edition = emailEdition(e, l, format);
        const { tickets, attachments } = await ticketsWithQr(env, o.id);
        if (tickets.length === 0) return nothing('no_valid_tickets');
        const ctx = await mailContext(env, o.id);
        const rendered = row.kind === 'order_confirmation' ? T.orderConfirmation(order, edition, tickets, ctx) : T.reminder(order, edition, ctx, tickets);
        return { outcome: 'send', mail: { to: o.email, ...rendered, attachments, ...withOrder } };
      }
      case 'payment_received_pending': {
        if (o.status !== 'requires_review' && o.status !== 'paid') return nothing(`order_${o.status}`);
        if (o.status === 'paid') {
          const { tickets } = await ticketsWithQr(env, o.id);
          if (tickets.length > 0) return nothing('tickets_already_issued');
        }
        return { outcome: 'send', mail: { to: o.email, ...T.paymentReceivedPending(order, emailEdition(e, l), { siteUrl: env.siteUrl }), ...withOrder } };
      }
      case 'schedule_change': {
        if (!paidLike && o.status !== 'requires_review') return nothing(`order_${o.status}`);
        if (e.status === 'cancelled') return nothing('edition_cancelled');
        const ctx = await mailContext(env, o.id);
        return { outcome: 'send', mail: { to: o.email, ...T.scheduleChange(order, emailEdition(e, l), parseScheduleChangeNote(row.note), ctx), ...withOrder } };
      }
      case 'event_cancelled':
        return { outcome: 'send', mail: { to: o.email, ...T.eventCancelled(order, emailEdition(e, l), row.note ?? '', { siteUrl: env.siteUrl }), ...withOrder } };
      case 'cancellation_accepted': {
        let refundCents: number | null = null;
        try {
          const v = JSON.parse(row.note ?? '') as { refundCents?: unknown };
          if (Number.isInteger(v.refundCents) && (v.refundCents as number) >= 0) refundCents = v.refundCents as number;
        } catch {
          refundCents = null;
        }
        if (refundCents === null) return blocked('invalid_note');
        const ctx = await mailContext(env, o.id);
        return { outcome: 'send', mail: { to: o.email, ...T.cancellationAccepted(order, emailEdition(e, l), { refundCents }, ctx), ...withOrder } };
      }
      case 'refund_pending': {
        const refunds = ((await q(db.from('refunds').select('amount_cents,status').eq('order_id', o.id), 'refunds read')) ?? []) as Row[];
        const open = refunds.filter((r) => r.status === 'requested' || r.status === 'pending').reduce((s, r) => s + (r.amount_cents as number), 0);
        if (open <= 0) return nothing('no_pending_refund');
        return { outcome: 'send', mail: { to: o.email, ...T.refundPending(order, emailEdition(e, l), open, { siteUrl: env.siteUrl }), ...withOrder } };
      }
      case 'refund_confirmation': {
        // Only a PROVIDER-CONFIRMED refund (status succeeded, written by the
        // Stripe webhook) is ever reported as done.
        const refunds = ((await q(db.from('refunds').select('id,amount_cents,status').eq('order_id', o.id), 'refunds read')) ?? []) as Row[];
        const succeeded = refunds.filter((r) => r.status === 'succeeded');
        const total = succeeded.reduce((s, r) => s + (r.amount_cents as number), 0);
        let amount = total;
        if (row.ref_id) {
          const one = succeeded.find((r) => r.id === row.ref_id);
          if (!one) return nothing('refund_not_provider_confirmed');
          amount = one.amount_cents as number;
        }
        if (amount <= 0) return nothing('refund_not_provider_confirmed');
        const received = (o.amount_received_cents as number | null) ?? (o.total_cents as number);
        return {
          outcome: 'send',
          mail: { to: o.email, ...T.refundConfirmation(order, emailEdition(e, l), amount, { totalRefundedCents: total, partial: total < received, context: { siteUrl: env.siteUrl } }), ...withOrder },
        };
      }
      case 'thank_you': {
        const { tickets } = await ticketsWithQr(env, o.id, 'checked_in');
        if (tickets.length === 0) return nothing('not_checked_in');
        return { outcome: 'send', mail: { to: o.email, ...T.thankYou(order.firstName, l, emailEdition(e, l), { siteUrl: env.siteUrl }), ...withOrder } };
      }
      case 'order_review': {
        const notify = notifyOrBlocked(env);
        if (!notify) return blocked('notify_address_missing');
        return { outcome: 'send', mail: { to: notify, ...T.orderReview(o.order_number, o.review_reason ?? 'unknown', { siteUrl: env.siteUrl }), ...withOrder } };
      }
      default:
        return nothing(`unknown_kind:${row.kind}`);
    }
  }

  if (row.kind === 'waitlist_joined' || row.kind === 'waitlist_opening' || row.kind === 'waitlist_next_evening') {
    if (!row.ref_id) return nothing('no_reference');
    const w = (await q(db.from('waitlist').select('*').eq('id', row.ref_id).maybeSingle(), 'waitlist read')) as Row | null;
    if (!w) return nothing('waitlist_entry_not_found');
    const l = w.locale === 'en' ? 'en' : 'de';
    // A general ("next evening") entry is told about the evening recorded when it was notified (D-7).
    const editionId = row.kind === 'waitlist_next_evening' ? w.notified_edition_id : w.edition_id;
    const e = editionId ? ((await q(db.from('editions').select('*').eq('id', editionId).maybeSingle(), 'edition read')) as Row | null) : null;
    const stale = staleReason(row.kind, { createdAt: row.created_at, startsAt: e?.starts_at ?? null, endsAt: e?.ends_at ?? null }, env.now);
    if (stale) return nothing(stale);
    if (row.kind === 'waitlist_joined') {
      const edition = e ? emailEdition(e, l) : null;
      return { outcome: 'send', mail: { to: w.email, ...T.waitlistJoined(w.name, l, edition?.title ?? null, { siteUrl: env.siteUrl }, edition), ...base } };
    }
    if (!e) return nothing('edition_not_found');
    if (e.status !== 'published') return nothing(`edition_${e.status}`);
    const remaining = Number.parseInt(row.note ?? '', 10);
    if (!Number.isInteger(remaining) || remaining <= 0) return nothing('no_seats_free');
    const render = row.kind === 'waitlist_next_evening' ? T.waitlistNextEvening : T.waitlistOpening;
    return { outcome: 'send', mail: { to: w.email, ...render(w.name, l, emailEdition(e, l), remaining, { siteUrl: env.siteUrl }), ...base } };
  }

  if (row.kind === 'enquiry_receipt' || row.kind === 'enquiry_notification') {
    if (!row.ref_id) return nothing('no_reference');
    const p = (await q(db.from('private_enquiries').select('*').eq('id', row.ref_id).maybeSingle(), 'enquiry read')) as Row | null;
    if (!p) return nothing('enquiry_not_found');
    const stale = staleReason(row.kind, { createdAt: row.created_at }, env.now);
    if (stale) return nothing(stale);
    const enquiry: T.EmailEnquiry = {
      id: p.id,
      kind: p.kind,
      kindLabel: atelierCopy.private.kinds[p.kind],
      groupSize: p.group_size,
      preferredDate: p.preferred_date,
      name: p.name,
      email: p.email,
      phone: p.phone,
      company: p.company,
      message: p.message,
      locale: p.locale === 'en' ? 'en' : 'de',
    };
    if (row.kind === 'enquiry_receipt') {
      return { outcome: 'send', mail: { to: p.email, ...T.enquiryReceipt(enquiry, { siteUrl: env.siteUrl }, RESPONSE_PROMISE), ...base } };
    }
    // A-16: without a team address this is a visible failure, not a silent suppression.
    const notify = notifyOrBlocked(env);
    if (!notify) return blocked('notify_address_missing');
    return { outcome: 'send', mail: { to: notify, replyTo: p.email, ...T.enquiryNotification(enquiry, { siteUrl: env.siteUrl }), ...base } };
  }

  return nothing(`unknown_kind:${row.kind}`);
}

/* ── Entry point (cron, Control "send now") ─────────────────────────────── */

export async function deliverPendingEmails(opts: { limit?: number; now?: () => Date } = {}): Promise<DrainResult> {
  const config = atelierConfig();
  if (!config.database.configured) return { sent: 0, deferred: 0, failed: 0, suppressed: 0, dead: 0, errors: 0 };
  const db = atelierDb();
  const now = opts.now ?? (() => new Date());
  return drainOutbox(
    supabaseOutboxStore(db),
    {
      now,
      prepare: (row) => prepareRow(row, { db, config, siteUrl: SITE_URL, now: now() }),
      send: (mail: OutgoingMail) => sendEmail(config.email, mail, config.environment),
    },
    { limit: opts.limit },
  );
}
