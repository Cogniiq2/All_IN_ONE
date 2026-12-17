import 'server-only';
import type Stripe from 'stripe';
import type { AtelierOrderAwaitingFee, AtelierPaymentFeeResult, AtelierPaymentFeeRow } from '@/lib/platform/schema';
import type { ProviderFee, ProviderPayment } from '@/lib/reconciliation/types';
import { atelierConfig } from './config';
import { ordersAwaitingFee, recordPaymentFee } from './repository';
import { atelierStripe } from './stripe';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * Stripe fees for Atelier payments (M-01, 04 §4.7–4.8) — Stripe's OWN figures.
 *
 * After the webhook verified a payment, the PaymentIntent is read once more
 * (a read-only GET, `latest_charge.balance_transaction` expanded) and the
 * balance transaction's `fee`, `net`, `amount`, `currency` and `id` are
 * stored in `atelier.payment_fees` (append-only, idempotent per `txn_…`).
 *
 *   - Never estimated: when Stripe has not reported the balance transaction
 *     yet, nothing is stored and the fee stays "pending".
 *   - Never in the way: the fee is fetched AFTER the order was recorded; a
 *     failure changes no order, no ticket, no email and not the webhook's
 *     answer. The bounded retry (`retryPendingFees`, run by the Atelier cron)
 *     picks up whatever is still pending.
 *   - Stored fees map to `ProviderPayment.fee`, so `feePostings()` and the
 *     reconciliation checks consume them like any provider-reported fee.
 * ══════════════════════════════════════════════════════════════════════════
 */

/** What is expanded on the GET. Nothing else is requested. */
export const FEE_EXPAND = ['latest_charge.balance_transaction'] as const;
/** The fee read happens inside the webhook request: it must not hold it up. */
export const FEE_READ_TIMEOUT_MS = 5_000;
/** At most this many payments per retry run (each is one GET). */
export const FEE_RETRY_LIMIT = 5;

const PI = /^pi_[A-Za-z0-9_]{1,190}$/;

export interface VerifiedFee {
  /** `txn_…` */
  balanceTransaction: string;
  amountCents: number;
  feeCents: number;
  netCents: number;
  /** Upper-case ISO code. */
  currency: string;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);

/**
 * Stripe's fee from a PaymentIntent whose `latest_charge.balance_transaction`
 * is expanded. Null — "pending", never an estimate — unless the payment
 * succeeded, its charge succeeded, and the balance transaction is there with
 * consistent integer figures (net = amount − fee).
 */
export function feeFromPaymentIntent(pi: unknown): VerifiedFee | null {
  if (!isObj(pi) || pi.object !== 'payment_intent' || pi.status !== 'succeeded') return null;
  const charge = pi.latest_charge;
  if (!isObj(charge) || charge.status !== 'succeeded' || charge.paid === false) return null;
  const bt = charge.balance_transaction;
  if (!isObj(bt)) return null; // not expanded, or not created yet
  const { id, amount, fee, net, currency } = bt;
  if (typeof id !== 'string' || !/^txn_[A-Za-z0-9_]{1,190}$/.test(id)) return null;
  if (!isInt(amount) || !isInt(fee) || !isInt(net) || amount < 0 || fee < 0 || net !== amount - fee) return null;
  if (typeof currency !== 'string' || !/^[a-zA-Z]{3}$/.test(currency)) return null;
  return { balanceTransaction: id, amountCents: amount, feeCents: fee, netCents: net, currency: currency.toUpperCase() };
}

/** The one Stripe call: a GET of the PaymentIntent. Never creates or changes anything. */
export async function retrievePaymentIntentWithFee(stripe: Pick<Stripe, 'paymentIntents'>, paymentIntent: string, timeoutMs = FEE_READ_TIMEOUT_MS) {
  return stripe.paymentIntents.retrieve(paymentIntent, { expand: [...FEE_EXPAND] }, { timeout: timeoutMs });
}

export type FeeCaptureOutcome = AtelierPaymentFeeResult['outcome'] | 'pending' | 'failed' | 'invalid' | 'not_configured';

export interface FeeDeps {
  retrieve(paymentIntent: string): Promise<unknown>;
  record(input: VerifiedFee & { paymentIntent: string; source: 'webhook' | 'retry' }): Promise<AtelierPaymentFeeResult>;
}

function log(event: string, detail: Record<string, unknown>): void {
  // Counts and outcomes only: no key, no guest data, no amount of anyone's order.
  console.info(JSON.stringify({ scope: 'atelier', event, ...detail }));
}

/** Read Stripe's fee for one verified payment and store it. Never throws. */
export async function captureFee(paymentIntent: string, source: 'webhook' | 'retry', deps: FeeDeps): Promise<FeeCaptureOutcome> {
  if (!PI.test(paymentIntent)) return 'invalid';
  let fee: VerifiedFee | null;
  try {
    fee = feeFromPaymentIntent(await deps.retrieve(paymentIntent));
  } catch (cause) {
    log('fee.read_failed', { source, cause: cause instanceof Error ? cause.name : 'unknown' });
    return 'failed';
  }
  if (!fee) return 'pending';
  try {
    return (await deps.record({ ...fee, paymentIntent, source })).outcome;
  } catch (cause) {
    log('fee.store_failed', { source, cause: cause instanceof Error ? cause.name : 'unknown' });
    return 'failed';
  }
}

export interface FeeRetryResult {
  checked: number;
  recorded: number;
  pending: number;
  failed: number;
}

