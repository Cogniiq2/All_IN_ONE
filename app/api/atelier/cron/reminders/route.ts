/** POST /api/atelier/cron/reminders — queue next-day reminders (20–28 h window). Bearer ATELIER_CRON_SECRET. */
import { authorisedCron, queueReminders } from '@/lib/atelier/cron';
import { deliverPendingEmails } from '@/lib/atelier/email/outbox';
import { isAtelierDbConfigured } from '@/lib/atelier/db';
import { atelierJson } from '@/lib/atelier/http';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  if (!authorisedCron(request)) return new Response(null, { status: 401 });
  if (!isAtelierDbConfigured()) return atelierJson({ error: 'unavailable' }, 503);
  try {
    const queued = await queueReminders();
    const mail = await deliverPendingEmails({ limit: 25 });
    return atelierJson({ queued, ...mail });
  } catch (cause) {
    console.error('[atelier] cron reminders failed', cause instanceof Error ? cause.name : 'unknown');
    return atelierJson({ error: 'failed' }, 500);
  }
}
