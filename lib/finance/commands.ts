import 'server-only';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * FINANCE COMMANDS — every write, through the database's own functions.
 *
 * Nothing here writes a booking table. Nothing here talks to PayPal, Beds24
 * or a bank. The runners at the bottom (ingestion, reconciliation, import,
 * tax estimates, exports) compose the pure rules in `lib/finance/*` with
 * the command functions in the migration, which enforce the invariants.
 *
 * In fixture / preview mode nothing here runs: the actions refuse first.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { supabaseAdmin } from '@/lib/supabase/server';
import { classifyExpense } from '@/lib/finance/categorization';
import { proposeMatches, type MatchProposal } from '@/lib/finance/reconciliation';
import { capturePayment, expectedTurnoverCost, refundCashFact, refundEventCashFact, refundPosting, revenuePosting, type BookingFact, type RefundEventFact } from '@/lib/finance/ingestion-rules';
import { adapterSpec, stageCsv, type AdapterId, type StagedOtaSettlement, type StagedRow } from '@/lib/finance/import/adapters';
import { compareGross, matchReservation, SETTLEMENT_RULES_VERSION, type ReservationCandidate, type SettlementRow } from '@/lib/finance/settlements';
import { sha256Hex } from '@/lib/finance/documents';
import { buildDraft, canIssue, type InvoiceDraft, type StayForInvoice } from '@/lib/finance/invoices';
import { issuerIdentity, financeConfig } from '@/lib/finance/config';
import { computeVatPosition, vatBasis, VAT_RULES_VERSION } from '@/lib/finance/tax/vat';
import { companyTaxBasis, estimateCompanyTaxes, COMPANY_TAX_RULES_VERSION, type TaxAdjustment } from '@/lib/finance/tax/company';
import { calculatedDeadlines } from '@/lib/finance/tax/calendar';
import { vatPeriodKeysBetween } from '@/lib/finance/tax/calendar';
import { calendarPolicyFrom } from '@/lib/finance/config';
import { periodRange, yearRange, berlinToday, type IsoDate } from '@/lib/finance/periods';
import { isMissingRelation, supabaseFinanceSource } from '@/lib/finance/source-supabase';
import type { CounterpartyRow, TaxRateRowDb } from '@/lib/finance/rows';
import { fromNet, splitGross, vatFromNet } from '@/lib/finance/money';
import { buildVatReturn, computeStayTax, vatReturnBasis } from '@/lib/finance/tax/stay-tax';
import { otherVatFromLedger, stayTaxInputsFrom, stayTaxPolicyFrom } from '@/lib/finance/tax/stay-tax-inputs';
import { REVIEW_REQUIRED_CODE, requireTaxCode } from '@/lib/finance/tax-codes';
import { allocateInvoiceNumber } from '@/lib/invoicing/numbering';
import { FinanceCommandError, asFinanceError, errorMessage } from '@/lib/finance/errors';
import { isStagingTestBooking } from '@/lib/finance/ingestion-rules';

type Json = Record<string, unknown>;

async function rpc<T = Json>(fn: string, args: Json): Promise<T> {
  const { data, error } = await supabaseAdmin().rpc(fn, args);
  if (error) throw new FinanceCommandError(fn, error);
  return data as T;
}

async function observe(signal: string, detail?: string): Promise<void> {
  try {
    await supabaseAdmin().rpc('bolagio_observe_integration', { p_provider: 'finance', p_signal: signal, p_detail: detail ?? null });
  } catch {
    /* the heartbeat is best-effort */
  }
}

/* ── Command wrappers ─────────────────────────────────────────────────── */

export interface PostResult { ok: boolean; created: boolean; id: string }

export async function postTransaction(header: Json, lines: Json[], actor: string): Promise<PostResult> {
  return rpc<PostResult>('bolagio_finance_post_transaction', { p_header: header, p_lines: lines, p_actor: actor });
}

export async function reverseTransaction(id: string, reason: string, actor: string, bookedOn?: IsoDate): Promise<Json> {
  return rpc('bolagio_finance_reverse_transaction', { p_id: id, p_reason: reason, p_actor: actor, p_booked_on: bookedOn ?? null });
}

export async function reclassifyLine(lineId: string, patch: Json, reason: string, actor: string, asAccountant = false): Promise<Json> {
  return rpc('bolagio_finance_reclassify_line', { p_line_id: lineId, p_patch: patch, p_reason: reason, p_actor: actor, p_as_accountant: asAccountant });
}

export async function setTransactionState(id: string, patch: Json, actor: string, reason?: string): Promise<Json> {
  return rpc('bolagio_finance_set_transaction_state', { p_id: id, p_patch: patch, p_actor: actor, p_reason: reason ?? null });
}

export async function recordPayment(payment: Json, actor: string): Promise<PostResult> {
  return rpc<PostResult>('bolagio_finance_record_payment', { p_payment: payment, p_actor: actor });
}

export async function recordMatch(match: Json, actor: string): Promise<Json> {
  return rpc('bolagio_finance_record_match', { p_match: match, p_actor: actor });
}

export async function registerDocument(doc: Json, actor: string): Promise<Json> {
  return rpc('bolagio_finance_register_document', { p_doc: doc, p_actor: actor });
}

export async function linkDocument(documentId: string, targetType: string, targetId: string, actor: string): Promise<Json> {
  return rpc('bolagio_finance_link_document', { p_document_id: documentId, p_target_type: targetType, p_target_id: targetId, p_actor: actor });
}

export async function setPeriodStatus(periodKey: string, to: string, actor: string, asAccountant = false, note?: string): Promise<Json> {
  return rpc('bolagio_finance_set_period_status', { p_period_key: periodKey, p_to: to, p_actor: actor, p_as_accountant: asAccountant, p_note: note ?? null });
}

export async function recordTaxStage(input: { taxType: string; periodKey: string; startsOn: IsoDate; endsOn: IsoDate; stage: string; amountCents: number; basis: Json; rulesVersion: string; actor: string; asAccountant?: boolean; note?: string; filingDueOn?: IsoDate | null; paymentDueOn?: IsoDate | null }): Promise<Json> {
  return rpc('bolagio_finance_record_tax_stage', {
    p_tax_type: input.taxType, p_period_key: input.periodKey, p_starts_on: input.startsOn, p_ends_on: input.endsOn, p_stage: input.stage, p_amount_cents: input.amountCents,
    p_basis: input.basis, p_rules_version: input.rulesVersion, p_actor: input.actor, p_as_accountant: input.asAccountant ?? false, p_note: input.note ?? null,
    p_filing_due_on: input.filingDueOn ?? null, p_payment_due_on: input.paymentDueOn ?? null,
  });
}

export async function recordMinibarMovement(move: Json, actor: string): Promise<Json> {
  return rpc('bolagio_minibar_record_movement', { p_move: move, p_actor: actor });
}

/* Plain inserts for tables without a command function (reference and registry data). */

async function insert<T extends Json>(table: string, row: Json): Promise<T> {
  const { data, error } = await supabaseAdmin().from(table).insert(row).select().single();
  if (error) throw error;
  return data as T;
}

export const insertCounterparty = (row: Json) => insert('bolagio_finance_counterparties', row);
export const insertAccount = (row: Json) => insert('bolagio_finance_accounts', row);
export const insertProduct = (row: Json) => insert('bolagio_minibar_products', row);
export const insertReserve = (row: Json) => insert('bolagio_finance_reserves', row);
export const insertTaxAdjustment = (row: Json) => insert('bolagio_finance_tax_adjustments', row);
export const insertTaxPayment = (row: Json) => insert('bolagio_finance_tax_payments', row);
export const insertAsset = (row: Json) => insert('bolagio_finance_assets', row);
export const insertPolicy = (row: Json) => insert('bolagio_finance_policy', row);
export const insertTaxRate = (row: Json) => insert('bolagio_finance_tax_rates', row);
export const insertExport = (row: Json) => insert('bolagio_finance_exports', row);

export async function insertTaxNotice(notice: Json, dues: Json[]): Promise<Json> {
  const row = await insert<Json & { id: string }>('bolagio_finance_tax_notices', notice);
  if (dues.length > 0) {
    const { error } = await supabaseAdmin().from('bolagio_finance_tax_notice_dues').insert(dues.map((d) => ({ ...d, notice_id: row.id })));
    if (error) throw error;
  }
  return row;
}

export async function updateTaxNoticeStatus(id: string, status: string): Promise<void> {
  const { error } = await supabaseAdmin().from('bolagio_finance_tax_notices').update({ status }).eq('id', id);
  if (error) throw error;
}

export async function updateCounterparty(id: string, patch: Json): Promise<void> {
  const { error } = await supabaseAdmin().from('bolagio_finance_counterparties').update(patch).eq('id', id);
  if (error) throw error;
}

export async function updateAsset(id: string, patch: Json): Promise<void> {
  const { error } = await supabaseAdmin().from('bolagio_finance_assets').update(patch).eq('id', id);
  if (error) throw error;
}

