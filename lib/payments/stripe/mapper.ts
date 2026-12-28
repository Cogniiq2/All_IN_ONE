import 'server-only';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * STRIPE → BOLAGIO VOCABULARY. Pure functions; no network, no SDK calls.
 *
 * Stripe's minor units are already integer cents for EUR and every other
 * two-decimal currency, which are the only ones BoLaGio prices in. A
 * zero- or three-decimal currency is refused at order creation (see the
 * adapter), so nothing here ever converts a decimal.
 *
 * ── PaymentIntent status → PaymentState ─────────────────────────────────
 *   requires_payment_method / requires_confirmation / requires_action
 *                                    → order_created (guest has not authorised)
 *   requires_payment_method after a failed attempt → denied
 *   requires_capture                 → approved   (authorised; ONLY the server captures)
 *   processing                       → capture_pending
 *   succeeded                        → paid       (captured; capture id = the Charge)
 *   canceled                         → cancelled
 *
 * ── Events (the subscriptions docs/booking-platform/payments-configuration.md lists)
 *   payment_intent.amount_capturable_updated → approved
 *   payment_intent.succeeded                 → paid      (capture id = latest_charge)
 *   payment_intent.processing                → capture_pending
 *   payment_intent.payment_failed            → denied
 *   payment_intent.canceled                  → cancelled
 *   refund.created / refund.updated          → refunded only when status = succeeded;
 *                                              capture id = the REFUND id (as PayPal's
 *                                              refund events, and as the #16 finance view reads it)
 *   charge.dispute.created / funds_withdrawn / funds_reinstated / closed
 *                                            → disputed, with `dispute.phase` naming the step
 *                                              (capture id = the Charge). NEVER `refunded`: a
 *                                              dispute is not refund evidence and must not settle
 *                                              a refund an operator decided (R-01). Withdrawn
 *                                              funds are a reversal the finance view books from
 *                                              the stored event type.
 *   refund.failed, or a refund failed/canceled → unknown + `refundFailed` (the refund did not happen)
 *   anything else, and a pending refund      → unknown (stored, never acted on)
 *
 * ── What is persisted ────────────────────────────────────────────────────
 * `sanitizeStripeEvent` is an ALLOW LIST. No billing details, email, name,
 * address, card fingerprint, last4 or payment-method object is ever kept.
 * ══════════════════════════════════════════════════════════════════════════
 */

import type { PaymentState } from '@/lib/booking/states';
import type {
  PaymentMoney,
  ProviderOrder,
  ProviderRefund,
  ProviderRefundSummary,
  VerifiedPaymentEvent,
} from '@/lib/payments/provider';

/* Minimal structural types: what this module reads, nothing more. */
export interface StripeRefundLike {
  id?: string;
  object?: string;
  status?: string | null;
  amount?: number;
  currency?: string;
  payment_intent?: string | { id?: string } | null;
  charge?: string | { id?: string } | null;
  reason?: string | null;
  created?: number;
}
export interface StripeChargeLike {
  id?: string;
  amount_refunded?: number;
  refunds?: { data?: StripeRefundLike[] } | null;
}
export interface StripeIntentLike {
  id?: string;
  object?: string;
  status?: string;
  amount?: number;
  amount_capturable?: number;
  amount_received?: number;
  currency?: string;
  client_secret?: string | null;
  capture_method?: string;
  latest_charge?: string | StripeChargeLike | null;
  metadata?: Record<string, string> | null;
  last_payment_error?: { code?: string; decline_code?: string; type?: string } | null;
  cancellation_reason?: string | null;
  created?: number;
}
export interface StripeDisputeLike {
  id?: string;
  object?: string;
  status?: string;
  amount?: number;
  currency?: string;
  charge?: string | { id?: string } | null;
  payment_intent?: string | { id?: string } | null;
  reason?: string;
  created?: number;
}
export interface StripeEventLike {
  id?: string;
  type?: string;
  created?: number;
  livemode?: boolean;
  api_version?: string | null;
  data?: { object?: Record<string, unknown> };
}

function idOf(value: unknown): string | undefined {
  if (typeof value === 'string' && value) return value;
  if (value && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'string') {
    return (value as { id: string }).id;
  }
  return undefined;
}

function money(amount: unknown, currency: unknown): PaymentMoney | undefined {
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 0) return undefined;
  if (typeof currency !== 'string' || !/^[a-z]{3}$/i.test(currency)) return undefined;
  return { amountCents: amount, currency: currency.toUpperCase() };
}

