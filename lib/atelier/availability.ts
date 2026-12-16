import type { PublicEdition } from './types';

/**
 * What a visitor may be told about one edition's seats.
 *
 * Honest scarcity only: "few left" is derived from the real count and only
 * when it is true (remaining ≤ `few`, default 5). No "selling fast", no
 * invented demand, no countdown. `coming_soon` and `closed` follow the
 * edition's own sales window.
 */
export type AvailabilityState =
  | 'available' | 'few' | 'sold_out' | 'coming_soon' | 'closed' | 'past' | 'cancelled' | 'not_on_sale';

export interface Availability {
  state: AvailabilityState;
  remaining: number;
  /** A guest can start a checkout now (sales gate aside). */
  bookable: boolean;
}

export function deriveAvailability(
  edition: Pick<PublicEdition, 'remaining' | 'capacity' | 'startsAt' | 'salesOpenAt' | 'salesCloseAt' | 'cancelled' | 'vatConfigured' | 'priceCents'>,
  now: Date = new Date(),
  thresholds: { few: number } = { few: 5 },
): Availability {
  const remaining = Math.max(0, Math.min(edition.remaining, edition.capacity));
  const t = now.getTime();
  if (edition.cancelled) return { state: 'cancelled', remaining, bookable: false };
  if (Date.parse(edition.startsAt) <= t) return { state: 'past', remaining, bookable: false };
  if (edition.salesOpenAt && Date.parse(edition.salesOpenAt) > t) return { state: 'coming_soon', remaining, bookable: false };
  if (edition.salesCloseAt && Date.parse(edition.salesCloseAt) <= t) return { state: 'closed', remaining, bookable: false };
  if (!edition.vatConfigured || edition.priceCents <= 0) return { state: 'not_on_sale', remaining, bookable: false };
  if (remaining === 0) return { state: 'sold_out', remaining, bookable: false };
  if (remaining <= thresholds.few) return { state: 'few', remaining, bookable: true };
  return { state: 'available', remaining, bookable: true };
}

/** schema.org ItemAvailability for an Offer. */
export function schemaAvailability(a: Availability): string {
  switch (a.state) {
    case 'available':
      return 'https://schema.org/InStock';
    case 'few':
      return 'https://schema.org/LimitedAvailability';
    case 'sold_out':
      return 'https://schema.org/SoldOut';
    case 'coming_soon':
      return 'https://schema.org/PreOrder';
    default:
      return 'https://schema.org/Discontinued';
  }
}
