import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { appEnvironment } from '@/lib/config/environment';
import type {
  AtelierOrderAwaitingFee,
  AtelierPaymentFeeResult,
  AtelierPaymentFeeRow,
  EditionCostCategory,
  EditionCostKind,
  EditionCostRow,
  OpsEventRow,
  PrivateEnquiryRecordInput,
  PrivateEnquiryRecordResult,
  WaitlistBatchRow,
} from '@/lib/platform/schema';
import { atelierConfig } from './config';
import { atelierDb, isAtelierDbConfigured } from './db';
import { PREVIEW_FORMATS, previewEditions } from './preview';
import type { TicketRecord } from './ticket-view';
import {
  AtelierError,
  fromDatabaseError,
  type ConfirmOutcome,
  type FormatCode,
  type FormatView,
  type Localized,
  type OrderRow,
  type PersonView,
  type PublicEdition,
  type TicketRow,
} from './types';

/**
 * Every read and write of Atelier data. Commands go through the SQL
 * functions (which hold the authoritative rules); reads are plain selects
 * with the service role. Nothing here is reachable from a browser.
 */

type Row = Record<string, any>;

function loc(de: unknown, en: unknown): Localized {
  return { de: String(de ?? ''), en: String(en ?? de ?? '') };
}

function raise(error: { message?: string } | null): never {
  throw fromDatabaseError(error?.message) ?? new Error(`atelier db: ${error?.message ?? 'unknown error'}`);
}

function toPublicEdition(r: Row, people: PersonView[], placeholdersAllowed: boolean): PublicEdition {
  const heroAllowed = r.hero_url && (!r.hero_is_placeholder || placeholdersAllowed);
  return {
    id: r.id,
    slug: r.slug,
    formatCode: r.format_code as FormatCode,
    title: loc(r.title_de, r.title_en),
    theme: r.theme_de ? loc(r.theme_de, r.theme_en) : null,
    description: loc(r.description_de, r.description_en),
    doorsAt: r.doors_at,
    startsAt: r.starts_at,
    endsAt: r.ends_at,
    capacity: r.capacity,
    priceCents: r.price_cents,
    currency: 'EUR',
    vatConfigured: Boolean(r.vat_configured),
    maxPerOrder: r.max_per_order,
    minimumAge: r.minimum_age ?? null,
    salesOpenAt: r.sales_open_at ?? null,
    salesCloseAt: r.sales_close_at ?? null,
    remaining: r.remaining,
    hero: heroAllowed
      ? { url: r.hero_url, alt: loc(r.hero_alt_de, r.hero_alt_en), isPlaceholder: Boolean(r.hero_is_placeholder) }
      : null,
    cancelled: r.status === 'cancelled',
    people,
  };
}

/** Published upcoming editions. Empty — never invented — when no database exists. */
export async function listPublicEditions(placeholdersAllowed: boolean): Promise<PublicEdition[]> {
  // Staging preview: labelled demonstration editions (never with a database, never in production).
  if (atelierConfig().preview) return previewEditions();
  if (!isAtelierDbConfigured()) return [];
  const db = atelierDb();
  const { data, error } = await db.rpc('public_editions', { p_limit: 50 });
  if (error) raise(error);
  const rows = (data ?? []) as Row[];
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [{ data: statuses, error: e1 }, { data: people, error: e2 }] = await Promise.all([
    db.from('editions').select('id,status').in('id', ids),
    db.from('edition_people').select('edition_id,role,name,note_de,note_en,link,sort').in('edition_id', ids).eq('confirmed', true).order('sort'),
  ]);
  if (e1) raise(e1);
  if (e2) raise(e2);
  const statusById = new Map((statuses ?? []).map((s: Row) => [s.id, s.status]));
  return rows.map((r) =>
    toPublicEdition(
      { ...r, status: statusById.get(r.id) },
      ((people ?? []) as Row[])
        .filter((p) => p.edition_id === r.id)
        .map((p) => ({ role: p.role, name: p.name, note: p.note_de ? loc(p.note_de, p.note_en) : null, link: p.link ?? null })),
      placeholdersAllowed,
    ),
  );
}