export function stateFromIntentStatus(intent: StripeIntentLike): PaymentState {
  switch (intent.status) {
    case 'requires_payment_method':
      return intent.last_payment_error ? 'denied' : 'order_created';
    case 'requires_confirmation':
    case 'requires_action':
      return 'order_created';
    case 'requires_capture':
      return 'approved';
    case 'processing':
      return 'capture_pending';
    case 'succeeded':
      return 'paid';
    case 'canceled':
      return 'cancelled';
    default:
      return 'unknown';
  }
}

function refundState(status: string | null | undefined): ProviderRefundSummary['state'] {
  if (status === 'succeeded') return 'refunded';
  if (status === 'pending' || status === 'requires_action') return 'capture_pending';
  if (status === 'failed' || status === 'canceled') return 'denied';
  return 'unknown';
}

export function mapIntent(intent: StripeIntentLike): ProviderOrder {
  const state = stateFromIntentStatus(intent);
  const charge = intent.latest_charge && typeof intent.latest_charge === 'object' ? intent.latest_charge : null;
  const refunds = (charge?.refunds?.data ?? [])
    .filter((r) => typeof r.id === 'string')
    .map((r) => ({
      refundId: r.id as string,
      state: refundState(r.status),
      amountCents: typeof r.amount === 'number' ? r.amount : undefined,
      currency: typeof r.currency === 'string' ? r.currency.toUpperCase() : undefined,
    }));
  return {
    orderId: String(intent.id ?? ''),
    state,
    clientSecret: intent.client_secret ?? undefined,
    amount: money(intent.amount, intent.currency),
    captureId: state === 'paid' ? idOf(intent.latest_charge) : undefined,
    captured: state === 'paid' ? money(intent.amount_received, intent.currency) : undefined,
    reference: intent.metadata?.reference || undefined,
    refunds: refunds.length > 0 ? refunds : undefined,
  };
}

export function mapRefund(refund: StripeRefundLike, requested: PaymentMoney): ProviderRefund {
  // `refunded` only when Stripe says succeeded; pending is NOT money that left.
  return {
    refundId: String(refund.id ?? ''),
    state: refund.status === 'succeeded' ? 'refunded' : refund.status === 'failed' || refund.status === 'canceled' ? 'denied' : 'unknown',
    refunded: money(refund.amount, refund.currency) ?? requested,
  };
}

/** The event types this system acts on. Anything else is stored and ignored. */
export const STRIPE_HANDLED_EVENT_TYPES = [
  'payment_intent.amount_capturable_updated',
  'payment_intent.succeeded',
  'payment_intent.processing',
  'payment_intent.payment_failed',
  'payment_intent.canceled',
  'refund.created',
  'refund.updated',
  'refund.failed',
  'charge.dispute.created',
  'charge.dispute.funds_withdrawn',
  'charge.dispute.funds_reinstated',
  'charge.dispute.closed',
] as const;

const INTENT_EVENT_STATE: Record<string, PaymentState> = {
  'payment_intent.amount_capturable_updated': 'approved',
  'payment_intent.succeeded': 'paid',
  'payment_intent.processing': 'capture_pending',
  'payment_intent.payment_failed': 'denied',
  'payment_intent.canceled': 'cancelled',
};

const DISPUTE_PHASE: Record<string, NonNullable<VerifiedPaymentEvent['dispute']>['phase']> = {
  'charge.dispute.created': 'created',
  'charge.dispute.funds_withdrawn': 'funds_withdrawn',
  'charge.dispute.funds_reinstated': 'funds_reinstated',
  'charge.dispute.closed': 'closed',
};

