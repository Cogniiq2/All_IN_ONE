/**
 * POST /api/booking/holds/release — a guest lets go of their own unpaid hold.
 *
 *   { reference }  →  { ok: true }
 *
 * Called when a guest changes something after the nights were held, or opens a
 * new checkout: without it their own hold is what makes the next price request
 * answer "no longer available".
 *
 * The reference is the authority, exactly as for the status and the payment of
 * a booking. It can only ever free nights nobody has paid for: a paid, a
 * confirmed or an uncertain booking is left as it is, and the answer is the
 * same for every reference, so this tells nobody whether one exists.
 *
 * Open while DIRECT_BOOKING_ENABLED is off: it sells nothing.
 */

import type { NextRequest } from 'next/server';
import { bookingErrorResponse, bookingJson, clientKey, rateLimit, readJson, requireBackend } from '@/lib/booking/http';
import { createLogger } from '@/lib/booking/logger';
import { isBookingReference } from '@/lib/booking/reference';
import { BookingError, releaseOwnHold } from '@/lib/booking/service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const logger = createLogger(request);
  try {
    rateLimit(clientKey(request, 'hold-release'), 10, 60_000);
    requireBackend();
    const body = await readJson(request);
    if (!isBookingReference(body.reference)) throw new BookingError('invalid_input');
    await releaseOwnHold(body.reference, logger);
    return bookingJson({ ok: true }, logger);
  } catch (cause) {
    return bookingErrorResponse(cause, logger);
  }
}
