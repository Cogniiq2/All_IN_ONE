/**
 * POST /api/booking/holds/sweep
 *
 *   x-bolagio-signature: BOOKING_SYNC_SECRET
 *   {}  →  { scanned, released, heldForPayment, failed, deferred }
 *
 * Gives back the nights of checkouts nobody paid for. A guest who closes the
 * payment page never tells us; until the hold is released those nights are
 * closed on Booking.com and Airbnb too.
 *
 * ── Why it is its own job ────────────────────────────────────────────────
 * It used to run only inside the thirty-minute inventory sync, so an abandoned
 * hold could block its nights for most of an hour. Refreshing the whole
 * calendar more often just to expire holds would spend Beds24 credits on
 * answers that have not changed. This pass reads our own database and calls
 * Beds24 only for a hold it is actually releasing, so every five minutes costs
 * nothing when there is nothing to do.
 *
 * ── What it never does ───────────────────────────────────────────────────
 * Release on the clock. Each candidate goes through `evaluateLease`, which
 * waits out the grace period after the lease and refuses while any payment
 * evidence exists: a paid-side state, a payment column that is not a
 * definitive no, an external operation with no known outcome, or a verified
 * webhook still unprocessed. `heldForPayment` counts those; a rising number
 * means payments land later than the lease.
 *
 * Timing with the defaults: 15 min hold + 120 s grace + up to 5 min until the
 * next tick ≈ 22 min nominal worst case, plus execution and scheduler delay.
 * It keeps running with DIRECT_BOOKING_ENABLED=false: closing sales must not
 * strand the holds that already exist.
 */

import type { NextRequest } from 'next/server';
import { createLogger } from '@/lib/booking/logger';
import { inventorySyncSecret } from '@/lib/booking/config';
import { bookingErrorResponse, bookingJson, requireBackend, verifySharedSecret } from '@/lib/booking/http';
import { recordSchedulerRun } from '@/lib/booking/commands';
import { runHoldSweep } from '@/lib/booking/service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const logger = createLogger(request);

  if (!verifySharedSecret(request, inventorySyncSecret())) {
    return new Response(null, { status: 401 });
  }

  try {
    requireBackend();
    const started = new Date();
    try {
      const result = await runHoldSweep(logger, started);
      await recordSchedulerRun({ job: 'hold_sweep', startedAt: started, ok: result.failed === 0, report: { ...result }, worker: logger.correlationId });
      return bookingJson(result, logger);
    } catch (cause) {
      await recordSchedulerRun({
        job: 'hold_sweep',
        startedAt: started,
        ok: false,
        error: cause instanceof Error ? cause.name : 'unknown',
        worker: logger.correlationId,
      });
      throw cause;
    }
  } catch (cause) {
    return bookingErrorResponse(cause, logger);
  }
}
