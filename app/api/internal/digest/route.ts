/**
 * GET /api/internal/digest?period=day|week
 *
 * The staff digest n8n W5 formats and sends (07:30 Europe/Berlin daily; the
 * weekly one on Mondays). docs/platform-audit/04-target-architecture.md §4.4.
 *
 * AGGREGATE ONLY: counts, sums in cents, public edition titles, incident
 * counts by priority. No guest name, email, phone or booking reference — the
 * shape is enforced by `buildDigest` (lib/ops/digest.ts) and tested.
 *
 * Authentication: HMAC v2 (lib/n8n/signing.ts). The signature binds GET, this
 * path with its `?period=` query and the empty body, so a signature for the
 * daily digest cannot fetch the weekly one, and neither can be replayed.
 *
 * Idempotent: the answer names its window (`key`), the previous Berlin day or
 * the previous Monday–Sunday week, so W5 can dedupe on it.
 */

import type { NextRequest } from 'next/server';
import { createLogger } from '@/lib/booking/logger';
import { bookingErrorResponse, bookingJson } from '@/lib/booking/http';
import { BookingError } from '@/lib/booking/service';
import { verifyN8nSignature } from '@/lib/n8n/signing';
import { gatherDigest } from '@/lib/ops/digest-sources';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const logger = createLogger(request);

  const verified = await verifyN8nSignature(request, '');
  if (!verified.ok) {
    logger.warn('n8n.request', { outcome: 'unauthorised', reason: verified.reason });
    return new Response(null, { status: 401, headers: { 'cache-control': 'no-store' } });
  }

  try {
    const period = request.nextUrl.searchParams.get('period');
    if (period !== 'day' && period !== 'week') throw new BookingError('invalid_input');
    const digest = await gatherDigest(period, new Date());
    logger.info('n8n.request', { outcome: 'digest', count: digest.notMeasured.length });
    return bookingJson(digest, logger);
  } catch (cause) {
    return bookingErrorResponse(cause, logger);
  }
}
