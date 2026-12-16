/**
 * GET /api/internal/health
 *
 * The operational verdict, for a machine: the health cards (04 §4.10), the
 * alert list the System page shows, the scheduler heartbeats, the queue
 * counts and the environment findings. n8n's watchdog (W4), an uptime
 * monitor or a person with curl reads this to page someone.
 *
 * ── Status code (O-06) ───────────────────────────────────────────────────
 * 503 when ANY health card is `unavailable`, or when the alert verdict
 * itself could not be produced; 200 otherwise — including when cards are
 * `unknown` or `degraded`, which the body says.
 *
 * ── Two audiences ────────────────────────────────────────────────────────
 *   signed (HMAC v2, lib/n8n/signing.ts)  → the full body. The signed poll
 *                                           also records the n8n watchdog's
 *                                           heartbeat (`n8n.watchdog`).
 *   unsigned                              → the status code and NO body, so
 *                                           an external uptime monitor needs
 *                                           no secret to see an outage. The
 *                                           verdict is cached per isolate for
 *                                           30 s, so this cannot be used to
 *                                           load the database.
 *
 * ── What the body carries ────────────────────────────────────────────────
 * Counts, codes, ages, states, references. No guest data, no secret, no
 * value of any environment variable — the findings name variables only.
 */

import type { NextRequest } from 'next/server';
import { createLogger } from '@/lib/booking/logger';
import { bookingErrorResponse, bookingJson, requireBackend } from '@/lib/booking/http';
import { verifyN8nSignature } from '@/lib/n8n/signing';
import { adminPosture } from '@/lib/admin/config';
import { loadAlerts, loadIntegrationSignals, loadQueues } from '@/lib/admin/queries';
import { rowSource } from '@/lib/admin/source';
import { loadFinanceHealth } from '@/lib/finance/queries';
import { supabaseAdmin } from '@/lib/supabase/server';
import { collectLiveHealth } from '@/lib/ops/health-sources';
import { healthHttpStatus, overall, type HealthCard } from '@/lib/ops/health';
import { touchHeartbeat } from '@/lib/ops/heartbeat';
import { coreTarget, type OpsDb } from '@/lib/ops/db';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const NO_STORE = { 'cache-control': 'no-store, max-age=0', 'x-robots-tag': 'noindex' } as const;
const UNSIGNED_CACHE_MS = 30_000;
let unsignedVerdict: { status: 200 | 503; until: number } | null = null;

async function cards(now: Date): Promise<HealthCard[] | null> {
  try {
    return await collectLiveHealth(now);
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const logger = createLogger(request);

  // An unsigned caller (an uptime monitor) learns one bit — up or not — and nothing else.
  if (!request.headers.get('x-bolagio-signature')) {
    const now = Date.now();
    if (!unsignedVerdict || unsignedVerdict.until <= now) {
      const list = await cards(new Date(now));
      unsignedVerdict = { status: list ? healthHttpStatus(list) : 503, until: now + UNSIGNED_CACHE_MS };
    }
    return new Response(null, { status: unsignedVerdict.status, headers: NO_STORE });
  }

  const verified = await verifyN8nSignature(request, '');
  if (!verified.ok) {
    logger.warn('n8n.request', { outcome: 'unauthorised', reason: verified.reason });
    return new Response(null, { status: 401, headers: NO_STORE });
  }

  try {
    requireBackend();
    const now = new Date();
    const posture = adminPosture();
    const [alerts, queues, schedulers, signals, finance, healthCards] = await Promise.all([
      loadAlerts(now),
      loadQueues(),
      rowSource().then((s) => s.schedulerStatus()).catch(() => null),
      loadIntegrationSignals(),
      loadFinanceHealth(now),
      cards(now),
    ]);

    // The watchdog was heard from. Never blocks or fails the answer.
    if (posture.mode === 'supabase') {
      try {
        await touchHeartbeat(coreTarget(supabaseAdmin() as unknown as OpsDb), 'n8n.watchdog', 300, now);
      } catch {
        // The client could not even be built; the cards already say so.
      }
    }

    const status = !alerts.ok || !healthCards ? 503 : healthHttpStatus(healthCards);
    logger.info('health.read', {
      outcome: status === 200 ? 'ok' : 'degraded',
      count: alerts.ok ? alerts.data.alerts.length : undefined,
    });

    const body = {
      generatedAt: now.toISOString(),
      environment: posture.environment,
      mode: posture.mode,
      directBooking: posture.directBookingEnabled ? (posture.directBookingPermitted ? 'enabled' : 'refused') : 'disabled',
      /** Healthy only when every card is healthy; unknown never counts as healthy. */
      overall: healthCards ? overall(healthCards) : 'unknown',
      cards: healthCards,
      alerts: alerts.ok ? alerts.data.alerts : null,
      counts: alerts.ok ? alerts.data.counts : null,
      notInstrumented: alerts.ok ? alerts.data.notInstrumented : null,
      schedulers: schedulers?.map((s) => ({ job: s.job, finishedAt: s.finished_at, ok: s.ok, ageSeconds: Math.round((now.getTime() - new Date(s.finished_at).getTime()) / 1000) })) ?? null,
      queues: queues.ok ? queues.data : null,
      /** Every expected provider signal; `never` means never observed, and is never reported as healthy. */
      integrations: signals.ok
        ? signals.data.map((s) => ({ provider: s.provider, signal: s.signal, status: s.status, observedAt: s.observedAt, ageSeconds: s.observedAt ? Math.round((now.getTime() - new Date(s.observedAt).getTime()) / 1000) : null }))
        : null,
      /** Delivery-ledger and turnover backlog, from the same queue counts the System page shows. */
      backlog: queues.ok
        ? {
            messageDeliveriesFailed: queues.data.filter((q) => q.queue === 'message_deliveries' && q.state === 'failed').reduce((n, q) => n + q.items, 0),
            messageDeliveriesWaiting: queues.data.filter((q) => q.queue === 'message_deliveries' && (q.state === 'pending' || q.state === 'sending')).reduce((n, q) => n + q.items, 0),
            turnoversOpen: queues.data.filter((q) => q.queue === 'turnovers' && (q.state === 'required' || q.state === 'in_progress')).reduce((n, q) => n + q.items, 0),
          }
        : null,
      /** Whether the finance ledger is keeping up with the booking and payment facts: status, summary, facts. Counts only. */
      finance,
      configFindings: posture.configFindings,
    };

    return bookingJson(body, logger, status);
  } catch (cause) {
    return bookingErrorResponse(cause, logger);
  }
}
