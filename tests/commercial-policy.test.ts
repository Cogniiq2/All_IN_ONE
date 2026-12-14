import { describe, expect, it } from 'vitest';
import {
  applyCommercialPolicy,
  commercialBindingOf,
  evaluateCommercialPolicy,
  policyDocumentSchema,
  providerQuoteOf,
  reductionOf,
  stayTouchesPeriod,
  type CommercialPolicy,
  type PolicyDocument,
  type StayFacts,
  type TierRule,
} from '@/lib/pricing/commercial-policy';
import { quoteHashOf } from '@/lib/booking/quote-hash';
import type { BookingQuote } from '@/lib/booking/types';

const tier = (over: Partial<TierRule> = {}): TierRule => ({
  reductionBps: 500,
  maxReductionCents: null,
  capMode: 'total',
  minNights: null,
  maxNights: null,
  unitSlugs: null,
  excludedPeriods: [],
  ...over,
});

/** The proposal in docs/booking-platform/decisions.md (D-05 – D-09). */
const PROPOSAL: PolicyDocument = {
  schemaVersion: 1,
  currency: 'EUR',
  tiers: {
    public: tier({
      reductionBps: 500,
      maxNights: 27,
      excludedPeriods: [
        { from: '2027-07-25', to: '2027-08-28', label: 'Bayreuther Festspiele 2027' },
        { from: '2026-12-23', to: '2027-01-02', label: 'Weihnachten / Neujahr' },
      ],
    }),
    member: tier({
      reductionBps: 800,
      maxReductionCents: 15_000,
      maxNights: 27,
      excludedPeriods: [{ from: '2027-07-25', to: '2027-08-28', label: 'Bayreuther Festspiele 2027' }],
    }),
  },
  minAccommodationCentsPerNight: null,
};

const stay = (over: Partial<StayFacts> = {}): StayFacts => ({
  unitSlug: 'schulstrasse-ii',
  checkIn: '2027-02-08',
  checkOut: '2027-02-11',
  nights: 3,
  currency: 'EUR',
  referenceCents: 97_200,
  ...over,
});

const quote = (over: Partial<BookingQuote> = {}): BookingQuote => ({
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
  components: [
    { code: 'accommodation', label: { de: 'Unterkunft', en: 'Accommodation' }, amountCents: 141_900, taxCategory: 'accommodation', mandatory: true },
  ],
  expiresAt: '2027-02-01T00:00:00.000Z',
  ...over,
});

const POLICY: CommercialPolicy = { id: '00000000-0000-4000-8000-000000000001', version: 3, document: PROPOSAL };

describe('commercial policy — arithmetic', () => {
  it('rounds down in integer cents, never above the stated percentage', () => {
    expect(reductionOf(97_200, 500)).toBe(4_860);
    expect(reductionOf(99_999, 500)).toBe(4_999); // 4,999.95 → 4,999
    expect(reductionOf(1, 800)).toBe(0);
    for (const ref of [1, 7, 333, 98_765, 1_234_567, 99_999_999]) {
      for (const bps of [1, 250, 500, 800, 3000]) {
        const r = reductionOf(ref, bps);
        expect(Number.isInteger(r)).toBe(true);
        expect(r * 10_000).toBeLessThanOrEqual(ref * bps);
        expect((r + 1) * 10_000).toBeGreaterThan(ref * bps);
      }
    }
  });

  it('is not stacked: 1,000 → public 950 → member 920', () => {
    const doc: PolicyDocument = { ...PROPOSAL, tiers: { public: tier({ reductionBps: 500 }), member: tier({ reductionBps: 800 }) } };
    const s = stay({ referenceCents: 100_000 });
    expect(evaluateCommercialPolicy(doc, s, { member: false }).reductionCents).toBe(5_000);
    expect(evaluateCommercialPolicy(doc, s, { member: true }).reductionCents).toBe(8_000);
  });

  it('reproduces the worked examples in the decision register', () => {
    const cases: Array<[number, number, number]> = [
      [97_200, 4_860, 7_776],
      [141_900, 7_095, 11_352],
    ];
    for (const [ref, pub, mem] of cases) {
      expect(evaluateCommercialPolicy(PROPOSAL, stay({ referenceCents: ref }), { member: false }).reductionCents).toBe(pub);
      expect(evaluateCommercialPolicy(PROPOSAL, stay({ referenceCents: ref }), { member: true }).reductionCents).toBe(mem);
    }
  });
});

