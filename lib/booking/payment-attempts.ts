import 'server-only';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * PAYMENT ATTEMPTS — one payable provider object per booking.
 *
 * Every PayPal order and every Stripe PaymentIntent ever opened for a booking
 * is a row in `bolagio_payment_attempts`, with the amount and quote it was
 * opened for. PostgreSQL allows at most ONE open attempt per booking (partial
 * unique index), so a guest who switches from card to PayPal — or presses
 * both at once — can never end with two payable objects. The previous one is
 * closed first; for Stripe that means cancelling the PaymentIntent, which also
 * releases an authorisation.
 *
 * The amount is never a parameter here: `bolagio_open_payment_attempt` copies
 * it from the locked intent row.
 *
 * docs/booking-platform/adr-001-payments.md · migration 20261215120000.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { supabaseAdmin } from '@/lib/supabase/server';
import type { PaymentProvider } from '@/lib/booking/types';
import type { BookingLogger } from '@/lib/booking/logger';
import type { IntentRecord } from '@/lib/booking/repository';
import { paymentAdapter, PaymentProviderError } from '@/lib/payments';
import type { ProviderOrder } from '@/lib/payments/provider';
import { operationKey, trackedCall } from '@/lib/ops/external-operations';

export type AttemptState = 'open' | 'superseded' | 'captured' | 'failed' | 'cancelled' | 'expired';
export type AttemptClosingState = Exclude<AttemptState, 'open'>;

export interface PaymentAttempt {
  id: string;
  intentId: string;
  provider: PaymentProvider;
  providerObjectId: string | null;
  quoteHash: string;
  amountCents: number;
  currency: string;
  state: AttemptState;
  closeReason: string | null;
  openedAt: string;
  closedAt: string | null;
}

interface Row {
  id: string;
  intent_id: string;
  provider: PaymentProvider;
  provider_object_id: string | null;
  quote_hash: string;
  amount_cents: number;
  currency: string;
  state: AttemptState;
  close_reason: string | null;
  opened_at: string;
  closed_at: string | null;
}

const COLUMNS =
  'id, intent_id, provider, provider_object_id, quote_hash, amount_cents, currency, state, close_reason, opened_at, closed_at';

function toAttempt(row: Row): PaymentAttempt {
  return {
    id: row.id,
    intentId: row.intent_id,
    provider: row.provider,
    providerObjectId: row.provider_object_id,
    quoteHash: row.quote_hash,
    amountCents: row.amount_cents,
    currency: String(row.currency).trim(),
    state: row.state,
    closeReason: row.close_reason,
    openedAt: row.opened_at,
    closedAt: row.closed_at,
  };
}

/** A different attempt is open; it must be closed before another can open. */
export class OpenAttemptConflictError extends Error {
  constructor() {
    super('another payment attempt is open for this booking');
    this.name = 'OpenAttemptConflictError';
  }
}

/** The attempt was closed (or bound elsewhere) while this request was using it. */
export class AttemptClosedError extends Error {
  constructor() {
    super('the payment attempt is no longer open');
    this.name = 'AttemptClosedError';
  }
}

function sqlState(error: { code?: string } | null): string | undefined {
  return error?.code;
}

export async function findOpenAttempt(intentId: string): Promise<PaymentAttempt | null> {
  const { data, error } = await supabaseAdmin()
    .from('bolagio_payment_attempts')
    .select(COLUMNS)
    .eq('intent_id', intentId)
    .eq('state', 'open')
    .maybeSingle();
  if (error) throw error;
  return data ? toAttempt(data as unknown as Row) : null;
}

export async function findAttemptByObject(provider: PaymentProvider, objectId: string): Promise<PaymentAttempt | null> {
  const { data, error } = await supabaseAdmin()
    .from('bolagio_payment_attempts')
    .select(COLUMNS)
    .eq('provider', provider)
    .eq('provider_object_id', objectId)
    .maybeSingle();
  if (error) throw error;
  return data ? toAttempt(data as unknown as Row) : null;
}

/** Every attempt for one booking, newest first. For the admin and reconciliation. */
export async function listAttempts(intentId: string): Promise<PaymentAttempt[]> {
  const { data, error } = await supabaseAdmin()
    .from('bolagio_payment_attempts')
    .select(COLUMNS)
    .eq('intent_id', intentId)
    .order('opened_at', { ascending: false })
    .limit(50);
  if (error) throw error;
  return ((data ?? []) as unknown as Row[]).map(toAttempt);
}

