/**
 * How the public pages talk about a stay: enquire, or book.
 *
 * The pages are prerendered, so they cannot ask the Worker which path is open.
 * This list says it for them. It is WORDING ONLY: whether a booking is accepted
 * is decided on the server (DIRECT_BOOKING_ENABLED, the environment check, the
 * approved terms and `bolagio_units.is_bookable`), and the dialog reads that
 * answer live.
 *
 * Empty until the owners open sales. An apartment is added in the same release
 * that opens it (docs/release/direct-booking-launch.md), and taken out again in
 * the release that closes it for good. A short stop needs no change here: the
 * dialog falls back to the enquiry by itself.
 *
 * Import-safe: data only.
 */
import type { Localized } from '@/lib/legal/booking-terms';

export const ONLINE_BOOKING: readonly string[] = [];

/** Whether this apartment is sold online; without a slug, whether any is. */
export function soldOnline(slug?: string): boolean {
  return slug ? ONLINE_BOOKING.includes(slug) : ONLINE_BOOKING.length > 0;
}

export interface StayWords {
  /** The primary button. */
  cta: Localized;
  /** The apartment card. */
  card: Localized;
  /** The status badge of an apartment that can be stayed in. */
  status: Localized;
  /** The heading of the box beside an apartment's description. */
  heading: Localized;
  /** What pressing the button leads to. */
  promise: Localized;
}

const ENQUIRE: StayWords = {
  cta: { de: 'Direkt anfragen', en: 'Enquire directly' },
  card: { de: 'Ansehen & anfragen', en: 'View & enquire' },
  status: { de: 'Auf Anfrage', en: 'On request' },
  heading: { de: 'Aufenthalt anfragen', en: 'Enquire about a stay' },
  promise: {
    de: 'Preis und Verfügbarkeit bestätigen wir persönlich, bevor etwas verbindlich wird. Es wird online nichts abgebucht.',
    en: 'We confirm price and availability personally before anything becomes binding. Nothing is charged online.',
  },
};

const BOOK: StayWords = {
  cta: { de: 'Jetzt buchen', en: 'Book now' },
  card: { de: 'Ansehen & buchen', en: 'View & book' },
  status: { de: 'Online buchbar', en: 'Book online' },
  heading: { de: 'Direkt buchen', en: 'Book directly' },
  promise: {
    de: 'Freie Tage und den Gesamtpreis sehen Sie im nächsten Schritt. Bezahlt wird erst am Ende.',
    en: 'You see the free dates and the total price in the next step. You pay only at the end.',
  },
};

export function stayWords(slug?: string): StayWords {
  return soldOnline(slug) ? BOOK : ENQUIRE;
}