export async function setMinibarChargeState(movementId: string, chargeState: string, actor: string, note: string): Promise<void> {
  // Movements are append-only: a charge-state change is a correction movement of zero effect plus a transaction state change.
  const { data, error } = await supabaseAdmin().from('bolagio_minibar_movements').select('id, transaction_id, product_id, unit_id, booking_intent_id, booking_reference, occurred_on').eq('id', movementId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('movement not found');
  if (data.transaction_id) {
    await setTransactionState(data.transaction_id, { payment_state: chargeState === 'paid' ? 'paid' : chargeState === 'unpaid' ? 'unpaid' : 'not_applicable', reconciliation_state: chargeState === 'paid' || chargeState === 'unpaid' ? 'unmatched' : 'not_applicable' }, actor, `minibar charge ${chargeState}: ${note}`);
  }
  await recordMinibarMovement({ product_id: data.product_id, movement: 'correction', quantity: 1, unit_id: data.unit_id, booking_intent_id: data.booking_intent_id, booking_reference: data.booking_reference, charge_state: chargeState, occurred_on: data.occurred_on, corrects_id: movementId, note: `charge state → ${chargeState}: ${note}` }, actor).catch(() => undefined);
}

/* ── Ingestion: booking facts → finance facts ─────────────────────────── */

interface IntentFactRow {
  id: string; reference: string; unit_id: string; source: string; status: string; payment_status: string; check_in: string; check_out: string; currency: string;
  quoted_total_cents: number | null; quote_components: unknown; paid_amount_cents: number | null; paid_currency: string | null; payment_capture_id: string | null; payment_provider: string | null;
  paid_at: string | null; confirmed_at: string | null; refund_state: string | null; refund_id: string | null; refunded_amount_cents: number | null; refund_completed_at: string | null; cancellation_completed_at: string | null;
  terms_evidence?: unknown;
}

export interface IngestionReport {
  scanned: number;
  revenuePosted: number;
  paymentsRecorded: number;
  refundsPosted: number;
  /** Refunds whose stay was never recognised as revenue: the cash is recorded, the reversal has nothing to reverse. */
  refundsWithoutRevenue: number;
  turnoverCosts: number;
  matches: number;
  errors: string[];
}

function toFact(r: IntentFactRow): BookingFact {
  const components = Array.isArray(r.quote_components) ? (r.quote_components as BookingFact['components']) : [];
  return {
    intentId: r.id, reference: r.reference, unitId: r.unit_id, source: r.source, status: r.status, paymentStatus: r.payment_status, checkIn: r.check_in, checkOut: r.check_out, currency: r.currency,
    quotedTotalCents: r.quoted_total_cents === null ? null : Number(r.quoted_total_cents), paidAmountCents: r.paid_amount_cents === null ? null : Number(r.paid_amount_cents), paidCurrency: r.paid_currency,
    paymentCaptureId: r.payment_capture_id, paymentProvider: r.payment_provider, paidAt: r.paid_at, confirmedAt: r.confirmed_at, refundState: r.refund_state, refundId: r.refund_id,
    refundedAmountCents: Number(r.refunded_amount_cents ?? 0), refundCompletedAt: r.refund_completed_at, cancellationCompletedAt: r.cancellation_completed_at,
    components: components.length > 0 ? components : r.quoted_total_cents ? [{ code: 'total', label: 'Accommodation', amountCents: Number(r.quoted_total_cents), taxCategory: 'accommodation', mandatory: true }] : [],
  };
}

const INTENT_FACT_COLUMNS = 'id, reference, unit_id, source, status, payment_status, check_in, check_out, currency, quoted_total_cents, quote_components, paid_amount_cents, paid_currency, payment_capture_id, payment_provider, paid_at, confirmed_at, refund_state, refund_id, refunded_amount_cents, refund_completed_at, cancellation_completed_at, terms_evidence';
const ELIGIBLE_INTENTS = 'status.in.(confirmed,paid,paid_unfinalized,finalizing,finalization_failed),refund_state.eq.completed';

function emptyReport(): IngestionReport {
  return { scanned: 0, revenuePosted: 0, paymentsRecorded: 0, refundsPosted: 0, refundsWithoutRevenue: 0, turnoverCosts: 0, matches: 0, errors: [] };
}

/**
 * The full scan: every eligible intent, paged by id so no intent is ever out
 * of reach (the previous single page of 500 newest never revisited an older
 * one). Idempotent: every source key posts once.
 *
 * Reads the booking core; writes only finance tables. The scheduled pass does
 * NOT call this — it drains the queue (`runFinanceIngestionPass`), which is
 * bounded per request. This is the backfill/diagnostic path, and the fallback
 * when migration 20260927 is not applied.
 */
export async function ingestBookingFacts(options: { since?: IsoDate; limit?: number; actor?: string; intentIds?: string[]; pageSize?: number } = {}): Promise<IngestionReport> {
  const actor = options.actor ?? 'system:ingestion';
  const report = emptyReport();
  const rows = options.intentIds ? await intentFactsById(options.intentIds) : await eligibleIntentFacts(options);
  await ingestIntentFacts(rows, actor, report);
  await finishIngestion(report, actor);
  return report;
}

async function intentFactsById(ids: string[]): Promise<IntentFactRow[]> {
  const out: IntentFactRow[] = [];
  const unique = Array.from(new Set(ids));
  for (let i = 0; i < unique.length; i += 100) {
    const { data, error } = await supabaseAdmin().from('bolagio_booking_intents').select(INTENT_FACT_COLUMNS).in('id', unique.slice(i, i + 100));
    if (error) throw asFinanceError('booking_intents.select', error);
    out.push(...((data ?? []) as unknown as IntentFactRow[]));
  }
  return out;
}

async function eligibleIntentFacts(options: { since?: IsoDate; limit?: number; pageSize?: number }): Promise<IntentFactRow[]> {
  const pageSize = Math.max(1, Math.min(options.pageSize ?? 500, 1000));
  const cap = options.limit ?? Number.POSITIVE_INFINITY;
  const out: IntentFactRow[] = [];
  let after: string | null = null;
  while (out.length < cap) {
    let q = supabaseAdmin().from('bolagio_booking_intents').select(INTENT_FACT_COLUMNS).or(ELIGIBLE_INTENTS).order('id').limit(Math.min(pageSize, cap - out.length));
    if (options.since) q = q.gte('updated_at', `${options.since}T00:00:00Z`);
    if (after) q = q.gt('id', after);
    const { data, error } = await q;
    if (error) throw asFinanceError('booking_intents.select', error);
    const page = (data ?? []) as unknown as IntentFactRow[];
    out.push(...page);
    if (page.length === 0 || page.length < pageSize) break;
    after = page[page.length - 1].id;
  }
  return out;
}

/**
 * Derive every finance fact of these intents. Returns the errors per intent
 * (empty array = fully derived), and adds to `report`.
 *
 * Four INDEPENDENT facts per intent. A revenue posting that the database
 * refuses — a locked period, an inactive tax code — must not take the
 * guest's money with it: the capture and the refund are cash facts that
 * happened whatever the P&L does, and each one is recorded, or reported,
 * alone.
 */
async function ingestIntentFacts(rows: IntentFactRow[], actor: string, report: IngestionReport): Promise<Map<string, string[]>> {
  const db = supabaseAdmin();
  const errors = new Map<string, string[]>();
  const accommodationCode = financeConfig().accommodationTaxCode ?? 'DE_ACCOMMODATION_REDUCED';
  const refundEvents = await refundEventsFor(rows.map((r) => r.id));

  for (const raw of rows) {
    report.scanned += 1;
    // A staging test: concluded under the labelled TEST terms (refused on
    // production) and so paid with PayPal SANDBOX money. It moved no money and
    // sold no stay — never revenue, a receipt or a refund in the books.
    if (isStagingTestBooking(raw.terms_evidence)) {
      errors.set(raw.id, []);
      continue;
    }
    const fact = toFact(raw);
    const failures: string[] = [];
    errors.set(fact.intentId, failures);
    const step = async (what: string, run: () => Promise<void>): Promise<void> => {
      try {
        await run();
      } catch (cause) {
        const message = `${fact.reference} (${what}): ${errorMessage(cause)}`;
        failures.push(message);
        report.errors.push(message);
      }
    };

    await step('revenue', async () => {
      const rev = revenuePosting(fact, accommodationCode);
      if (!rev) return;
      const r = await postTransaction(rev.header, rev.lines, actor);
      if (r.created) report.revenuePosted += 1;
    });

    await step('capture', async () => {
      const cap = capturePayment(fact);
      if (!cap) return;
      const r = await recordPayment(cap, actor);
      if (r.created) report.paymentsRecorded += 1;
    });

    if (fact.refundState === 'completed' && fact.refundId) {
      // The outgoing cash is recorded FIRST and unconditionally. It does not
      // depend on a revenue transaction existing: a stay cancelled and
      // refunded before the first ingestion pass never had one, and nesting
      // the refund payment under that lookup lost the money silently —
      // cash in recorded, cash out never, on every pass, for ever.
      await step('refund payment', async () => {
        const cash = refundCashFact(fact);
        if (!cash) return;
        const p = await recordPayment(cash, actor);
        if (p.created) report.paymentsRecorded += 1;
      });

      await step('refund posting', async () => {
        const { data: orig, error: oerr } = await db.from('bolagio_finance_transactions').select('id').eq('source_system', 'booking').eq('source_reference', `booking:${fact.intentId}`).maybeSingle();
        if (oerr) throw asFinanceError('finance_transactions.select', oerr);
        if (!orig) {
          // Nothing to reverse pro-rata. The cash fact above stands on its
          // own and surfaces as an unmatched outgoing payment, which is the
          // honest state: money left, and no stay was ever recognised.
          report.refundsWithoutRevenue += 1;
          return;
        }
        const { data: lines, error: lerr } = await db.from('bolagio_finance_transaction_lines').select('line_no, category, description, tax_code, rate_bp, gross_cents, unit_id').eq('transaction_id', orig.id).order('line_no');
        if (lerr) throw asFinanceError('finance_transaction_lines.select', lerr);
        const refund = refundPosting(fact, ((lines ?? []) as Array<{ line_no: number; category: string; description: string | null; tax_code: string; rate_bp: number; gross_cents: number; unit_id: string | null }>).map((l) => ({ ...l, gross_cents: Number(l.gross_cents), rate_bp: Number(l.rate_bp) })));
        if (!refund) return;
        const r = await postTransaction(refund.header, refund.lines, actor);
        if (r.created) report.refundsPosted += 1;
      });
    }

    // Refunds PayPal reported that the saga did not make (the dashboard), or
    // a second refund on one capture. The saga's own refund carries the same
    // key and collapses onto the row recorded above.
    for (const event of refundEvents.get(fact.intentId) ?? []) {
      await step('refund event', async () => {
        const cash = refundEventCashFact(event, fact);
        if (!cash) return;
        const p = await recordPayment(cash, actor);
        if (p.created) report.paymentsRecorded += 1;
      });
    }
  }
  return errors;
}

/** Verified refund/reversal events per intent. Empty when migration 20260927 is not applied. */
async function refundEventsFor(intentIds: string[]): Promise<Map<string, RefundEventFact[]>> {
  const out = new Map<string, RefundEventFact[]>();
  for (let i = 0; i < intentIds.length; i += 100) {
    const ids = intentIds.slice(i, i + 100);
    const read = (columns: string) => supabaseAdmin().from('bolagio_finance_refund_events').select(columns).in('intent_id', ids);
    let { data, error } = await read('intent_id, event_type, provider_reference, amount_cents, currency, occurred_at, provider, is_reversal, is_reinstatement');
    if (error && /is_reinstatement/.test(error.message ?? '')) {
      // Before migration 20261228.
      ({ data, error } = await read('intent_id, event_type, provider_reference, amount_cents, currency, occurred_at, provider, is_reversal'));
    }
    // Before migration 20261215 the view has no provider columns; every row is PayPal's then.
    if (error && /provider|is_reversal/.test(error.message ?? '') && /column|does not exist/i.test(error.message ?? '')) {
      ({ data, error } = await read('intent_id, event_type, provider_reference, amount_cents, currency, occurred_at'));
    }
    if (error && isMissingRelation(error)) return out;
    if (error) throw asFinanceError('finance_refund_events.select', error);
    for (const r of (data ?? []) as unknown as Array<RefundEventFact & { intent_id: string }>) {
      const list = out.get(r.intent_id) ?? [];
      list.push({ ...r, amount_cents: Number(r.amount_cents) });
      out.set(r.intent_id, list);
    }
  }
  return out;
}

/** The pass-wide tail: expected cleaning costs, reconciliation, the heartbeat. */
async function finishIngestion(report: IngestionReport, actor: string, detail?: string): Promise<void> {
  // Expected cleaning costs for turnovers: only when a cleaning policy exists (a counterparty with a default cleaning category and a configured expected cost).
  try {
    report.turnoverCosts = await syncTurnoverCosts();
  } catch (cause) {
    report.errors.push(`turnover costs: ${errorMessage(cause)}`);
  }
  try {
    report.matches = (await runReconciliation(actor)).recorded;
  } catch (cause) {
    report.errors.push(`reconciliation: ${errorMessage(cause)}`);
  }
  await observe(report.errors.length > 0 ? 'booking_ingestion.failure' : 'booking_ingestion.success', `${report.scanned} scanned, ${report.revenuePosted} revenue, ${report.paymentsRecorded} payments, ${report.refundsPosted} refunds, ${report.errors.length} errors${detail ? `; ${detail}` : ''}`);
}

/* ── The event-driven pass: the queue the booking core fills ──────────── */

export interface FinancePassReport extends IngestionReport {
  /** `queue`: migration 20260927 is applied. `scan`: it is not; the bounded full scan ran instead. */
  mode: 'queue' | 'scan';
  /** Intents the catch-up (or a backfill) queued in this pass. */
  enqueued: number;
  claimed: number;
  /** Queue rows settled as fully derived. */
  settled: number;
  /** Queue rows left failed, to be retried with backoff. */
  failed: number;
}

/**
 * How many queued intents one pass derives. Bounded: a pass runs inside one
 * Worker invocation, AFTER the payment inbox and the operations pass of the
 * same request. Measured against the real schema: an idle reconcile request
 * makes 14 outbound requests and each derived booking about 8 more (read,
 * revenue, capture, settle, match), so 2 keeps a pass near 30 of the Workers
 * Free plan's 50 with room for payment processing. On the Paid plan raise it
 * with `FINANCE_INGESTION_BATCH`.
 */
export function financeIngestionBatch(): number {
  const n = Number.parseInt(process.env.FINANCE_INGESTION_BATCH ?? '', 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 200) : 2;
}

/**
 * The scheduled (and manual) finance pass.
 *
 *   1. catch-up: queue every intent whose expected fact is missing and that
 *      has no queue row — history, and anything a trigger could not queue.
 *      With `backfill`, re-queue every gap whatever its queue state.
 *   2. claim a bounded batch from the queue the booking triggers fill
 *   3. derive those intents' facts (idempotent, per fact)
 *   4. settle each queue row: done, or failed with backoff and the error
 *   5. reconciliation and the heartbeat
 *
 * A booking or payment never waits for this, and never fails because of it:
 * the trigger queued the work in the booking's own transaction, and a pass
 * that fails leaves the rows queued for the next one.
 */
export async function runFinanceIngestionPass(options: { actor?: string; limit?: number; backfill?: boolean } = {}): Promise<FinancePassReport> {
  try {
    return await financePass(options);
  } catch (cause) {
    // A pass that could not run at all is the failure the health card must
    // show; the per-fact errors inside a pass are recorded by finishIngestion.
    await observe('booking_ingestion.failure', `pass failed: ${errorMessage(cause)}`.slice(0, 300));
    throw cause;
  }
}

async function financePass(options: { actor?: string; limit?: number; backfill?: boolean }): Promise<FinancePassReport> {
  const actor = options.actor ?? 'system:ingestion';
  const limit = Math.max(1, Math.min(options.limit ?? financeIngestionBatch(), 200));
  const db = supabaseAdmin();

  const enqueue = await db.rpc('bolagio_finance_enqueue_missing', { p_force: Boolean(options.backfill), p_limit: 5000 });
  if (enqueue.error) {
    if (!isMissingFunction(enqueue.error)) throw asFinanceError('bolagio_finance_enqueue_missing', enqueue.error);
    // Migration 20260927 not applied: the previous behaviour, bounded, and
    // said out loud — the health card shows the missing pipeline.
    const scan = await ingestBookingFacts({ actor, limit: 500 });
    await observe('pipeline.unavailable', 'finance ingestion queue missing (migration 20260927 not applied): bounded full scan ran instead');
    return { ...scan, mode: 'scan', enqueued: 0, claimed: 0, settled: 0, failed: 0 };
  }

  const report: FinancePassReport = { ...emptyReport(), mode: 'queue', enqueued: Number(enqueue.data ?? 0), claimed: 0, settled: 0, failed: 0 };
  const { data: claimedRows, error: claimError } = await db.rpc('bolagio_finance_claim_ingestion', { p_worker: actor.slice(0, 100), p_limit: limit });
  if (claimError) throw asFinanceError('bolagio_finance_claim_ingestion', claimError);
  const claimed = (claimedRows ?? []) as Array<{ intent_id: string; enqueued_at: string; attempts: number }>;
  report.claimed = claimed.length;

  if (claimed.length > 0) {
    let perIntent = new Map<string, string[]>();
    let batchError: string | null = null;
    try {
      perIntent = await ingestIntentFacts(await intentFactsById(claimed.map((c) => c.intent_id)), actor, report);
    } catch (cause) {
      // The batch could not even be read: every claimed row fails, and is retried.
      batchError = errorMessage(cause);
      report.errors.push(`batch: ${batchError}`);
    }
    for (const c of claimed) {
      // An intent that no longer exists has nothing to derive: settled ok.
      const errs = batchError ? [batchError] : perIntent.get(c.intent_id) ?? [];
      const { error } = await db.rpc('bolagio_finance_settle_ingestion', { p_intent_id: c.intent_id, p_enqueued_at: c.enqueued_at, p_ok: errs.length === 0, p_error: errs.length ? errs.join(' | ').slice(0, 500) : null });
      if (error) report.errors.push(`settle ${c.intent_id}: ${errorMessage(error)}`);
      else if (errs.length === 0) report.settled += 1;
      else report.failed += 1;
    }
  }

  await finishIngestion(report, actor, `queue: ${report.enqueued} queued, ${report.claimed} claimed, ${report.settled} done, ${report.failed} failed`);
  return report;
}

/** PostgREST "function not in the schema cache" or Postgres "undefined function". */
function isMissingFunction(error: { code?: string } | null | undefined): boolean {
  return error?.code === 'PGRST202' || error?.code === '42883';
}

/** Expected cleaning cost per turnover from `FINANCE_CLEANING_EXPECTED_NET_CENTS` (integer) — an expectation, never an expense. */
export async function syncTurnoverCosts(): Promise<number> {
  const expected = Number.parseInt(process.env.FINANCE_CLEANING_EXPECTED_NET_CENTS ?? '', 10);
  if (!Number.isFinite(expected) || expected <= 0) return 0;
  const db = supabaseAdmin();
  const { data: cps } = await db.from('bolagio_finance_counterparties').select('id').eq('default_category', 'cleaning').eq('active', true).limit(1);
  const supplierId = (cps?.[0] as { id: string } | undefined)?.id ?? null;
  const { data: turnovers, error } = await db.from('bolagio_turnovers').select('id, intent_id, unit_id, departure, status, bolagio_booking_intents(reference)').in('status', ['required', 'in_progress', 'done']).gte('departure', new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10)).limit(500);
  if (error) throw error;
  let created = 0;
  for (const t of (turnovers ?? []) as Array<{ id: string; intent_id: string; unit_id: string; departure: string; bolagio_booking_intents?: { reference: string } | { reference: string }[] | null }>) {
    const ref = Array.isArray(t.bolagio_booking_intents) ? t.bolagio_booking_intents[0]?.reference : t.bolagio_booking_intents?.reference;
    const row = expectedTurnoverCost({ id: t.id, intent_id: t.intent_id, unit_id: t.unit_id, departure: t.departure, reference: ref ?? null }, { expectedNetCents: expected, supplierId, taxCode: 'DE_STANDARD' });
    if (!row) continue;
    const { error: ierr, data } = await db.from('bolagio_finance_turnover_costs').upsert(row, { onConflict: 'turnover_id', ignoreDuplicates: true }).select('id');
    if (ierr) throw ierr;
    if (data && data.length > 0) created += 1;
  }
  return created;
}