describe('commercial policy — caps', () => {
  const uncappedPublic: PolicyDocument = {
    ...PROPOSAL,
    tiers: { public: tier({ reductionBps: 500 }), member: tier({ reductionBps: 800, maxReductionCents: 15_000 }) },
  };

  it('caps the member reduction on the total', () => {
    const e = evaluateCommercialPolicy(uncappedPublic, stay({ referenceCents: 224_400 }), { member: true });
    expect(e.reductionCents).toBe(15_000);
    expect(e.capApplied).toBe(true);
    expect(e.appliedTier).toBe('member');
  });

  it('never prices a member above the public rate when the cap binds', () => {
    const e = evaluateCommercialPolicy(uncappedPublic, stay({ referenceCents: 1_047_200, nights: 28 }), { member: true });
    const p = evaluateCommercialPolicy(uncappedPublic, stay({ referenceCents: 1_047_200, nights: 28 }), { member: false });
    expect(p.reductionCents).toBe(52_360);
    expect(e.reductionCents).toBe(52_360);
    expect(e.appliedTier).toBe('public');
  });

  it('above_public caps only the extra member advantage', () => {
    const doc: PolicyDocument = {
      ...uncappedPublic,
      tiers: { ...uncappedPublic.tiers, member: tier({ reductionBps: 800, maxReductionCents: 15_000, capMode: 'above_public' }) },
    };
    // 10,472.00: public 523.60; member raw 837.76; extra 314.16 capped to 150 → 673.60
    const e = evaluateCommercialPolicy(doc, stay({ referenceCents: 1_047_200, nights: 28 }), { member: true });
    expect(e.reductionCents).toBe(52_360 + 15_000);
    // Small stay: extra below the cap is unaffected.
    expect(evaluateCommercialPolicy(doc, stay({ referenceCents: 100_000 }), { member: true }).reductionCents).toBe(8_000);
  });

  it('member never below public for any reference, cap or mode', () => {
    for (const capMode of ['total', 'above_public'] as const) {
      for (const cap of [1, 100, 15_000, null]) {
        const doc: PolicyDocument = {
          ...PROPOSAL,
          tiers: {
            public: tier({ reductionBps: 500, maxReductionCents: 40_000 }),
            member: tier({ reductionBps: 800, maxReductionCents: cap, capMode }),
          },
        };
        for (const ref of [0, 1, 999, 50_000, 300_000, 2_000_000]) {
          const s = stay({ referenceCents: ref });
          const m = evaluateCommercialPolicy(doc, s, { member: true }).reductionCents;
          const p = evaluateCommercialPolicy(doc, s, { member: false }).reductionCents;
          expect(m).toBeGreaterThanOrEqual(p);
          expect(m).toBeLessThanOrEqual(ref);
        }
      }
    }
  });
});

describe('commercial policy — eligibility', () => {
  it('excludes a stay touching an excluded period — whole stay', () => {
    // Last night 24 Jul: outside the festival.
    expect(stayTouchesPeriod('2027-07-22', '2027-07-25', { from: '2027-07-25', to: '2027-08-28' })).toBe(false);
    // Last night 25 Jul: inside.
    expect(stayTouchesPeriod('2027-07-22', '2027-07-26', { from: '2027-07-25', to: '2027-08-28' })).toBe(true);
    // Arriving the morning after the last excluded night.
    expect(stayTouchesPeriod('2027-08-29', '2027-09-01', { from: '2027-07-25', to: '2027-08-28' })).toBe(false);
    // Month boundary on check-out.
    expect(stayTouchesPeriod('2027-02-27', '2027-03-01', { from: '2027-02-28', to: '2027-02-28' })).toBe(true);

    const e = evaluateCommercialPolicy(PROPOSAL, stay({ checkIn: '2026-12-30', checkOut: '2027-01-02' }), { member: false });
    expect(e.reductionCents).toBe(0);
    expect(e.publicEvaluation.reason).toBe('excluded_period');
    expect(e.publicEvaluation.period).toBe('Weihnachten / Neujahr');
  });

  it('a member keeps their own tier where only the public tier is excluded', () => {
    const e = evaluateCommercialPolicy(PROPOSAL, stay({ checkIn: '2026-12-30', checkOut: '2027-01-02', referenceCents: 224_400 }), { member: true });
    expect(e.appliedTier).toBe('member');
    expect(e.reductionCents).toBe(15_000);
  });

  it('respects min / max nights and residences', () => {
    expect(evaluateCommercialPolicy(PROPOSAL, stay({ nights: 28, checkOut: '2027-03-08' }), { member: true }).reductionCents).toBe(0);
    const doc: PolicyDocument = { ...PROPOSAL, tiers: { public: tier({ minNights: 2, unitSlugs: ['schulstrasse-i'] }), member: null } };
    expect(evaluateCommercialPolicy(doc, stay({ unitSlug: 'schulstrasse-i', nights: 1 }), { member: false }).publicEvaluation.reason).toBe('min_nights');
    expect(evaluateCommercialPolicy(doc, stay({ unitSlug: 'schulstrasse-ii' }), { member: false }).publicEvaluation.reason).toBe('residence');
    expect(evaluateCommercialPolicy(doc, stay({ unitSlug: 'schulstrasse-i' }), { member: false }).reductionCents).toBe(4_860);
  });

  it('gives nothing on a currency mismatch or an empty reference', () => {
    expect(evaluateCommercialPolicy(PROPOSAL, stay({ currency: 'CHF' }), { member: false }).publicEvaluation.reason).toBe('currency');
    expect(evaluateCommercialPolicy(PROPOSAL, stay({ referenceCents: 0 }), { member: false }).reductionCents).toBe(0);
  });

  it('holds the margin floor and never goes negative', () => {
    const doc: PolicyDocument = { ...PROPOSAL, minAccommodationCentsPerNight: 31_500 };
    // 3 × 324.00 = 972.00; floor 945.00 → at most 27.00 off.
    const e = evaluateCommercialPolicy(doc, stay(), { member: true });
    expect(e.reductionCents).toBe(2_700);
    expect(e.floorApplied).toBe(true);
    const below = evaluateCommercialPolicy({ ...PROPOSAL, minAccommodationCentsPerNight: 50_000 }, stay(), { member: true });
    expect(below.reductionCents).toBe(0);
    expect(below.appliedTier).toBeNull();
  });
});

