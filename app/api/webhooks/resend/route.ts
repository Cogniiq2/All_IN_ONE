/**
 * POST /api/webhooks/resend — delivery events for core mail (Residences,
 * Galerie 26, Control).
 *
 * Own secret (RESEND_WEBHOOK_SECRET, never the Atelier's), own database (the
 * accommodation project). Subscribe it in Resend to: email.sent,
 * email.delivered, email.delivery_delayed, email.bounced, email.complained,
 * email.failed (and email.suppressed where offered). Opens and clicks stay
 * off: tracking is disabled for every BoLaGio domain.
 *
 * Contract (lib/email/resend-webhook.ts): verify the Svix / Standard
 * Webhooks signature on the RAW body with the official library; store the
 * event by its id; apply the state monotonically to bolagio_message_deliveries;
 * 200 only after storage, 500 when storage failed, 503 when not configured.
 * Nothing about the message (address, subject, body) is logged.
 */
import { coreEmailConfig } from '@/lib/email/config';
import { CORE_MAIL_TABLES, MAX_WEBHOOK_BYTES, handleResendWebhook, supabaseMailEventStore } from '@/lib/email/resend-webhook';
import { supabaseAdmin } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const NO_STORE = { 'cache-control': 'no-store' };

export async function POST(request: Request) {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > MAX_WEBHOOK_BYTES) return Response.json({ outcome: 'too_large' }, { status: 413, headers: NO_STORE });
  const raw = await request.text();
  const result = await handleResendWebhook({
    raw,
    headers: request.headers,
    secret: coreEmailConfig().webhookSecret,
    store: () => supabaseMailEventStore(supabaseAdmin(), CORE_MAIL_TABLES),
  });
  if (result.status >= 400) console.warn('[mail] resend webhook', result.outcome);
  return Response.json({ outcome: result.outcome }, { status: result.status, headers: NO_STORE });
}
