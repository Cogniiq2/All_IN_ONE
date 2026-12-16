import 'server-only';
import { SITE_URL } from '@/lib/content/brand';
import { atelierConfig } from '../config';
import { atelierDb } from '../db';
import { qrPngBase64 } from './qr';
import { sendEmail, type OutgoingEmail } from './transport';
import * as T from './templates';

/**
 * Drains atelier.email_outbox. A row is claimed by a conditional update
 * (pending/failed, or `sending` for more than 10 minutes) so two drains
 * never send the same row concurrently; the provider's Idempotency-Key
 * covers the window between "sent" and "marked sent".
 *
 * Content is rendered at send time from the database — the outbox stores
 * references, not personal data.
 */
const MAX_ATTEMPTS = 8;
type Row = Record<string, any>;

export async function deliverPendingEmails(opts: { limit?: number } = {}): Promise<{ sent: number; deferred: number; failed: number }> {
  const config = atelierConfig();
  if (!config.database.configured) return { sent: 0, deferred: 0, failed: 0 };
  const db = atelierDb();
  const staleBefore = new Date(Date.now() - 10 * 60_000).toISOString();
  const { data: candidates, error } = await db
    .from('email_outbox')
    .select('id, status, claimed_at')
    .or(`status.eq.pending,status.eq.failed,and(status.eq.sending,claimed_at.lt.${staleBefore})`)
    .lt('attempts', MAX_ATTEMPTS)
    .order('created_at')
    .limit(opts.limit ?? 20);
  if (error) throw new Error(`outbox read: ${error.message}`);

  let sent = 0, deferred = 0, failed = 0;
  for (const { id, status, claimed_at } of (candidates ?? []) as Row[]) {
    // Compare-and-set on the observed status (and claim time): a concurrent
    // drain that claimed first changes both, so this update matches nothing.
    // Not an `or=(status…)` filter — PostgREST evaluates a logic filter on an
    // UPDATE against the updated row as well, so it would never match.
    let claim = db
      .from('email_outbox')
      .update({ status: 'sending', claimed_at: new Date().toISOString() })
      .eq('id', id)
      .eq('status', status);
    claim = claimed_at === null ? claim.is('claimed_at', null) : claim.eq('claimed_at', claimed_at);
    const { data: claimed, error: claimError } = await claim.select('*').maybeSingle();
    if (claimError) throw new Error(`outbox claim: ${claimError.message}`);
    if (!claimed) continue;

    let mail: OutgoingEmail | null;
    try {
      mail = await render(claimed as Row);
    } catch {
      mail = null;
    }
    if (!mail) {
      await db.from('email_outbox').update({ status: 'suppressed', last_error: 'nothing_to_render' }).eq('id', id);
      continue;
    }
    const result = await sendEmail(config.email, mail);
    if (result.sent) {
      sent += 1;
      await db.from('email_outbox').update({ status: 'sent', sent_at: new Date().toISOString(), provider_id: result.providerId, attempts: claimed.attempts + 1, last_error: null }).eq('id', id);
    } else {
      // A disabled/unconfigured transport is not an attempt: the row waits, unchanged in count.
      const counts = result.reason !== 'transport_disabled' && result.reason !== 'transport_not_configured';
      if (counts) failed += 1; else deferred += 1;
      await db
        .from('email_outbox')
        .update({ status: result.reason === 'recipient_not_allowed' ? 'suppressed' : result.retry ? 'pending' : 'failed', attempts: claimed.attempts + (counts ? 1 : 0), last_error: result.reason })
        .eq('id', id);
    }
  }
  return { sent, deferred, failed };
}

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
  };
}

function emailEdition(e: Row, l: 'de' | 'en'): T.EmailEdition {
  return {
    title: l === 'en' ? e.title_en || e.title_de : e.title_de,
    slug: e.slug,
    doorsAt: e.doors_at,
    startsAt: e.starts_at,
    endsAt: e.ends_at,
    minimumAge: e.minimum_age ?? null,
  };
}