/* ── Reconciliation runner ────────────────────────────────────────────── */

export interface ReconciliationRunReport { proposals: number; recorded: number; autoMatched: number; forReview: number }

export async function runReconciliation(actor = 'system:reconciliation'): Promise<ReconciliationRunReport> {
  const source = supabaseFinanceSource();
  const [transactions, payments] = await Promise.all([source.openTransactionsForMatching(1000), source.unmatchedPayments(1000)]);
  const proposals = proposeMatches({ transactions, payments });
  let recorded = 0, auto = 0, review = 0;
  for (const p of proposals) {
    const r = await recordMatch(proposalToMatch(p), actor);
    if ((r as { created?: boolean }).created) {
      recorded += 1;
      if (p.autoApply) auto += 1; else review += 1;
    }
  }
  await observe('reconciliation.success', `${proposals.length} proposals, ${auto} auto, ${review} for review`);
  return { proposals: proposals.length, recorded, autoMatched: auto, forReview: review };
}

export function proposalToMatch(p: MatchProposal): Json {
  return { transaction_id: p.transactionId, payment_id: p.paymentId, amount_cents: p.amountCents, state: p.autoApply ? p.state : 'needs_review', rule: p.rule, rule_version: p.ruleVersion, confidence: p.confidence, reason: p.reason };
}

