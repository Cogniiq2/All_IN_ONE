/**
 * GET /api/booking/payment/config
 *
 *   → { providers: ["paypal", "stripe"?], currency,
 *       paypal?: { clientId, mode }, stripe?: { publishableKey, mode },
 *       provider: "paypal", clientId, mode }        ← PayPal, flat, for pages
 *                                                     loaded before this shape
 *
 * What the payment step needs to offer the methods this deployment can
 * actually execute, and to load each provider's own script. Nothing else.
 *
 * `providers` is the server's list (`enabledPaymentProviders()`), filtered to
 * the ones whose browser half is present. The guest's browser offers exactly
 * these; the order route refuses anything else independently.
 *
 * ── Why a route rather than a NEXT_PUBLIC_ variable ──────────────────────
 * Three reasons, and the third is the important one.
 *
 *  1. The mode and the client id cannot drift apart between build time and
 *     run time, because they are read from the same `paypalConfig()` call.
 *  2. Changing PayPal credentials does not require a rebuild.
 *  3. A deployment with the launch gate off serves NO client id at all, so the
 *     SDK cannot be loaded and no payment UI can appear — even on a stale page
 *     someone left open. A NEXT_PUBLIC_ variable is baked into every bundle
 *     and cannot be withdrawn.
 *
 * The PayPal client id and the Stripe publishable key are genuinely public:
 * they identify the merchant and authorise nothing. No secret is read by this
 * route — `stripePublishableKey()` returns the key only when the WHOLE Stripe
 * configuration (secret, webhook secret, mode, prefixes) is consistent.
 */

import type { NextRequest } from 'next/server';
import { createLogger } from '@/lib/booking/logger';
import { bookingErrorResponse, bookingJson, clientKey, rateLimit } from '@/lib/booking/http';
import { paypalConfig, stripeMode, stripePublishableKey } from '@/lib/booking/config';
import { enabledPaymentProviders } from '@/lib/payments';
import type { PaymentProvider } from '@/lib/booking/types';
import { directBookingFor } from '@/lib/booking/tester';
import { BookingError } from '@/lib/booking/service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const logger = createLogger(request);
  try {
    rateLimit(clientKey(request, 'payment-config'), 60, 60_000);

    if (!(await directBookingFor(request))) throw new BookingError('booking_disabled');

    const { mode, clientId } = paypalConfig();
    const paypal = mode && clientId ? { clientId, mode } : undefined;
    const publishableKey = stripePublishableKey();
    const stripe = publishableKey ? { publishableKey, mode: stripeMode()! } : undefined;

    const providers = enabledPaymentProviders().filter(
      (p: PaymentProvider) => (p === 'paypal' && paypal) || (p === 'stripe' && stripe)
    );
    // Fail closed. No executable provider means no payment UI, rather than a
    // default that might be the wrong one.
    if (providers.length === 0) throw new BookingError('payment_handoff_failed');

    return bookingJson(
      {
        providers,
        currency: 'EUR',
        ...(paypal ? { paypal, provider: 'paypal' as const, clientId: paypal.clientId, mode: paypal.mode } : {}),
        ...(stripe ? { stripe } : {}),
      },
      logger
    );
  } catch (cause) {
    return bookingErrorResponse(cause, logger);
  }
}
