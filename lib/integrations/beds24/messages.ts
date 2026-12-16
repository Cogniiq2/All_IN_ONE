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
 * ── Exactly once across an uncertain POST ───────────────────────────────
 * A timeout or 5xx on the POST leaves it unknown whether the guest got the
 * message. The runner therefore reads the thread BEFORE every send and
 * treats an identical message already in it as sent. This file supplies the
 * read and the comparison; it never decides to send.
 *
 * Nothing here logs or returns a message body beyond the caller.
 */

import { beds24Request } from '@/lib/integrations/beds24/client';
import { ProviderError } from '@/lib/integrations/provider';

interface Beds24Message {
  id?: number | string;
  bookingId?: number | string;
  message?: string;
  source?: string;
}

interface Beds24MessagesResponse {
  success?: boolean;
  data?: Beds24Message[];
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

/** Whitespace-insensitive comparison; Beds24 / the channel may re-wrap lines. */
export function sameMessage(a: string, b: string): boolean {
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
  return norm(a) === norm(b);
}

/** True when the thread already holds this exact text from the host side. */
export async function threadContains(bookingId: string, text: string): Promise<boolean> {
  const id = assertBookingId(bookingId);
  const res = await beds24Request<Beds24MessagesResponse>({
    path: '/bookings/messages',
    query: { bookingId: id, maxAge: 120 },
    quiet: true,
  });
  const items = Array.isArray(res?.data) ? res.data : [];
  return items.some((m) => (m.source ?? 'host') !== 'guest' && typeof m.message === 'string' && sameMessage(m.message, text));
}

/** Post one message. Returns Beds24's message id when it gives one. */
export async function postBookingMessage(bookingId: string, text: string, idempotencyKey: string): Promise<{ id?: string }> {
  const id = assertBookingId(bookingId);
  const res = await beds24Request<Beds24PostItem[] | Beds24PostItem>({
    path: '/bookings/messages',
    method: 'POST',
    body: [{ bookingId: id, message: text }],
    idempotencyKey,
    quiet: true,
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