/** A person confirms a proposed match: the needs_review row is superseded by a matched row. */
export async function confirmMatch(transactionId: string, paymentId: string, actor: string, amountCents: number): Promise<Json> {
  await supabaseAdmin().from('bolagio_finance_reconciliations').update({ state: 'rejected' }).eq('transaction_id', transactionId).eq('payment_id', paymentId).eq('state', 'needs_review').throwOnError().then(() => undefined, () => undefined);
  return recordMatch({ transaction_id: transactionId, payment_id: paymentId, amount_cents: amountCents, state: 'matched', rule: 'operator-confirmed', rule_version: 'manual', confidence: 'exact', reason: `Confirmed by ${actor}` }, actor);
}

/* ── Import runner ────────────────────────────────────────────────────── */

export type StageResult = { ok: true; batchId: string; rowCount: number; validRows: number; errorRows: number; duplicateRows: number; readiness: string } | { ok: false; reason: 'duplicate_file' | 'rejected' | 'failed'; detail: string };

export async function stageImport(adapterId: AdapterId, filename: string, text: string, actor: string): Promise<StageResult> {
  const bytes = new TextEncoder().encode(text);
  const sha = await sha256Hex(bytes);
  const db = supabaseAdmin();
  const spec = adapterSpec(adapterId);
  if (spec.readiness === 'retired') return { ok: false, reason: 'rejected', detail: `${spec.label} is retired and no longer accepts uploads.` };
  const { data: dup } = await db.from('bolagio_finance_import_batches').select('id, status').eq('sha256', sha).maybeSingle();
  if (dup) return { ok: false, reason: 'duplicate_file', detail: `This exact file was already uploaded (batch ${dup.id}, ${dup.status}).` };
  const staged = await stageCsv(adapterId, text);
  const { data: batch, error } = await db.from('bolagio_finance_import_batches').insert({
    source_type: spec.sourceType, adapter: spec.id, adapter_version: spec.version, filename: filename.slice(0, 255), sha256: sha, byte_size: bytes.byteLength,
    row_count: staged.rowCount, valid_rows: staged.validRows, error_rows: staged.errorRows, duplicate_rows: staged.duplicateRows,
    status: staged.rejected ? 'rejected' : staged.validRows > 0 ? 'validated' : 'failed', error: staged.rejected ?? (staged.validRows === 0 ? 'No valid rows.' : null), created_by: actor,
  }).select('id').single();
  if (error) throw error;
  if (staged.rows.length > 0) {
    const { error: rerr } = await db.from('bolagio_finance_import_rows').insert(staged.rows.map((r) => ({ batch_id: batch.id, row_no: r.rowNo, raw: r.raw, parsed: r.parsed, status: r.status, error: r.error })));
    if (rerr) throw rerr;
  }
  if (staged.rejected) return { ok: false, reason: 'rejected', detail: staged.rejected };
  return { ok: true, batchId: batch.id, rowCount: staged.rowCount, validRows: staged.validRows, errorRows: staged.errorRows, duplicateRows: staged.duplicateRows, readiness: staged.readiness };
}

export interface CommitResult {
  posted: number;
  skipped: number;
  errors: string[];
  /** Settlement lines already imported from an earlier file (same identity AND figures): nothing written. */
  alreadyImported: number;
  /** Settlement lines Booking.com has changed since an earlier import: kept beside the original, awaiting review. */
  amendments: number;
  /**
   * Valid rows this call did not reach because its request budget ran out.
   * They stay `valid`, the batch stays `validated`, and "Import valid rows"
   * again continues with them — every row is idempotent on its own key.
   */
  remaining: number;
}

/**
 * Outbound requests one import call may spend (Cloudflare Workers Free plan:
 * 50 per invocation, including the action's own session check and audit).
 * `FINANCE_IMPORT_SUBREQUEST_BUDGET`, default 40.
 */
export function financeImportBudget(): number {
  const n = Number.parseInt(process.env.FINANCE_IMPORT_SUBREQUEST_BUDGET ?? '', 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, 20), 5000) : 40;
}

/** Worst-case requests to post one staged row, by what it becomes. */
function rowCost(parsed: StagedRow): number {
  // Settlement line: record, re-read, legacy check, three postings, settlement update, row update.
  if (parsed.target === 'ota_settlement') return 8;
  // Payment: record + row update. Expense: post + row update. Legacy revenue: two postings + row update.
  if (parsed.target === 'payment' || parsed.target === 'expense') return 2;
  return 3;
}
/** Spent before the rows: the action's operator check and audit, batch + rows, counterparties, units, candidates. */
const IMPORT_FIXED_REQUESTS = 8;
/** Spent after the rows: batch status, heartbeat, the reconciliation run (two reads, a heartbeat, a match or two). */
const IMPORT_TAIL_REQUESTS = 7;

/** Post the valid rows of a validated batch. Each row is idempotent on its own key. */
export async function commitImport(batchId: string, actor: string): Promise<CommitResult> {
  const db = supabaseAdmin();
  const source = supabaseFinanceSource();
  const found = await source.importBatch(batchId);
  if (!found) throw new Error('batch not found');
  if (found.batch.status !== 'validated') throw new Error(`batch is ${found.batch.status}`);
  const [registry, units] = await Promise.all([source.counterparties(), source.units()]);
  const result: CommitResult = { posted: 0, skipped: 0, errors: [], alreadyImported: 0, amendments: 0, remaining: 0 };
  let budgetLeft = financeImportBudget() - IMPORT_FIXED_REQUESTS - IMPORT_TAIL_REQUESTS;
  let processed = 0;
  // One read of the local reservations for every settlement line in the
  // batch, by exact Booking.com reservation number.
  const settlementNumbers = found.rows.filter((r) => r.status === 'valid' && (r.parsed as { target?: string } | null)?.target === 'ota_settlement').map((r) => String((r.parsed as { bookingNumber: string }).bookingNumber));
  const candidates = settlementNumbers.length > 0 ? await reservationCandidates(settlementNumbers) : [];
  for (const row of found.rows) {
    if (row.status !== 'valid' || !row.parsed) { result.skipped += 1; continue; }
    const parsed = row.parsed as unknown as StagedRow;
    const cost = rowCost(parsed);
    // At least one row per call, whatever the budget: every call makes progress.
    if (cost > budgetLeft && processed > 0) { result.remaining += 1; continue; }
    budgetLeft -= cost;
    processed += 1;
    if (parsed.target === 'ota_settlement') {
      try {
        const rec = await recordSettlement(parsed, batchId, row.id, actor, candidates);
        if (rec.outcome === 'duplicate') {
          // Overlapping exports are normal: the same line, the same figures,
          // already a fact. Nothing is written; a line whose ledger posting
          // failed earlier is retried here.
          if (rec.ledger_state === 'pending' && rec.amendment_state === 'current') await postSettlementLedger(rec.id, actor, registry);
          await db.from('bolagio_finance_import_rows').update({ status: 'skipped', settlement_id: rec.id, error: 'Already imported from an earlier statement: same reservation, payout and figures. Nothing written.' }).eq('id', row.id);
          result.skipped += 1; result.alreadyImported += 1;
          continue;
        }
        if (rec.outcome === 'amendment') {
          await db.from('bolagio_finance_import_rows').update({ status: 'imported', settlement_id: rec.id, error: 'Amendment: Booking.com changed this line since an earlier import. Kept beside the original; nothing posted until a person accepts it.' }).eq('id', row.id);
          result.amendments += 1;
          continue;
        }
        const posted = await postSettlementLedger(rec.id, actor, registry);
        await db.from('bolagio_finance_import_rows').update({ status: 'imported', settlement_id: rec.id, transaction_id: posted.revenueTransactionId }).eq('id', row.id);
        result.posted += 1;
      } catch (cause) {
        const msg = errorMessage(cause);
        result.errors.push(`row ${row.row_no}: ${msg}`);
        await db.from('bolagio_finance_import_rows').update({ status: 'error', error: msg }).eq('id', row.id);
      }
      continue;
    }
    try {
      const ids = await postStagedRow(parsed, batchId, actor, registry, units);
      await db.from('bolagio_finance_import_rows').update({ status: 'imported', transaction_id: ids.transactionId ?? null, payment_id: ids.paymentId ?? null }).eq('id', row.id);
      result.posted += 1;
    } catch (cause) {
      const msg = errorMessage(cause);
      result.errors.push(`row ${row.row_no}: ${msg}`);
      await db.from('bolagio_finance_import_rows').update({ status: 'error', error: msg }).eq('id', row.id);
    }
  }
  // Rows left for the next call keep the batch `validated`, so the same
  // button continues it; the Inbox keeps it visible until it is done.
  const batchStatus = result.remaining > 0 ? 'validated' : result.errors.length > 0 && result.posted === 0 ? 'failed' : 'imported';
  await db.from('bolagio_finance_import_batches').update({ status: batchStatus, imported_at: batchStatus === 'validated' ? null : new Date().toISOString(), error: result.errors.length > 0 ? result.errors.slice(0, 5).join(' | ') : result.remaining > 0 ? `${result.remaining} valid row(s) not yet posted: import again to continue.` : null }).eq('id', batchId);
  await observe(`import.${found.batch.source_type}.${result.errors.length > 0 && result.posted === 0 ? 'failure' : 'success'}`, `${found.batch.filename}: ${result.posted} posted`);
  try { await runReconciliation(actor); } catch { /* reported by its own signal */ }
  return result;
}

