/**
 * POST /api/atelier/cron/outbox — the Atelier's routine job (scheduler key
 * `atelier.cron`). Bearer ATELIER_CRON_SECRET.
 *
 *   1. expire stale holds; each evening that got seats back runs its waitlist
 *      batch (D-7 — same gates: never in preview, never with sales closed,
 *      on-sale evenings only);
 *   2. drain the email outbox (including the waitlist mail just queued);
 *   3. retry Stripe fees still pending for verified payments (M-01; at most
 *      FEE_RETRY_LIMIT read-only GETs).
 * Steps 1's notices and 3 are best effort: they never fail the job.
 */
import { authorisedCron, expireStaleHolds } from '@/lib/atelier/cron';
import { retryPendingFeesJob } from '@/lib/atelier/fees';
import { notifyWaitlistAfterExpiry } from '@/lib/atelier/waitlist';
import { deliverPendingEmails } from '@/lib/atelier/email/outbox';
import { isAtelierDbConfigured } from '@/lib/atelier/db';
import { atelierJson } from '@/lib/atelier/http';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  if (!authorisedCron(request)) return new Response(null, { status: 401 });
  if (!isAtelierDbConfigured()) return atelierJson({ error: 'unavailable' }, 503);
  try {
    const { expired, editionIds } = await expireStaleHolds();
    const notices = editionIds.length > 0 ? await notifyWaitlistAfterExpiry(editionIds).catch(() => []) : [];
    const waitlistNotified = notices.reduce((n, o) => n + (o.outcome === 'notified' ? o.notified : 0), 0);
    const mail = await deliverPendingEmails({ limit: 25 });
    // Flat numbers: the scheduler keeps only top-level counts in the heartbeat.
    const fees = await retryPendingFeesJob().catch(() => null);
    const feeCounts = fees && 'checked' in fees ? { feesChecked: fees.checked, feesRecorded: fees.recorded, feesPending: fees.pending, feesFailed: fees.failed } : {};
    return atelierJson({ expired, waitlistNotified, ...mail, ...feeCounts });
  } catch (cause) {
    console.error('[atelier] cron outbox failed', cause instanceof Error ? cause.name : 'unknown');
    return atelierJson({ error: 'failed' }, 500);
  }
}
