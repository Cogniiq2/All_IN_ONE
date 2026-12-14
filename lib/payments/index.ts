import 'server-only';

/**
 * Which payment adapter answers.
 *
 * PayPal always; Stripe when fully configured. The seam exists because the second one always arrives,
 * and because keeping `paypal` out of the service layer costs nothing now and
 * a great deal later.
 *
 * There is no fallback edge in this function and no mock adapter: a payment
 * system that quietly succeeds without a provider is worse than one that
 * refuses, because the failure surfaces as a guest who believes they have paid.
 */

import { paypalAdapter } from '@/lib/payments/paypal/provider';
import { stripeAdapter } from '@/lib/payments/stripe/provider';
import { stripeConfig } from '@/lib/booking/config';
import type { PaymentProviderAdapter } from '@/lib/payments/provider';
import type { PaymentProvider } from '@/lib/booking/types';
import { PaymentProviderError } from '@/lib/payments/provider';

/**
 * The providers a guest may choose on THIS deployment, decided on the server.
 * A provider name from a browser is checked against this list and nothing
 * else; an unknown or disabled name is refused, never mapped to a default.
 */
export function enabledPaymentProviders(): readonly PaymentProvider[] {
  // Stripe is offered only when its WHOLE configuration is present and
  // self-consistent (mode, secret, publishable key, webhook secret, prefixes
  // agreeing with the mode, never live outside production). Half a Stripe
  // configuration is no Stripe at all.
  return stripeConfig().problem === null ? ['paypal', 'stripe'] : ['paypal'];
}

export function isEnabledPaymentProvider(value: unknown): value is PaymentProvider {
  return typeof value === 'string' && (enabledPaymentProviders() as readonly string[]).includes(value);
}

export function paymentAdapter(provider: PaymentProvider = 'paypal'): PaymentProviderAdapter {
  if (provider === 'paypal') return paypalAdapter;
  // Returned even when Stripe is not (or no longer) configured: an EXISTING
  // Stripe booking must still be readable, refundable and reconcilable, and
  // every call through the client fails closed with `not_configured` when
  // the configuration is incomplete. NEW orders are gated by
  // `enabledPaymentProviders()`, never by this function.
  if (provider === 'stripe') return stripeAdapter;
  // Never a silent fallback: a guest who chose a card must not be handed a
  // PayPal page.
  throw new PaymentProviderError('not_configured', `payment provider "${provider}" is not implemented`);
}

export { PaymentProviderError } from '@/lib/payments/provider';
export type {
  PaymentProviderAdapter,
  ProviderOrder,
  VerifiedPaymentEvent,
} from '@/lib/payments/provider';
