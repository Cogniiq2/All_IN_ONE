import 'server-only';

/**
 * PayPal's vocabulary → BoLaGio's.
 *
 * The only file that knows a PayPal status string. Everything above it works
 * with `PaymentState`, which is why adding Stripe later touches one directory.
 *
 * ── Money ────────────────────────────────────────────────────────────────
 * PayPal sends decimal STRINGS ("425.00"). Parsing one with `parseFloat` and
 * multiplying by 100 gives 42499.999999999993 for some values, and a booking
 * system that compares a paid amount to a quoted amount cannot afford that.
 * `toCents` is string arithmetic; there is no float in this file.
 */

import type { PaymentState } from '@/lib/booking/states';
import type { ProviderOrder, ProviderRefundSummary, VerifiedPaymentEvent } from '@/lib/payments/provider';
import type {
  PayPalAmount,
  PayPalCapture,
  PayPalCaptureStatus,
  PayPalOrder,
  PayPalOrderStatus,
  PayPalPurchaseUnit,
  PayPalWebhookEvent,
} from '@/lib/payments/paypal/types';

/**
 * A decimal money string to integer minor units, without floating point.
 *
 * Returns null rather than guessing on anything it does not recognise. A
 * null amount fails the capture comparison, which routes the booking to
 * manual review — the correct outcome for an amount we cannot read.
 */
export function toCents(value: string | undefined | null): number | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  // Optional sign, digits, optionally a fractional part of one or two digits.
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (!match) return null;
  const [, sign, whole, fraction = ''] = match;
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents)) return null;
  return sign === '-' ? -cents : cents;
}

/** Integer minor units to the decimal string PayPal requires. */
export function toDecimalString(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(cents));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/**
 * A capture status in our vocabulary.
 *
 * `PENDING` maps to `capture_pending`, never to `paid`. PayPal uses PENDING
 * for funds under review and for eCheck settlement, both of which can still
 * fail — and neither of which is a reason to confirm a reservation.
 */
export function stateFromCaptureStatus(status: PayPalCaptureStatus | undefined): PaymentState {
  switch (status) {
    case 'COMPLETED':
      return 'paid';
    case 'PENDING':
      return 'capture_pending';
    case 'DECLINED':
    case 'FAILED':
      return 'denied';
    case 'REFUNDED':
      return 'refunded';
    case 'PARTIALLY_REFUNDED':
      return 'partially_refunded';
    default:
      // An unrecognised status is 'unknown', which blocks a release and
      // schedules reconciliation. It is never optimistically read as paid.
      return 'unknown';
  }
}

export function stateFromOrderStatus(status: PayPalOrderStatus | undefined): PaymentState {
  switch (status) {
    case 'CREATED':
    case 'SAVED':
    case 'PAYER_ACTION_REQUIRED':
      return 'order_created';
    case 'APPROVED':
      return 'approved';
    case 'VOIDED':
      return 'cancelled';
    case 'COMPLETED':
      // The ORDER is complete. Whether the money settled is the CAPTURE's
      // business, and `mapOrder` prefers the capture wherever one exists.
      return 'paid';
    default:
      return 'unknown';
  }
}

function firstCapture(order: PayPalOrder): PayPalCapture | undefined {
  for (const unit of order.purchase_units ?? []) {
    const capture = unit.payments?.captures?.[0];
    if (capture) return capture;
  }
  return undefined;
}

/**
 * Our reference, from the first purchase unit that carries one.
 *
 * Takes the purchase units rather than a whole order, so it serves both an
 * order response and a webhook resource — which are different shapes that
 * happen to nest the same field.
 */
function referenceOf(units: PayPalPurchaseUnit[] | undefined): string | undefined {
  for (const unit of units ?? []) {
    if (typeof unit.custom_id === 'string' && unit.custom_id) return unit.custom_id;
  }
  return undefined;
}

function amountOf(amount: PayPalAmount | undefined): { amountCents: number; currency: string } | undefined {
  const cents = toCents(amount?.value);
  const currency = amount?.currency_code;
  if (cents === null || typeof currency !== 'string') return undefined;
  return { amountCents: cents, currency: currency.toUpperCase() };
}

function refundsOf(order: PayPalOrder): ProviderRefundSummary[] {
  const out: ProviderRefundSummary[] = [];
  for (const unit of order.purchase_units ?? []) {
    for (const refund of unit.payments?.refunds ?? []) {
      if (!refund.id) continue;
      const money = amountOf(refund.amount);
      out.push({
        refundId: String(refund.id),
        state:
          refund.status === 'COMPLETED' ? 'refunded'
          : refund.status === 'PENDING' ? 'capture_pending'
          : refund.status === 'FAILED' || refund.status === 'CANCELLED' ? 'denied'
          : 'unknown',
        amountCents: money?.amountCents,
        currency: money?.currency,
      });
    }
  }
  return out;
}

