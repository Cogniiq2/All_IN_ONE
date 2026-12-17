/**
 * POST /api/atelier/webhooks/stripe — the Atelier's Stripe ingress.
 *
 * Separate endpoint, separate signing secret (ATELIER_STRIPE_WEBHOOK_SECRET),
 * separate handler from /api/webhooks/stripe. Subscribe it ONLY to:
 *   checkout.session.completed, checkout.session.expired,
 *   checkout.session.async_payment_succeeded, checkout.session.async_payment_failed,
 *   refund.created, refund.updated, refund.failed
 *
 * Contract: verify the signature over the RAW body with Stripe's verifier;
 * claim the event in atelier.stripe_events; process; 200. Any failure → the
 * event row is marked failed and the answer is 500, so Stripe redelivers and
 * the redelivery is processed (a failed row can be claimed again). Ticket
 * issuance is idempotent on the order, so a replay never issues twice.
 */
import { atelierConfig } from '@/lib/atelier/config';
import { verifyAtelierWebhook } from '@/lib/atelier/stripe';
import { handleAtelierEvent } from '@/lib/atelier/webhook';
import {
  cancelPendingOrder,
  claimStripeEvent,
  confirmOrderPaid,
  finishStripeEvent,
  orderByPaymentIntent,
  recordRefund,
} from '@/lib/atelier/repository';
import { deliverPendingEmails } from '@/lib/atelier/email/outbox';
import { notifyWaitlistForFreedSeats } from '@/lib/atelier/waitlist';
import { captureFeeAfterPayment } from '@/lib/atelier/fees';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MAX_BODY_BYTES = 256_000;

export async function POST(request: Request) {
  const config = atelierConfig();
  if (!config.database.configured || !config.stripe.webhookSecret || !config.stripe.mode) {
    // Not configured: refuse loudly, so a mis-pointed endpoint shows in Stripe as failing.
    return new Response(null, { status: 503 });
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return new Response(null, { status: 413 });

  let event;
  try {
    event = await verifyAtelierWebhook(raw, request.headers.get('stripe-signature'), config.stripe.webhookSecret);
  } catch {
    return new Response(null, { status: 400 });
  }

  try {
    const claimed = await claimStripeEvent(event.id, event.type, event.livemode);
    if (!claimed) return ok({ duplicate: true });

    try {
      const result = await handleAtelierEvent(event, {
        livemode: config.stripe.mode === 'live',
        confirmOrderPaid,
        cancelPendingOrder,
        recordRefund,
        orderByPaymentIntent,
      });
      await finishStripeEvent(event.id, result.status === 'processed' ? 'processed' : 'ignored', result.detail);
      if (result.status === 'processed') {
        // Seats given back (released hold, full refund): the waitlist's next
        // batch (A-12, D-7). Best effort — the event is already recorded.
        if (result.freed) await notifyWaitlistForFreedSeats(result.freed).catch(() => undefined);
        // Best effort: the outbox keeps anything not sent; the cron retries.
        await deliverPendingEmails({ limit: 5 }).catch(() => undefined);
        // Stripe's own fee for the verified payment (M-01): a read-only GET,
        // last, bounded by a short timeout. Whatever happens here changes no
        // order, ticket or email and not this answer; the cron retries.
        if (result.paid) await captureFeeAfterPayment(result.paid.paymentIntent).catch(() => undefined);
      }
      return ok({ status: result.status });
    } catch (cause) {
      await finishStripeEvent(event.id, 'failed', cause instanceof Error ? cause.name : 'error').catch(() => undefined);
      throw cause;
    }
  } catch (cause) {
    console.error('[atelier] webhook failed', event.type, cause instanceof Error ? cause.name : 'unknown');
    return new Response(null, { status: 500 });
  }
}

function ok(body: Record<string, unknown>): Response {
  return new Response(JSON.stringify({ received: true, ...body }), {
    status: 200,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}
