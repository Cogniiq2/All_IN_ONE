/**
 * POST /api/atelier/webhooks/resend — delivery events for Atelier mail.
 *
 * Separate endpoint, separate signing secret (the Atelier's Resend webhook
 * secret, `atelierConfig().email.webhookSecret`), separate database (the
 * Atelier's own project: atelier.email_events → atelier.email_outbox).
 * Imports nothing from booking, payments, finance or lib/supabase
 * (tests/atelier/isolation.test.ts).
 *
 * Contract (lib/email/resend-webhook.ts): verify on the RAW body with the
 * official Standard Webhooks library; store by event id; apply monotonically;
 * 200 only after storage, 500 when storage failed (Resend retries), 503 when
 * the secret or the database is missing (fail closed).
 */
import { atelierConfig } from '@/lib/atelier/config';
import { atelierDb } from '@/lib/atelier/db';
import { ATELIER_MAIL_TABLES, MAX_WEBHOOK_BYTES, handleResendWebhook, supabaseMailEventStore } from '@/lib/email/resend-webhook';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const NO_STORE = { 'cache-control': 'no-store' };

/** Added to the Atelier config by WP-E (ATELIER_RESEND_WEBHOOK_SECRET); absent → 503. */
type WithWebhookSecret = { webhookSecret?: string };

export async function POST(request: Request) {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > MAX_WEBHOOK_BYTES) return Response.json({ outcome: 'too_large' }, { status: 413, headers: NO_STORE });
  const raw = await request.text();
  const config = atelierConfig();
  const secret = config.database.configured ? (config.email as typeof config.email & WithWebhookSecret).webhookSecret : undefined;
  const result = await handleResendWebhook({
    raw,
    headers: request.headers,
    secret,
    store: () => supabaseMailEventStore(atelierDb(), ATELIER_MAIL_TABLES),
  });
  if (result.status >= 400) console.warn('[atelier] resend webhook', result.outcome);
  return Response.json({ outcome: result.outcome }, { status: result.status, headers: NO_STORE });
}