export function mapOrder(order: PayPalOrder): ProviderOrder {
  const capture = firstCapture(order);
  const captured = amountOf(capture?.amount);
  const refunds = refundsOf(order);

  return {
    orderId: String(order.id ?? ''),
    // The capture wins where there is one: it is the fact about money, the
    // order status is a fact about the checkout.
    state: capture ? stateFromCaptureStatus(capture.status) : stateFromOrderStatus(order.status),
    approveUrl: (order.links ?? []).find((l) => l.rel === 'approve' || l.rel === 'payer-action')?.href,
    // What the ORDER is for — read before capture to confirm PayPal holds
    // exactly the amount this booking's attempt was opened for.
    amount: amountOf(order.purchase_units?.[0]?.amount),
    captureId: capture?.id ? String(capture.id) : undefined,
    captured,
    reference: capture?.custom_id ?? referenceOf(order.purchase_units),
    refunds: refunds.length > 0 ? refunds : undefined,
  };
}

/**
 * A verified webhook event, reduced.
 *
 * Returns null when the event carries nothing actionable — no id, or no type.
 * The caller stores those anyway (a malformed delivery is worth seeing) but
 * never queues them for processing.
 */
export function mapWebhookEvent(event: PayPalWebhookEvent): VerifiedPaymentEvent | null {
  const providerEventId = typeof event.id === 'string' ? event.id : '';
  const eventType = typeof event.event_type === 'string' ? event.event_type : '';
  if (!providerEventId || !eventType) return null;

  if (eventType.startsWith('CUSTOMER.DISPUTE.')) return mapDispute(event, providerEventId, eventType);

  const resource = event.resource ?? {};
  const money = amountOf(resource.amount);

  // The order id reaches us by one of three routes depending on the event.
  // All three are read, because which one is populated is not something to
  // assume from documentation we have not exercised.
  const orderId =
    resource.supplementary_data?.related_ids?.order_id ??
    (resource.id && event.resource_type === 'checkout-order' ? String(resource.id) : undefined) ??
    undefined;

  const captureId =
    event.resource_type === 'capture' || eventType.startsWith('PAYMENT.CAPTURE.')
      ? (resource.id ? String(resource.id) : undefined)
      : undefined;

  return {
    provider: 'paypal',
    providerEventId,
    eventType,
    eventTime: typeof event.create_time === 'string' ? event.create_time : undefined,
    orderId: orderId ? String(orderId) : undefined,
    captureId,
    reference:
      typeof resource.custom_id === 'string'
        ? resource.custom_id
        : referenceOf(resource.purchase_units),
    amountCents: money?.amountCents,
    currency: money?.currency,
    state: stateFromEventType(eventType, resource.status as PayPalCaptureStatus | undefined),
    // Funds taken back by a bank or by PayPal. Not a refund we made, and not
    // evidence of one (R-01): the same step Stripe calls funds_withdrawn.
    ...(eventType === 'PAYMENT.CAPTURE.REVERSED' ? { dispute: { phase: 'funds_withdrawn' as const } } : {}),
    ...(refundDidNotHappen(eventType, resource.status) ? { refundFailed: true } : {}),
    payload: sanitize(event),
  };
}

const BOOKING_REFERENCE = /^BLG-[0-9A-Z]{4,12}$/;
const DISPUTE_PHASE: Record<string, NonNullable<VerifiedPaymentEvent['dispute']>['phase']> = {
  'CUSTOMER.DISPUTE.CREATED': 'created',
  'CUSTOMER.DISPUTE.UPDATED': 'updated',
  'CUSTOMER.DISPUTE.RESOLVED': 'closed',
};

/**
 * A dispute names the payment by the CAPTURE id (`seller_transaction_id`), and
 * our reference only where PayPal copied it. Whoever has neither is left for
 * the processor to report, never guessed from the amount.
 */
