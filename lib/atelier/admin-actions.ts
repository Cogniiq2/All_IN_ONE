'use server';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * BoLaGio Atelier — operator commands from BoLaGio Control.
 *
 * Same shape as every Control command: operator from the signed session →
 * capability → validated input → the Atelier database's own rule (triggers
 * and functions in 20261216130000 refuse what must never happen, whatever
 * this file does) → an Atelier audit row → revalidate.
 *
 * Money: nobody marks an order paid or refunded here. A refund is REQUESTED
 * (request_refund), sent to Stripe with an idempotency key, and recorded as
 * completed only by Stripe's verified webhook (record_refund).
 * ══════════════════════════════════════════════════════════════════════════
 */

import { revalidatePath } from 'next/cache';
import { operatorFor } from '@/lib/admin/auth';
import type { Capability } from '@/lib/admin/permissions';
import { berlinLocalToIso, editionFromForm } from './admin-input';
import { atelierConfig } from './config';
import { atelierDb } from './db';
import { deliverPendingEmails } from './email/outbox';
import { changeFingerprint, encodeScheduleChangeNote, scheduleChanges, type EditionSnapshot } from './email/changes';
import { costFromForm, voidReasonFrom } from './costs';
import { addEditionCost, correctEditionCost, notifyWaitlistBatch, recordAtelierOpsEvent, voidEditionCost } from './repository';
import { createRefund, expireCheckoutSession } from './stripe';
import { notifyWaitlistOnChange, waitlistPerSeat } from './waitlist';

