import 'server-only';

/**
 * The Stripe adapter — PaymentIntents with MANUAL capture.
 *
 * ── The sequence it serves (ADR-001) ─────────────────────────────────────
 *   1. authoritative quote (Beds24)        4. server revalidates payment + hold
 *   2. verified Beds24 inventory hold      5. THIS SERVER captures
 *   3. guest authorises in Stripe's UI     6. verified Beds24 finalisation
 *                                          7. guest confirmation
 * `capture_method: 'manual'` is what makes step 3 an AUTHORISATION and not a
 * charge: Stripe's browser SDK can confirm the PaymentIntent, it cannot
 * capture it. Only `captureOrder` here moves money, and the service calls it
 * only after `revalidateBeforeCapture` has re-read both authorities.
 *
 * ── Card only ────────────────────────────────────────────────────────────
 * `allowed_payment_method_types: ['card']` (the pinned API version's name
 * for what older versions called `payment_method_types`). Apple Pay and Google Pay are cards to
 * Stripe and ride on this. SEPA debit, Klarna and every other delayed-
 * settlement method are deliberately NOT enabled: their "succeeded" arrives
 * days later, which this state machine has not been evaluated for.
 *
 * ── No guest data at Stripe beyond what the card itself carries ──────────
 * Metadata is the BoLaGio reference, the attempt id, the quote hash and the
 * environment. No name, no email, no address, no dates of birth.
 */

import { stripeConfig } from '@/lib/booking/config';
import { appEnvironment } from '@/lib/config/environment';
import {
  PaymentProviderError,
  type CancelRequest,
  type CaptureRequest,
  type CreateOrderRequest,
  type PaymentProviderAdapter,
  type ProviderOrder,
  type ProviderRefund,
  type RefundRequest,
  type VerifiedPaymentEvent,
} from '@/lib/payments/provider';
import { stripeCall, stripeClient, stripeCrypto } from '@/lib/payments/stripe/client';
import {
  mapIntent,
  mapRefund,
  mapStripeEvent,
  type StripeEventLike,
  type StripeIntentLike,
  type StripeRefundLike,
} from '@/lib/payments/stripe/mapper';

/**
 * Currencies whose Stripe minor unit is the hundredth. Anything else is
 * refused rather than converted: a zero-decimal currency would be charged
 * 100× the quote.
 */
const TWO_DECIMAL = new Set(['EUR', 'CHF', 'GBP', 'USD']);

/** Stripe's documented webhook timestamp tolerance, in seconds. */
const WEBHOOK_TOLERANCE_S = 300;

/** Stripe idempotency keys are at most 255 characters. */
function idem(requestId: string): string {
  return `bolagio:${requestId}`.slice(0, 255);
}

/** Read with the Charge and its refunds, so a lost refund outcome can be reconciled. */
const RETRIEVE_EXPAND = ['latest_charge.refunds'];

/** "Not in a state to do that" — the caller reads the intent to learn what is true. */
function isUnexpectedState(cause: unknown): boolean {
  return cause instanceof PaymentProviderError && cause.code === 'rejected' && cause.issue === 'payment_intent_unexpected_state';
}

/**
 * Stripe's codes that are about the REQUEST, not the money. Everything else
 * a 4xx carries on capture is read as a decline (the safer direction:
 * `payment_failed` keeps the hold).
 */
const STRIPE_NOT_A_DECLINE = new Set([
  'payment_intent_unexpected_state',
  'idempotency_error',
  'parameter_invalid_integer',
  'parameter_missing',
  'parameter_unknown',
  'parameter_invalid_empty',
  'resource_missing',
  'amount_too_small',
  'amount_too_large',
]);

