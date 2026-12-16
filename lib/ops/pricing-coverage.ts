/**
 * ══════════════════════════════════════════════════════════════════════════
 * PRICING COVERAGE — is every sellable night priced, and priced sanely?
 *
 * Pure. Reads the inventory cache (Beds24 `/inventory/rooms/calendar`,
 * refreshed by the inventory sync over BOOKING_INVENTORY_MONTHS) and reports:
 *
 *   HORIZON_SHORT    the last priced night is closer than the horizon the
 *                    channels sell (Airbnb "max days in advance" 365 + margin).
 *                    The Airbnb rules derive from this base price; when it
 *                    ends, so do Airbnb's stay prices.
 *   OPEN_UNPRICED    a night is open for sale with no price at all — where a
 *                    channel falls back to the room's rack rate (Beds24 "Rack
 *                    Rate", today €199) instead of the real rate.
 *   RACK_RATE_PRICE  a night is priced at exactly the rack rate — the
 *                    fingerprint of that fallback having happened.
 *   BELOW_FLOOR      a night is priced below the owner-set floor for the unit.
 *
 * This watches the BASE calendar. What Airbnb itself receives (the LOS
 * records built from the Daily Price Rules) is only visible in the Beds24
 * control panel ("View → Price Data"); the launch checklist reads it there.
 * ══════════════════════════════════════════════════════════════════════════
 */

export interface PricedDay {
  unitSlug: string;
  date: string; // YYYY-MM-DD
  isAvailable: boolean;
  priceCents: number | null;
}

export type PricingCoverageCode = 'HORIZON_SHORT' | 'OPEN_UNPRICED' | 'RACK_RATE_PRICE' | 'BELOW_FLOOR';

export interface PricingCoverageFinding {
  unitSlug: string;
  code: PricingCoverageCode;
  count: number;
  /** First few affected dates (or the last priced date for HORIZON_SHORT). */
  dates: string[];
}

export interface PricingCoverageOptions {
  today: string;
  /** Nights ahead that must be priced. Default 395 = Airbnb's 365 + 30 days margin. */
  requiredDays?: number;
  /** The rack rate in cents; nights at exactly this price are flagged. Default 19900. */
  rackRateCents?: number | null;
  /** Per-unit minimum nightly price in cents. Units without an entry are not floor-checked. */
  floorCents?: Readonly<Record<string, number>>;
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function analyzePricingCoverage(days: readonly PricedDay[], opts: PricingCoverageOptions): PricingCoverageFinding[] {
  const required = addDays(opts.today, opts.requiredDays ?? 395);
  const rack = opts.rackRateCents === undefined ? 19900 : opts.rackRateCents;
  const byUnit = new Map<string, PricedDay[]>();
  for (const d of days) {
    if (d.date < opts.today) continue;
    const list = byUnit.get(d.unitSlug) ?? [];
    list.push(d);
    byUnit.set(d.unitSlug, list);
  }

  const findings: PricingCoverageFinding[] = [];
  for (const [unitSlug, list] of Array.from(byUnit.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    list.sort((a, b) => a.date.localeCompare(b.date));
    const push = (code: PricingCoverageCode, hits: PricedDay[]) => {
      if (hits.length > 0) findings.push({ unitSlug, code, count: hits.length, dates: hits.slice(0, 5).map((h) => h.date) });
    };
    const priced = list.filter((d) => d.priceCents !== null && d.priceCents > 0);
    const lastPriced = priced.length > 0 ? priced[priced.length - 1].date : null;
    if (!lastPriced || lastPriced < required) {
      findings.push({ unitSlug, code: 'HORIZON_SHORT', count: 1, dates: lastPriced ? [lastPriced] : [] });
    }
    push('OPEN_UNPRICED', list.filter((d) => d.isAvailable && (d.priceCents === null || d.priceCents <= 0)));
    if (rack !== null) push('RACK_RATE_PRICE', list.filter((d) => d.isAvailable && d.priceCents === rack));
    const floor = opts.floorCents?.[unitSlug];
    if (floor !== undefined) push('BELOW_FLOOR', list.filter((d) => d.isAvailable && d.priceCents !== null && d.priceCents > 0 && d.priceCents < floor));
  }
  return findings;
}

/** PRICING_FLOOR_CENTS='{"schulstrasse-i":30000,"schulstrasse-ii":26000}'. Malformed → none. */
export function pricingFloorsFromEnv(raw: string | undefined): Record<string, number> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [slug, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (/^[a-z0-9-]{2,64}$/.test(slug) && typeof v === 'number' && Number.isInteger(v) && v > 0) out[slug] = v;
    }
    return out;
  } catch {
    return {};
  }
}
