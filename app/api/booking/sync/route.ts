/**
 * POST /api/booking/sync
 *
 * The scheduled job: pull the inventory horizon from Beds24 into Supabase.
 *
 *   x-bolagio-signature: BOOKING_SYNC_SECRET
 *   { unitSlug? }   // omit to sync every bookable unit
 *
 * ── How it is meant to run ───────────────────────────────────────────────
 * From a Cloudflare Cron Trigger or an n8n schedule, every 15–60 minutes. It
 * is not the only thing keeping the cache fresh — the Beds24 webhook
 * invalidates and resyncs a unit within seconds of a reservation — it is the
 * floor under it, for the deliveries that never arrive.
 *
 * ── Expired holds ────────────────────────────────────────────────────────
 * Their owner is `POST /api/booking/holds/sweep`, every five minutes. This
 * route still runs the same bounded sweep first, as a backstop for a
 * deployment whose schedule does not call that route yet; it is idempotent,
 * and a sweep that fails never stops the calendar refresh.
 *
 * One bulk call per unit, never one per date.
 */

import type { NextRequest } from 'next/server';
import { createLogger } from '@/lib/booking/logger';
import { inventorySyncSecret } from '@/lib/booking/config';
import { bookingErrorResponse, bookingJson, requireBackend, verifySharedSecret } from '@/lib/booking/http';
import { recordSchedulerRun } from '@/lib/booking/commands';
import { runHoldSweep, syncInventory } from '@/lib/booking/service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const logger = createLogger(request);

  if (!verifySharedSecret(request, inventorySyncSecret())) {
    return new Response(null, { status: 401 });
  }

  try {
    requireBackend();

    let unitSlug: string | undefined;
    try {
      const body = (await request.json()) as Record<string, unknown>;
      if (typeof body.unitSlug === 'string' && /^[a-z0-9-]{2,64}$/.test(body.unitSlug)) {
        unitSlug = body.unitSlug;
      }
    } catch {
      // An empty body means "everything", which is the normal scheduled case.
    }

    const started = new Date();
    try {
      const leases = await runHoldSweep(logger).catch((cause) => {
        logger.error('hold.sweep', cause, { outcome: 'backstop_sweep_failed' });
        return { released: 0, heldForPayment: 0 };
      });
      const result = await syncInventory(logger, unitSlug);
      const report = { units: result.units, days: result.days, failed: result.failed.length, holdsReleased: leases.released, heldForPayment: leases.heldForPayment, ...failureCounts(result.failures) };
      await recordSchedulerRun({ job: 'inventory_sync', startedAt: started, ok: result.failed.length === 0, report, worker: logger.correlationId });
      return bookingJson(
        { ...result, holdsReleased: leases.released, heldForPayment: leases.heldForPayment },
        logger
      );
    } catch (cause) {
      await recordSchedulerRun({
        job: 'inventory_sync',
        startedAt: started,
        ok: false,
        error: cause instanceof Error ? `${cause.name}: ${cause.message}` : 'unknown',
        worker: logger.correlationId,
      });
      throw cause;
    }
  } catch (cause) {
    return bookingErrorResponse(cause, logger);
  }
}

/** `{ auth: 1 }` → `{ failed_auth: 1 }`: the heartbeat report holds counts only. */
function failureCounts(failures: Record<string, number | undefined>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [kind, n] of Object.entries(failures)) if (n) out[`failed_${kind}`] = n;
  return out;
}
