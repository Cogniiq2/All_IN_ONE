/** POST /api/atelier/cron/outbox — drain the email outbox and expire stale holds. Bearer ATELIER_CRON_SECRET. */
import { authorisedCron, expireStaleHolds } from '@/lib/atelier/cron';
import { deliverPendingEmails } from '@/lib/atelier/email/outbox';
import { isAtelierDbConfigured } from '@/lib/atelier/db';
import { atelierJson } from '@/lib/atelier/http';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  if (!authorisedCron(request)) return new Response(null, { status: 401 });
  if (!isAtelierDbConfigured()) return atelierJson({ error: 'unavailable' }, 503);
  try {
    const expired = await expireStaleHolds();
    const mail = await deliverPendingEmails({ limit: 25 });
    return atelierJson({ expired, ...mail });
  } catch (cause) {
    console.error('[atelier] cron outbox failed', cause instanceof Error ? cause.name : 'unknown');
    return atelierJson({ error: 'failed' }, 500);
  }
}
