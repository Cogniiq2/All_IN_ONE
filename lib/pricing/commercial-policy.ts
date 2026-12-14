/**
 * ══════════════════════════════════════════════════════════════════════════
 * COMMERCIAL POLICY ENGINE — BoLaGio's direct and member advantage over the
 * authoritative Beds24 offer. See docs/booking-platform/adr-002-commercial-pricing.md.
 *
 * Pure: no I/O, no clock, no environment. The same function prices a guest's
 * quote on the server and the owner's preview in BoLaGio Control, so what the
 * preview shows is exactly what a guest would be charged.
 *
 * Rules, in the order they are applied:
 *   1. The REFERENCE is the sum of mandatory accommodation lines. Fees,
 *      deposits, city tax and anything uncategorised are never reduced.
 *   2. Two tiers, NOT stacked. The member percentage is the member's TOTAL
 *      advantage against the reference: 1,000.00 → public 5 % → 950.00 →
 *      member 8 % → 920.00.
 *   3. Integer cents, rounded DOWN: a reduction never exceeds its percentage.
 *   4. Caps per tier. A member is never priced above the public rate: when a
 *      cap would make the member reduction smaller than the public one, the
 *      public reduction stands.
 *   5. Eligibility per tier: nights, residences, excluded periods. A stay that
 *      touches an excluded period gets nothing from that tier — the whole stay,
 *      because a Beds24 offer carries no reliable per-night breakdown.
 *   6. The margin floor (minimum accommodation proceeds per night) shrinks the
 *      reduction until it holds. Never below zero; never a negative total.
 *
 * The result is a quote with ONE extra, negative line and the same arithmetic
 * invariant every quote has: `totalCents === Σ components`. The line carries
 * the policy id and version it was priced with; persisted in the intent's
 * `quote_components`, it binds the booking to that version atomically with the
 * `quoted` transition and is covered by the quote hash.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { z } from 'zod';
import type { BookingQuote, IsoDate, QuoteComponent } from '@/lib/booking/types';

/* ── The policy document ─────────────────────────────────────────────── */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
const cents = z.number().int().nonnegative();

export const excludedPeriodSchema = z
  .object({
    /** First excluded NIGHT (inclusive). */
    from: isoDate,
    /** Last excluded NIGHT (inclusive). */
    to: isoDate,
    label: z.string().trim().min(1).max(80),
  })
  .refine((p) => p.from <= p.to, { message: 'from must not be after to' });

export const tierRuleSchema = z
  .object({
    /** The reduction in basis points of the reference (500 = 5 %). Capped at 30 %. */
    reductionBps: z.number().int().min(0).max(3000),
    /** The largest reduction per stay, in cents. null = uncapped. */
    maxReductionCents: cents.positive().nullable(),
    /**
     * What the cap limits — member tier only.
     *   total         the member's whole reduction (never below the public one)
     *   above_public  only the member's advantage OVER the public reduction
     */
    capMode: z.enum(['total', 'above_public']).default('total'),
    minNights: z.number().int().min(1).nullable(),
    maxNights: z.number().int().min(1).nullable(),
    /** Residences the tier applies to. null = every direct-bookable residence. */
    unitSlugs: z.array(z.string().trim().min(1)).nullable(),
    excludedPeriods: z.array(excludedPeriodSchema).max(100),
  })
  .refine((t) => t.minNights === null || t.maxNights === null || t.minNights <= t.maxNights, {
    message: 'minNights must not exceed maxNights',
  });

export const policyDocumentSchema = z.object({
  schemaVersion: z.literal(1),
  currency: z.string().regex(/^[A-Z]{3}$/),
  tiers: z.object({
    public: tierRuleSchema.nullable(),
    member: tierRuleSchema.nullable(),
  }),
  /** Minimum accommodation proceeds per night after the reduction. null = none. */
  minAccommodationCentsPerNight: cents.nullable(),
});

export type ExcludedPeriod = z.infer<typeof excludedPeriodSchema>;
export type TierRule = z.infer<typeof tierRuleSchema>;
export type PolicyDocument = z.infer<typeof policyDocumentSchema>;

/** A document as stored, bound to the row it came from. */
export interface CommercialPolicy {
  id: string;
  version: number;
  document: PolicyDocument;
}

export type PricingTier = 'public' | 'member';

/** Who is being priced. Membership is established on the server only, never by the browser. */
export interface PricingAudience {
  member: boolean;
}

export const PUBLIC_AUDIENCE: PricingAudience = { member: false };

/* ── The adjustment line ─────────────────────────────────────────────── */

/** Every commercial line starts with this; Beds24 lines are `accommodation` or `fee:*`. */
export const COMMERCIAL_CODE_PREFIX = 'commercial:';

export const COMMERCIAL_LINE: Record<PricingTier, { code: string; label: { de: string; en: string } }> = {
  public: {
    code: 'commercial:direct',
    label: { de: 'Ihr Direktbuchungsvorteil', en: 'Your direct booking advantage' },
  },
  member: {
    code: 'commercial:member',
    label: { de: 'Residence Privileges · Ihr Vorteil', en: 'Residence Privileges · your advantage' },
  },
};

