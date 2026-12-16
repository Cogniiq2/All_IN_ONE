/**
 * POST /api/atelier/checkout — start a ticket checkout.
 * Body: { edition, quantity, firstName, lastName, email, locale, acceptTerms, marketingConsent }
 * Answer: { url } — the hosted Stripe Checkout page. Never a price from the client.
 */
import { atelierErrorResponse, atelierJson, atelierRateLimit, publicBaseUrl, readJsonBody } from '@/lib/atelier/http';
import { startCheckout } from '@/lib/atelier/checkout';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    atelierRateLimit(request, 'atelier-checkout', 8, 60_000);
    const body = await readJsonBody(request);
    const { url } = await startCheckout(body, publicBaseUrl(request));
    return atelierJson({ url });
  } catch (cause) {
    return atelierErrorResponse(cause, 'checkout');
  }
}
