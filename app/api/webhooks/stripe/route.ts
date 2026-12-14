/**
 * POST /api/webhooks/stripe
 *
 * The ONE Stripe ingress. There is no Edge Function counterpart and there
 * must never be a second registered endpoint for the same events.
 *
 * ── The contract with Stripe ─────────────────────────────────────────────
 * Verify the `Stripe-Signature` header against the RAW request body with
 * Stripe's own verifier (see the adapter), store the verified event in the
 * same inbox PayPal's events go to, answer 2xx fast. A 5xx when the event
 * could not be stored, so Stripe redelivers. Nothing slow before the answer:
 * processing runs from the inbox through `processPaymentEvent`, the same path
 * every PayPal event takes.
 *
 * ── Events that are not BoLaGio's ────────────────────────────────────────
 * A Stripe account can carry payments that are not direct bookings. Those
 * events are verified, acknowledged and DROPPED — not stored — so the
 * booking inbox never holds another business's payment data:
 *   payment_intent.*  ours only if its metadata says so (reference + this
 *                     environment, both written by `createOrder`);
 *   refund.*, charge.dispute.*
 *                     ours only if the PaymentIntent is one of our attempts.
 */

import type { NextRequest } from 'next/server';
import { createLogger } from '@/lib/booking/logger';
import { requireBackend } from '@/lib/booking/http';
import { observeIntegration, recordPaymentEvent } from '@/lib/booking/commands';
import { findAttemptByObject } from '@/lib/booking/payment-attempts';
import { appEnvironment } from '@/lib/config/environment';
import { BOOKING_REFERENCE_PATTERN } from '@/lib/booking/reference';
import { paymentAdapter } from '@/lib/payments';
import type { VerifiedPaymentEvent } from '@/lib/payments/provider';
import { sanitizeStripeEvent, type StripeEventLike } from '@/lib/payments/stripe/mapper';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MAX_BODY_BYTES = 256_000;
const REFERENCE_RE = BOOKING_REFERENCE_PATTERN;

export async function POST(request: NextRequest) {
  const logger = createLogger(request);

  try {
    requireBackend();

    // The RAW body. Read once, as text, and never re-serialised before the
    // signature is checked over it.
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return accepted();

    let parsed: StripeEventLike;
    try {
      parsed = JSON.parse(raw) as StripeEventLike;
    } catch {
      return accepted();
    }
    const providerEventId = typeof parsed.id === 'string' ? parsed.id : '';
    const eventType = typeof parsed.type === 'string' ? parsed.type : '';
    if (!providerEventId || !eventType) return accepted();

    const verified = await paymentAdapter('stripe').verifyWebhook({ rawBody: raw, headers: request.headers });

    if (!verified) {
      // Stored as 'failed' (allow-listed fields only) and never processed —
      // so "the signing secret is wrong" and "someone is posting forged
      // events" are both visible. 200: a forger learns nothing.
      await recordPaymentEvent({
        provider: 'stripe',
        providerEventId,
        eventType,
        verification: 'failed',
        payload: sanitizeStripeEvent(parsed),
      }).catch(() => undefined);
      logger.warn('webhook.stripe', { eventId: providerEventId, eventType, verification: 'failed' });
      return accepted();
    }

    if (!(await isBolagioEvent(verified, parsed))) {
      logger.info('webhook.stripe', { eventId: verified.providerEventId, eventType: verified.eventType, outcome: 'not_bolagio' });
      return accepted();
    }

    const stored = await recordPaymentEvent({
      provider: 'stripe',
      providerEventId: verified.providerEventId,
      eventType: verified.eventType,
      verification: 'verified',
      payload: verified.payload,
      eventTime: verified.eventTime,
      transmissionTime: signatureTime(request.headers.get('stripe-signature')),
      orderId: verified.orderId,
      captureId: verified.captureId,
      reference: verified.reference,
      amountCents: verified.amountCents,
      currency: verified.currency,
    });

    observeIntegration('stripe', 'last_verified_webhook', verified.eventType);
    logger.info('webhook.stripe', {
      eventId: verified.providerEventId,
      eventType: verified.eventType,
      reference: verified.reference,
      duplicate: stored.duplicate,
      verification: 'verified',
    });
    return accepted();
  } catch (cause) {
    // Not stored → 500 → Stripe redelivers. Losing a payment notification
    // silently is the outcome this endpoint exists to prevent.
    logger.error('webhook.stripe', cause);
    return new Response(null, { status: 500 });
  }
}

async function isBolagioEvent(event: VerifiedPaymentEvent, raw: StripeEventLike): Promise<boolean> {
  if (event.eventType.startsWith('payment_intent.')) {
    const metadata = (raw.data?.object as { metadata?: Record<string, unknown> } | undefined)?.metadata;
    return (
      typeof metadata?.reference === 'string' &&
      REFERENCE_RE.test(metadata.reference) &&
      metadata.environment === appEnvironment()
    );
  }
  if (event.eventType.startsWith('refund.') || event.eventType.startsWith('charge.dispute.')) {
    if (!event.orderId) return false;
    // A database failure throws → 500 → redelivery. Never "not ours" by error.
    return (await findAttemptByObject('stripe', event.orderId)) !== null;
  }
  return false;
}

/** The `t=` of the Stripe-Signature header, as ISO — already validated by the verifier. */
function signatureTime(header: string | null): string | undefined {
  const t = header?.split(',').find((part) => part.startsWith('t='))?.slice(2);
  const seconds = t && /^\d{9,11}$/.test(t) ? Number(t) : NaN;
  return Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : undefined;
}

function accepted(): Response {
  return new Response(JSON.stringify({ received: true }), {
    status: 200,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}
