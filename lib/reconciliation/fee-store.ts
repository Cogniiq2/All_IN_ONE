/**
 * ══════════════════════════════════════════════════════════════════════════
 * STORED PROVIDER FEES — the provider's own figure, kept (04 §4.7).
 *
 * Two ways a fee reaches `bolagio_payment_fees` (append-only, one row per
 * `fee:<provider>:<source ref>`, basis always `verified`):
 *
 *   payment verified   Residences Stripe: every verified
 *                      `payment_intent.succeeded` in the payment inbox gets a
 *                      fee request; the job `payments.fees` reads the
 *                      PaymentIntent's balance transaction (GET only,
 *                      lib/payments/stripe/fees.ts) and stores its `fee`. A
 *                      balance transaction that is not there yet is retried
 *                      with backoff and given up after max_attempts — the
 *                      payment then shows "fee not verified", never a guess.
 *   reconciliation     `storeFeePostings` keeps the postings a reconciliation
 *                      run derived (lib/reconciliation/fees.ts) — the PayPal
 *                      capture's `seller_receivable_breakdown.paypal_fee`, and
 *                      a Stripe fee the pass above has not stored yet.
 *
 * `withStoredFees` feeds stored fees back into reconciliation
 * (`ProviderPayment.fee` → `feePostings`) when a provider listing comes back
 * without one.
 *
 * Nothing here reads or writes a booking, a payment state or the payment
 * inbox (only reads it, in SQL), and nothing here can fail a webhook: the
 * webhook never calls it. Pure apart from the injected database and reader.
 * ══════════════════════════════════════════════════════════════════════════
 */

import type { FeePosting, ProviderPayment } from './types';

/** The one method used: `supabase.rpc(name, args)`. */
export interface FeeStoreDb {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
}

/** What reading one Stripe payment's fee produced. */
export type FeeReading =
  | {
      state: 'verified';
      /** The balance transaction `txn_…` — the idempotency source. */
      sourceRef: string;
      chargeRef: string | null;
      feeCents: number;
      grossCents: number | null;
      netCents: number | null;
      currency: string;
      occurredAt: string | null;
    }
  | { state: 'unavailable'; code: string; retry: boolean };

export type FeeReader = (paymentRef: string) => Promise<FeeReading>;

/* ── The Stripe object → a reading (pure) ─────────────────────────────── */

interface BalanceTransactionLike {
  id?: unknown;
  fee?: unknown;
  amount?: unknown;
  net?: unknown;
  currency?: unknown;
  created?: unknown;
}
interface ChargeLike {
  id?: unknown;
  balance_transaction?: BalanceTransactionLike | string | null;
}
export interface PaymentIntentLike {
  id?: unknown;
  status?: unknown;
  latest_charge?: ChargeLike | string | null;
}

const int = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null);
const BOOKING_REFERENCE = /^[A-Z]{3}-[0-9A-Z-]{4,32}$/;
const ID = (prefix: string) => new RegExp(`^${prefix}_[A-Za-z0-9_]{3,200}$`);

/**
 * A PaymentIntent retrieved with `expand[]=latest_charge.balance_transaction`
 * → the fee exactly as Stripe reports it, or why there is none (yet).
 */
export function feeReadingFromIntent(intent: PaymentIntentLike): FeeReading {
  if (intent.status !== 'succeeded') return { state: 'unavailable', code: 'PAYMENT_NOT_SUCCEEDED', retry: false };
  const charge = intent.latest_charge;
  if (!charge || typeof charge === 'string') return { state: 'unavailable', code: 'CHARGE_NOT_EXPANDED', retry: true };
  const txn = charge.balance_transaction;
  // Stripe creates the balance transaction shortly after the charge: not there yet → retry later.
  if (!txn || typeof txn === 'string') return { state: 'unavailable', code: 'BALANCE_TRANSACTION_PENDING', retry: true };
  const fee = int(txn.fee);
  const id = typeof txn.id === 'string' && ID('txn').test(txn.id) ? txn.id : null;
  const currency = typeof txn.currency === 'string' && /^[a-zA-Z]{3}$/.test(txn.currency) ? txn.currency.toUpperCase() : null;
  if (fee === null || fee < 0 || !id || !currency) return { state: 'unavailable', code: 'FEE_NOT_REPORTED', retry: false };
  const created = int(txn.created);
  return {
    state: 'verified',
    sourceRef: id,
    chargeRef: typeof charge.id === 'string' && ID('(ch|py)').test(charge.id) ? charge.id : null,
    feeCents: fee,
    grossCents: int(txn.amount),
    netCents: int(txn.net),
    currency,
    occurredAt: created !== null ? new Date(created * 1000).toISOString() : null,
  };
}

/* ── The fee pass (job `payments.fees`) ───────────────────────────────── */

export interface FeePassResult {
  enqueued: number;
  claimed: number;
  verified: number;
  deferred: number;
  gaveUp: number;
}

class FeeStoreError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = code;
  }
}

interface ClaimedRequest {
  payment_ref: string;
  booking_reference: string | null;
}