async function postStagedRow(row: Exclude<StagedRow, StagedOtaSettlement>, batchId: string, actor: string, registry: CounterpartyRow[], units: Array<{ id: string; slug: string }>): Promise<{ transactionId?: string; paymentId?: string }> {
  if (row.target === 'payment') {
    const r = await recordPayment({ direction: row.direction, source: row.source, provider_reference: row.providerReference, amount_cents: row.amountCents, fee_cents: row.feeCents, currency: row.currency, occurred_at: row.occurredAt, value_date: row.valueDate, counterparty_label: row.counterpartyLabel, reference_text: row.referenceText, booking_reference: row.bookingReference, import_batch_id: batchId, kind: row.kind }, actor);
    return { paymentId: r.id };
  }
  if (row.target === 'expense') {
    const cls = classifyExpense({ counterpartyName: row.counterpartyName, counterpartyCountry: row.counterpartyCountry, counterpartyVatId: row.counterpartyVatId, netCents: row.netCents, vatCents: row.vatCents, categoryHint: row.categoryHint, sourceType: 'import' }, registry);
    const unitId = row.unitSlug ? units.find((u) => u.slug === row.unitSlug)?.id ?? null : null;
    const code = requireTaxCode(cls.taxCode);
    const amounts = code.treatment === 'reverse_charge' ? { net: row.grossCents, vat: 0, gross: row.grossCents } : code.treatment === 'review_required' ? { net: row.netCents, vat: row.vatCents, gross: row.grossCents } : { net: row.netCents, vat: row.vatCents, gross: row.grossCents };
    const r = await postTransaction({
      kind: 'expense', booked_on: row.bookedOn, invoice_date: row.invoiceDate, due_on: row.dueOn, currency: row.currency, counterparty_id: cls.counterpartyId, counterparty_label: row.counterpartyName, supplier_invoice_no: row.supplierInvoiceNo,
      description: row.description, unit_id: unitId, source_type: 'import', source_system: 'import', source_reference: row.sourceReference, import_batch_id: batchId, review_state: cls.classification, document_state: 'missing', payment_state: 'unpaid', reconciliation_state: 'unmatched',
    }, [{
      line_no: 1, category: cls.category, description: row.description, tax_code: cls.taxCode, rate_bp: code.treatment === 'review_required' ? 0 : code.rateBp, net_cents: amounts.net, vat_cents: code.treatment === 'review_required' ? amounts.vat : amounts.vat, gross_cents: amounts.gross,
      reverse_charge_vat_cents: code.reverseCharge ? fromNet(amounts.net, code.rateBp).vat : 0, input_vat_treatment: cls.inputVatTreatment, unit_id: unitId, allocation_method: unitId ? 'direct' : cls.allocationMethod, classification: cls.classification,
    }], actor);
    return { transactionId: r.id };
  }
  // revenue (Booking.com reservation)
  const unitId = row.unitHint ? units.find((u) => row.unitHint!.toLowerCase().includes(u.slug.replace(/-/g, ' ')) || row.unitHint!.toLowerCase().includes(u.slug))?.id ?? null : null;
  // A cancelled or no-show reservation that still carries a price is a
  // cancellation charge, not a night sold. Posting it at 7 % would assert a
  // VAT treatment nobody has decided — untaxed compensation and a taxable
  // supply are both arguable — so the amount is recorded and the tax
  // question is parked on the review-required code, which counts toward no
  // VAT figure until the adviser classifies it.
  const split = row.cancelled ? { net: row.grossCents, vat: 0, gross: row.grossCents } : splitGross(row.grossCents, 700);
  const taxCode = row.cancelled ? REVIEW_REQUIRED_CODE : 'DE_ACCOMMODATION_REDUCED';
  const rateBp = row.cancelled ? 0 : 700;
  const notes = [
    unitId ? null : 'Unit could not be derived from the statement; allocate manually.',
    row.cancelled ? `Statement status "${row.status}": a cancellation or no-show charge, not accommodation. Classify the VAT treatment before this counts anywhere.` : null,
  ].filter(Boolean);
  const r = await postTransaction({
    kind: 'revenue', booked_on: row.checkOut, service_from: row.checkIn, service_to: row.checkOut, currency: row.currency,
    description: row.cancelled ? `Booking.com cancellation charge ${row.bookingReference} · ${row.checkIn} – ${row.checkOut}` : `Booking.com stay ${row.bookingReference} · ${row.checkIn} – ${row.checkOut}`, channel: 'booking_com',
    booking_reference: row.bookingReference, unit_id: unitId, source_type: 'import', source_system: 'booking_com_reservations', source_reference: row.sourceReference, import_batch_id: batchId,
    review_state: unitId && !row.cancelled ? 'suggested' : 'needs_review', document_state: 'complete', payment_state: 'unpaid', reconciliation_state: 'unmatched', note: notes.length > 0 ? notes.join(' ') : null,
  }, [{ line_no: 1, category: row.cancelled ? 'other_guest_charges' : 'accommodation_revenue', description: row.cancelled ? 'Cancellation / no-show charge per statement' : 'Accommodation (whole price; ancillary split not available from the statement)', tax_code: taxCode, rate_bp: rateBp, net_cents: split.net, vat_cents: split.vat, gross_cents: split.gross, input_vat_treatment: 'not_applicable', unit_id: unitId, allocation_method: unitId ? 'direct' : 'unallocated', classification: row.cancelled ? 'needs_review' : 'suggested' }], actor);
  if (row.commissionCents && row.commissionCents > 0) {
    const bcom = registry.find((c) => c.name.toLowerCase().includes('booking.com'));
    await postTransaction({
      kind: 'commission', booked_on: row.checkOut, service_from: row.checkIn, service_to: row.checkOut, currency: row.currency, counterparty_id: bcom?.id ?? null, counterparty_label: 'Booking.com B.V.', description: `Booking.com commission · ${row.bookingReference}`, channel: 'booking_com',
      booking_reference: row.bookingReference, unit_id: unitId, source_type: 'import', source_system: 'booking_com_reservations', source_reference: `${row.sourceReference}:commission`, import_batch_id: batchId, review_state: 'suggested', document_state: 'missing', payment_state: 'unpaid', reconciliation_state: 'not_applicable',
    }, [{ line_no: 1, category: 'ota_commission', description: 'Commission per statement (invoice to follow)', tax_code: 'DE_REVERSE_CHARGE', rate_bp: 1900, net_cents: row.commissionCents, vat_cents: 0, gross_cents: row.commissionCents, reverse_charge_vat_cents: fromNet(row.commissionCents, 1900).vat, input_vat_treatment: 'reverse_charge', unit_id: unitId, allocation_method: unitId ? 'direct' : 'unallocated', classification: 'suggested' }], actor);
  }
  return { transactionId: r.id };
}

/* ── Booking.com finance statement: settlements ───────────────────────── */
//
// A statement line becomes, in this order and each idempotently:
//   1. a SETTLEMENT row (evidence: gross, commission, PSP fee, net, payout),
//      recorded atomically by `bolagio_finance_record_ota_settlement`, which
//      answers created / duplicate / amendment
//   2. for a created, current line: up to three LEDGER transactions —
//      revenue (statement gross), commission, payment-service fee — each
//      under its own source key, taxed by the stay-tax engine (7 % stay,
//      § 13b commission and fee); what it cannot decide stays parked
// and never a payment: the payout's cash is the bank's fact.

export const SETTLEMENT_SOURCE_SYSTEM = 'booking_com_statement';
const RESERVATION_MATCH_COLUMNS = 'id, unit_id, channel_reference, source, provider_status, status_class, check_in, check_out, currency, total_amount_cents';

/** Local reservations whose persisted Booking.com reference is one of these numbers. Exact equality; no guest field is read. */
export async function reservationCandidates(bookingNumbers: string[]): Promise<ReservationCandidate[]> {
  const unique = Array.from(new Set(bookingNumbers.map((b) => b.trim()).filter(Boolean)));
  const out: ReservationCandidate[] = [];
  for (let i = 0; i < unique.length; i += 200) {
    const { data, error } = await supabaseAdmin().from('bolagio_reservations').select(RESERVATION_MATCH_COLUMNS).in('channel_reference', unique.slice(i, i + 200));
    if (error) throw asFinanceError('reservations.select', error);
    for (const r of (data ?? []) as ReservationCandidate[]) out.push({ ...r, total_amount_cents: r.total_amount_cents === null ? null : Number(r.total_amount_cents) });
  }
  return out;
}

function matchFields(bookingNumber: string, grossCents: number, currency: string, candidates: readonly ReservationCandidate[]): Json {
  const match = matchReservation(bookingNumber, candidates);
  const gross = compareGross(grossCents, currency, match.reservation);
  return {
    reservation_id: match.reservation?.id ?? null, unit_id: match.reservation?.unit_id ?? null, match_state: match.state, match_candidates: match.candidates,
    local_gross_cents: gross.localGrossCents, local_currency: gross.localCurrency, gross_delta_cents: gross.deltaCents, gross_state: gross.state,
    match_rule_version: SETTLEMENT_RULES_VERSION,
  };
}

interface RecordOutcome { ok: boolean; outcome: 'created' | 'duplicate' | 'amendment'; id: string; ledger_state: string; amendment_state?: string; supersedes_id?: string | null }