/**
 * Open the attempt for (booking, provider, quote), or return the one already
 * open for exactly that. Throws `OpenAttemptConflictError` when a DIFFERENT
 * attempt is open.
 */
export async function openAttempt(
  intentId: string,
  provider: PaymentProvider,
  quoteHash: string
): Promise<PaymentAttempt> {
  const { data, error } = await supabaseAdmin().rpc('bolagio_open_payment_attempt', {
    p_intent_id: intentId,
    p_provider: provider,
    p_quote_hash: quoteHash,
  });
  if (error) {
    if (sqlState(error) === 'BLG02' || sqlState(error) === '23505') throw new OpenAttemptConflictError();
    throw error;
  }
  return toAttempt(data as unknown as Row);
}

/** Record the provider's object id. Idempotent for the same id; refuses a closed attempt. */
export async function bindAttempt(attemptId: string, objectId: string): Promise<PaymentAttempt> {
  const { data, error } = await supabaseAdmin().rpc('bolagio_bind_payment_attempt', {
    p_attempt_id: attemptId,
    p_object_id: objectId,
  });
  if (error) {
    if (sqlState(error) === 'BLG03' || sqlState(error) === '23505') throw new AttemptClosedError();
    throw error;
  }
  const attempt = toAttempt(data as unknown as Row);
  // Bound, but closed in the meantime by a concurrent switch: the order we
  // just created must not become the booking's payment.
  if (attempt.state !== 'open') throw new AttemptClosedError();
  return attempt;
}

export async function closeAttempt(
  attemptId: string,
  state: AttemptClosingState,
  reason?: string
): Promise<PaymentAttempt> {
  const { data, error } = await supabaseAdmin().rpc('bolagio_close_payment_attempt', {
    p_attempt_id: attemptId,
    p_state: state,
    p_reason: reason ?? null,
  });
  if (error) throw error;
  return toAttempt(data as unknown as Row);
}

/* ── Withdrawing an order ──────────────────────────────────────────────── */

/**
 * Cancel an uncaptured order at a provider that supports it. Tracked: an
 * unanswered cancel is `outcome_unknown` like any other mutation. A provider
 * without cancellation (PayPal) is a no-op — an order only this server can
 * capture is inert once it is not the booking's current order.
 */
export async function withdrawOrder(
  intent: IntentRecord,
  provider: PaymentProvider,
  orderId: string,
  logger: BookingLogger
): Promise<void> {
  const adapter = paymentAdapter(provider);
  if (!adapter.cancelOrder) return;
  const cancel = adapter.cancelOrder.bind(adapter);
  await trackedCall<ProviderOrder>(
    {
      key: operationKey.paymentCancel(provider, orderId),
      provider,
      type: 'cancel_order',
      intentId: intent.id,
      request: { orderId, reference: intent.reference },
      logger,
      isDefiniteFailure: (cause) =>
        cause instanceof PaymentProviderError && (cause.code === 'rejected' || cause.code === 'not_found'),
      // Cancelling twice is cancelling once.
      retryAfterUnknown: true,
      resourceIdOf: (result) => result.orderId,
    },
    () => cancel({ orderId, requestId: `cancel:${orderId}`.slice(0, 108), reason: 'abandoned' })
  );
}

/**
 * The hold is being given back: close the booking's open attempt, and withdraw
 * its order where the provider can (Stripe: cancel the PaymentIntent, so a
 * payment sheet left open in another tab can no longer authorise).
 *
 * Called only AFTER the lease check found no payment evidence. Best effort on
 * the provider side — a late authorisation is withdrawn by the `approved`
 * event handler anyway, and only this server captures.
 */
export async function closeAttemptForReleasedHold(intent: IntentRecord, logger: BookingLogger): Promise<void> {
  const open = await findOpenAttempt(intent.id);
  if (!open) return;
  if (open.providerObjectId) {
    await withdrawOrder(intent, open.provider, open.providerObjectId, logger).catch(() => undefined);
  }
  await closeAttempt(open.id, 'expired', 'hold released');
}