/** Verified payments without a stored fee, newest first, at most `limit`; one GET each. Never throws. */
export async function retryPendingFees(deps: FeeDeps & { candidates(limit: number): Promise<AtelierOrderAwaitingFee[]> }, limit = FEE_RETRY_LIMIT): Promise<FeeRetryResult> {
  const result: FeeRetryResult = { checked: 0, recorded: 0, pending: 0, failed: 0 };
  let rows: AtelierOrderAwaitingFee[];
  try {
    rows = await deps.candidates(Math.max(1, Math.min(limit, 25)));
  } catch {
    result.failed += 1;
    return result;
  }
  for (const row of rows) {
    result.checked += 1;
    const outcome = await captureFee(row.payment_intent, 'retry', deps);
    if (outcome === 'recorded' || outcome === 'duplicate') result.recorded += 1;
    else if (outcome === 'pending') result.pending += 1;
    else result.failed += 1;
  }
  return result;
}

/* ── Wiring: the Atelier's own Stripe client and database ──────────────── */

function feesConfigured(): boolean {
  const c = atelierConfig();
  return !c.preview && c.database.configured && c.stripe.configured;
}

function liveDeps(): FeeDeps {
  return {
    retrieve: (pi) => retrievePaymentIntentWithFee(atelierStripe(), pi),
    record: (i) =>
      recordPaymentFee({
        paymentIntent: i.paymentIntent,
        balanceTransaction: i.balanceTransaction,
        amountCents: i.amountCents,
        feeCents: i.feeCents,
        netCents: i.netCents,
        currency: i.currency,
        source: i.source,
      }),
  };
}

/** Called by the webhook route after a verified payment. Best effort; never throws. */
export async function captureFeeAfterPayment(paymentIntent: string): Promise<FeeCaptureOutcome> {
  if (!feesConfigured()) return 'not_configured';
  const outcome = await captureFee(paymentIntent, 'webhook', liveDeps());
  log('fee.capture', { source: 'webhook', outcome });
  return outcome;
}

/** The retry job (run by the Atelier cron, /api/atelier/cron/outbox). Never throws. */
export async function retryPendingFeesJob(limit = FEE_RETRY_LIMIT): Promise<FeeRetryResult | { skipped: 'not_configured' }> {
  if (!feesConfigured()) return { skipped: 'not_configured' };
  const result = await retryPendingFees({ ...liveDeps(), candidates: (n) => ordersAwaitingFee(n) }, limit);
  log('fee.retry', { ...result });
  return result;
}

/* ── Reconciliation: stored fees as provider-reported fees ─────────────── */

export function storedFeeToProviderFee(row: Pick<AtelierPaymentFeeRow, 'fee_cents' | 'currency' | 'balance_transaction_id'>): ProviderFee {
  return { amountCents: row.fee_cents, currency: row.currency.toUpperCase(), sourceRef: row.balance_transaction_id };
}

/**
 * Fill `fee` on Stripe-Atelier provider payments that came without one, from
 * the stored (verified) fee of the same payment — matched by the Checkout
 * Session (the Atelier's provider reference) or the PaymentIntent. A fee the
 * provider reported itself is never replaced. Pure.
 */
export function withStoredFees(
  payments: readonly ProviderPayment[],
  stored: ReadonlyArray<{ fee: Pick<AtelierPaymentFeeRow, 'fee_cents' | 'currency' | 'balance_transaction_id' | 'payment_intent'>; stripeSessionId: string | null }>,
): ProviderPayment[] {
  const byRef = new Map<string, ProviderFee>();
  for (const s of stored) {
    const fee = storedFeeToProviderFee(s.fee);
    byRef.set(s.fee.payment_intent, fee);
    if (s.stripeSessionId) byRef.set(s.stripeSessionId, fee);
  }
  return payments.map((p) => (p.provider === 'stripe_atelier' && p.fee === null && byRef.has(p.providerRef) ? { ...p, fee: byRef.get(p.providerRef)! } : p));
}

/* ── One evening's fees, for the profitability panel ───────────────────── */

const PAID_SIDE = new Set(['paid', 'partially_refunded', 'refunded', 'refund_pending', 'requires_review']);

export interface EditionFeeSummary {
  /** Sum of Stripe-reported fees (EUR) for this evening's verified payments. */
  verifiedCents: number;
  /** Verified payments whose fee is stored. */
  verifiedPayments: number;
  /** Verified payments whose fee Stripe has not reported to us yet. */
  pendingPayments: number;
  /** Stored fees in another currency: shown, never added to an EUR figure. */
  otherCurrency: number;
}

export function editionFeeSummary(
  orders: ReadonlyArray<{ id: string; status: string; paidAt: string | null; amountReceivedCents: number | null }>,
  fees: ReadonlyArray<Pick<AtelierPaymentFeeRow, 'order_id' | 'fee_cents' | 'currency'>>,
): EditionFeeSummary {
  const byOrder = new Map(fees.map((f) => [f.order_id, f]));
  const out: EditionFeeSummary = { verifiedCents: 0, verifiedPayments: 0, pendingPayments: 0, otherCurrency: 0 };
  for (const o of orders) {
    if (!o.paidAt || o.amountReceivedCents === null || !PAID_SIDE.has(o.status)) continue;
    const f = byOrder.get(o.id);
    if (!f) out.pendingPayments += 1;
    else if (f.currency.toUpperCase() !== 'EUR') out.otherCurrency += 1;
    else {
      out.verifiedCents += Math.max(0, Math.trunc(f.fee_cents));
      out.verifiedPayments += 1;
    }
  }
  return out;
}