export const stripeAdapter: PaymentProviderAdapter = {
  name: 'stripe',

  get mode() {
    return stripeConfig().mode === 'live' ? 'live' : 'sandbox';
  },

  async createOrder(request: CreateOrderRequest): Promise<ProviderOrder> {
    const currency = request.currency.toUpperCase();
    if (!TWO_DECIMAL.has(currency)) {
      throw new PaymentProviderError('rejected', `currency ${currency} is not supported for Stripe`, 'currency_not_supported');
    }
    if (!Number.isInteger(request.amountCents) || request.amountCents <= 0) {
      throw new PaymentProviderError('rejected', 'amount must be a positive integer of minor units', 'amount_invalid');
    }
    const stripe = stripeClient();
    const intent = await stripeCall('POST payment_intents', () =>
      stripe.paymentIntents.create(
        {
          amount: request.amountCents,
          currency: currency.toLowerCase(),
          capture_method: 'manual',
          allowed_payment_method_types: ['card'],
          description: request.description.slice(0, 200),
          metadata: {
            reference: request.reference,
            ...(request.attemptId ? { attempt_id: request.attemptId } : {}),
            ...(request.quoteHash ? { quote_hash: request.quoteHash.slice(0, 64) } : {}),
            environment: appEnvironment(),
          },
        },
        // Deterministic per attempt: a retried create returns Stripe's FIRST
        // PaymentIntent, never a second one.
        { idempotencyKey: idem(request.requestId) }
      )
    );
    const order = mapIntent(intent as unknown as StripeIntentLike);
    if (!order.orderId || !order.clientSecret) {
      throw new PaymentProviderError('unavailable', 'Stripe create returned no PaymentIntent id or client secret');
    }
    return order;
  },

  async getOrder(orderId: string): Promise<ProviderOrder> {
    const stripe = stripeClient();
    const intent = await stripeCall('GET payment_intent', () =>
      stripe.paymentIntents.retrieve(orderId, { expand: RETRIEVE_EXPAND })
    );
    return mapIntent(intent as unknown as StripeIntentLike);
  },

  async captureOrder(request: CaptureRequest): Promise<ProviderOrder> {
    const stripe = stripeClient();
    try {
      const intent = await stripeCall('POST payment_intent capture', () =>
        // No amount: the FULL authorised amount, which revalidation has just
        // proven equals the attempt's amount. A partial capture is not a
        // path this system has.
        stripe.paymentIntents.capture(request.orderId, {}, { idempotencyKey: idem(request.requestId) })
      );
      return mapIntent(intent as unknown as StripeIntentLike);
    } catch (cause) {
      // Already captured (a second tab), or no longer capturable: read and
      // report what is true. Never a second attempt at the money.
      if (isUnexpectedState(cause)) return this.getOrder(request.orderId);
      throw cause;
    }
  },

  async cancelOrder(request: CancelRequest): Promise<ProviderOrder> {
    const stripe = stripeClient();
    try {
      const intent = await stripeCall('POST payment_intent cancel', () =>
        stripe.paymentIntents.cancel(
          request.orderId,
          { cancellation_reason: request.reason ?? 'abandoned' },
          { idempotencyKey: idem(request.requestId) }
        )
      );
      return mapIntent(intent as unknown as StripeIntentLike);
    } catch (cause) {
      // Already cancelled — or already captured, which the caller MUST see.
      if (isUnexpectedState(cause)) return this.getOrder(request.orderId);
      throw cause;
    }
  },

  async refund(request: RefundRequest): Promise<ProviderRefund> {
    const stripe = stripeClient();
    const refund = await stripeCall('POST refunds', () =>
      stripe.refunds.create(
        {
          // The capture id IS the Charge (`latest_charge` of the intent).
          charge: request.captureId,
          amount: request.amountCents,
          // Free-text reasons are not sent: they are ours, not Stripe's
          // closed vocabulary, and may contain a guest's words.
          metadata: { requested_by: 'bolagio' },
        },
        { idempotencyKey: idem(request.requestId) }
      )
    );
    const mapped = mapRefund(refund as unknown as StripeRefundLike, {
      amountCents: request.amountCents,
      currency: request.currency.toUpperCase(),
    });
    if (mapped.refunded.currency !== request.currency.toUpperCase()) {
      // Stripe refunds in the charge's currency. A mismatch means the capture
      // was not what we think it was; never record it as our refund.
      return { ...mapped, state: 'unknown' };
    }
    return mapped;
  },

  /**
   * Verify with Stripe's OWN verifier, against the RAW body.
   *
   * `constructEventAsync` checks the `Stripe-Signature` HMAC (v1, SHA-256)
   * over `timestamp.rawBody` with the endpoint's signing secret, in constant
   * time, and refuses a timestamp outside the tolerance (replay). Nothing here
   * re-implements any of that. The body is never re-serialised before
   * verification — re-serialising changes the bytes and breaks the HMAC.
   *
   * A verified event whose `livemode` contradicts STRIPE_MODE is refused: a
   * test event must never move a live booking, nor the reverse.
   */
  async verifyWebhook({ rawBody, headers }): Promise<VerifiedPaymentEvent | null> {
    const config = stripeConfig();
    if (config.problem || !config.webhookSecret) {
      throw new PaymentProviderError('not_configured', 'STRIPE_WEBHOOK_SECRET is not configured');
    }
    const signature = headers.get('stripe-signature');
    if (!signature) return null;

    let event: StripeEventLike;
    try {
      event = (await stripeClient().webhooks.constructEventAsync(
        rawBody,
        signature,
        config.webhookSecret,
        WEBHOOK_TOLERANCE_S,
        stripeCrypto
      )) as unknown as StripeEventLike;
    } catch {
      return null;
    }
    if (event.livemode !== (config.mode === 'live')) return null;
    return mapStripeEvent(event);
  },

  /**
   * A card decline (`card:*`) is a fact about the payment; a refused request
   * (`payment_intent_unexpected_state`, a bad parameter) is a fact about the
   * call. An unrecognised 4xx is read as a decline — the safer direction.
   */
  isPaymentDecline(error: PaymentProviderError): boolean {
    if (error.code !== 'rejected') return false;
    if (!error.issue) return true;
    if (error.issue.startsWith('card:')) return true;
    return !STRIPE_NOT_A_DECLINE.has(error.issue);
  },

  mapStoredEvent(payload: unknown): VerifiedPaymentEvent | null {
    if (!payload || typeof payload !== 'object') return null;
    return mapStripeEvent(payload as StripeEventLike);
  },
};