function claimedRows(data: unknown): ClaimedRequest[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((r) => {
    const row = r && typeof r === 'object' ? (r as Record<string, unknown>) : null;
    if (!row || typeof row.payment_ref !== 'string' || !ID('pi').test(row.payment_ref)) return [];
    return [{ payment_ref: row.payment_ref, booking_reference: typeof row.booking_reference === 'string' ? row.booking_reference : null }];
  });
}

/**
 * One pass: queue new verified payments, lease due requests, read each fee,
 * store it or back off. Throws only when the queue itself cannot be read
 * (the job then fails, and its heartbeat says so).
 */
export async function runFeePass(deps: { db: FeeStoreDb; read: FeeReader; limit?: number; worker?: string }): Promise<FeePassResult> {
  const result: FeePassResult = { enqueued: 0, claimed: 0, verified: 0, deferred: 0, gaveUp: 0 };
  const enq = await deps.db.rpc('bolagio_enqueue_payment_fee_requests', { p_limit: 200 });
  if (enq.error) throw new FeeStoreError('FEE_ENQUEUE_FAILED');
  result.enqueued = typeof enq.data === 'number' ? enq.data : 0;

  const claim = await deps.db.rpc('bolagio_claim_payment_fee_requests', {
    p_worker: (deps.worker ?? 'app.payments.fees').slice(0, 60),
    p_limit: Math.max(1, Math.min(50, deps.limit ?? 20)),
    p_lease_seconds: 120,
  });
  if (claim.error) throw new FeeStoreError('FEE_CLAIM_FAILED');
  const rows = claimedRows(claim.data);
  result.claimed = rows.length;

  for (const row of rows) {
    let reading: FeeReading;
    try {
      reading = await deps.read(row.payment_ref);
    } catch {
      reading = { state: 'unavailable', code: 'FEE_READ_FAILED', retry: true };
    }
    if (reading.state === 'verified') {
      const { error } = await deps.db.rpc('bolagio_record_payment_fee', {
        p: {
          provider: 'stripe_residences',
          source_ref: reading.sourceRef,
          provider_ref: row.payment_ref,
          charge_ref: reading.chargeRef,
          booking_reference: row.booking_reference,
          fee_cents: reading.feeCents,
          gross_cents: reading.grossCents,
          net_cents: reading.netCents,
          currency: reading.currency,
          origin: 'payment_verified',
          occurred_at: reading.occurredAt,
        },
      });
      if (!error) {
        result.verified++;
        continue;
      }
      reading = { state: 'unavailable', code: 'FEE_STORE_FAILED', retry: true };
    }
    const { data, error } = await deps.db.rpc('bolagio_defer_payment_fee_request', {
      p_payment_ref: row.payment_ref,
      p_error_code: reading.code,
      p_retryable: reading.retry,
    });
    // A defer that fails leaves the lease to lapse: the request is retried, never lost.
    if (!error && data === 'gave_up') result.gaveUp++;
    else result.deferred++;
  }
  return result;
}

/* ── Reconciliation ───────────────────────────────────────────────────── */

/**
 * Keep the fee postings a reconciliation run derived. Idempotent per key; a
 * posting the table refuses (a provider it does not store, e.g. the Atelier's
 * own account, which has its own database) is counted, not thrown.
 */
export async function storeFeePostings(db: FeeStoreDb, postings: FeePosting[]): Promise<{ recorded: number; existing: number; refused: number }> {
  const out = { recorded: 0, existing: 0, refused: 0 };
  for (const p of postings) {
    if (p.provider === 'stripe_atelier' || p.basis !== 'verified' || !Number.isInteger(p.amountCents)) {
      out.refused++;
      continue;
    }
    const { data, error } = await db.rpc('bolagio_record_payment_fee', {
      p: {
        provider: p.provider,
        source_ref: p.sourceRef,
        provider_ref: p.providerRef,
        // Only a booking-shaped reference (BLG-…); a provider's custom id stays out.
        booking_reference: p.localRef && BOOKING_REFERENCE.test(p.localRef) ? p.localRef : null,
        fee_cents: p.amountCents,
        currency: p.currency,
        origin: 'reconciliation',
        occurred_at: p.occurredAt,
      },
    });
    if (error) {
      out.refused++;
      continue;
    }
    const row = (Array.isArray(data) ? data[0] : data) as { recorded?: unknown } | null;
    if (row?.recorded === true) out.recorded++;
    else out.existing++;
  }
  return out;
}

export interface StoredFee {
  provider: 'stripe_residences' | 'paypal';
  providerRef: string;
  sourceRef: string;
  feeCents: number;
  currency: string;
}

/** A provider listing without a fee gets the stored, verified one (same payment, same provider). */
export function withStoredFees(payments: ProviderPayment[], stored: StoredFee[]): ProviderPayment[] {
  const byRef = new Map(stored.map((s) => [`${s.provider}:${s.providerRef}`, s]));
  return payments.map((p) => {
    if (p.fee) return p;
    const s = byRef.get(`${p.provider}:${p.providerRef}`);
    return s ? { ...p, fee: { amountCents: s.feeCents, currency: s.currency, sourceRef: s.sourceRef } } : p;
  });
}