export function isCommercialComponent(component: Pick<QuoteComponent, 'code'>): boolean {
  return component.code.startsWith(COMMERCIAL_CODE_PREFIX);
}

/* ── Evaluation ──────────────────────────────────────────────────────── */

export type IneligibleReason =
  | 'no_rule'
  | 'zero_rate'
  | 'currency'
  | 'residence'
  | 'min_nights'
  | 'max_nights'
  | 'excluded_period'
  | 'no_reference';

export interface TierEvaluation {
  eligible: boolean;
  reason?: IneligibleReason;
  /** The excluded period that applied, when `reason === 'excluded_period'`. */
  period?: string;
  /** Before cap and floor. */
  rawCents: number;
  /** After the tier's own cap. */
  cappedCents: number;
}

export interface StayFacts {
  unitSlug: string;
  checkIn: IsoDate;
  checkOut: IsoDate;
  nights: number;
  currency: string;
  /** Σ mandatory accommodation lines, in cents. */
  referenceCents: number;
}

export interface CommercialEvaluation {
  /** The tier the guest was priced as. */
  tier: PricingTier;
  /** The tier whose rule produced the reduction; null when nothing applied. */
  appliedTier: PricingTier | null;
  referenceCents: number;
  /** ≥ 0. The amount taken off the reference. */
  reductionCents: number;
  publicEvaluation: TierEvaluation;
  memberEvaluation: TierEvaluation | null;
  /** True when the margin floor reduced the reduction. */
  floorApplied: boolean;
  /** True when a tier cap limited the reduction. */
  capApplied: boolean;
}

/** The last night of a stay: the day before check-out. */
function lastNight(checkOut: IsoDate): IsoDate {
  const [y, m, d] = checkOut.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d - 1));
  return date.toISOString().slice(0, 10);
}

/** Does any night of [checkIn, checkOut) fall in the period's nights [from, to]? */
export function stayTouchesPeriod(checkIn: IsoDate, checkOut: IsoDate, period: Pick<ExcludedPeriod, 'from' | 'to'>): boolean {
  return checkIn <= period.to && lastNight(checkOut) >= period.from;
}

/** floor(reference × bps / 10 000), in integers. Exact for any reference below 2^53 / 3000. */
export function reductionOf(referenceCents: number, bps: number): number {
  return Math.floor((referenceCents * bps) / 10_000);
}

function evaluateTier(rule: TierRule | null, stay: StayFacts, currency: string): TierEvaluation {
  const none = (reason: IneligibleReason, period?: string): TierEvaluation => ({
    eligible: false,
    reason,
    period,
    rawCents: 0,
    cappedCents: 0,
  });
  if (!rule) return none('no_rule');
  if (rule.reductionBps === 0) return none('zero_rate');
  if (stay.currency !== currency) return none('currency');
  if (stay.referenceCents <= 0) return none('no_reference');
  if (rule.unitSlugs && !rule.unitSlugs.includes(stay.unitSlug)) return none('residence');
  if (rule.minNights !== null && stay.nights < rule.minNights) return none('min_nights');
  if (rule.maxNights !== null && stay.nights > rule.maxNights) return none('max_nights');
  const hit = rule.excludedPeriods.find((p) => stayTouchesPeriod(stay.checkIn, stay.checkOut, p));
  if (hit) return none('excluded_period', hit.label);

  const raw = reductionOf(stay.referenceCents, rule.reductionBps);
  const capped = rule.maxReductionCents === null ? raw : Math.min(raw, rule.maxReductionCents);
  return { eligible: true, rawCents: raw, cappedCents: capped };
}

/**
 * The reduction for one stay and audience under one policy document.
 *
 * Never returns a reduction larger than the reference, never a negative one,
 * and never a member reduction smaller than the public reduction for the same stay.
 */
export function evaluateCommercialPolicy(
  document: PolicyDocument,
  stay: StayFacts,
  audience: PricingAudience
): CommercialEvaluation {
  const publicEval = evaluateTier(document.tiers.public, stay, document.currency);
  const tier: PricingTier = audience.member ? 'member' : 'public';

  let reduction = publicEval.cappedCents;
  let appliedTier: PricingTier | null = publicEval.eligible && reduction > 0 ? 'public' : null;
  let capApplied = publicEval.eligible && publicEval.cappedCents < publicEval.rawCents;
  let memberEval: TierEvaluation | null = null;

  if (audience.member) {
    const rule = document.tiers.member;
    memberEval = evaluateTier(rule, stay, document.currency);
    if (memberEval.eligible && rule) {
      let memberCents: number;
      if (rule.capMode === 'above_public' && rule.maxReductionCents !== null) {
        // The cap limits only what the member gets ON TOP of the public rate.
        const extra = Math.max(0, memberEval.rawCents - publicEval.cappedCents);
        memberCents = publicEval.cappedCents + Math.min(extra, rule.maxReductionCents);
        const limited = memberCents < Math.max(memberEval.rawCents, publicEval.cappedCents);
        if (limited) capApplied = true;
      } else {
        memberCents = memberEval.cappedCents;
        if (memberEval.cappedCents < memberEval.rawCents) capApplied = true;
      }
      // A member is never priced above the public rate.
      if (memberCents > reduction) {
        reduction = memberCents;
        appliedTier = 'member';
      }
    }
  }

  // Margin floor: keep at least the minimum accommodation proceeds per night.
  let floorApplied = false;
  if (document.minAccommodationCentsPerNight !== null && reduction > 0) {
    const floorTotal = document.minAccommodationCentsPerNight * stay.nights;
    const room = Math.max(0, stay.referenceCents - floorTotal);
    if (reduction > room) {
      reduction = room;
      floorApplied = true;
    }
  }

  reduction = Math.max(0, Math.min(reduction, stay.referenceCents));
  if (reduction === 0) appliedTier = null;

  return {
    tier,
    appliedTier,
    referenceCents: stay.referenceCents,
    reductionCents: reduction,
    publicEvaluation: publicEval,
    memberEvaluation: memberEval,
    floorApplied,
    capApplied,
  };
}