/** A verified (or previously verified and stored) Stripe event, reduced. Null when not an event. */
export function mapStripeEvent(event: StripeEventLike): VerifiedPaymentEvent | null {
  const providerEventId = typeof event.id === 'string' ? event.id : '';
  const eventType = typeof event.type === 'string' ? event.type : '';
  if (!providerEventId || !eventType) return null;
  const object = (event.data?.object ?? {}) as Record<string, unknown>;
  const eventTime = typeof event.created === 'number' ? new Date(event.created * 1000).toISOString() : undefined;
  const base = { provider: 'stripe' as const, providerEventId, eventType, eventTime, payload: sanitizeStripeEvent(event) };

  if (eventType.startsWith('payment_intent.')) {
    const intent = object as StripeIntentLike;
    const state = INTENT_EVENT_STATE[eventType] ?? 'unknown';
    const amount =
      state === 'paid' ? money(intent.amount_received, intent.currency)
        : state === 'approved' ? money(intent.amount_capturable ?? intent.amount, intent.currency)
          : money(intent.amount, intent.currency);
    return {
      ...base,
      orderId: idOf(intent.id),
      captureId: state === 'paid' ? idOf(intent.latest_charge) : undefined,
      reference: intent.metadata?.reference || undefined,
      amountCents: amount?.amountCents,
      currency: amount?.currency,
      state,
    };
  }

  if (eventType.startsWith('refund.')) {
    const refund = object as StripeRefundLike;
    const m = money(refund.amount, refund.currency);
    return {
      ...base,
      orderId: idOf(refund.payment_intent),
      // The refund's own id, as for PayPal's PAYMENT.CAPTURE.REFUNDED (whose
      // resource IS the refund) — processPaymentEvent and the #16 finance
      // view both read the refund id from this column.
      captureId: idOf(refund.id),
      amountCents: m?.amountCents,
      currency: m?.currency,
      state: eventType !== 'refund.failed' && refund.status === 'succeeded' ? 'refunded' : 'unknown',
      ...(eventType === 'refund.failed' || refund.status === 'failed' || refund.status === 'canceled' ? { refundFailed: true } : {}),
    };
  }

  if (eventType.startsWith('charge.dispute.')) {
    const dispute = object as StripeDisputeLike;
    const m = money(dispute.amount, dispute.currency);
    const phase = DISPUTE_PHASE[eventType];
    return {
      ...base,
      orderId: idOf(dispute.payment_intent),
      captureId: idOf(dispute.charge),
      amountCents: m?.amountCents,
      currency: m?.currency,
      // Every step of a dispute is a dispute — a person's matter, never a refund.
      state: phase ? 'disputed' : 'unknown',
      dispute: phase ? { phase, status: typeof dispute.status === 'string' ? dispute.status : undefined, id: idOf((dispute as { id?: string }).id) } : undefined,
    };
  }

  return { ...base, state: 'unknown' };
}

const KEPT_METADATA = ['reference', 'attempt_id', 'quote_hash', 'environment'] as const;

/** What of a Stripe event may be persisted. An ALLOW LIST. */
export function sanitizeStripeEvent(event: StripeEventLike): Record<string, unknown> {
  const o = (event.data?.object ?? {}) as Record<string, unknown>;
  const metadata = o.metadata && typeof o.metadata === 'object' ? (o.metadata as Record<string, unknown>) : null;
  const kept: Record<string, string> = {};
  for (const k of KEPT_METADATA) if (typeof metadata?.[k] === 'string') kept[k] = metadata[k] as string;
  const lastError = o.last_payment_error && typeof o.last_payment_error === 'object'
    ? (o.last_payment_error as Record<string, unknown>)
    : null;
  const pick = (k: string) => (typeof o[k] === 'string' || typeof o[k] === 'number' || typeof o[k] === 'boolean' ? o[k] : undefined);
  return {
    id: event.id,
    type: event.type,
    created: event.created,
    livemode: event.livemode,
    api_version: event.api_version,
    data: {
      object: {
        id: pick('id'),
        object: pick('object'),
        status: pick('status'),
        amount: pick('amount'),
        amount_capturable: pick('amount_capturable'),
        amount_received: pick('amount_received'),
        currency: pick('currency'),
        capture_method: pick('capture_method'),
        cancellation_reason: pick('cancellation_reason'),
        reason: pick('reason'),
        created: pick('created'),
        latest_charge: idOf(o.latest_charge),
        payment_intent: idOf(o.payment_intent),
        charge: idOf(o.charge),
        metadata: Object.keys(kept).length > 0 ? kept : undefined,
        last_payment_error: lastError
          ? { type: lastError.type, code: lastError.code, decline_code: lastError.decline_code }
          : undefined,
      },
    },
  };
}
