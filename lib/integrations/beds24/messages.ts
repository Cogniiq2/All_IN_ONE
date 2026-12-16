import 'server-only';

/**
 * Beds24 booking messages — the channel thread (Airbnb, Booking.com).
 *
 *   GET  /bookings/messages?bookingId=…   read the thread
 *   POST /bookings/messages  [{ bookingId, message }]
 *
 * Beds24 relays a POSTed message into the channel's own message thread; for
 * a channel booking that is the only sanctioned way to reach the guest. Both
 * calls need the `bookings-personal` scope on the API token (docs/
 * channel-guest-messages.md §Owner actions) — without it Beds24 answers 403
 * and `beds24Request` reports `unavailable`.
 *
 * ── No provider idempotency ─────────────────────────────────────────────
 * Beds24 documents no idempotency key for POST /bookings/messages, so none
 * is sent and none is relied on. A timeout or 5xx leaves it unknown whether
 * the guest got the message; the runner then marks the delivery `uncertain`
 * and reconciles it with `findInThread`, never by posting again. This file
 * supplies the read and the post; it never decides to send.
 *
 * Nothing here logs or returns a message body beyond the caller.
 */

import { beds24Request } from '@/lib/integrations/beds24/client';
import { ProviderError } from '@/lib/integrations/provider';
import { messageSha256 } from '@/lib/messaging/channel/hash';
import { isMalformed, mapReservation, type ProviderReservation } from '@/lib/integrations/beds24/reservations';
import type { Beds24BookingsResponse } from '@/lib/integrations/beds24/types';

interface Beds24Message {
  id?: number | string;
  bookingId?: number | string;
  message?: string;
  source?: string;
}

interface Beds24MessagesResponse {
  success?: boolean;
  data?: Beds24Message[];
  pages?: { nextPageExists?: boolean; nextPageLink?: string };
}

interface Beds24PostItem {
  success?: boolean;
  new?: { id?: number | string };
  id?: number | string;
  errors?: unknown;
}

const BOOKING_ID = /^\d{1,12}$/;

export function assertBookingId(bookingId: string): number {
  if (!BOOKING_ID.test(bookingId)) throw new ProviderError('rejected', 'not a Beds24 booking id');
  return Number(bookingId);
}

const MAX_THREAD_PAGES = 10;

/**
 * The booking as Beds24 has it now, read with the MESSAGING credential (the
 * re-check immediately before a send). Same mapping as the reservation import.
 */
export async function readBookingForMessaging(bookingId: string): Promise<ProviderReservation | null> {
  const id = assertBookingId(bookingId);
  const response = await beds24Request<Beds24BookingsResponse>({
    path: '/bookings',
    query: { id, includeInvoiceItems: 'false' },
    quiet: true,
    credential: 'messaging',
  });
  const row = Array.isArray(response?.data) ? response.data[0] : undefined;
  if (!row) return null;
  const mapped = mapReservation(row);
  return isMalformed(mapped) ? null : mapped;
}

/**
 * Looks through the booking's thread — every page, up to ten — for a message
 * from the host side whose normalised text hashes to `sha256`. Reads the last
 * 30 days only: a message this system sent is never older than that when it
 * is looked for. Throws when a page cannot be read; the caller must then
 * treat the outcome as unknown, never as "not there".
 */
export async function findInThread(bookingId: string, sha256: string): Promise<{ found: boolean; messageId?: string }> {
  const id = assertBookingId(bookingId);
  for (let page = 1; page <= MAX_THREAD_PAGES; page += 1) {
    const res = await beds24Request<Beds24MessagesResponse>({
      path: '/bookings/messages',
      query: { bookingId: id, maxAge: 30, page },
      quiet: true,
      credential: 'messaging',
    });
    const items = Array.isArray(res?.data) ? res.data : [];
    for (const m of items) {
      if (m.source === 'guest' || m.source === 'internalNote' || m.source === 'internalNotes') continue;
      if (typeof m.message !== 'string') continue;
      if ((await messageSha256(m.message)) === sha256) {
        return { found: true, messageId: m.id === undefined ? undefined : String(m.id) };
      }
    }
    if (!res?.pages?.nextPageExists) return { found: false };
  }
  // More pages than we read: we cannot say "not there".
  throw new ProviderError('unavailable', 'thread longer than the pages read');
}

/** Post one message. Returns Beds24's message id when it gives one. */
export async function postBookingMessage(bookingId: string, text: string): Promise<{ id?: string }> {
  const id = assertBookingId(bookingId);
  const res = await beds24Request<Beds24PostItem[] | Beds24PostItem>({
    path: '/bookings/messages',
    method: 'POST',
    body: [{ bookingId: id, message: text }],
    quiet: true,
    credential: 'messaging',
  });
  const item = Array.isArray(res) ? res[0] : res;
  if (!item || item.success === false) {
    // Beds24 read the request and refused it (channel not supported, booking
    // not from an OTA, scope). A definite "no": nothing was sent.
    throw new ProviderError('rejected', 'Beds24 did not accept the message');
  }
  const messageId = item.new?.id ?? item.id;
  return { id: messageId === undefined ? undefined : String(messageId) };
}