/* ── Applying it to a quote ──────────────────────────────────────────── */

/** Σ mandatory accommodation lines that came from the provider. */
export function accommodationReferenceCents(components: readonly QuoteComponent[]): number {
  return components
    .filter((c) => !isCommercialComponent(c) && c.mandatory && c.taxCategory === 'accommodation')
    .reduce((sum, c) => sum + c.amountCents, 0);
}

/**
 * The quote exactly as the provider made it: commercial lines removed and the
 * total recomputed. The hold compares a fresh offer with THIS, never with the
 * reduced total — Beds24's price is what must be unchanged; the reduction was
 * bound when the quote was made.
 */
export function providerQuoteOf(quote: BookingQuote): BookingQuote {
  if (!quote.components.some(isCommercialComponent) && !quote.pricing) return quote;
  const components = quote.components.filter((c) => !isCommercialComponent(c));
  // Subtract the commercial lines rather than re-summing: the provider total is
  // whatever the provider said, with exactly the BoLaGio lines taken back out.
  const commercialCents = quote.components.filter(isCommercialComponent).reduce((s, c) => s + c.amountCents, 0);
  const rest: BookingQuote = { ...quote, components, totalCents: quote.totalCents - commercialCents };
  delete rest.pricing;
  return rest;
}

/**
 * Price a provider quote for an audience.
 *
 * `policy === null` (the switch is off, no active version, or it is outside its
 * effective window) returns the provider quote unchanged apart from `pricing`,
 * which records that no policy applied. Idempotent: a quote that already
 * carries commercial lines is re-priced from its provider part.
 */
export function applyCommercialPolicy(
  input: BookingQuote,
  policy: CommercialPolicy | null,
  audience: PricingAudience = PUBLIC_AUDIENCE
): BookingQuote {
  const quote = providerQuoteOf(input);
  const tier: PricingTier = audience.member ? 'member' : 'public';
  const referenceCents = accommodationReferenceCents(quote.components);

  if (!policy) {
    return {
      ...quote,
      pricing: { tier, referenceTotalCents: quote.totalCents, adjustmentCents: 0, policy: null },
    };
  }

  const evaluation = evaluateCommercialPolicy(
    policy.document,
    {
      unitSlug: quote.unitSlug,
      checkIn: quote.checkIn,
      checkOut: quote.checkOut,
      nights: quote.nights,
      currency: quote.currency,
      referenceCents,
    },
    audience
  );

  const binding = { id: policy.id, version: policy.version };
  if (evaluation.reductionCents === 0 || !evaluation.appliedTier) {
    return {
      ...quote,
      pricing: { tier, referenceTotalCents: quote.totalCents, adjustmentCents: 0, policy: binding },
    };
  }

  const line = COMMERCIAL_LINE[evaluation.appliedTier];
  const adjustment: QuoteComponent = {
    code: line.code,
    label: line.label,
    amountCents: -evaluation.reductionCents,
    // A price reduction OF accommodation: same tax category (ADR-002, D-15).
    taxCategory: 'accommodation',
    mandatory: true,
    commercial: { policyId: policy.id, version: policy.version, tier: evaluation.appliedTier },
  };

  return {
    ...quote,
    components: [...quote.components, adjustment],
    totalCents: quote.totalCents - evaluation.reductionCents,
    pricing: {
      tier,
      referenceTotalCents: quote.totalCents,
      adjustmentCents: -evaluation.reductionCents,
      policy: binding,
    },
  };
}

/**
 * The policy binding recorded in a persisted set of components, if any.
 * Used by the admin views and finance analysis; the payable total is the
 * intent's `quoted_total_cents`, never recomputed from this.
 */
export function commercialBindingOf(
  components: readonly QuoteComponent[]
): { policyId: string; version: number; tier: PricingTier; reductionCents: number } | null {
  const line = components.find((c) => isCommercialComponent(c) && c.commercial);
  if (!line?.commercial) return null;
  return { ...line.commercial, reductionCents: -line.amountCents };
}