export async function recordSettlement(line: StagedOtaSettlement, batchId: string, importRowId: string | null, actor: string, candidates: readonly ReservationCandidate[]): Promise<RecordOutcome> {
  return rpc<RecordOutcome>('bolagio_finance_record_ota_settlement', {
    p_row: {
      provider: line.provider, identity_key: line.identityKey, content_sha256: line.contentSha256, row_type: line.rowType, booking_number: line.bookingNumber,
      payout_id: line.payoutId, payout_date: line.payoutDate, check_in: line.checkIn, check_out: line.checkOut, currency: line.currency,
      gross_cents: line.grossCents, commission_cents: line.commissionCents, payment_service_fee_cents: line.paymentServiceFeeCents, net_cents: line.netCents,
      source_commission_cents: line.sourceCommissionCents, source_payment_service_fee_cents: line.sourcePaymentServiceFeeCents,
      reservation_status: line.reservationStatus, payment_status: line.paymentStatus, payments_service_provider: line.paymentsServiceProvider,
      import_batch_id: batchId, import_row_id: importRowId, ...matchFields(line.bookingNumber, line.grossCents, line.currency, candidates),
    },
    p_actor: actor,
  });
}

const SETTLEMENT_COLUMNS = 'id, provider, identity_key, content_sha256, row_type, booking_number, payout_id, payout_date, check_in, check_out, currency, gross_cents, commission_cents, payment_service_fee_cents, net_cents, source_commission_cents, source_payment_service_fee_cents, reservation_status, payment_status, payments_service_provider, reservation_id, unit_id, match_state, match_candidates, local_gross_cents, local_currency, gross_delta_cents, gross_state, matched_at, amendment_state, supersedes_id, ledger_state, revenue_transaction_id, commission_transaction_id, fee_transaction_id, import_batch_id, import_row_id, created_by, created_at';

async function settlementById(id: string): Promise<SettlementRow | null> {
  const { data, error } = await supabaseAdmin().from('bolagio_finance_ota_settlements').select(SETTLEMENT_COLUMNS).eq('id', id).maybeSingle();
  if (error) throw asFinanceError('ota_settlements.select', error);
  return data as unknown as SettlementRow | null;
}

/**
 * The ledger facts of one current settlement line. Idempotent: every
 * transaction's source key is the line's identity plus its content hash,
 * so a retry, a second batch or a race posts nothing twice, and an accepted
 * amendment (different content) posts under different keys after the
 * original's facts were reversed.
 *
 * VAT is decided by `computeStayTax` (lib/finance/tax/stay-tax.ts) — the
 * same function as the VAT return: a short stay at 7 % on the whole price,
 * commission and payment fee under reverse charge (the fee per the company
 * setting). Lines are `suggested`, never `reviewed`: a person confirms. A
 * cancellation charge (unless the company setting says taxable) and a
 * long-term letting stay on DE_REVIEW_REQUIRED for the adviser.
 */
export async function postSettlementLedger(settlementId: string, actor: string, registry?: CounterpartyRow[]): Promise<{ revenueTransactionId: string | null; state: string }> {
  const s = await settlementById(settlementId);
  if (!s) throw new Error('settlement not found');
  if (s.amendment_state !== 'current' || s.ledger_state !== 'pending') return { revenueTransactionId: s.revenue_transaction_id, state: s.ledger_state };
  const db = supabaseAdmin();
  // The retired reservation-statement adapter posted Booking.com revenue
  // under `bcom:<book number>`. If it ever did for this reservation, posting
  // again would double the revenue: record that and post nothing.
  const { data: legacy, error: lerr } = await db.from('bolagio_finance_transactions').select('id').eq('source_system', 'booking_com_reservations').eq('booking_reference', s.booking_number).eq('status', 'posted').limit(1);
  if (lerr) throw asFinanceError('finance_transactions.select', lerr);
  if ((legacy ?? []).length > 0) {
    await db.from('bolagio_finance_ota_settlements').update({ ledger_state: 'legacy_posted' }).eq('id', s.id).throwOnError();
    return { revenueTransactionId: null, state: 'legacy_posted' };
  }
  const finance = supabaseFinanceSource();
  const [reg, policyRows] = await Promise.all([registry ? Promise.resolve(registry) : finance.counterparties(), finance.policy()]);
  const bcom = reg.find((c) => c.name.toLowerCase().includes('booking.com'));
  const key = `${s.identity_key}#${s.content_sha256.slice(0, 16)}`;
  const unitId = s.unit_id;
  const stay = `${s.booking_number} · ${s.check_in} – ${s.check_out}`;
  const unitNote = unitId ? null : 'No local reservation matched this Booking.com number when it was imported; the unit is unallocated.';

  // The SAME engine that builds the VAT return decides the tax of every
  // line, so the books and the return cannot disagree. What it cannot
  // decide (a cancellation charge, a long-term letting) stays parked.
  const { policy } = stayTaxPolicyFrom(policyRows, berlinToday());
  const tax = computeStayTax(
    {
      reservationId: s.reservation_id ?? s.id, reference: s.booking_number, unitName: 'the apartment', source: 'booking_com',
      statusClass: s.reservation_status === 'ok' ? 'active' : 'cancelled', checkIn: s.check_in, checkOut: s.check_out,
      nights: Math.round((Date.parse(`${s.check_out}T00:00:00Z`) - Date.parse(`${s.check_in}T00:00:00Z`)) / 86_400_000), currency: s.currency,
      beds24GrossCents: null, beds24CommissionCents: null,
      settlement: { payoutId: s.payout_id, payoutDate: s.payout_date, grossCents: s.gross_cents, commissionCents: s.commission_cents, paymentFeeCents: s.payment_service_fee_cents, netCents: s.net_cents, reservationStatus: s.reservation_status },
    },
    berlinToday(),
    policy
  );
  const classified = tax.kind === 'short_stay' || (tax.kind === 'cancellation_charge' && policy.cancellationCharge === 'taxable');
  const deductible = classified && policy.smallBusinessScheme !== true;
  const why = `Classified by ${tax.rulesVersion}; the calculation is on the reservation page.`;
  const parked = tax.kind === 'long_stay'
    ? 'A stay longer than six months is exempt long-term letting (§ 4 Nr. 12 UStG); parked for the adviser to post.'
    : tax.kind === 'cancellation_charge' ? 'A cancellation charge: taxable consideration or untaxed compensation is the adviser\'s decision.'
      : 'Tax treatment not determined.';
  const base = {
    service_from: s.check_in, service_to: s.check_out, currency: s.currency, channel: 'booking_com', booking_reference: s.booking_number, unit_id: unitId,
    source_type: 'import', source_system: SETTLEMENT_SOURCE_SYSTEM, import_batch_id: s.import_batch_id,
    // Settled by Booking.com: commission and fee are deducted, the net is paid
    // out in payout `payout_id`. Cash is reconciled per payout group against
    // the bank, never per stay, so none of these is an open item on its own.
    payment_state: 'not_applicable', reconciliation_state: 'not_applicable',
  };
  const lineBase = { line_no: 1, unit_id: unitId, allocation_method: unitId ? 'direct' : 'unallocated' };
  const parkedLine = (category: string, description: string, cents: number, cost: boolean) => ({
    ...lineBase, category, description, tax_code: REVIEW_REQUIRED_CODE, rate_bp: 0, net_cents: cents, vat_cents: 0, gross_cents: cents, reverse_charge_vat_cents: 0,
    input_vat_treatment: cost ? 'review_required' : 'not_applicable', classification: 'needs_review',
  });
  const reverseChargeLine = (category: string, description: string, cents: number) => ({
    ...lineBase, category, description, tax_code: 'DE_REVERSE_CHARGE', rate_bp: 1900, net_cents: cents, vat_cents: 0, gross_cents: cents, reverse_charge_vat_cents: vatFromNet(cents, 1900),
    input_vat_treatment: deductible ? 'reverse_charge' : 'not_deductible', classification: 'suggested',
  });

  let revenueId: string | null = null;
  let commissionId: string | null = null;
  let feeId: string | null = null;
  if (s.gross_cents !== 0) {
    const cancelled = tax.kind === 'cancellation_charge';
    const line = classified && tax.revenue
      ? { ...lineBase, category: cancelled ? 'other_guest_charges' : 'accommodation_revenue', description: cancelled ? 'Cancellation charge per Booking.com statement, taxable at the stay\'s rate (company setting)' : 'Stay per Booking.com statement — whole price, 7 % (§ 12 Abs. 2 Nr. 11 UStG)', tax_code: 'DE_ACCOMMODATION_REDUCED', rate_bp: 700, net_cents: tax.revenue.netCents, vat_cents: tax.revenue.vatCents, gross_cents: tax.revenue.grossCents, reverse_charge_vat_cents: 0, input_vat_treatment: 'not_applicable', classification: 'suggested' }
      : parkedLine(cancelled ? 'other_guest_charges' : 'accommodation_revenue', cancelled ? 'Cancellation / no-show charge per Booking.com statement' : 'Stay per Booking.com statement (whole amount)', s.gross_cents, false);
    const r = await postTransaction({
      ...base, kind: 'revenue', booked_on: s.check_out, document_state: 'complete', source_reference: key, review_state: classified ? 'suggested' : 'needs_review',
      description: `${cancelled ? 'Booking.com cancellation charge' : 'Booking.com stay'} ${stay} (statement gross)`,
      note: [`Booking.com statement, payout ${s.payout_id} on ${s.payout_date}.`, classified ? why : parked, unitNote].filter(Boolean).join(' '),
    }, [line], actor);
    revenueId = r.id;
  }
  if (s.commission_cents !== 0) {
    const r = await postTransaction({
      ...base, kind: 'commission', booked_on: s.check_out, counterparty_id: bcom?.id ?? null, counterparty_label: 'Booking.com B.V.', document_state: 'missing', source_reference: `${key}:commission`, review_state: 'suggested',
      description: `Booking.com commission · ${stay}`,
      note: `Deducted in payout ${s.payout_id}. Reverse charge (§ 13b Abs. 1, 5 UStG): 19 % owed${deductible ? ' and deducted (§ 15 Abs. 1 Nr. 4)' : '; not deductible against an exempt or undecided sale'}. The commission invoice from Booking.com is the document. ${why}`,
    }, [reverseChargeLine('ota_commission', 'Commission per Booking.com statement (reverse charge)', s.commission_cents)], actor);
    commissionId = r.id;
  }
  if (s.payment_service_fee_cents !== 0) {
    const exempt = policy.paymentFee === 'exempt';
    const r = await postTransaction({
      ...base, kind: 'fee', booked_on: s.check_out, counterparty_id: bcom?.id ?? null, counterparty_label: 'Booking.com B.V.', document_state: 'missing', source_reference: `${key}:payment_service_fee`, review_state: 'suggested',
      description: `Booking.com payment service fee · ${stay}`,
      note: `Deducted in payout ${s.payout_id}. ${exempt ? 'Treated as an exempt payment service (§ 4 Nr. 8 UStG, company setting).' : 'Treated like the commission: reverse charge (company setting; the adviser confirms).'} ${why}`,
    }, [exempt
      ? { ...lineBase, category: 'payment_fees', description: 'Payments Service Fee per Booking.com statement (exempt)', tax_code: 'DE_EXEMPT', rate_bp: 0, net_cents: s.payment_service_fee_cents, vat_cents: 0, gross_cents: s.payment_service_fee_cents, reverse_charge_vat_cents: 0, input_vat_treatment: 'not_deductible', classification: 'suggested' }
      : reverseChargeLine('payment_fees', 'Payments Service Fee per Booking.com statement (reverse charge)', s.payment_service_fee_cents)], actor);
    feeId = r.id;
  }
  const state = revenueId || commissionId || feeId ? 'posted' : 'not_posted';
  await db.from('bolagio_finance_ota_settlements').update({ ledger_state: state, revenue_transaction_id: revenueId, commission_transaction_id: commissionId, fee_transaction_id: feeId }).eq('id', s.id).throwOnError();
  return { revenueTransactionId: revenueId, state };
}