function mapDispute(event: PayPalWebhookEvent, providerEventId: string, eventType: string): VerifiedPaymentEvent {
  const resource = event.resource ?? {};
  const transaction = resource.disputed_transactions?.[0];
  const money = amountOf(resource.dispute_amount);
  const phase = DISPUTE_PHASE[eventType];
  const outcome = resource.dispute_outcome?.outcome_code;
  // Only the two outcomes that leave the money with us are `won`. Any other,
  // or one PayPal adds later, stays with a person under its own name.
  const status = phase !== 'closed' ? resource.status
    : outcome === 'RESOLVED_SELLER_FAVOUR' || outcome === 'CANCELED_BY_BUYER' ? 'won'
      : outcome ?? resource.status;
  return {
    provider: 'paypal',
    providerEventId,
    eventType,
    eventTime: typeof event.create_time === 'string' ? event.create_time : undefined,
    captureId: transaction?.seller_transaction_id ? String(transaction.seller_transaction_id) : undefined,
    reference: [transaction?.custom, transaction?.invoice_number].find((v) => typeof v === 'string' && BOOKING_REFERENCE.test(v)),
    amountCents: money?.amountCents,
    currency: money?.currency,
    state: phase ? 'disputed' : 'unknown',
    dispute: phase ? { phase, status, id: resource.dispute_id } : undefined,
    payload: sanitize(event),
  };
}

function refundDidNotHappen(eventType: string, status: string | undefined): boolean {
  return eventType === 'PAYMENT.CAPTURE.REFUNDED' && (status === 'FAILED' || status === 'CANCELLED');
}

function stateFromEventType(eventType: string, status: PayPalCaptureStatus | undefined): PaymentState {
  switch (eventType) {
    case 'PAYMENT.CAPTURE.COMPLETED':
      // Trust the resource's own status over the event name where they differ;
      // the event name is a routing label, the status is the fact.
      return status ? stateFromCaptureStatus(status) : 'paid';
    // Two names in PayPal's reference for one fact: DENIED (v1), DECLINED (v2).
    case 'PAYMENT.CAPTURE.DENIED':
    case 'PAYMENT.CAPTURE.DECLINED':
      return 'denied';
    case 'PAYMENT.CAPTURE.PENDING':
      return 'capture_pending';
    case 'PAYMENT.CAPTURE.REFUNDED':
      // The resource is the REFUND, with a refund's status. A pending one is
      // not money returned yet; PayPal reports it again when it completes.
      return refundDidNotHappen(eventType, status) || status === 'PENDING' ? 'unknown' : 'refunded';
    case 'PAYMENT.CAPTURE.REVERSED':
      return 'disputed';
    case 'CHECKOUT.ORDER.APPROVED':
      return 'approved';
    default:
      return 'unknown';
  }
}

/**
 * What of a PayPal event may be persisted.
 *
 * An ALLOW LIST, so a field PayPal adds later cannot leak by being forgotten
 * — the same rule the booking logger uses. What is deliberately dropped:
 * `payer` (name, email, payer id, address), `payment_source` (the last four
 * digits of a card and its brand), `shipping`, and `links` (which carry
 * absolute API URLs).
 *
 * What is kept is what reconciliation needs: ids, an amount, a status, a time,
 * the fee PayPal kept, and which capture a dispute is about. Of a dispute's
 * `custom` and `invoice_number` only a value shaped like our own reference.
 */
export function sanitize(event: PayPalWebhookEvent): Record<string, unknown> {
  const resource = event.resource ?? {};
  return {
    id: event.id,
    event_type: event.event_type,
    create_time: event.create_time,
    resource_type: event.resource_type,
    resource: {
      id: resource.id,
      status: resource.status,
      custom_id: resource.custom_id,
      invoice_id: resource.invoice_id,
      final_capture: resource.final_capture,
      create_time: resource.create_time,
      amount: resource.amount
        ? { currency_code: resource.amount.currency_code, value: resource.amount.value }
        : undefined,
      supplementary_data: resource.supplementary_data?.related_ids?.order_id
        ? { related_ids: { order_id: resource.supplementary_data.related_ids.order_id } }
        : undefined,
      seller_receivable_breakdown: resource.seller_receivable_breakdown
        ? {
            gross_amount: keptAmount(resource.seller_receivable_breakdown.gross_amount),
            paypal_fee: keptAmount(resource.seller_receivable_breakdown.paypal_fee),
            net_amount: keptAmount(resource.seller_receivable_breakdown.net_amount),
          }
        : undefined,
      dispute_id: resource.dispute_id,
      dispute_amount: keptAmount(resource.dispute_amount),
      dispute_outcome: resource.dispute_outcome?.outcome_code ? { outcome_code: resource.dispute_outcome.outcome_code } : undefined,
      disputed_transactions: resource.disputed_transactions?.slice(0, 5).map((t) => ({
        seller_transaction_id: t.seller_transaction_id,
        custom: t.custom && BOOKING_REFERENCE.test(t.custom) ? t.custom : undefined,
        invoice_number: t.invoice_number && BOOKING_REFERENCE.test(t.invoice_number) ? t.invoice_number : undefined,
      })),
    },
  };
}

function keptAmount(amount: PayPalAmount | undefined): PayPalAmount | undefined {
  return amount ? { currency_code: amount.currency_code, value: amount.value } : undefined;
}