export async function getPublicEdition(slug: string, placeholdersAllowed: boolean): Promise<PublicEdition | null> {
  if (!/^[a-z0-9][a-z0-9-]{2,80}$/.test(slug)) return null;
  const all = await listPublicEditions(placeholdersAllowed);
  return all.find((e) => e.slug === slug) ?? null;
}

export async function listFormats(): Promise<FormatView[]> {
  if (atelierConfig().preview) return PREVIEW_FORMATS;
  if (!isAtelierDbConfigured()) return [];
  const { data, error } = await atelierDb().from('formats').select('*').eq('active', true).order('sort');
  if (error) raise(error);
  return ((data ?? []) as Row[]).map((f) => ({
    code: f.code,
    name: loc(f.name_de, f.name_en),
    summary: loc(f.summary_de, f.summary_en),
    durationMinutes: f.duration_minutes,
    defaultPriceCents: f.default_price_cents,
    includes: Array.isArray(f.includes) ? f.includes.map((i: Row) => loc(i.de, i.en)) : [],
    active: Boolean(f.active),
  }));
}

export async function getSetting<T>(key: string): Promise<T | null> {
  if (!isAtelierDbConfigured()) return null;
  const { data, error } = await atelierDb().from('settings').select('value').eq('key', key).maybeSingle();
  if (error) raise(error);
  return (data?.value ?? null) as T | null;
}

/* ── Commands ─────────────────────────────────────────────────────────── */

export async function createOrderWithHold(input: {
  editionId: string;
  quantity: number;
  firstName: string;
  lastName: string;
  email: string;
  locale: 'de' | 'en';
  marketingConsent: boolean;
  termsVersion: string;
  livemode: boolean;
}): Promise<OrderRow> {
  const { data, error } = await atelierDb().rpc('create_order_with_hold', {
    p_edition_id: input.editionId,
    p_quantity: input.quantity,
    p_first_name: input.firstName,
    p_last_name: input.lastName,
    p_email: input.email,
    p_locale: input.locale,
    p_marketing_consent: input.marketingConsent,
    p_terms_version: input.termsVersion,
    p_livemode: input.livemode,
  });
  if (error) raise(error);
  return data as OrderRow;
}

export async function attachCheckoutSession(orderId: string, sessionId: string): Promise<void> {
  const { error } = await atelierDb().rpc('attach_checkout_session', { p_order_id: orderId, p_session_id: sessionId });
  if (error) raise(error);
}

export async function cancelPendingOrderById(orderId: string): Promise<void> {
  // Used only when Stripe refused to create a session: the hold is released at once.
  const { error } = await atelierDb()
    .from('orders')
    .update({ status: 'cancelled', cancelled_at: new Date().toISOString() })
    .eq('id', orderId)
    .eq('status', 'pending')
    .is('stripe_session_id', null);
  if (error) raise(error);
}

export async function confirmOrderPaid(input: {
  sessionId: string;
  amountTotal: number | null;
  currency: string | null;
  paymentIntent: string | null;
  livemode: boolean;
}): Promise<ConfirmOutcome> {
  const { data, error } = await atelierDb().rpc('confirm_order_paid', {
    p_session_id: input.sessionId,
    p_amount_total: input.amountTotal,
    p_currency: input.currency,
    p_payment_intent: input.paymentIntent,
    p_livemode: input.livemode,
  });
  if (error) raise(error);
  return data as ConfirmOutcome;
}

export async function cancelPendingOrder(sessionId: string, reason: 'expired' | 'failed'): Promise<string> {
  const { data, error } = await atelierDb().rpc('cancel_pending_order', { p_session_id: sessionId, p_reason: reason });
  if (error) raise(error);
  return String(data);
}