describe('commercial policy — documents', () => {
  it('validates the proposal and refuses malformed documents', () => {
    expect(policyDocumentSchema.safeParse(PROPOSAL).success).toBe(true);
    const bad = (patch: unknown) => policyDocumentSchema.safeParse({ ...PROPOSAL, ...(patch as object) }).success;
    expect(bad({ schemaVersion: 2 })).toBe(false);
    expect(bad({ currency: 'eur' })).toBe(false);
    expect(bad({ tiers: { public: tier({ reductionBps: 3001 }), member: null } })).toBe(false);
    expect(bad({ tiers: { public: tier({ reductionBps: 2.5 }), member: null } })).toBe(false);
    expect(bad({ tiers: { public: tier({ minNights: 5, maxNights: 2 }), member: null } })).toBe(false);
    expect(
      bad({ tiers: { public: tier({ excludedPeriods: [{ from: '2027-08-28', to: '2027-07-25', label: 'x' }] }), member: null } })
    ).toBe(false);
    expect(bad({ minAccommodationCentsPerNight: -1 })).toBe(false);
  });
});

describe('commercial policy — quotes', () => {
  it('adds one negative line and keeps total = Σ components', () => {
    const priced = applyCommercialPolicy(quote(), POLICY);
    expect(priced.totalCents).toBe(141_900 - 7_095);
    expect(priced.components.reduce((s, c) => s + c.amountCents, 0)).toBe(priced.totalCents);
    const line = priced.components.at(-1)!;
    expect(line.code).toBe('commercial:direct');
    expect(line.amountCents).toBe(-7_095);
    expect(line.taxCategory).toBe('accommodation');
    expect(line.label.de).toBe('Ihr Direktbuchungsvorteil');
    expect(priced.pricing).toEqual({ tier: 'public', referenceTotalCents: 141_900, adjustmentCents: -7_095, policy: { id: POLICY.id, version: 3 } });
    expect(commercialBindingOf(priced.components)).toEqual({ policyId: POLICY.id, version: 3, tier: 'public', reductionCents: 7_095 });
  });

  it('never reduces fees, deposits or uncategorised lines', () => {
    const q = quote({
      totalCents: 141_900 + 8_000,
      components: [
        ...quote().components,
        { code: 'fee:cleaning', label: { de: 'Reinigung', en: 'Cleaning' }, amountCents: 8_000, taxCategory: 'unknown', mandatory: true },
      ],
    });
    const priced = applyCommercialPolicy(q, POLICY);
    expect(priced.pricing?.adjustmentCents).toBe(-7_095);
    expect(priced.totalCents).toBe(149_900 - 7_095);
  });

  it('is idempotent and its provider part is the original quote', async () => {
    const once = applyCommercialPolicy(quote(), POLICY);
    const twice = applyCommercialPolicy(once, POLICY);
    expect(twice).toEqual(once);
    const provider = providerQuoteOf(once);
    expect(provider).toEqual(quote());
    expect(await quoteHashOf(provider)).toBe(await quoteHashOf(quote()));
    // A different reduction is a different quote: a new payment order is created.
    expect(await quoteHashOf(once)).not.toBe(await quoteHashOf(quote()));
  });

  it('without a policy leaves the price unchanged and says so', () => {
    const priced = applyCommercialPolicy(quote(), null);
    expect(priced.totalCents).toBe(141_900);
    expect(priced.components).toHaveLength(1);
    expect(priced.pricing).toEqual({ tier: 'public', referenceTotalCents: 141_900, adjustmentCents: 0, policy: null });
  });

  it('records the policy even when the stay is excluded', () => {
    const priced = applyCommercialPolicy(quote({ checkIn: '2027-07-30', checkOut: '2027-08-02' }), POLICY);
    expect(priced.totalCents).toBe(141_900);
    expect(priced.components).toHaveLength(1);
    expect(priced.pricing?.policy).toEqual({ id: POLICY.id, version: 3 });
  });

  it('prices a server-established member with the member line', () => {
    const priced = applyCommercialPolicy(quote(), POLICY, { member: true });
    expect(priced.components.at(-1)?.code).toBe('commercial:member');
    expect(priced.totalCents).toBe(141_900 - 11_352);
    expect(priced.pricing?.tier).toBe('member');
  });
});
