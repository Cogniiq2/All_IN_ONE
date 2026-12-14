/**
 * GET /api/internal/payment-credentials
 *
 * Read-only proof that the deployment's PayPal and Stripe credentials
 * authenticate, without revealing them (`lib/payments/credential-check.ts`).
 * Creates no order, payment, webhook or application; touches no database row
 * and no Beds24 inventory.
 *
 * ── Authentication ───────────────────────────────────────────────────────
 * Either the n8n HMAC over the empty string (like `/api/internal/health`), or
 * `Authorization: Bearer <OPS_CHECK_TOKEN>`. OPS_CHECK_TOKEN is an optional,
 * operator-held secret of at least 32 characters; while it is unset the
 * bearer path is closed. Unauthenticated callers get 401 and no hint.
 *
 * Optional `?expectPaypalWebhookId=…` compares PAYPAL_WEBHOOK_ID with the id
 * the owners read in the PayPal dashboard (an id, not a secret).
 */

import type { NextRequest } from 'next/server';
import { createLogger } from '@/lib/booking/logger';
import { verifySharedSecret } from '@/lib/booking/http';
import { verifyN8nSignature } from '@/lib/n8n/signing';
import { checkPaymentCredentials } from '@/lib/payments/credential-check';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const NO_STORE = { 'cache-control': 'no-store, max-age=0', 'x-robots-tag': 'noindex' } as const;

function opsToken(): string | undefined {
  const token = process.env.OPS_CHECK_TOKEN?.trim();
  return token && token.length >= 32 ? token : undefined;
}

export async function GET(request: NextRequest) {
  const logger = createLogger(request);

  const bearer = verifySharedSecret(request, opsToken());
  const signed = bearer ? { ok: true as const } : await verifyN8nSignature(request.headers, '');
  if (!signed.ok) {
    logger.warn('n8n.request', { outcome: 'unauthorised', reason: signed.reason });
    return new Response(null, { status: 401, headers: NO_STORE });
  }

  const expected = request.nextUrl.searchParams.get('expectPaypalWebhookId')?.trim();
  const report = await checkPaymentCredentials({
    expectedPayPalWebhookId: expected && /^[A-Z0-9]{6,40}$/.test(expected) ? expected : undefined,
  });
  logger.info('health.read', {
    outcome: report.paypal.verdict === 'pass' && report.stripe.verdict === 'pass' ? 'ok' : 'degraded',
  });
  return Response.json(report, { headers: NO_STORE });
}
