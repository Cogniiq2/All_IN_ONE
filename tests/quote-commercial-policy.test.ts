/**
 * The quote path and the commercial policy (ADR-002).
 *
 *   • switch off → the table is never read; the quote is the Beds24 offer;
 *   • switch on, no active version → the offer, `pricing.policy` null;
 *   • switch on, active version → one negative line, total = Σ components;
 *   • active version outside its effective window → the offer;
 *   • a stored document that no longer validates → the offer, never a guess;
 *   • a read failure → the offer.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookingQuote, InventoryDay } from '@/lib/booking/types';

const db = vi.hoisted(() => ({
  reads: 0,
  row: null as Record<string, unknown> | null,
  error: null as { message: string } | null,
}));

vi.mock('@/lib/supabase/server', () => ({
  isSupabaseConfigured: () => true,
  supabaseAdmin: () => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => {
        db.reads += 1;
        return { data: db.row, error: db.error };
      },
    };
    return { from: () => chain };
  },
}));
vi.mock('@/lib/legal/readiness', () => ({
  bookingLegalGaps: () => [],
  resolveCheckoutTerms: () => ({
    cancellation: { version: 'c', text: { de: 'c', en: 'c' } },
    withdrawal: { version: 'w', text: { de: 'w', en: 'w' }, maxNights: 28 },
    agb: { version: 'a', path: '/agb' },
    privacy: { version: 'p', path: '/datenschutz' },
    price: { version: 'pr', statement: { de: 's', en: 's' }, onSiteCharges: [] },
    contractingParty: 'BoLaGio GmbH, X, 95444 Bayreuth',
    test: false,
  }),
}));
vi.mock('@/lib/booking/repository', () => ({
  findUnitBySlug: async () => ({
    id: 'u-commercial', slug: 'schulstrasse-i', displayName: 'S', maxGuests: 4, minNights: null, currency: 'EUR', isBookable: true,
    timezone: 'Europe/Berlin', checkInTime: '15:00', checkOutTime: '11:00',
    providerRef: { provider: 'beds24', externalPropertyId: '1', externalRoomId: '2' },
  }),
  readInventory: async () => ({ days: [] }),
  OverlappingHoldError: class extends Error {},
}));

const FREE: InventoryDay[] = ['2027-02-08', '2027-02-09', '2027-02-10', '2027-02-11'].map((date) => ({
  date, available: true, canCheckIn: true, canCheckOut: true,
}));

const OFFER: BookingQuote = {
  unitSlug: 'schulstrasse-i',
  checkIn: '2027-02-08',
  checkOut: '2027-02-11',
  nights: 3,
  adults: 2,
  children: 0,
  bedroomPackage: 'two_bedroom',
  bedroomPricing: { status: 'configured', offerId: 2 },
  currency: 'EUR',
  totalCents: 141_900,
  components: [{ code: 'accommodation', label: { de: 'Unterkunft', en: 'Accommodation' }, amountCents: 141_900, taxCategory: 'accommodation', mandatory: true }],
  expiresAt: '2099-01-01T00:00:00Z',
};

vi.mock('@/lib/integrations/beds24', () => ({
  bookingProvider: () => ({
    fetchAvailability: async () => FREE,
    fetchOffer: async () => structuredClone(OFFER),
  }),
}));

import { getQuote, forgetLiveCalendar } from '@/lib/booking/service';
import { createLogger } from '@/lib/booking/logger';

const STAY = { unitSlug: 'schulstrasse-i', checkIn: '2027-02-08', checkOut: '2027-02-11', adults: 2, children: 0, bedroomPackage: 'two_bedroom' as const };

const DOCUMENT = {
  schemaVersion: 1,
  currency: 'EUR',
  tiers: {
    public: { reductionBps: 500, maxReductionCents: null, capMode: 'total', minNights: null, maxNights: 27, unitSlugs: null, excludedPeriods: [] },
    member: { reductionBps: 800, maxReductionCents: 15_000, capMode: 'total', minNights: null, maxNights: 27, unitSlugs: null, excludedPeriods: [] },
  },
  minAccommodationCentsPerNight: null,
};

function activeRow(over: Record<string, unknown> = {}) {
  return {
    id: 'pol-1', policy_key: 'direct', version: 4, status: 'active', document: DOCUMENT,
    effective_from: null, effective_to: null, note: null, created_by: 'o', created_at: '2026-12-14T00:00:00Z',
    approved_by: 'owner', approved_at: '2026-12-14T00:00:00Z', activated_by: 'owner', activated_at: '2026-12-14T00:00:00Z',
    suspended_by: null, suspended_at: null, suspension_reason: null, retired_by: null, retired_at: null,
    ...over,
  };
}

describe('getQuote with the commercial policy', () => {
  beforeEach(() => {
    db.reads = 0;
    db.row = null;
    db.error = null;
    forgetLiveCalendar('u-commercial');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('switch off: never reads the table; the quote is the Beds24 offer', async () => {
    vi.stubEnv('COMMERCIAL_POLICY_ENABLED', 'false');
    db.row = activeRow();
    const quote = await getQuote(STAY, createLogger());
    expect(db.reads).toBe(0);
    expect(quote.totalCents).toBe(141_900);
    expect(quote.components).toHaveLength(1);
    expect(quote.pricing).toEqual({ tier: 'public', referenceTotalCents: 141_900, adjustmentCents: 0, policy: null });
  });

  it('switch on, nothing active: the offer, no policy', async () => {
    vi.stubEnv('COMMERCIAL_POLICY_ENABLED', 'true');
    const quote = await getQuote(STAY, createLogger());
    expect(db.reads).toBe(1);
    expect(quote.totalCents).toBe(141_900);
    expect(quote.pricing?.policy).toBeNull();
  });

  it('switch on, active version: one negative line; a guest is never priced as a member', async () => {
    vi.stubEnv('COMMERCIAL_POLICY_ENABLED', 'true');
    db.row = activeRow();
    const quote = await getQuote(STAY, createLogger());
    expect(quote.totalCents).toBe(141_900 - 7_095);
    expect(quote.components.map((c) => c.code)).toEqual(['accommodation', 'commercial:direct']);
    expect(quote.components.reduce((s, c) => s + c.amountCents, 0)).toBe(quote.totalCents);
    expect(quote.pricing).toEqual({ tier: 'public', referenceTotalCents: 141_900, adjustmentCents: -7_095, policy: { id: 'pol-1', version: 4 } });
    expect(quote.terms).toBeTruthy();
  });

  it('an active version outside its window prices nothing', async () => {
    vi.stubEnv('COMMERCIAL_POLICY_ENABLED', 'true');
    db.row = activeRow({ effective_from: '2099-01-01T00:00:00Z' });
    expect((await getQuote(STAY, createLogger())).totalCents).toBe(141_900);
    db.row = activeRow({ effective_to: '2000-01-01T00:00:00Z' });
    expect((await getQuote(STAY, createLogger())).totalCents).toBe(141_900);
  });

  it('a stored document that no longer validates prices nothing', async () => {
    vi.stubEnv('COMMERCIAL_POLICY_ENABLED', 'true');
    db.row = activeRow({ document: { ...DOCUMENT, tiers: { public: { reductionBps: 9_999 }, member: null } } });
    const quote = await getQuote(STAY, createLogger());
    expect(quote.totalCents).toBe(141_900);
    expect(quote.pricing?.policy).toBeNull();
  });

  it('a read failure prices nothing and still quotes', async () => {
    vi.stubEnv('COMMERCIAL_POLICY_ENABLED', 'true');
    db.error = { message: 'relation "bolagio_commercial_policies" does not exist' };
    const quote = await getQuote(STAY, createLogger());
    expect(quote.totalCents).toBe(141_900);
    expect(quote.pricing?.policy).toBeNull();
  });
});