async function render(row: Row): Promise<OutgoingEmail | null> {
  const db = atelierDb();
  const config = atelierConfig();
  const key = `atelier-${row.id}`;

  if (row.order_id) {
    const { data: o } = await db.from('orders').select('*').eq('id', row.order_id).maybeSingle();
    if (!o) return null;
    const { data: e } = await db.from('editions').select('*').eq('id', o.edition_id).maybeSingle();
    if (!e) return null;
    const order = emailOrder(o);
    const edition = emailEdition(e, order.locale);

    switch (row.kind) {
      case 'order_confirmation': {
        if (o.status !== 'paid' && o.status !== 'partially_refunded') return null;
        const { data: tickets } = await db.from('tickets').select('seq,code,status').eq('order_id', o.id).order('seq');
        const valid = ((tickets ?? []) as Row[]).filter((t) => t.status !== 'void');
        if (valid.length === 0) return null;
        const withCid = valid.map((t) => ({ seq: t.seq, code: t.code, cid: `ticket-${t.seq}@atelier` }));
        const attachments = await Promise.all(
          withCid.map(async (t) => ({ filename: `ticket-${t.seq}.png`, content: await qrPngBase64(t.code), contentId: t.cid, contentType: 'image/png' })),
        );
        return { to: o.email, ...T.orderConfirmation(order, edition, withCid, SITE_URL), attachments, idempotencyKey: key };
      }
      case 'reminder':
        return { to: o.email, ...T.reminder(order, edition), idempotencyKey: key };
      case 'schedule_change':
        return { to: o.email, ...T.scheduleChange(order, edition, row.note ?? ''), idempotencyKey: key };
      case 'event_cancelled':
        return { to: o.email, ...T.eventCancelled(order, edition, row.note ?? ''), idempotencyKey: key };
      case 'refund_confirmation':
        return { to: o.email, ...T.refundConfirmation(order, edition, o.refunded_cents), idempotencyKey: key };
      case 'order_review':
        if (!config.email.notify) return null;
        return { to: config.email.notify, ...T.orderReview(o.order_number, o.review_reason ?? 'unknown'), idempotencyKey: key };
      default:
        return null;
    }
  }

  if (row.kind === 'waitlist_joined' || row.kind === 'waitlist_opening') {
    const { data: w } = await db.from('waitlist').select('*').eq('id', row.ref_id).maybeSingle();
    if (!w) return null;
    const l = w.locale === 'en' ? 'en' : 'de';
    const { data: e } = w.edition_id ? await db.from('editions').select('*').eq('id', w.edition_id).maybeSingle() : { data: null };
    if (row.kind === 'waitlist_joined') {
      return { to: w.email, ...T.waitlistJoined(w.name, l, e ? emailEdition(e, l).title : null), idempotencyKey: key };
    }
    if (!e) return null;
    const remaining = Number(row.note ?? 0);
    return { to: w.email, ...T.waitlistOpening(w.name, l, emailEdition(e, l), remaining, SITE_URL), idempotencyKey: key };
  }

  if (row.kind === 'enquiry_receipt' || row.kind === 'enquiry_notification') {
    const { data: q } = await db.from('private_enquiries').select('*').eq('id', row.ref_id).maybeSingle();
    if (!q) return null;
    const enquiry: T.EmailEnquiry = {
      kind: q.kind, groupSize: q.group_size, preferredDate: q.preferred_date, name: q.name, email: q.email,
      phone: q.phone, company: q.company, message: q.message, locale: q.locale === 'en' ? 'en' : 'de',
    };
    if (row.kind === 'enquiry_receipt') return { to: q.email, ...T.enquiryReceipt(enquiry), idempotencyKey: key };
    if (!config.email.notify) return null;
    return { to: config.email.notify, replyTo: q.email, ...T.enquiryNotification(enquiry), idempotencyKey: key };
  }

  return null;
}