export async function recordRefund(input: {
  paymentIntent: string;
  refundId: string;
  amountCents: number;
  currency: string;
  status: string;
}): Promise<{ outcome: string; order_status?: string }> {
  const { data, error } = await atelierDb().rpc('record_refund', {
    p_payment_intent: input.paymentIntent,
    p_stripe_refund_id: input.refundId,
    p_amount_cents: input.amountCents,
    p_currency: input.currency,
    p_status: input.status,
  });
  if (error) raise(error);
  return data as { outcome: string; order_status?: string };
}

export async function orderByPaymentIntent(paymentIntent: string): Promise<OrderRow | null> {
  const { data, error } = await atelierDb().from('orders').select('*').eq('stripe_payment_intent', paymentIntent).maybeSingle();
  if (error) raise(error);
  return (data as OrderRow) ?? null;
}

export async function orderBySession(sessionId: string): Promise<OrderRow | null> {
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId)) return null;
  const { data, error } = await atelierDb().from('orders').select('*').eq('stripe_session_id', sessionId).maybeSingle();
  if (error) raise(error);
  return (data as OrderRow) ?? null;
}

export async function ticketsForOrder(orderId: string): Promise<TicketRow[]> {
  const { data, error } = await atelierDb().from('tickets').select('*').eq('order_id', orderId).order('seq');
  if (error) raise(error);
  return (data ?? []) as TicketRow[];
}

/**
 * The ticket page's live record for one order (service role, server only).
 * Null when the order does not exist or has no tickets — the page then
 * answers exactly as for an invalid link. Only the columns the page shows.
 */
export async function ticketRecordForOrder(orderId: string): Promise<TicketRecord | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(orderId)) return null;
  const db = atelierDb();
  const { data: order, error: e1 } = await db.from('orders').select('id,order_number,status,quantity,edition_id').eq('id', orderId).maybeSingle();
  if (e1) raise(e1);
  if (!order) return null;
  const [{ data: edition, error: e2 }, { data: tickets, error: e3 }] = await Promise.all([
    db.from('editions').select('slug,title_de,title_en,theme_de,theme_en,doors_at,starts_at,ends_at,status,updated_at').eq('id', order.edition_id).maybeSingle(),
    db.from('tickets').select('seq,code,status,checked_in_at').eq('order_id', orderId).order('seq'),
  ]);
  if (e2) raise(e2);
  if (e3) raise(e3);
  if (!edition || !tickets || tickets.length === 0) return null;
  return {
    order: { id: order.id, order_number: order.order_number, status: order.status, quantity: order.quantity },
    edition: edition as TicketRecord['edition'],
    tickets: tickets as TicketRecord['tickets'],
  };
}

/* ── Stripe event inbox ───────────────────────────────────────────────── */

/**
 * Claims an event for processing. Returns false when it was already
 * processed/ignored, or is being processed by another delivery right now
 * (a 'processing' row younger than 5 minutes). A failed or stale row is
 * claimed again — that is what makes Stripe's redelivery useful.
 */
export async function claimStripeEvent(id: string, type: string, livemode: boolean): Promise<boolean> {
  const db = atelierDb();
  const { error: insertError } = await db.from('stripe_events').insert({ event_id: id, type, livemode });
  if (!insertError) return true;
  if (insertError.code !== '23505') raise(insertError);
  // Compare-and-set on the row as observed. NOT an `or=(status…)` filter: on
  // an UPDATE, PostgREST evaluates such a logic filter against the updated
  // row too, so a filter on the column being set never matches (found by the
  // e2e journey; see docs/atelier/security-audit.md).
  const { data: row, error: readError } = await db
    .from('stripe_events')
    .select('status, updated_at')
    .eq('event_id', id)
    .maybeSingle();
  if (readError) raise(readError);
  if (!row) return false;
  const staleBefore = Date.now() - 5 * 60_000;
  const reclaimable = row.status === 'failed' || (row.status === 'processing' && Date.parse(row.updated_at) < staleBefore);
  if (!reclaimable) return false;
  const { data, error } = await db
    .from('stripe_events')
    .update({ status: 'processing', updated_at: new Date().toISOString(), last_error: null })
    .eq('event_id', id)
    .eq('status', row.status)
    .eq('updated_at', row.updated_at)
    .select('event_id');
  if (error) raise(error);
  return (data ?? []).length === 1;
}