/** Same shape as Control's other command results, declared here so the Atelier imports nothing from finance. */
export type ActionResult<T = object> = ({ ok: true } & T) | { ok: false; reason: 'unauthenticated' | 'forbidden' | 'preview' | 'fixture' | 'invalid' | 'failed' | 'refused'; detail?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DB_REFUSALS: Record<string, string> = {
  capacity_below_sold: 'Capacity cannot be lower than the seats already held or sold',
  price_required: 'A published evening needs a price above 0 € — there are no free tickets',
  vat_not_configured: 'Set the VAT rate (agreed with the Steuerberater) before publishing',
  starts_in_past: 'The evening starts in the past',
  has_orders: 'This evening has orders: cancel it instead of unpublishing',
  edition_final: 'A cancelled or archived evening cannot be changed',
  edition_not_found: 'Evening not found',
  not_refundable: 'This order cannot be refunded (not paid, or no Stripe payment)',
  refund_in_flight: 'A refund for this order is already in progress',
  refund_bound: 'Stripe has accepted this refund; it can no longer be withdrawn',
  refund_not_found: 'Refund not found',
  operator_required: 'No operator identity',
  not_on_sale: 'No seats are free on a published, upcoming evening — nobody to notify',
  invalid_quantity: 'Invalid number of people per free seat',
  cost_not_found: 'Cost entry not found',
  cost_already_voided: 'This entry is already voided',
  cost_immutable: 'A cost entry cannot be edited or deleted — void or correct it',
  reason_required: 'Say why (the reason stays on the record)',
};

async function gate(capability: Capability): Promise<{ ok: true; actor: string } | { ok: false; reason: 'unauthenticated' | 'forbidden' | 'preview' | 'fixture'; detail?: string }> {
  const g = await operatorFor(capability);
  if (!g.ok) return g;
  const config = atelierConfig();
  // Staging preview: demonstration rows only and no database — every command is refused.
  if (config.preview) return { ok: false, reason: 'fixture', detail: 'Staging preview: commands are switched off. Nothing was changed.' };
  if (!config.database.configured) return { ok: false, reason: 'fixture' };
  return { ok: true, actor: g.operator.email };
}

function fail(cause: unknown): ActionResult<never> {
  const message = cause instanceof Error ? cause.message : typeof cause === 'object' && cause && 'message' in cause ? String((cause as { message: unknown }).message) : String(cause);
  const m = /atelier:([a-z_]+)(?::(\d+))?/.exec(message);
  if (m && DB_REFUSALS[m[1]]) return { ok: false, reason: 'refused', detail: `${DB_REFUSALS[m[1]]}${m[2] ? ` (${m[2]})` : ''}.` };
  if (/duplicate key.*slug/.test(message)) return { ok: false, reason: 'invalid', detail: 'That address (slug) is already used by another evening.' };
  // eslint-disable-next-line no-console -- server-side diagnostics, no guest data
  console.error(JSON.stringify({ scope: 'atelier-admin', event: 'action.error', cause: message.slice(0, 200) }));
  return { ok: false, reason: 'failed', detail: 'The command failed. Nothing was changed.' };
}

async function auditRow(actor: string, action: string, entity: string, entityId: string, detail: Record<string, unknown> = {}): Promise<void> {
  await atelierDb().from('audit_log').insert({ actor, action, entity, entity_id: entityId, detail });
}

function refresh(editionId?: string): void {
  revalidatePath('/admin/atelier');
  if (editionId) revalidatePath(`/admin/atelier/editions/${editionId}`);
}

function fields(fd: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  fd.forEach((v, k) => { if (typeof v === 'string') out[k] = v.slice(0, 4000); });
  return out;
}

/* ── Editions ──────────────────────────────────────────────────────────── */

export async function saveEditionAction(fd: FormData): Promise<ActionResult<{ id: string; notified?: number }>> {
  const g = await gate('atelier.edit');
  if (!g.ok) return g;
  const f = fields(fd);
  const parsed = editionFromForm(f);
  if (!parsed.ok) return { ok: false, reason: 'invalid', detail: parsed.error };
  const v = parsed.value;
  const row = {
    slug: v.slug, format_code: v.formatCode, title_de: v.titleDe, title_en: v.titleEn, theme_de: v.themeDe, theme_en: v.themeEn,
    description_de: v.descriptionDe, description_en: v.descriptionEn, doors_at: v.doorsAt, starts_at: v.startsAt, ends_at: v.endsAt,
    capacity: v.capacity, price_cents: v.priceCents, vat_rate_bp: v.vatRateBp, max_per_order: v.maxPerOrder, minimum_age: v.minimumAge,
    sales_open_at: v.salesOpenAt, sales_close_at: v.salesCloseAt, updated_by: g.actor,
  };
  const db = atelierDb();
  try {
    const id = (f.id ?? '').trim();
    if (!id) {
      const { data, error } = await db.from('editions').insert({ ...row, status: 'draft', created_by: g.actor }).select('id').single();
      if (error) throw error;
      await auditRow(g.actor, 'edition.created', 'edition', data.id, { slug: v.slug });
      refresh(data.id);
      return { ok: true, id: data.id };
    }
    if (!UUID.test(id)) return { ok: false, reason: 'invalid', detail: 'Unknown evening.' };
    const { data: before, error: readError } = await db.from('editions').select('starts_at,doors_at,ends_at,title_de,title_en,theme_de,theme_en,updated_at,status').eq('id', id).single();
    if (readError) throw readError;
    // Optimistic concurrency: the form carries the version it was opened on.
    if (f.updated_at && f.updated_at !== before.updated_at) {
      return { ok: false, reason: 'refused', detail: 'Someone else changed this evening since you opened it. Reload and apply your change again.' };
    }
    // Every guest-relevant field (times, title, theme) — not only the start time,
    // so a doors-only change is no longer deduplicated away (A-19).
    const after: EditionSnapshot = {
      starts_at: v.startsAt, doors_at: v.doorsAt, ends_at: v.endsAt,
      title_de: v.titleDe, title_en: v.titleEn, theme_de: v.themeDe ?? null, theme_en: v.themeEn ?? null,
    };
    const changes = scheduleChanges(before as EditionSnapshot, after);
    const timeChanged = changes.length > 0;
    const { count: payers } = await db.from('orders').select('id', { count: 'exact', head: true }).eq('edition_id', id).in('status', ['paid', 'partially_refunded', 'requires_review']);
    const note = (f.change_note ?? '').trim().slice(0, 600);
    if (timeChanged && (payers ?? 0) > 0 && !note) {
      return { ok: false, reason: 'invalid', detail: `${payers} paying guest(s) will be emailed about this change. Write the message they receive.` };
    }
    const { error } = await db.from('editions').update(row).eq('id', id);
    if (error) throw error;
    let notified = 0;
    if (timeChanged && (payers ?? 0) > 0) {
      const { data: orders } = await db.from('orders').select('id').eq('edition_id', id).in('status', ['paid', 'partially_refunded', 'requires_review']);
      const fingerprint = changeFingerprint(before as EditionSnapshot, after);
      const encoded = encodeScheduleChangeNote({ message: note, changes });
      for (const o of orders ?? []) {
        const { error: qError } = await db.from('email_outbox').upsert(
          { dedupe_key: `schedule_change:${o.id}:${fingerprint}`, kind: 'schedule_change', order_id: o.id, note: encoded },
          { onConflict: 'dedupe_key', ignoreDuplicates: true },
        );
        if (!qError) notified += 1;
      }
    }
    await auditRow(g.actor, 'edition.updated', 'edition', id, { time_changed: timeChanged, guests_notified: notified });
    refresh(id);
    return { ok: true, id, notified };
  } catch (cause) {
    return fail(cause);
  }
}

export async function setEditionStatusAction(id: string, status: 'published' | 'draft'): Promise<ActionResult<{ waitlistNotified?: number }>> {
  const g = await gate('atelier.publish');
  if (!g.ok) return g;
  if (!UUID.test(id) || (status !== 'published' && status !== 'draft')) return { ok: false, reason: 'invalid' };
  try {
    const db = atelierDb();
    const { data: before, error: readError } = await db.from('editions').select('status').eq('id', id).maybeSingle();
    if (readError) throw readError;
    const { error } = await db.from('editions').update({ status, updated_by: g.actor }).eq('id', id);
    if (error) throw error;
    await auditRow(g.actor, status === 'published' ? 'edition.published' : 'edition.unpublished', 'edition', id);
    // A-12 / D-7: the evening's waitlist hears first — on the transition to
    // published only, so a repeated click never sends a second batch.
    // Best effort: the publish stands whatever the waitlist does.
    let waitlistNotified: number | undefined;
    if (status === 'published' && before?.status !== 'published') {
      const w = await notifyWaitlistOnChange(id, 'published');
      if (w.outcome === 'notified') {
        waitlistNotified = w.notified;
        await deliverPendingEmails({ limit: 10 }).catch(() => undefined);
      }
    }
    refresh(id);
    return { ok: true, ...(waitlistNotified ? { waitlistNotified } : {}) };
  } catch (cause) {
    return fail(cause);
  }
}

export async function cancelEditionAction(id: string, typedSlug: string, reason: string): Promise<ActionResult<{ releasedHolds: number; guestsNotified: number; sessionsExpired: number; sessionsFailed: number }>> {
  const g = await gate('atelier.publish');
  if (!g.ok) return g;
  if (!UUID.test(id)) return { ok: false, reason: 'invalid' };
  const db = atelierDb();
  try {
    const { data: e } = await db.from('editions').select('slug').eq('id', id).single();
    if (!e || typedSlug.trim() !== e.slug) return { ok: false, reason: 'invalid', detail: 'Type the evening’s address exactly to confirm.' };
    if (reason.trim().length < 5) return { ok: false, reason: 'invalid', detail: 'Write the reason guests will read.' };
    const { data, error } = await db.rpc('cancel_edition', { p_edition_id: id, p_operator: g.actor, p_reason: reason.trim().slice(0, 300) });
    if (error) throw error;
    // The guests' email carries the reason: set it on the queued rows.
    const { data: orders } = await db.from('orders').select('id').eq('edition_id', id);
    const ids = (orders ?? []).map((o) => o.id as string);
    if (ids.length > 0) {
      await db.from('email_outbox').update({ note: reason.trim().slice(0, 600) }).eq('kind', 'event_cancelled').eq('status', 'pending').is('note', null).in('order_id', ids);
    }
    const sessions = await expireOpenSessions(id, g.actor);
    refresh(id);
    return { ok: true, releasedHolds: data?.released_holds ?? 0, guestsNotified: data?.guests_notified ?? 0, ...sessions };
  } catch (cause) {
    return fail(cause);
  }
}

/**
 * A-01. Cancelling an evening releases its holds in the database, but a
 * guest who already has the Stripe page open could still pay. Every
 * unpaid order of the evening that has a Checkout Session gets that session
 * expired. The cancellation itself has already happened and is not undone
 * by a Stripe failure: a session that could not be expired is recorded in
 * the audit log and the ops ledger for the operator, and a payment that
 * still arrives is refused tickets by confirm_order_paid
 * (edition_not_published → requires review).
 */
async function expireOpenSessions(editionId: string, actor: string): Promise<{ sessionsExpired: number; sessionsFailed: number }> {
  const db = atelierDb();
  const { data, error } = await db
    .from('orders')
    .select('id, order_number, stripe_session_id')
    .eq('edition_id', editionId)
    .in('status', ['pending', 'cancelled', 'expired'])
    .is('paid_at', null)
    .not('stripe_session_id', 'is', null);
  if (error) throw error;
  let sessionsExpired = 0;
  let sessionsFailed = 0;
  for (const o of (data ?? []) as Array<{ id: string; order_number: string; stripe_session_id: string }>) {
    try {
      const outcome = await expireCheckoutSession(o.stripe_session_id);
      if (outcome === 'expired') sessionsExpired += 1;
    } catch (cause) {
      sessionsFailed += 1;
      const message = cause instanceof Error ? cause.message : String(cause);
      await auditRow(actor, 'edition.session_expiry_failed', 'order', o.id, { edition_id: editionId, order_number: o.order_number }).catch(() => undefined);
      await recordAtelierOpsEvent({
        eventType: 'checkout.session_expiry_failed',
        status: 'failed',
        subjectType: 'order',
        subjectRef: o.order_number,
        origin: 'operator',
        component: 'atelier.cancel_edition',
        errorCode: 'SESSION_EXPIRY_FAILED',
        // The Stripe message, no guest data (the order is referenced by number).
        errorDetail: message.slice(0, 200),
        // The operator is named in the audit row above; the ops ledger
        // (which may leave this database for alerting) carries no email.
      }).catch(() => undefined);
    }
  }
  if (sessionsExpired + sessionsFailed > 0) {
    await auditRow(actor, 'edition.sessions_expired', 'edition', editionId, { expired: sessionsExpired, failed: sessionsFailed }).catch(() => undefined);
  }
  return { sessionsExpired, sessionsFailed };
}

export async function duplicateEditionAction(fd: FormData): Promise<ActionResult<{ id: string }>> {
  const g = await gate('atelier.edit');
  if (!g.ok) return g;
  const f = fields(fd);
  const id = (f.id ?? '').trim();
  const slug = (f.slug ?? '').trim().toLowerCase();
  if (!UUID.test(id) || !/^[a-z0-9][a-z0-9-]{2,80}$/.test(slug)) return { ok: false, reason: 'invalid', detail: 'Enter a new address (slug).' };
  const starts = berlinLocalToIso(f.starts_at ?? '');
  if (!starts.ok) return { ok: false, reason: 'invalid', detail: starts.error };
  try {
    const { data, error } = await atelierDb().rpc('duplicate_edition', { p_edition_id: id, p_slug: slug, p_starts_at: starts.value, p_operator: g.actor });
    if (error) throw error;
    refresh(data.id);
    return { ok: true, id: data.id };
  } catch (cause) {
    return fail(cause);
  }
}

/* ── People and media ──────────────────────────────────────────────────── */

export async function savePersonAction(fd: FormData): Promise<ActionResult> {
  const g = await gate('atelier.edit');
  if (!g.ok) return g;
  const f = fields(fd);
  const editionId = (f.edition_id ?? '').trim();
  const role = f.role;
  const name = (f.name ?? '').trim().slice(0, 120);
  const link = (f.link ?? '').trim().slice(0, 300) || null;
  if (!UUID.test(editionId) || !['artist', 'dj', 'host'].includes(role ?? '') || !name) return { ok: false, reason: 'invalid', detail: 'Choose a role and enter a name.' };
  if (link && !/^https:\/\/[^\s]+$/.test(link)) return { ok: false, reason: 'invalid', detail: 'A link must start with https://' };
  try {
    const { data, error } = await atelierDb().from('edition_people').insert({
      edition_id: editionId, role, name, link,
      note_de: (f.note_de ?? '').trim().slice(0, 300) || null,
      note_en: (f.note_en ?? '').trim().slice(0, 300) || null,
      // Never confirmed on entry: the public page shows a person only once an operator confirms the booking.
      confirmed: false,
    }).select('id').single();
    if (error) throw error;
    await auditRow(g.actor, 'person.added', 'edition', editionId, { person: data.id, role });
    refresh(editionId);
    return { ok: true };
  } catch (cause) {
    return fail(cause);
  }
}

export async function setPersonConfirmedAction(personId: string, confirmed: boolean): Promise<ActionResult> {
  const g = await gate('atelier.edit');
  if (!g.ok) return g;
  if (!UUID.test(personId)) return { ok: false, reason: 'invalid' };
  try {
    const { data, error } = await atelierDb().from('edition_people').update({ confirmed }).eq('id', personId).select('edition_id').single();
    if (error) throw error;
    await auditRow(g.actor, confirmed ? 'person.confirmed' : 'person.unconfirmed', 'edition', data.edition_id, { person: personId });
    refresh(data.edition_id);
    return { ok: true };
  } catch (cause) {
    return fail(cause);
  }
}

export async function removePersonAction(personId: string): Promise<ActionResult> {
  const g = await gate('atelier.edit');
  if (!g.ok) return g;
  if (!UUID.test(personId)) return { ok: false, reason: 'invalid' };
  try {
    const { data, error } = await atelierDb().from('edition_people').delete().eq('id', personId).select('edition_id').single();
    if (error) throw error;
    await auditRow(g.actor, 'person.removed', 'edition', data.edition_id, { person: personId });
    refresh(data.edition_id);
    return { ok: true };
  } catch (cause) {
    return fail(cause);
  }
}

export async function addMediaAction(fd: FormData): Promise<ActionResult> {
  const g = await gate('atelier.edit');
  if (!g.ok) return g;
  const f = fields(fd);
  const url = (f.url ?? '').trim();
  const altDe = (f.alt_de ?? '').trim().slice(0, 300);
  const placeholder = f.is_placeholder === 'on';
  const consent = f.consent_confirmed === 'on';
  if (!/^(\/[^\s]*|https:\/\/[^\s]+)$/.test(url)) return { ok: false, reason: 'invalid', detail: 'Image address must start with / or https://' };
  if (!altDe) return { ok: false, reason: 'invalid', detail: 'Describe the image (alt text) in German.' };
  if (placeholder && atelierConfig().environment === 'production') return { ok: false, reason: 'refused', detail: 'Placeholder images are not allowed in production.' };
  if (!placeholder && !consent) return { ok: false, reason: 'invalid', detail: 'Confirm that everyone recognisable in the photo agreed to its use (or mark it as a staging placeholder).' };
  try {
    const { error } = await atelierDb().from('media').insert({
      url, alt_de: altDe, alt_en: (f.alt_en ?? '').trim().slice(0, 300) || altDe, credit: (f.credit ?? '').trim().slice(0, 160) || null,
      is_placeholder: placeholder, consent_confirmed: consent, created_by: g.actor,
    });
    if (error) throw error;
    refresh(f.edition_id && UUID.test(f.edition_id) ? f.edition_id : undefined);
    return { ok: true };
  } catch (cause) {
    return fail(cause);
  }
}

export async function setHeroAction(editionId: string, mediaId: string | null): Promise<ActionResult> {
  const g = await gate('atelier.edit');
  if (!g.ok) return g;
  if (!UUID.test(editionId) || (mediaId !== null && !UUID.test(mediaId))) return { ok: false, reason: 'invalid' };
  try {
    const { error } = await atelierDb().from('editions').update({ hero_media_id: mediaId, updated_by: g.actor }).eq('id', editionId);
    if (error) throw error;
    await auditRow(g.actor, 'edition.hero', 'edition', editionId, { media: mediaId });
    refresh(editionId);
    return { ok: true };
  } catch (cause) {
    return fail(cause);
  }
}

/* ── The door ──────────────────────────────────────────────────────────── */

export type CheckInOutcome = { result: 'admitted' | 'duplicate' | 'wrong_edition' | 'void' | 'not_paid' | 'unknown'; seq?: number; orderNumber?: string; name?: string; quantity?: number; checkedInAt?: string };

export async function checkInAction(editionId: string, code: string): Promise<ActionResult<{ outcome: CheckInOutcome }>> {
  const g = await gate('atelier.checkin');
  if (!g.ok) return g;
  if (!UUID.test(editionId)) return { ok: false, reason: 'invalid', detail: 'Choose the evening first.' };
  const raw = code.trim().slice(0, 64);
  if (!raw) return { ok: false, reason: 'invalid', detail: 'Scan or type a ticket code.' };
  try {
    const { data, error } = await atelierDb().rpc('check_in', { p_code: raw, p_edition_id: editionId, p_operator: g.actor });
    if (error) throw error;
    return {
      ok: true,
      outcome: { result: data.result, seq: data.seq ?? undefined, orderNumber: data.order_number ?? undefined, name: data.name ?? undefined, quantity: data.quantity ?? undefined, checkedInAt: data.checked_in_at ?? undefined },
    };
  } catch (cause) {
    return fail(cause);
  }
}

/* ── Refunds ───────────────────────────────────────────────────────────── */

function refundGate(): string | null {
  const c = atelierConfig();
  if (!c.refundsEnabled) return 'Refunds are switched off on this deployment (ATELIER_REFUNDS_ENABLED). Refund in the Stripe dashboard; the webhook records it here.';
  if (!c.stripe.configured) return 'The Atelier Stripe account is not configured on this deployment.';
  return null;
}

async function sendRefund(refundId: string): Promise<ActionResult<{ message: string }>> {
  const db = atelierDb();
  const { data: r } = await db.from('refunds').select('id,amount_cents,stripe_refund_id,status,order_id').eq('id', refundId).single();
  if (!r) return { ok: false, reason: 'invalid', detail: 'Refund not found.' };
  if (r.stripe_refund_id) return { ok: true, message: 'Stripe has already accepted this refund; it completes when Stripe confirms it.' };
  const { data: o } = await db.from('orders').select('id,stripe_payment_intent,edition_id').eq('id', r.order_id).single();
  if (!o?.stripe_payment_intent) return { ok: false, reason: 'refused', detail: 'The order has no Stripe payment.' };
  try {
    // Idempotency key = the refund row: a retry after a lost answer can never refund twice.
    const s = await createRefund(o.stripe_payment_intent, r.amount_cents, r.id);
    const { error } = await db.rpc('attach_refund', { p_refund_id: r.id, p_stripe_refund_id: s.id, p_status: s.status });
    if (error) throw error;
    refresh(o.edition_id);
    return { ok: true, message: `Stripe accepted the refund (${s.status}). It is recorded as completed only when Stripe confirms it; tickets stay valid until then.` };
  } catch (cause) {
    refresh(o.edition_id);
    const status = (cause as { statusCode?: number }).statusCode;
    const code = (cause as { code?: string }).code;
    if (status && status >= 400 && status < 500 && status !== 429) {
      return { ok: false, reason: 'refused', detail: `Stripe refused the refund (${code ?? status}). Nothing was refunded. Fix the cause in Stripe and retry, or withdraw the request.` };
    }
    return { ok: false, reason: 'failed', detail: 'Stripe did not answer clearly. The request is kept; “Retry” is safe — the same request can never refund twice.' };
  }
}

export async function requestRefundAction(orderId: string, typedOrderNumber: string, reason: string): Promise<ActionResult<{ message: string }>> {
  const g = await gate('atelier.refund');
  if (!g.ok) return g;
  const blocked = refundGate();
  if (blocked) return { ok: false, reason: 'refused', detail: blocked };
  if (!UUID.test(orderId)) return { ok: false, reason: 'invalid' };
  const db = atelierDb();
  try {
    const { data: o } = await db.from('orders').select('order_number').eq('id', orderId).single();
    if (!o || typedOrderNumber.trim().toUpperCase() !== o.order_number) return { ok: false, reason: 'invalid', detail: 'Type the booking number exactly to confirm.' };
    if (reason.trim().length < 3) return { ok: false, reason: 'invalid', detail: 'Give a reason for the record.' };
    const { data: r, error } = await db.rpc('request_refund', { p_order_id: orderId, p_operator: g.actor, p_reason: reason.trim().slice(0, 300) });
    if (error) throw error;
    return sendRefund(r.id);
  } catch (cause) {
    return fail(cause);
  }
}

export async function retryRefundAction(refundId: string): Promise<ActionResult<{ message: string }>> {
  const g = await gate('atelier.refund');
  if (!g.ok) return g;
  const blocked = refundGate();
  if (blocked) return { ok: false, reason: 'refused', detail: blocked };
  if (!UUID.test(refundId)) return { ok: false, reason: 'invalid' };
  await auditRow(g.actor, 'refund.retried', 'refund', refundId);
  return sendRefund(refundId);
}

export async function withdrawRefundAction(refundId: string, reason: string): Promise<ActionResult> {
  const g = await gate('atelier.refund');
  if (!g.ok) return g;
  if (!UUID.test(refundId)) return { ok: false, reason: 'invalid' };
  try {
    const { data: r } = await atelierDb().from('refunds').select('order_id, orders(edition_id)').eq('id', refundId).single();
    const { error } = await atelierDb().rpc('withdraw_refund_request', { p_refund_id: refundId, p_operator: g.actor, p_reason: reason.trim().slice(0, 300) });
    if (error) throw error;
    refresh((r as { orders?: { edition_id?: string } } | null)?.orders?.edition_id);
    return { ok: true };
  } catch (cause) {
    return fail(cause);
  }
}

/* ── Edition costs (04 §4.8) — an accountable record ──────────────────── */

const PREVIEW_READ_ONLY = 'Preview — read-only. Nothing was saved.';

/** `atelier.edit`, and refused outright in any preview: demo figures are never written. */
async function costGate(): Promise<{ ok: true; actor: string } | { ok: false; reason: 'unauthenticated' | 'forbidden' | 'preview' | 'fixture'; detail?: string }> {
  const g = await gate('atelier.edit');
  if (g.ok) return g;
  if (g.reason === 'preview' || (g.reason === 'fixture' && atelierConfig().preview)) return { ok: false, reason: 'preview', detail: PREVIEW_READ_ONLY };
  return g;
}

export async function addEditionCostAction(fd: FormData): Promise<ActionResult<{ id: string }>> {
  const g = await costGate();
  if (!g.ok) return g;
  const f = fields(fd);
  const editionId = (f.edition_id ?? '').trim();
  if (!UUID.test(editionId)) return { ok: false, reason: 'invalid', detail: 'Unknown evening.' };
  const parsed = costFromForm(f);
  if (!parsed.ok) return { ok: false, reason: 'invalid', detail: parsed.error };
  try {
    // The entry and its audit row are one transaction (atelier.add_edition_cost).
    const row = await addEditionCost(editionId, parsed.value, g.actor);
    refresh(editionId);
    return { ok: true, id: row.id };
  } catch (cause) {
    return fail(cause);
  }
}

export async function voidEditionCostAction(fd: FormData): Promise<ActionResult> {
  const g = await costGate();
  if (!g.ok) return g;
  const f = fields(fd);
  const costId = (f.cost_id ?? '').trim();
  const editionId = (f.edition_id ?? '').trim();
  if (!UUID.test(costId) || !UUID.test(editionId)) return { ok: false, reason: 'invalid', detail: 'Unknown cost entry.' };
  const reason = voidReasonFrom(f.reason);
  if (!reason.ok) return { ok: false, reason: 'invalid', detail: reason.error };
  try {
    await voidEditionCost(costId, reason.value, g.actor);
    refresh(editionId);
    return { ok: true };
  } catch (cause) {
    return fail(cause);
  }
}

export async function correctEditionCostAction(fd: FormData): Promise<ActionResult<{ id: string }>> {
  const g = await costGate();
  if (!g.ok) return g;
  const f = fields(fd);
  const costId = (f.cost_id ?? '').trim();
  const editionId = (f.edition_id ?? '').trim();
  if (!UUID.test(costId) || !UUID.test(editionId)) return { ok: false, reason: 'invalid', detail: 'Unknown cost entry.' };
  const reason = voidReasonFrom(f.reason);
  if (!reason.ok) return { ok: false, reason: 'invalid', detail: reason.error };
  const parsed = costFromForm(f);
  if (!parsed.ok) return { ok: false, reason: 'invalid', detail: parsed.error };
  try {
    // Void + replacement + audit in one transaction (atelier.correct_edition_cost).
    const row = await correctEditionCost(costId, reason.value, parsed.value, g.actor);
    refresh(editionId);
    return { ok: true, id: row.id };
  } catch (cause) {
    return fail(cause);
  }
}

/* ── Waitlist, enquiries, email ────────────────────────────────────────── */

export async function notifyWaitlistAction(editionId: string): Promise<ActionResult<{ notified: number; general: number; remaining: number }>> {
  const g = await gate('atelier.edit');
  if (!g.ok) return g;
  if (!UUID.test(editionId)) return { ok: false, reason: 'invalid' };
  try {
    // One call (A-12, D-7): the evening is locked, the free seats counted,
    // up to k people per free seat (setting waitlist.per_seat) marked and
    // their emails queued — the evening's own list first, then the general
    // list, oldest first, each person once, a refusal when nothing is on sale.
    const batch = await notifyWaitlistBatch(editionId, await waitlistPerSeat());
    if (batch.length === 0) return { ok: false, reason: 'refused', detail: 'Nobody on this evening’s waitlist or the general list is still waiting to be told.' };
    const remaining = batch[0].remaining;
    const general = batch.filter((b) => b.scope === 'general').length;
    await auditRow(g.actor, 'waitlist.notified', 'edition', editionId, { notified: batch.length, general, remaining });
    refresh(editionId);
    return { ok: true, notified: batch.length, general, remaining };
  } catch (cause) {
    return fail(cause);
  }
}

const ENQUIRY_STATUSES = ['new', 'contacted', 'offered', 'won', 'lost', 'closed'] as const;

export async function setEnquiryStatusAction(id: string, status: string): Promise<ActionResult> {
  const g = await gate('atelier.edit');
  if (!g.ok) return g;
  if (!UUID.test(id) || !(ENQUIRY_STATUSES as readonly string[]).includes(status)) return { ok: false, reason: 'invalid' };
  try {
    const { error } = await atelierDb().from('private_enquiries').update({ status, updated_at: new Date().toISOString() }).eq('id', id);
    if (error) throw error;
    await auditRow(g.actor, 'enquiry.status', 'enquiry', id, { status });
    revalidatePath('/admin/atelier/enquiries');
    return { ok: true };
  } catch (cause) {
    return fail(cause);
  }
}

export async function drainOutboxAction(): Promise<ActionResult<{ sent: number; deferred: number; failed: number }>> {
  const g = await gate('atelier.edit');
  if (!g.ok) return g;
  try {
    const r = await deliverPendingEmails({ limit: 50 });
    refresh();
    return { ok: true, ...r };
  } catch (cause) {
    return fail(cause);
  }
}