export interface SettlementRematchReport { scanned: number; changed: number; matched: number; unmatched: number; ambiguous: number; ledgerPosted: number; errors: string[] }

/**
 * Re-run the match for every current line — after a reservation backfill, a
 * Beds24 correction, or a fixed channel reference. Only the match columns
 * change; the statement's figures and the reservation are never written.
 * Also posts any current line whose ledger posting is still pending.
 */
export async function rematchSettlements(actor: string): Promise<SettlementRematchReport> {
  const db = supabaseAdmin();
  const { data, error } = await db.from('bolagio_finance_ota_settlements').select(SETTLEMENT_COLUMNS).eq('amendment_state', 'current').limit(10_000);
  if (error) throw asFinanceError('ota_settlements.select', error);
  const rows = (data ?? []) as unknown as SettlementRow[];
  const candidates = await reservationCandidates(rows.map((r) => r.booking_number));
  const report: SettlementRematchReport = { scanned: rows.length, changed: 0, matched: 0, unmatched: 0, ambiguous: 0, ledgerPosted: 0, errors: [] };
  for (const r of rows) {
    const f = matchFields(r.booking_number, Number(r.gross_cents), r.currency, candidates);
    report[f.match_state as 'matched' | 'unmatched' | 'ambiguous'] += 1;
    const changed = f.reservation_id !== r.reservation_id || f.match_state !== r.match_state || f.match_candidates !== r.match_candidates
      || f.local_gross_cents !== (r.local_gross_cents === null ? null : Number(r.local_gross_cents)) || f.gross_state !== r.gross_state || f.local_currency !== r.local_currency;
    if (changed) {
      const { error: uerr } = await db.from('bolagio_finance_ota_settlements').update({ ...f, matched_at: new Date().toISOString() }).eq('id', r.id);
      if (uerr) report.errors.push(`${r.booking_number}: ${errorMessage(uerr)}`); else report.changed += 1;
    }
    if (r.ledger_state === 'pending') {
      try { if ((await postSettlementLedger(r.id, actor)).state === 'posted') report.ledgerPosted += 1; } catch (cause) { report.errors.push(`${r.booking_number}: ${errorMessage(cause)}`); }
    }
  }
  await observe(report.errors.length > 0 ? 'ota_settlement.rematch.failure' : 'ota_settlement.rematch.success', `${report.scanned} lines, ${report.changed} changed, ${report.unmatched} unmatched, ${report.ambiguous} ambiguous`);
  return report;
}

/**
 * Accept a Booking.com amendment: the original's ledger facts are reversed
 * (dated today, or the original's date if later), the original becomes
 * superseded, the amendment current — all in one database transaction —
 * and the amendment's own facts are then posted under their own keys.
 */
export async function acceptSettlementAmendment(settlementId: string, reason: string, actor: string): Promise<{ ok: boolean; code?: string; detail?: string; revenueTransactionId?: string | null }> {
  const r = await rpc<{ ok: boolean; code?: string; detail?: string }>('bolagio_finance_accept_ota_amendment', { p_id: settlementId, p_reason: reason, p_actor: actor });
  if (!r.ok) return r;
  const posted = await postSettlementLedger(settlementId, actor);
  return { ok: true, revenueTransactionId: posted.revenueTransactionId };
}

/* ── Manual expense posting (the expense form) ────────────────────────── */

export interface ManualExpenseInput {
  bookedOn: IsoDate; invoiceDate: IsoDate | null; dueOn: IsoDate | null; counterpartyName: string; counterpartyId: string | null; counterpartyCountry: string | null; counterpartyVatId: string | null;
  supplierInvoiceNo: string | null; description: string; note: string | null;
  lines: Array<{ category: string; description: string; taxCode: string; netCents: number; vatCents: number; unitId: string | null; allocationMethod: string; inputVatTreatment: string; assetState: 'none' | 'candidate' }>;
  documentId: string | null;
}

export async function postManualExpense(input: ManualExpenseInput, actor: string, registry: CounterpartyRow[]): Promise<PostResult> {
  const key = `manual:${await sha256Hex(new TextEncoder().encode(`${input.counterpartyName}|${input.supplierInvoiceNo ?? ''}|${input.bookedOn}|${input.lines.map((l) => `${l.netCents}:${l.vatCents}`).join(',')}`))}`;
  const cls = classifyExpense({ counterpartyName: input.counterpartyName, counterpartyId: input.counterpartyId, counterpartyCountry: input.counterpartyCountry, counterpartyVatId: input.counterpartyVatId }, registry);
  const lines = input.lines.map((l, i) => {
    const code = requireTaxCode(l.taxCode);
    return {
      line_no: i + 1, category: l.category, description: l.description, tax_code: l.taxCode, rate_bp: code.rateBp, net_cents: l.netCents, vat_cents: code.treatment === 'standard' || code.treatment === 'reduced' ? l.vatCents : 0, gross_cents: l.netCents + (code.treatment === 'standard' || code.treatment === 'reduced' ? l.vatCents : 0),
      reverse_charge_vat_cents: code.reverseCharge ? fromNet(l.netCents, code.rateBp).vat : 0, input_vat_treatment: code.reverseCharge ? 'reverse_charge' : l.inputVatTreatment, unit_id: l.unitId, allocation_method: l.unitId ? (l.allocationMethod === 'unallocated' ? 'direct' : l.allocationMethod) : 'unallocated',
      asset_state: l.assetState, classification: code.reviewRequired ? 'needs_review' : 'reviewed',
    };
  });
  const r = await postTransaction({
    kind: 'expense', booked_on: input.bookedOn, invoice_date: input.invoiceDate, due_on: input.dueOn, currency: 'EUR', counterparty_id: input.counterpartyId ?? cls.counterpartyId, counterparty_label: input.counterpartyName, supplier_invoice_no: input.supplierInvoiceNo,
    description: input.description, note: input.note, source_type: 'manual', source_system: 'manual', source_reference: key, review_state: lines.some((l) => l.classification === 'needs_review') ? 'needs_review' : 'reviewed', document_state: input.documentId ? 'complete' : 'missing', payment_state: 'unpaid', reconciliation_state: 'unmatched',
  }, lines, actor);
  if (r.created && input.documentId) await linkDocument(input.documentId, 'transaction', r.id, actor);
  return r;
}

/* ── Invoices ─────────────────────────────────────────────────────────── */

export async function createInvoiceDraft(stay: StayForInvoice, actor: string): Promise<{ id: string; draft: InvoiceDraft }> {
  const db = supabaseAdmin();
  const config = financeConfig();
  const { data: sales } = await db.from('bolagio_minibar_movements').select('quantity, unit_price_cents, product_id, bolagio_minibar_products(name, tax_code)').eq('booking_intent_id', stay.intentId).eq('movement', 'sale').in('charge_state', ['unpaid', 'paid']);
  const minibar = ((sales ?? []) as Array<{ quantity: number; unit_price_cents: number | null; bolagio_minibar_products?: { name: string; tax_code: string } | { name: string; tax_code: string }[] | null }>).map((s) => {
    const p = Array.isArray(s.bolagio_minibar_products) ? s.bolagio_minibar_products[0] : s.bolagio_minibar_products;
    return { description: p?.name ?? 'Minibar', quantity: -Number(s.quantity), unitPriceCents: Number(s.unit_price_cents ?? 0), taxCode: p?.tax_code ?? 'DE_REVIEW_REQUIRED' };
  }).filter((m) => m.quantity > 0 && m.unitPriceCents > 0);
  const draft = buildDraft(stay, minibar, config);
  const { data: tx } = await db.from('bolagio_finance_transactions').select('id').eq('source_system', 'booking').eq('source_reference', `booking:${stay.intentId}`).maybeSingle();
  const txId: string | null = (tx as { id: string } | null)?.id ?? null;
  const { data: row, error } = await db.from('bolagio_finance_invoices').insert({
    kind: 'invoice', status: 'draft', recipient_name: draft.recipient.name, recipient_address: draft.recipient.address, recipient_company: draft.recipient.company, recipient_vat_id: draft.recipient.vatId, recipient_country: draft.recipient.country,
    booking_intent_id: draft.bookingIntentId, booking_reference: draft.bookingReference, unit_id: draft.unitId, service_from: draft.serviceFrom, service_to: draft.serviceTo, currency: draft.currency,
    net_cents: draft.netCents, vat_cents: draft.vatCents, gross_cents: draft.grossCents, payment_state: 'unpaid', transaction_id: txId, created_by: actor,
  }).select('id').single();
  if (error) throw error;
  const { error: lerr } = await db.from('bolagio_finance_invoice_lines').insert(draft.lines.map((l) => ({ invoice_id: row.id, line_no: l.lineNo, description: l.description, quantity: l.quantity, category: l.category, tax_code: l.taxCode, rate_bp: l.rateBp, net_cents: l.netCents, vat_cents: l.vatCents, gross_cents: l.grossCents })));
  if (lerr) throw lerr;
  return { id: row.id, draft };
}