export async function finishStripeEvent(id: string, status: 'processed' | 'ignored' | 'failed', lastError?: string): Promise<void> {
  const { error } = await atelierDb()
    .from('stripe_events')
    .update({ status, last_error: lastError?.slice(0, 300) ?? null, updated_at: new Date().toISOString() })
    .eq('event_id', id);
  if (error) raise(error);
}

/* ── Waitlist and private enquiries ───────────────────────────────────── */

export async function joinWaitlist(input: {
  editionId: string | null;
  name: string;
  email: string;
  quantity: number;
  locale: 'de' | 'en';
}): Promise<{ created: boolean; id?: string; rearmedAt?: string }> {
  const db = atelierDb();
  const email = input.email.toLowerCase();
  const { data, error } = await db
    .from('waitlist')
    .insert({ edition_id: input.editionId, name: input.name, email, quantity: input.quantity, locale: input.locale })
    .select('id')
    .maybeSingle();
  if (error?.code === '23505') {
    // D-7: a GENERAL entry is told once. Joining again after that re-arms it —
    // at the back of the queue, as a new joining. An entry still waiting, or an
    // evening's entry, stays as it is.
    if (input.editionId === null) {
      const now = new Date().toISOString();
      const re = await db
        .from('waitlist')
        .update({ notified_at: null, notified_edition_id: null, created_at: now, name: input.name, quantity: input.quantity, locale: input.locale })
        .is('edition_id', null)
        .eq('email', email)
        .not('notified_at', 'is', null)
        .select('id, created_at')
        .maybeSingle();
      // Before migration 20261217120000 the column is missing: nothing to re-arm.
      if (re.error && !/PGRST204|42703/.test(`${re.error.code ?? ''}`)) raise(re.error);
      if (re.data?.id) return { created: true, id: re.data.id as string, rearmedAt: (re.data.created_at as string) ?? now };
    }
    return { created: false };
  }
  if (error) raise(error);
  return { created: true, id: data?.id };
}

export interface PrivateEnquiryInput {
  kind: 'private_atelier' | 'corporate_atelier' | 'private_after_dark' | 'other';
  groupSize: number;
  preferredDate: string | null;
  name: string;
  email: string;
  phone: string | null;
  company: string | null;
  message: string;
  locale: 'de' | 'en';
}

/**
 * The dedupe key of a private enquiry (A-16): the same submission — same
 * kind, address, date, group and message — on the same UTC day is ONE
 * enquiry, however often the form is retried. A hash, so the key itself
 * carries no personal data.
 */
export function privateEnquiryDedupeKey(input: PrivateEnquiryInput, now: Date = new Date()): string {
  const day = now.toISOString().slice(0, 10);
  const material = [
    'atelier-private-enquiry:v1', day, input.kind, input.email.trim().toLowerCase(), input.preferredDate ?? '',
    String(input.groupSize), input.message.trim(),
  ].join('\u0000');
  return `sha256:${createHash('sha256').update(material).digest('hex')}`;
}

/**
 * A private enquiry and its two emails (receipt to the guest, notification
 * to the team) in ONE database transaction, idempotent per dedupe key
 * (atelier.record_private_enquiry). A retry returns the first enquiry and
 * queues nothing new.
 */
