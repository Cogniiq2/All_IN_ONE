import type { PublicEdition } from './types';

/**
 * What a visitor may be told about one edition's seats.
 *
 * Honest scarcity only: "few left" is derived from the real count and only
 * when it is true (remaining ≤ `few`, default 5). No "selling fast", no
 * invented demand, no countdown. `coming_soon` and `closed` follow the
 * edition's own sales window.
 *
 * `announced` (A-30): the evening is real and upcoming, but ticket sales are
 * closed on this deployment (ATELIER_SALES_ENABLED / published ticket
 * conditions — `salesOpen` in lib/atelier/public.ts). Nothing may then say
 * "bookable" or "InStock": the seat count is withheld and no Offer is
 * published in the structured data.
 */
export type AvailabilityState =
  | 'available' | 'few' | 'sold_out' | 'coming_soon' | 'closed' | 'past' | 'cancelled' | 'not_on_sale' | 'announced';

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
  /**
   * The deployment's sales gate. Callers that render to guests or to search
   * engines pass `{ salesPermitted: data.salesOpen }`; when it is false no
   * edition is bookable. (Omitted: the edition's own data alone decides, as
   * before — the checkout enforces the gate itself.)
   */
  gate?: { salesPermitted: boolean },
): Availability {
  const remaining = Math.max(0, Math.min(edition.remaining, edition.capacity));
  const t = now.getTime();
  if (edition.cancelled) return { state: 'cancelled', remaining, bookable: false };
  if (Date.parse(edition.startsAt) <= t) return { state: 'past', remaining, bookable: false };
  if (gate && !gate.salesPermitted) return { state: 'announced', remaining, bookable: false };
  if (edition.salesOpenAt && Date.parse(edition.salesOpenAt) > t) return { state: 'coming_soon', remaining, bookable: false };
  if (edition.salesCloseAt && Date.parse(edition.salesCloseAt) <= t) return { state: 'closed', remaining, bookable: false };
  if (!edition.vatConfigured || edition.priceCents <= 0) return { state: 'not_on_sale', remaining, bookable: false };
  if (remaining === 0) return { state: 'sold_out', remaining, bookable: false };
  if (remaining <= thresholds.few) return { state: 'few', remaining, bookable: true };
  return { state: 'available', remaining, bookable: true };
}

/**
 * The gate every guest-facing component passes to `deriveAvailability`.
 *
 * `salesOpen` (lib/atelier/public.ts) is the deployment's real gate:
 * ATELIER_SALES_ENABLED, a consistent configuration AND published ticket
 * conditions. While it is false nothing may read "bookable", "few seats" or
 * a seat count — the edition is `announced`.
 *
 * The one exception is the staging preview (ATELIER_PREVIEW; never in
 * production, never next to a database): it DEMONSTRATES the selling state
 * on labelled demonstration evenings, and its checkout is a walkthrough that
 * creates no order and never reaches Stripe. Structured data never takes
 * this exception (lib/atelier/seo.ts passes `salesOpen` alone).
 */
export function publicSalesGate(data: { salesOpen: boolean; preview: boolean }): { salesPermitted: boolean } {
  return { salesPermitted: data.salesOpen || data.preview };
}

/**
 * schema.org ItemAvailability for an Offer; `null` when no Offer may be
 * published at all (sales closed on this deployment — A-30).
 */
export function schemaAvailability(a: Availability): string | null {
  switch (a.state) {
    case 'announced':
      return null;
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