export type IssueResult = { ok: true; number: string } | { ok: false; reason: 'not_found' | 'not_draft' | 'blocked'; blockers?: string[] };

/** Issue a draft: fail closed on any § 14 gap; draw the number gaplessly; freeze; register the document record. Nothing is sent. */
export async function issueInvoice(invoiceId: string, actor: string): Promise<IssueResult> {
  const source = supabaseFinanceSource();
  const found = await source.invoice(invoiceId);
  if (!found) return { ok: false, reason: 'not_found' };
  if (found.invoice.status !== 'draft') return { ok: false, reason: 'not_draft' };
  const config = financeConfig(await source.policy());
  const db = supabaseAdmin();
  const { data: full } = await db.from('bolagio_finance_invoices').select('recipient_address, recipient_vat_id').eq('id', invoiceId).single();
  const draft: InvoiceDraft = {
    kind: found.invoice.kind as 'invoice' | 'credit_note', recipient: { name: found.invoice.recipient_name, address: (full?.recipient_address as string | null) ?? null, company: found.invoice.recipient_company, vatId: (full?.recipient_vat_id as string | null) ?? null, country: found.invoice.recipient_country },
    bookingIntentId: found.invoice.booking_intent_id, bookingReference: found.invoice.booking_reference, unitId: found.invoice.unit_id, serviceFrom: found.invoice.service_from, serviceTo: found.invoice.service_to, currency: found.invoice.currency,
    lines: found.lines.map((l) => ({ lineNo: l.line_no, description: l.description, quantity: l.quantity, category: l.category, taxCode: l.tax_code, rateBp: l.rate_bp, netCents: l.net_cents, vatCents: l.vat_cents, grossCents: l.gross_cents })),
    netCents: found.invoice.net_cents, vatCents: found.invoice.vat_cents, grossCents: found.invoice.gross_cents,
  };
  const gate = canIssue(draft, config);
  if (!gate.ready) return { ok: false, reason: 'blocked', blockers: gate.blockers.map((b) => `${b.label} (${b.legal})${b.detail ? ` — ${b.detail}` : ''}`) };
  const issuer = issuerIdentity();
  const series = issuer.series!;
  const allocated = await allocateInvoiceNumber(series);
  const n = allocated.counter;
  const number = allocated.number;
  const today = berlinToday();
  const masked = config.issuerTaxIdMasked;
  const { error } = await db.from('bolagio_finance_invoices').update({
    status: 'issued', series, number: n, issued_on: today, issued_at: new Date().toISOString(), issued_by: actor, issuer_name: issuer.legalName, issuer_address: issuer.address, issuer_tax_id_kind: config.issuerTaxIdKind, issuer_tax_id_masked: masked,
  }).eq('id', invoiceId).eq('status', 'draft');
  if (error) throw error;
  // The registry keeps a record of the issued document (its canonical content hash); the rendered PDF is generated on demand from the frozen row.
  const canonical = JSON.stringify({ number, issued_on: today, ...draft });
  const sha = await sha256Hex(new TextEncoder().encode(canonical));
  const reg = await registerDocument({ document_type: draft.kind === 'credit_note' ? 'credit_note' : 'guest_invoice', original_filename: `${number}.json`, mime_type: 'application/json', byte_size: canonical.length, sha256: sha, source: 'generated', structured_format: 'none', document_date: today, note: 'Canonical content of the issued invoice; the PDF view is rendered from the frozen row.' }, actor);
  const docId = (reg as { id?: string }).id;
  if (docId) {
    await db.from('bolagio_finance_invoices').update({ document_id: docId }).eq('id', invoiceId);
    await linkDocument(docId, 'invoice', invoiceId, actor);
    if (found.invoice.transaction_id) {
      await linkDocument(docId, 'transaction', found.invoice.transaction_id, actor);
    }
  }
  return { ok: true, number };
}

/* ── Tax estimates runner ─────────────────────────────────────────────── */

export interface TaxEstimateRunReport { vatPeriods: string[]; companyYear: number; recorded: number }

export async function recordSystemTaxEstimates(actor = 'system:tax-estimates', today: IsoDate = berlinToday()): Promise<TaxEstimateRunReport> {
  const source = supabaseFinanceSource();
  const [policy, rates, adjustments, taxPayments] = await Promise.all([source.policy(), source.taxRates(), source.taxAdjustments(), source.taxPayments()]);
  const calendar = calendarPolicyFrom(policy, today);
  const year = Number(today.slice(0, 4));
  const yr = yearRange(year);
  let recorded = 0;
  const keys = vatPeriodKeysBetween(yr.from, today, calendar);
  for (const key of keys) {
    const range = periodRange(key);
    // The estimate IS the VAT return: stays that ended in the period (the
    // stay-tax engine) plus what the books add — the same figure the VAT
    // page shows, so a recorded stage never disagrees with the screen.
    const [rows, reservations, settlements, units] = await Promise.all([
      source.vatMonthly(range.from, range.to),
      source.stayTaxReservations(range.from, range.to),
      source.otaSettlements({ from: range.from, to: range.to, basis: 'checkout' }),
      source.units(),
    ]);
    const adj = adjustments.filter((a) => a.tax_type === 'vat' && a.superseded_by === null && a.fiscal_year === year).reduce((s, a) => s + a.amount_cents, 0);
    const { policy: stayPolicy } = stayTaxPolicyFrom(policy, today);
    const stays = stayTaxInputsFrom(reservations, settlements, units).inputs.map((i) => computeStayTax(i, today, stayPolicy));
    const vatReturn = buildVatReturn(key, stays, otherVatFromLedger(rows));
    const deadline = calculatedDeadlines(Number(key.slice(0, 4)), calendar).find((d) => d.kind === 'vat_advance_return' && d.periodKey === key);
    await recordTaxStage({ taxType: 'vat', periodKey: key, startsOn: range.from, endsOn: new Date(Date.parse(`${range.to}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10), stage: 'system_estimate', amountCents: vatReturn.exactPayableCents + adj, basis: vatReturnBasis(vatReturn, adj), rulesVersion: vatReturn.rulesVersion, actor, filingDueOn: deadline?.dueOn ?? null, paymentDueOn: deadline?.dueOn ?? null });
    recorded += 1;
  }
  const pl = await source.plMonthly(yr.from, yr.to);
  const { buildPl } = await import('@/lib/finance/reports/pl');
  const report = buildPl(pl, yr.from, yr.to, null);
  const dbRates: import('@/lib/finance/tax/rates').TaxRateRow[] = rates.map((r: TaxRateRowDb) => ({ taxType: r.tax_type as import('@/lib/finance/tax/rates').CompanyTaxRateType, jurisdiction: r.jurisdiction, rateBp: r.rate_bp, effectiveFrom: r.effective_from, effectiveTo: r.effective_to, legalReference: r.legal_reference ?? '', sourceUrl: r.source_url, reviewRequired: r.review_required, note: r.note }));
  const adj: TaxAdjustment[] = adjustments.filter((a) => a.superseded_by === null && a.tax_type !== 'vat').map((a) => ({ taxType: a.tax_type as 'kst' | 'gewst', fiscalYear: a.fiscal_year, kind: a.kind as TaxAdjustment['kind'], amountCents: a.amount_cents, reason: a.reason }));
  const paid = (type: string) => taxPayments.filter((p) => p.tax_type === type && p.period_key === String(year) && p.kind === 'advance').reduce((s, p) => s + p.amount_cents, 0);
  const estimate = estimateCompanyTaxes({ fiscalYear: year, resultBeforeTaxCents: report.resultBeforeTaxCents, adjustments: adj, rateRows: dbRates, managementTaxesExcluded: true, advancePaymentsCents: { kst: paid('kst'), soli: paid('soli'), gewst: paid('gewst') } });
  for (const which of ['kst', 'soli', 'gewst'] as const) {
    await recordTaxStage({ taxType: which, periodKey: String(year), startsOn: yr.from, endsOn: `${year}-12-31`, stage: 'system_estimate', amountCents: estimate[which].estimateCents, basis: companyTaxBasis(estimate, which), rulesVersion: COMPANY_TAX_RULES_VERSION, actor, filingDueOn: `${year + 1}-07-31` });
    recorded += 1;
  }
  await observe('tax_estimates.success', `${keys.length} VAT periods, ${year} company taxes`);
  return { vatPeriods: keys, companyYear: year, recorded };
}

/* ── Exports ──────────────────────────────────────────────────────────── */

export async function recordExport(input: { kind: string; from: string; to: string; format: string; version: string; generator: string; rowCount: number; text: string; actor: string; parameters?: Json }): Promise<{ id: string; sha256: string }> {
  const bytes = new TextEncoder().encode(input.text);
  const sha = await sha256Hex(bytes);
  const row = await insertExport({ export_kind: input.kind, period_from: input.from, period_to: input.to, format: input.format, generator: input.generator, version: input.version, row_count: input.rowCount, sha256: sha, byte_size: bytes.byteLength, parameters: input.parameters ?? {}, generated_by: input.actor });
  return { id: (row as { id: string }).id, sha256: sha };
}