export async function recordPrivateEnquiry(input: PrivateEnquiryInput, now: Date = new Date()): Promise<{ id: string; created: boolean }> {
  const p: PrivateEnquiryRecordInput = {
    kind: input.kind,
    group_size: input.groupSize,
    preferred_date: input.preferredDate,
    name: input.name,
    email: input.email.toLowerCase(),
    phone: input.phone,
    company: input.company,
    message: input.message,
    locale: input.locale,
    dedupe_key: privateEnquiryDedupeKey(input, now),
  };
  const { data, error } = await atelierDb().rpc('record_private_enquiry', { p });
  if (error) raise(error);
  const row = (Array.isArray(data) ? data[0] : data) as PrivateEnquiryRecordResult | undefined;
  if (!row?.enquiry_id) throw new Error('atelier db: record_private_enquiry returned no row');
  return { id: row.enquiry_id, created: row.created === true };
}

/**
 * Tell the waitlist of a published, on-sale evening that seats are free:
 * `perSeat` people per free seat, oldest first, each once. The database
 * marks them and queues their emails in one statement (A-12); the rows
 * returned are the people notified by THIS call.
 */
export async function notifyWaitlistBatch(editionId: string, perSeat = 3): Promise<WaitlistBatchRow[]> {
  const { data, error } = await atelierDb().rpc('notify_waitlist_batch', { p_edition_id: editionId, p_per_seat: perSeat });
  if (error) raise(error);
  return (data ?? []) as WaitlistBatchRow[];
}

/* ── Edition costs (04 §4.8) — an accountable record ─────────────────── */

/** Every entry of an evening, voided ones included (they stay on the record). */
export async function listEditionCosts(editionId: string): Promise<EditionCostRow[]> {
  const { data, error } = await atelierDb()
    .from('edition_costs')
    .select('*')
    .eq('edition_id', editionId)
    .order('entered_at', { ascending: true })
    .limit(500);
  // The PostgREST error itself (with its code), so a missing table reads as "awaiting infrastructure".
  if (error) throw error;
  return (data ?? []) as EditionCostRow[];
}

export interface EditionCostFields {
  category: EditionCostCategory;
  kind: EditionCostKind;
  amountCents: number;
  /** Only when the operator entered it from a document; never defaulted. */
  vatRateBp: number | null;
  supplier: string | null;
  documentRef: string | null;
  note: string | null;
}

function costArgs(f: EditionCostFields) {
  if (!Number.isInteger(f.amountCents) || f.amountCents < 0) throw new AtelierError('invalid_input');
  return {
    p_category: f.category,
    p_kind: f.kind,
    p_amount_cents: f.amountCents,
    p_vat_rate_bp: f.vatRateBp,
    p_supplier: f.supplier,
    p_document_ref: f.documentRef,
    p_note: f.note,
  };
}

/** `atelier.add_edition_cost` — the entry and its audit row in one transaction. */
export async function addEditionCost(editionId: string, fields: EditionCostFields, operator: string): Promise<EditionCostRow> {
  const { data, error } = await atelierDb().rpc('add_edition_cost', { p_edition_id: editionId, ...costArgs(fields), p_operator: operator });
  if (error) throw error;
  return data as EditionCostRow;
}

/** `atelier.void_edition_cost` — when, by whom, why; the amount stays on the record. */
export async function voidEditionCost(costId: string, reason: string, operator: string): Promise<EditionCostRow> {
  const { data, error } = await atelierDb().rpc('void_edition_cost', { p_cost_id: costId, p_reason: reason, p_operator: operator });
  if (error) throw error;
  return data as EditionCostRow;
}

/** `atelier.correct_edition_cost` — voids the entry and adds its replacement (corrects_id). */
export async function correctEditionCost(costId: string, reason: string, fields: EditionCostFields, operator: string): Promise<EditionCostRow> {
  const { data, error } = await atelierDb().rpc('correct_edition_cost', { p_cost_id: costId, p_reason: reason, p_operator: operator, ...costArgs(fields) });
  if (error) throw error;
  return data as EditionCostRow;
}

