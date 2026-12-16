import 'server-only';
import { z } from 'zod';
import { atelierConfig } from './config';
import { deriveAvailability } from './availability';
import {
  attachCheckoutSession,
  cancelPendingOrderById,
  createOrderWithHold,
  getPublicEdition,
  getSetting,
} from './repository';
import { createCheckoutSession } from './stripe';
import { termsHref } from './terms';
import { AtelierError } from './types';

/**
 * Starting a checkout. The browser sends WHICH edition, HOW MANY seats and
 * WHO is coming — never a price, currency, VAT rate, hold length or
 * provider. Everything authoritative is read on the server and again inside
 * `create_order_with_hold`.
 */
export const checkoutInput = z.object({
  edition: z.string().regex(/^[a-z0-9][a-z0-9-]{2,80}$/),
  quantity: z.number().int().min(1).max(20),
  firstName: z.string().trim().min(1).max(120),
  lastName: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(200),
  locale: z.enum(['de', 'en']).default('de'),
  acceptTerms: z.literal(true),
  marketingConsent: z.boolean().default(false),
  /** Honeypot: humans leave it empty. */
  website: z.string().max(0).optional(),
}).strict();

export type CheckoutInput = z.infer<typeof checkoutInput>;

export async function startCheckout(body: unknown, baseUrl: string): Promise<{ url: string; orderNumber: string }> {
  const config = atelierConfig();
  if (!config.salesPermitted) throw new AtelierError('sales_closed');

  const parsed = checkoutInput.safeParse(body);
  if (!parsed.success) throw new AtelierError('invalid_input');
  const input = parsed.data;

  const edition = await getPublicEdition(input.edition, false);
  if (!edition) throw new AtelierError('edition_not_found');
  const availability = deriveAvailability(edition);
  if (!availability.bookable) {
    throw availability.state === 'sold_out' ? new AtelierError('capacity', 0) : new AtelierError('not_on_sale');
  }
  if (input.quantity > edition.maxPerOrder) throw new AtelierError('quantity_limit');

  const [termsVersion, termsUrl] = await Promise.all([getSetting<string>('sales.terms_version'), getSetting<string>('sales.terms_url')]);
  // No sale against conditions the guest cannot read (lib/atelier/terms.ts).
  if (!termsVersion || typeof termsVersion !== 'string' || !termsHref(termsUrl)) throw new AtelierError('terms_not_configured');

  const order = await createOrderWithHold({
    editionId: edition.id,
    quantity: input.quantity,
    firstName: input.firstName,
    lastName: input.lastName,
    email: input.email,
    locale: input.locale,
    marketingConsent: input.marketingConsent,
    termsVersion,
    livemode: config.stripe.mode === 'live',
  });

  let session: { id: string; url: string };
  try {
    session = await createCheckoutSession({
      orderId: order.id,
      orderNumber: order.order_number,
      editionId: edition.id,
      editionSlug: edition.slug,
      productName: `${edition.title[input.locale]} · ${new Intl.DateTimeFormat(input.locale === 'de' ? 'de-DE' : 'en-GB', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Europe/Berlin',
      }).format(new Date(edition.startsAt))}`,
      // The ORDER's price — which the database copied from the edition.
      unitAmountCents: order.unit_price_cents,
      quantity: order.quantity,
      email: order.email,
      locale: input.locale,
      successUrl: `${baseUrl}/atelier/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${baseUrl}/atelier/checkout/cancelled?edition=${encodeURIComponent(edition.slug)}`,
      // 31 minutes: Stripe's 30-minute minimum, safely inside the 35-minute hold.
      expiresAt: Math.floor(Date.now() / 1000) + 31 * 60,
    });
  } catch (cause) {
    // Stripe refused or did not answer: release the seats at once. The
    // idempotency key means a retry of this same order can never make two sessions.
    await cancelPendingOrderById(order.id).catch(() => undefined);
    console.error('[atelier] checkout session failed', cause instanceof Error ? cause.name : 'unknown');
    throw new AtelierError('payment_unavailable');
  }

  if (!isStripeCheckoutUrl(session.url, config.stripe.simulatorUrl)) {
    await cancelPendingOrderById(order.id).catch(() => undefined);
    console.error('[atelier] checkout session URL is not a Stripe Checkout URL');
    throw new AtelierError('payment_unavailable');
  }

  await attachCheckoutSession(order.id, session.id);
  return { url: session.url, orderNumber: order.order_number };
}

/**
 * The browser is only ever sent to Stripe's own hosted Checkout — or, on a
 * local test stack, to the simulator's page. Anything else is refused.
 */
export function isStripeCheckoutUrl(raw: string, simulatorUrl?: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (simulatorUrl) {
    const sim = new URL(simulatorUrl);
    return u.origin === sim.origin && u.pathname.startsWith('/__sim/checkout/');
  }
  return u.protocol === 'https:' && u.hostname === 'checkout.stripe.com' && !u.username && !u.password;
}
