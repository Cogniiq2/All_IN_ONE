import 'server-only';
import Stripe from 'stripe';
import { atelierConfig } from './config';

/**
 * The Atelier's own Stripe client — its own restricted key, its own webhook
 * secret, its own endpoint. Never the accommodation client
 * (lib/payments/stripe/client.ts), and never its key: config.ts refuses a
 * deployment in which the two are equal.
 *
 * Settings mirror the accommodation client: platform fetch (Workers), no
 * silent SDK retries, pinned API version, no telemetry. Nothing logged here
 * carries a key, a session URL or a guest field.
 */
export const ATELIER_STRIPE_API_VERSION = '2026-11-18.endive' as const;

/** The metadata namespace both handlers filter on. */
export const ATELIER_AREA = 'atelier' as const;

let cached: { key: string; sim?: string; client: Stripe } | null = null;

export function atelierStripe(): Stripe {
  const c = atelierConfig();
  if (!c.stripe.configured || !c.stripe.secretKey) throw new Error('Atelier Stripe is not configured');
  if (cached && cached.key === c.stripe.secretKey && cached.sim === c.stripe.simulatorUrl) return cached.client;
  const sim = c.stripe.simulatorUrl ? new URL(c.stripe.simulatorUrl) : null;
  const client = new Stripe(c.stripe.secretKey, {
    apiVersion: ATELIER_STRIPE_API_VERSION as Stripe.StripeConfig['apiVersion'],
    httpClient: Stripe.createFetchHttpClient(),
    maxNetworkRetries: 0,
    timeout: 15_000,
    telemetry: false,
    appInfo: { name: 'BoLaGio Atelier' },
    ...(sim
      ? {
          host: sim.hostname,
          port: sim.port || (sim.protocol === 'https:' ? 443 : 80),
          protocol: sim.protocol === 'https:' ? ('https' as const) : ('http' as const),
        }
      : {}),
  });
  cached = { key: c.stripe.secretKey, sim: c.stripe.simulatorUrl, client };
  return client;
}

const cryptoProvider = Stripe.createSubtleCryptoProvider();

/** Stripe's own verifier over the RAW body. Throws on any mismatch. */
export async function verifyAtelierWebhook(raw: string, signature: string | null, secret: string): Promise<Stripe.Event> {
  if (!signature) throw new Error('missing signature');
  return Stripe.webhooks.constructEventAsync(raw, signature, secret, 300, cryptoProvider);
}

export interface CheckoutSessionInput {
  orderId: string;
  orderNumber: string;
  editionId: string;
  editionSlug: string;
  productName: string;
  unitAmountCents: number;
  quantity: number;
  email: string;
  locale: 'de' | 'en';
  successUrl: string;
  cancelUrl: string;
  /** Unix seconds; ≥ 30 min from now (Stripe's minimum), before the hold ends. */
  expiresAt: number;
}

/** The exact parameters sent to Stripe. Pure, so a test can pin every field. */
export function checkoutSessionParams(i: CheckoutSessionInput): Stripe.Checkout.SessionCreateParams {
  const metadata = {
    bolagio_area: ATELIER_AREA,
    atelier_order: i.orderNumber,
    atelier_order_id: i.orderId,
    atelier_edition: i.editionSlug,
  };
  return {
    mode: 'payment',
    // Cards, including Apple Pay / Google Pay wallets. No delayed-settlement
    // methods (SEPA debit, Klarna, bank transfer): they need their own
    // evaluation (standing rule), and a ticket must not issue on a promise.
    allowed_payment_method_types: ['card'],
    line_items: [
      {
        quantity: i.quantity,
        price_data: {
          currency: 'eur',
          unit_amount: i.unitAmountCents,
          tax_behavior: 'inclusive',
          product_data: { name: i.productName },
        },
      },
    ],
    customer_email: i.email,
    customer_creation: 'if_required',
    client_reference_id: i.orderId,
    locale: i.locale,
    expires_at: i.expiresAt,
    success_url: i.successUrl,
    cancel_url: i.cancelUrl,
    metadata,
    // The PaymentIntent carries the namespace too: the accommodation webhook
    // ignores payment_intent.* without a BLG- reference, and this one
    // ignores anything without bolagio_area=atelier. No guest data here.
    payment_intent_data: { metadata, description: `BoLaGio Atelier ${i.orderNumber}` },
  };
}

export async function createCheckoutSession(i: CheckoutSessionInput): Promise<{ id: string; url: string }> {
  const session = await atelierStripe().checkout.sessions.create(checkoutSessionParams(i), {
    idempotencyKey: `atelier-checkout-${i.orderId}`,
  });
  if (!session.url) throw new Error('Stripe returned a session without a URL');
  return { id: session.id, url: session.url };
}

export async function createRefund(paymentIntent: string, amountCents: number, refundRowId: string): Promise<{ id: string; status: string }> {
  const refund = await atelierStripe().refunds.create(
    { payment_intent: paymentIntent, amount: amountCents, metadata: { bolagio_area: ATELIER_AREA, atelier_refund: refundRowId } },
    { idempotencyKey: `atelier-refund-${refundRowId}` },
  );
  return { id: refund.id, status: refund.status ?? 'pending' };
}

export type ExpireSessionOutcome = 'expired' | 'complete' | 'already_closed';

/**
 * Close an open Checkout Session so nobody can still pay for an evening that
 * was cancelled (A-01). Only an `open` session is expired; a `complete` one
 * is reported so the caller can treat the payment through the normal
 * webhook (which now refuses to issue tickets for an unpublished evening);
 * an `expired` one needs nothing. Errors propagate — the caller records them.
 */
export async function expireCheckoutSession(sessionId: string): Promise<ExpireSessionOutcome> {
  const stripe = atelierStripe();
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  if (session.status === 'complete') return 'complete';
  if (session.status !== 'open') return 'already_closed';
  const expired = await stripe.checkout.sessions.expire(sessionId);
  // A payment can complete between retrieve and expire; Stripe then refuses
  // the expiry with an error (propagated) or reports the final status.
  return expired.status === 'complete' ? 'complete' : 'expired';
}