/* ── Payment fees (M-01): Stripe's own figures ─────────────────────────── */

export async function recordPaymentFee(input: {
  paymentIntent: string;
  balanceTransaction: string;
  amountCents: number;
  feeCents: number;
  netCents: number;
  currency: string;
  source: 'webhook' | 'retry';
}): Promise<AtelierPaymentFeeResult> {
  const { data, error } = await atelierDb().rpc('record_payment_fee', {
    p_payment_intent: input.paymentIntent,
    p_balance_transaction: input.balanceTransaction,
    p_amount_cents: input.amountCents,
    p_fee_cents: input.feeCents,
    p_net_cents: input.netCents,
    p_currency: input.currency,
    p_source: input.source,
  });
  if (error) raise(error);
  return data as AtelierPaymentFeeResult;
}

export async function ordersAwaitingFee(limit = 5): Promise<AtelierOrderAwaitingFee[]> {
  const { data, error } = await atelierDb().rpc('orders_awaiting_fee', { p_limit: limit });
  if (error) raise(error);
  return (data ?? []) as AtelierOrderAwaitingFee[];
}

/** Stored fees for a set of orders (an evening's), newest last. */
export async function paymentFeesForOrders(orderIds: readonly string[]): Promise<AtelierPaymentFeeRow[]> {
  if (orderIds.length === 0) return [];
  const { data, error } = await atelierDb()
    .from('payment_fees')
    .select('id, order_id, payment_intent, balance_transaction_id, amount_cents, fee_cents, net_cents, currency, basis, source, recorded_at')
    .in('order_id', orderIds.slice(0, 500))
    .order('recorded_at', { ascending: true });
  if (error) throw error;
  return (data ?? []) as AtelierPaymentFeeRow[];
}

/* ── Ops events (the Atelier's own ledger, same shape as core) ────────── */

function opsEnvironment(): OpsEventRow['environment'] {
  try {
    return appEnvironment();
  } catch {
    return 'unknown';
  }
}

/**
 * Append one operational event to atelier.ops_events. References a ledger
 * row (ATL-…, an edition id), never personal data; the detail is cut to the
 * database's 500-character cap.
 */
export async function recordAtelierOpsEvent(e: {
  eventType: string;
  status: OpsEventRow['status'];
  subjectType: OpsEventRow['subject_type'];
  subjectRef?: string | null;
  origin: OpsEventRow['origin'];
  component: string;
  errorCode?: string | null;
  errorDetail?: string | null;
  providerRef?: string | null;
  actor?: string | null;
  correlationId?: string;
}): Promise<void> {
  const { error } = await atelierDb().from('ops_events').insert({
    event_type: e.eventType,
    division: 'atelier',
    environment: opsEnvironment(),
    occurred_at: new Date().toISOString(),
    correlation_id: e.correlationId ?? randomUUID(),
    subject_type: e.subjectType,
    subject_ref: e.subjectRef ?? null,
    origin: e.origin,
    component: e.component,
    status: e.status,
    error_code: e.errorCode ?? null,
    error_detail: e.errorDetail ? e.errorDetail.slice(0, 500) : null,
    provider_ref: e.providerRef ?? null,
    actor: e.actor ?? null,
  });
  if (error) raise(error);
}

export async function enqueueEmail(dedupeKey: string, kind: string, refs: { orderId?: string; refId?: string; note?: string }): Promise<void> {
  const { error } = await atelierDb()
    .from('email_outbox')
    .upsert(
      { dedupe_key: dedupeKey, kind, order_id: refs.orderId ?? null, ref_id: refs.refId ?? null, note: refs.note ?? null },
      { onConflict: 'dedupe_key', ignoreDuplicates: true },
    );
  if (error) raise(error);
}

export { AtelierError };
