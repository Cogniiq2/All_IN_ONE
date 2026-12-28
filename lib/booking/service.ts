import 'server-only';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * THE BOOKING SERVICE — where the rules are actually enforced.
 *
 * Route handlers parse and respond. This file decides. Nothing it does trusts
 * the browser:
 *
 *   • the unit comes from the database, by slug, not from the request body;
 *   • occupancy comes from the unit record, not from a constant in a component;
 *   • availability comes from Beds24, live, at the moment it matters;
 *   • the total comes from a Beds24 offer and is written server-side. A
 *     client-submitted amount is never read, anywhere, in any code path.
 *
 * ── Ordering, and why it is this way round ───────────────────────────────
 *
 *   browse       Supabase cache            instant, may be stale
 *   quote        LIVE Beds24               authoritative availability + price
 *   book         LIVE Beds24 revalidate → HOLD → pay → confirm
 *
 * The hold is created BEFORE the payment, not after. "Take the money, then
 * make the booking" is the race that sells one night twice: between the card
 * clearing and the reservation landing, Booking.com can take the same dates
 * and there is nothing left to give the guest but an apology and a refund.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { directBookingPermitted, inventoryMonths, quoteMinutes } from '@/lib/booking/config';
import { appEnvironment } from '@/lib/config/environment';
import { transitionIntent } from '@/lib/booking/commands';
import { acquireHold, HoldError } from '@/lib/booking/hold';
import { nearestFreeWindows, nightsOf, windowIsFree, type StayWindow } from '@/lib/booking/alternatives';
import { evaluateLease } from '@/lib/booking/lease';
import { releaseHold as releaseHoldSaga } from '@/lib/booking/release';
import { closeAttemptForReleasedHold } from '@/lib/booking/payment-attempts';
import { quoteHashOf } from '@/lib/booking/quote-hash';
import { applyCommercialPolicy, commercialBindingOf, PUBLIC_AUDIENCE } from '@/lib/pricing/commercial-policy';
import { loadPricingPolicy } from '@/lib/pricing/policy-repository';
import { createLogger, type BookingLogger } from '@/lib/booking/logger';
import { bookingIdempotencyKey, newBookingReference } from '@/lib/booking/reference';
import {
  createIntent,
  findExpiredHolds,
  findIntentByIdempotencyKey,
  findIntentByReference,
  findUnitBySlug,
  listBookableUnits,
  OverlappingHoldError,
  readInventory,
  upsertInventory,
  type BookableUnit,
  type IntentRecord,
} from '@/lib/booking/repository';
import {
  addDays,
  isIsoDate,
  nightsBetween,
  propertyToday,
  validateAgainstCalendar,
  validateStayShape,
  type StayRequest,
} from '@/lib/booking/stay-rules';
import { isQuoteExpired } from '@/lib/booking/state-machine';
import { isPaidSide, isPayable } from '@/lib/booking/states';
import { holdRemainingMs, MIN_AUTHORISATION_WINDOW_MS, withdrawOpenPayment } from '@/lib/booking/payments';
import { getRentalUnit } from '@/lib/content/apartments';
import type {
  AvailabilityCalendar,
  BedroomPackage,
  BookingErrorBody,
  BookingErrorCode,
  BookingIntentView,
  BookingQuote,
  GuestDetails,
  InventoryDay,
  IsoDate,
} from '@/lib/booking/types';
import { bookingProvider } from '@/lib/integrations/beds24';
import { resolveCheckoutTerms } from '@/lib/legal/readiness';
import { sameVersions, versionsOf as versionsOfTerms, type AcceptedTermsVersions } from '@/lib/legal/booking-terms';
import { isTransientFailure, ProviderError, providerFailureKind, type ProviderFailureKind } from '@/lib/integrations/provider';

/** Thrown out of the service; route handlers turn it into a JSON body. */
export class BookingError extends Error {
  constructor(
    readonly code: BookingErrorCode,
    readonly meta?: Record<string, number | string | boolean>,
    /** With `price_changed`: the fresh quote the guest must see and confirm. */
    readonly quote?: BookingQuote
  ) {
    super(code);
    this.name = 'BookingError';
  }
}

function fromBody(body: BookingErrorBody): BookingError {
  return new BookingError(body.error, body.meta);
}

/**
 * A provider failure, translated.
 *
 * `unavailable` becomes `provider_unavailable`, which the UI renders as "live
 * availability is temporarily unavailable — please try again shortly". It is
 * never rendered as "no nights free", because those are different facts and
 * the guest deserves the true one.
 */
function fromProvider(error: unknown): BookingError {
  if (error instanceof ProviderError) {
    switch (error.code) {
      case 'availability_conflict':
        return new BookingError('availability_conflict');
      case 'stay_rules':
        return new BookingError('stay_rules', error.meta);
      case 'rejected':
        return new BookingError('unexpected');
      case 'offer_unavailable':
        // The package's own offer is not offered for this stay and party, or
        // the account no longer matches the mapping. Never another package.
        return new BookingError('bedroom_setup_unavailable', error.meta);
      default:
        return new BookingError('provider_unavailable');
    }
  }
  if (error instanceof OverlappingHoldError) return new BookingError('availability_conflict');
  if (error instanceof BookingError) return error;
  return new BookingError('unexpected');
}

/* ── Occupancy ─────────────────────────────────────────────────────────── */

/**
 * The real ceiling for a unit.
 *
 * Read from the unit record. `MAX_GUESTS` in the old availability module was a
 * single number for the whole portfolio, which was honest while there were two
 * identical flats and becomes wrong the moment Opernstraße III sleeps six. The
 * fallback exists only for a unit whose occupancy the owners have not yet
 * confirmed, and it is the conservative direction: fewer guests offered, never
 * more.
 */
export const FALLBACK_MAX_GUESTS = 4;

export function occupancyFor(unit: BookableUnit): number {
  return unit.maxGuests ?? FALLBACK_MAX_GUESTS;
}

/* ── Availability (cached) ─────────────────────────────────────────────── */

/* ── Live calendar ─────────────────────────────────────────────────────── */

/**
 * How long one live Beds24 calendar answer is shared inside this worker
 * isolate. Short enough that a booking made on Booking.com a moment ago shows
 * as taken on the next opening; long enough that a burst of visitors (or a
 * guest opening and closing the dialog) costs one Beds24 call, not twenty —
 * Beds24 rate-limits per account, and the hourly import has met that limit.
 */
const LIVE_CALENDAR_TTL_MS = 15_000;
const liveCalendar = new Map<string, { at: number; days: InventoryDay[] }>();

/**
 * The unit's nights straight from Beds24 (`/inventory/rooms/calendar`), or
 * null when Beds24 does not answer — the caller then falls back to the cached
 * copy and says so. Never throws.
 */
export async function liveInventory(
  unit: { id: string; slug: string; providerRef: NonNullable<BookableUnit['providerRef']> },
  from: IsoDate,
  to: IsoDate,
  logger: BookingLogger,
  options: { fresh?: boolean } = {}
): Promise<{ days: InventoryDay[]; checkedAt: string; shared: boolean } | null> {
  const key = `${unit.id}|${from}|${to}`;
  const hit = liveCalendar.get(key);
  if (!options.fresh && hit && Date.now() - hit.at < LIVE_CALENDAR_TTL_MS) return { days: hit.days, checkedAt: new Date(hit.at).toISOString(), shared: true };
  const started = Date.now();
  try {
    const days = await bookingProvider().fetchAvailability({ unit: unit.providerRef, from, to });
    const at = Date.now();
    liveCalendar.set(key, { at, days });
    // Bounded: old windows are dropped rather than kept for the isolate's life.
    if (liveCalendar.size > 64) liveCalendar.delete(liveCalendar.keys().next().value as string);
    logger.info('availability.live', { unitSlug: unit.slug, from, to, count: days.length, durationMs: at - started });
    return { days, checkedAt: new Date(at).toISOString(), shared: false };
  } catch (cause) {
    logger.warn('availability.live', { unitSlug: unit.slug, outcome: 'fallback_to_cache', reason: cause instanceof Error ? cause.message.slice(0, 120) : 'unknown', durationMs: Date.now() - started });
    return null;
  }
}

/**
 * True only when the calendar POSITIVELY says the stay is open: every night
 * known and available, arrival and departure allowed, no calendar stay rule
 * broken. An unknown date is not "free" (see validateAgainstCalendar).
 */
function nightsConfirmedFree(input: StayRequest, days: InventoryDay[]): boolean {
  const byDate = new Map(days.map((d) => [d.date, d]));
  for (let night = input.checkIn; night < input.checkOut; night = addDays(night, 1)) {
    if (!byDate.get(night)?.available) return false;
  }
  return validateAgainstCalendar(input, days) === null;
}

/** Forget a unit's live answers — after a hold or a refusal, the next look must be fresh. */
export function forgetLiveCalendar(unitId: string): void {
  for (const key of Array.from(liveCalendar.keys())) if (key.startsWith(`${unitId}|`)) liveCalendar.delete(key);
}

/**
 * The calendar the browser paints.
 *
 * LIVE from Beds24 on every opening (shared for a few seconds, see above),
 * so a night sold on Booking.com a moment ago is already closed here. Only
 * when Beds24 does not answer does it fall back to the cached copy that the
 * Beds24 webhook and the scheduled sync keep current — marked `live: false`.
 * The quote and the hold re-ask Beds24 regardless; the calendar is the guide,
 * Beds24 is the authority.
 */
export async function getAvailability(
  unitSlug: string,
  window: { from?: IsoDate; to?: IsoDate },
  logger: BookingLogger = createLogger()
): Promise<AvailabilityCalendar> {
  const unit = await findUnitBySlug(unitSlug);
  const today = propertyToday();
  const from = window.from && window.from > today ? window.from : today;
  const horizon = horizonEnd(today);
  const to = window.to && window.to < horizon ? window.to : horizon;

  if (!unit || !unit.isBookable || !unit.providerRef) {
    // Not an error and not an empty calendar: a unit with no connected source
    // is `unsourced`, and the UI keeps its existing "we confirm your dates
    // personally" behaviour rather than implying every night is free.
    logger.info('availability.read', { unitSlug, outcome: 'unsourced' });
    return { unitSlug, from, to, currency: 'EUR', days: [], unsourced: true };
  }

  const live = await liveInventory({ id: unit.id, slug: unit.slug, providerRef: unit.providerRef }, from, to, logger);
  const { days, syncedAt } = live ? { days: live.days, syncedAt: live.checkedAt } : await readInventory(unit.id, from, to);
  logger.info('availability.read', { unitSlug, from, to, count: days.length, source: live ? 'live' : 'cache' });

  return {
    unitSlug,
    from,
    to,
    currency: unit.currency,
    days,
    syncedAt,
    live: Boolean(live),
    directBooking: directBookingPermitted().permitted,
    // No inventory at all means the sync has never run for this unit. Saying
    // so is honest; painting an empty month as bookable is not.
    unsourced: days.length === 0,
  };
}

function horizonEnd(today: IsoDate): IsoDate {
  const [y, m, d] = today.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + inventoryMonths(), d)).toISOString().slice(0, 10);
}

/* ── Alternatives (live) ───────────────────────────────────────────────── */

export interface StayAlternative extends StayWindow {
  unitSlug: string;
  /** True when it is the apartment the guest chose. */
  sameUnit: boolean;
}

/**
 * When the chosen dates are gone: the nearest windows of the same length in
 * the same apartment, then the exact dates in another bookable apartment
 * that sleeps the party. Read live from Beds24; nothing is held.
 */
export async function getAlternatives(
  input: { unitSlug: string; checkIn: IsoDate; checkOut: IsoDate; adults: number; children: number },
  logger: BookingLogger = createLogger()
): Promise<{ alternatives: StayAlternative[]; live: boolean }> {
  const nights = nightsOf(input.checkIn, input.checkOut);
  if (!isIsoDate(input.checkIn) || !isIsoDate(input.checkOut) || nights < 1 || nights > 90) throw new BookingError('invalid_dates');
  const today = propertyToday();
  const units = await listBookableUnits();
  const chosen = units.find((u) => u.slug === input.unitSlug && u.providerRef);
  if (!chosen) throw new BookingError('not_bookable');

  const out: StayAlternative[] = [];
  let allLive = true;

  const from = addDays(input.checkIn, -45) > today ? addDays(input.checkIn, -45) : today;
  const to = addDays(input.checkOut, 46);
  const own = await liveInventory({ id: chosen.id, slug: chosen.slug, providerRef: chosen.providerRef! }, from, to, logger);
  if (!own) allLive = false;
  const ownDays = own ? own.days : (await readInventory(chosen.id, from, to)).days;
  for (const w of nearestFreeWindows(ownDays, input, { today, limit: 3 })) out.push({ ...w, unitSlug: chosen.slug, sameUnit: true });

  const party = input.adults + input.children;
  for (const other of units) {
    if (other.id === chosen.id || !other.providerRef || occupancyFor(other) < party) continue;
    const live = await liveInventory({ id: other.id, slug: other.slug, providerRef: other.providerRef }, input.checkIn, addDays(input.checkOut, 1), logger);
    if (!live) allLive = false;
    const days = live ? live.days : (await readInventory(other.id, input.checkIn, addDays(input.checkOut, 1))).days;
    const byDate = new Map(days.map((d) => [d.date, d] as const));
    if (windowIsFree(byDate, input.checkIn, nights)) out.push({ checkIn: input.checkIn, checkOut: input.checkOut, nights, shiftDays: 0, unitSlug: other.slug, sameUnit: false });
  }

  logger.info('availability.alternatives', { unitSlug: input.unitSlug, checkIn: input.checkIn, checkOut: input.checkOut, count: out.length, source: allLive ? 'live' : 'cache' });
  return { alternatives: out, live: allLive };
}

/* ── Quote (live) ──────────────────────────────────────────────────────── */

export interface QuoteInput extends StayRequest {
  unitSlug: string;
}

/**
 * The authoritative answer for a concrete stay.
 *
 * Three gates in order, cheapest first: the shape of the request, the cached
 * calendar, then Beds24 itself. The first two exist so an obviously impossible
 * stay never costs a provider call; only the third is authoritative.
 */
export async function getQuote(
  input: QuoteInput,
  logger: BookingLogger = createLogger()
): Promise<BookingQuote> {
  const unit = await requireBookableUnit(input.unitSlug);

  const shapeError = validateStayShape(input, {
    maxGuests: occupancyFor(unit),
    minNights: unit.minNights ?? undefined,
  });
  if (shapeError) throw fromBody(shapeError);

  // The night-by-night rules (closed nights, check-in/out days, min stay) are
  // judged on Beds24's LIVE calendar; the cached copy only when Beds24 is silent.
  const window = { from: input.checkIn, to: addDays(input.checkOut, 1) };
  const ref = { id: unit.id, slug: unit.slug, providerRef: unit.providerRef! };
  let live = await liveInventory(ref, window.from, window.to, logger);
  let days = live ? live.days : (await readInventory(unit.id, window.from, window.to)).days;
  let cacheError = validateAgainstCalendar(input, days);
  // A "no" is never given from a shared answer a few seconds old — the nights
  // may have reopened since. It is asked again, fresh, before it stands. A
  // "yes" needs no second look: the live offer below is the authority.
  if (cacheError && live?.shared) {
    live = await liveInventory(ref, window.from, window.to, logger, { fresh: true });
    days = live ? live.days : days;
    cacheError = validateAgainstCalendar(input, days);
  }
  if (cacheError) {
    // Every shared answer for this unit that said "free" is now suspect.
    forgetLiveCalendar(unit.id);
    throw fromBody(cacheError);
  }

  const started = Date.now();
  let quote: BookingQuote;
  try {
    quote = await bookingProvider().fetchOffer({
      unit: unit.providerRef!,
      unitSlug: unit.slug,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      adults: input.adults,
      children: input.children,
      bedroomPackage: input.bedroomPackage,
    });
    logger.info('beds24.offer', {
      unitSlug: unit.slug,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      amountCents: quote.totalCents,
      currency: quote.currency,
      bedroomPackage: quote.bedroomPackage,
      bedroomPricing: quote.bedroomPricing.status,
      offerId: 'offerId' in quote.bedroomPricing ? quote.bedroomPricing.offerId : undefined,
      durationMs: Date.now() - started,
    });
  } catch (cause) {
    let error = fromProvider(cause);
    // Beds24 just said no: the shared calendar answer that let this stay
    // through is out of date, and the guest's next look must show why.
    if (error.code === 'availability_conflict') forgetLiveCalendar(unit.id);
    // "No offers" is a conflict only if the nights actually went. When a fresh
    // calendar still shows every night free, a rate rule refused the stay, and
    // telling the guest "just reserved" would be untrue (and would send them to
    // other dates that the same rule refuses too).
    if (
      error.code === 'availability_conflict' &&
      cause instanceof ProviderError &&
      cause.meta?.reason === 'no_offers'
    ) {
      const fresh = await liveInventory(ref, window.from, window.to, logger, { fresh: true });
      if (fresh && nightsConfirmedFree(input, fresh.days)) error = new BookingError('stay_unpriced');
    }
    // An offer that exists under the wrong name means the Beds24 account and
    // the mapping disagree: an operations incident, not a guest's bad luck.
    const fields = {
      unitSlug: unit.slug,
      bedroomPackage: input.bedroomPackage,
      reason: typeof error.meta?.reason === 'string' ? error.meta.reason : undefined,
      durationMs: Date.now() - started,
    };
    if (error.meta?.reason === 'offer_name_mismatch') {
      logger.error('beds24.offer', undefined, { ...fields, errorCode: 'BEDS24_OFFER_MAPPING_MISMATCH' });
    } else {
      logger.warn('beds24.offer', { ...fields, errorCode: error.code });
    }
    throw error;
  }
  return withBoLaGioTerms(await withCommercialPolicy(quote, logger));
}

/**
 * Price a provider offer with the commercial policy in force (ADR-002).
 *
 * With the switch off, or no active approved version, the quote is the
 * Beds24 offer exactly and `pricing.policy` is null. Otherwise one negative
 * `commercial:*` line is added and the total reduced by it. The audience is
 * always PUBLIC here: membership is established on the server in Milestone 5
 * and never taken from the browser.
 */
async function withCommercialPolicy(quote: BookingQuote, logger: BookingLogger): Promise<BookingQuote> {
  const policy = await loadPricingPolicy(logger);
  const priced = applyCommercialPolicy(quote, policy, PUBLIC_AUDIENCE);
  if (policy) {
    logger.info('pricing.policy', {
      unitSlug: quote.unitSlug,
      policyId: policy.id,
      version: policy.version,
      tier: priced.pricing?.tier,
      reductionCents: -(priced.pricing?.adjustmentCents ?? 0),
    });
  }
  return priced;
}

/**
 * Replace whatever cancellation text the provider returned with BoLaGio's
 * approved terms — or with `null` when they are not approved.
 *
 * The provider's `cancellationPolicy` never reaches the browser: it may be
 * absent (the launch blocker this replaces), single-language, and it is not
 * the text BoLaGio's lawyer approved. A `null` here is rendered by the
 * checkout as "direct booking not possible yet", never as an empty block.
 *
 * A stay longer than the approved no-withdrawal notice covers is refused as a
 * stay-rule violation: for a possibly RESIDENTIAL stay that notice may be
 * wrong, so such a stay goes to the enquiry flow instead of online payment.
 */
function withBoLaGioTerms(quote: BookingQuote): BookingQuote {
  const rest: BookingQuote = { ...quote };
  delete rest.cancellationPolicy;
  const terms = resolveCheckoutTerms();
  if (terms && quote.nights > terms.withdrawal.maxNights) {
    throw new BookingError('stay_rules', { maxNights: terms.withdrawal.maxNights });
  }
  return { ...rest, terms };
}

/**
 * May this quote's price be charged for the bedroom package it names?
 *
 *   configured  yes — the live Beds24 offer mapped to the package;
 *   fixture     mock fixtures: yes for testing, never on production;
 *   unverified  no — a replayed quote is not a fresh offer.
 */
export function bedroomPricingBookable(quote: BookingQuote): boolean {
  switch (quote.bedroomPricing.status) {
    case 'configured':
      return true;
    case 'fixture':
      return appEnvironment() !== 'production';
    default:
      return false;
  }
}

/* ── Booking: intent + hold ────────────────────────────────────────────── */

export interface StartBookingInput extends StayRequest {
  unitSlug: string;
  guest: GuestDetails;
  /** Distinguishes a deliberate retry from a double-click. Never an amount. */
  attemptId?: string;
  /**
   * The hold this guest made a moment ago and is now changing. Released first,
   * so their own nights are not what refuses the change. Only an unpaid hold is
   * ever touched.
   */
  replacesReference?: string;
  /**
   * The term versions the guest was SHOWN when they pressed the button. They
   * must equal the versions in force now; otherwise the guest sees the
   * current ones and presses again. Stored on the intent as evidence.
   */
  acceptedTerms?: AcceptedTermsVersions | null;
  /**
   * The total the guest was SHOWN and confirmed, in minor units. Never used as
   * a price — the price is always the fresh Beds24 offer. It is only compared:
   * when the live total differs (or this is absent), nothing is created and
   * the guest is shown the new total to confirm (`price_changed`).
   */
  expectedTotalCents?: number;
}

/**
 * Create the booking intent and reserve the inventory.
 *
 * ── Order of operations, and why it changed ──────────────────────────────
 *  1. The launch gate. A curl request runs into this, not just a hidden button.
 *  2. The unit, its occupancy and its provider mapping come from the database.
 *  3. The stay is revalidated in shape and against the cached calendar.
 *  4. The intent is created under an idempotency key, so a double-click, a
 *     retried fetch and a page refresh all land on one row.
 *  5. A LIVE Beds24 offer sets the authoritative total. Nothing the browser
 *     sent is read as an amount at any point.
 *  6. `acquireHold` takes the LOCAL lock first, then the Beds24 hold, then
 *     verifies both. Locking locally first is the change that makes concurrent
 *     direct bookings safe — see the header of lib/booking/hold.ts.
 */
export async function startBooking(
  input: StartBookingInput,
  logger: BookingLogger = createLogger()
): Promise<{ intent: BookingIntentView; quote: BookingQuote }> {
  requireDirectBooking();

  // Defence in depth: the gate above already refuses while any term is
  // unapproved. What it cannot know is WHICH versions this guest saw.
  const terms = resolveCheckoutTerms();
  if (!terms) throw new BookingError('terms_unavailable');
  if (!input.acceptedTerms || !sameVersions(input.acceptedTerms, versionsOfTerms(terms))) {
    throw new BookingError('terms_changed');
  }

  const unit = await requireBookableUnit(input.unitSlug);

  const shapeError = validateStayShape(input, {
    maxGuests: occupancyFor(unit),
    minNights: unit.minNights ?? undefined,
  });
  if (shapeError) throw fromBody(shapeError);

  const guest = normaliseGuest(input.guest);

  // A second press of the same button finds the first attempt. If it still
  // holds the nights, that hold IS the answer — creating another would be the
  // duplicate booking this whole mechanism exists to prevent. One that has
  // ended is stepped over: its successor has a key of its own, derived from it,
  // so two presses at once still land on one row.
  let existing: IntentRecord | null = null;
  let idempotencyKey = '';
  let after: string | undefined;
  for (let step = 0; ; step += 1) {
    idempotencyKey = await bookingIdempotencyKey({
      unitSlug: unit.slug,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      adults: input.adults,
      children: input.children,
      bedroomPackage: input.bedroomPackage,
      email: guest.email,
      firstName: guest.firstName,
      lastName: guest.lastName,
      phone: guest.phone,
      terms: JSON.stringify(versionsOfTerms(terms)),
      attemptId: input.attemptId,
      after,
    });
    existing = await findIntentByIdempotencyKey(idempotencyKey);
    if (!existing) break;
    // Too little of the hold left to pay in counts as ended, unless the guest
    // has already authorised the payment.
    const needed = existing.paymentStatus === 'approved' ? 0 : MIN_AUTHORISATION_WINDOW_MS;
    if (isPaidSide(existing.status) || (isPayable(existing.status) && holdRemainingMs(existing.holdExpiresAt) > needed)) {
      logger.info('intent.create', { reference: existing.reference, outcome: 'idempotent-replay' });
      return {
        intent: toView(existing),
        quote: { ...quoteFromIntent(existing, input.bedroomPackage), terms },
      };
    }
    if (canStillBeQuoted(existing.status)) break;
    if (isPayable(existing.status)) await withdrawUnpaidHold(existing, logger);
    if (step >= MAX_CHAINED_ATTEMPTS) throw new BookingError('rate_limited');
    after = existing.reference;
  }

  if (input.replacesReference && input.replacesReference !== after) {
    const previous = await findIntentByReference(input.replacesReference);
    if (previous && isPayable(previous.status)) await withdrawUnpaidHold(previous, logger);
  }

  const quote = await getQuote(
    {
      unitSlug: unit.slug,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      adults: input.adults,
      children: input.children,
      bedroomPackage: input.bedroomPackage,
    },
    logger
  );

  // Only a price Beds24 gave for THIS package is chargeable. Checked after the
  // live quote and before the intent, so a refusal leaves no row, no lock and
  // no Beds24 hold.
  if (!bedroomPricingBookable(quote)) {
    logger.warn('intent.create', {
      unitSlug: unit.slug,
      bedroomPackage: quote.bedroomPackage,
      bedroomPricing: quote.bedroomPricing.status,
      errorCode: 'BEDROOM_PRICING_NOT_BOOKABLE',
    });
    throw new BookingError('bedroom_setup_unavailable');
  }

  // The guest confirms a total; Beds24 decides it. If they differ, the guest
  // sees the fresh quote and confirms again — before any row or hold exists.
  if (input.expectedTotalCents !== quote.totalCents) {
    logger.info('intent.create', {
      unitSlug: unit.slug,
      outcome: 'price_changed',
      amountCents: quote.totalCents,
      currency: quote.currency,
    });
    throw new BookingError('price_changed', undefined, quote);
  }

  const intent =
    existing ??
    (await createIntent({
      reference: newBookingReference(),
      unitId: unit.id,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      adults: input.adults,
      children: input.children,
      bedroomPackage: input.bedroomPackage,
      beds24OfferId: quote.bedroomPricing.status === 'unverified' ? null : quote.bedroomPricing.offerId,
      currency: quote.currency,
      guest,
      idempotencyKey,
      // Attribution is written into the row at creation, never inferred later
      // from a label. This website only ever produces direct bookings.
      source: 'direct',
      termsEvidence: {
        versions: versionsOfTerms(terms),
        acceptedAt: new Date().toISOString(),
        locale: guest.locale === 'en' ? 'en' : 'de',
      },
    }));

  logger.info('intent.create', {
    reference: intent.reference,
    unitSlug: unit.slug,
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    nights: quote.nights,
    bedroomPackage: quote.bedroomPackage,
    amountCents: quote.totalCents,
    currency: quote.currency,
  });

  const quoted = await transitionIntent(
    intent.id,
    {
      expected: intent.status,
      to: 'quoted',
      reason: 'quote_attached',
      patch: {
        quotedTotalCents: quote.totalCents,
        quoteComponents: quote.components,
        quoteHash: await quoteHashOf(quote),
        currency: quote.currency,
        quoteExpiresAt: quote.expiresAt,
      },
    },
    logger
  );
  if (!quoted) throw new BookingError('unexpected');

  try {
    const { intent: held } = await acquireHold(quoted, unit, quote, logger);
    return { intent: toView(held), quote };
  } catch (cause) {
    // Beds24 re-priced the stay between the quote and the hold. The fresh
    // offer is priced with the policy in force NOW and shown to confirm.
    if (cause instanceof HoldError && cause.failure.kind === 'price_changed') {
      throw new BookingError('price_changed', undefined, withBoLaGioTerms(await withCommercialPolicy(cause.failure.quote, logger)));
    }
    throw fromHoldFailure(cause);
  } finally {
    // Whatever happened, the nights changed or were found taken: the next look must be live.
    forgetLiveCalendar(unit.id);
  }
}

/**
 * The guest changed something, or started over: free the nights they held.
 * Anything paid, uncertain or already ended is left exactly as it is.
 */
export async function releaseOwnHold(reference: string, logger: BookingLogger): Promise<void> {
  const intent = await findIntentByReference(reference);
  if (!intent || !isPayable(intent.status)) return;
  try {
    await withdrawUnpaidHold(intent, logger);
  } catch (cause) {
    if (!(cause instanceof BookingError)) throw cause;
    logger.info('intent.create', { reference, outcome: 'replacement_refused', errorCode: cause.code });
  }
}

/** Presses of one button that may each find the previous booking ended. */
const MAX_CHAINED_ATTEMPTS = 10;

/** Nothing was reserved yet, or the reservation was refused: the row may be quoted again. */
function canStillBeQuoted(status: IntentRecord['status']): boolean {
  return status === 'draft' || status === 'quoted' || status === 'quote_expired' || status === 'unavailable' || status === 'hold_failed';
}

/**
 * Give an unpaid hold back because its guest is booking something else instead.
 *
 * The open payment is withdrawn first, with the same care as when a guest
 * switches method: anything captured or uncertain refuses the change
 * (`pending_verification`) and leaves the hold as it is.
 */
async function withdrawUnpaidHold(intent: IntentRecord, logger: BookingLogger): Promise<void> {
  const withdrawn = await withdrawOpenPayment(intent, logger);
  const result = await releaseHoldSaga(withdrawn, 'replaced_by_guest', logger);
  if (result.intent && intent.unitId) forgetLiveCalendar(intent.unitId);
  logger.info('intent.create', { reference: intent.reference, outcome: `replaced_${result.outcome}` });
}

/**
 * A hold saga failure, translated for the guest.
 *
 * The `uncertain` branch is the one that matters. It becomes
 * `pending_verification`, whose copy tells the guest to WAIT and explicitly not
 * to try again — because a retry is precisely what would create the second
 * Beds24 booking. Every other branch invites a retry, because in every other
 * branch nothing was created.
 */
function fromHoldFailure(cause: unknown): BookingError {
  if (!(cause instanceof HoldError)) return fromProvider(cause);
  switch (cause.failure.kind) {
    case 'conflict':
      return new BookingError('availability_conflict');
    case 'stay_rules':
      return new BookingError('stay_rules', cause.failure.meta);
    case 'unavailable':
      return new BookingError('provider_unavailable');
    case 'uncertain':
      return new BookingError('pending_verification');
    case 'price_changed':
      // Handled in startBooking, which prices the fresh offer with the policy
      // in force first. Reached only if a caller skips that: the bare offer
      // is still honest, and the guest confirms whatever total is shown.
      return new BookingError('price_changed', undefined, withBoLaGioTerms(cause.failure.quote));
    case 'bedroom_setup_unavailable':
      return new BookingError('bedroom_setup_unavailable', cause.failure.meta);
    case 'rejected':
      // Beds24 answered and refused the reservation (nothing was created):
      // for the guest, these dates cannot be had — the same clean "no longer
      // available" as a conflict, with other dates offered.
      return new BookingError('availability_conflict');
    default:
      return new BookingError('unexpected');
  }
}

/* ── Release ───────────────────────────────────────────────────────────── */

/**
 * Give a hold back, verified.
 *
 * Delegates to the release saga, which refuses outright for anything on the
 * paid side and leaves the local range RESERVED when it cannot prove the
 * nights reopened. The old implementation logged a failed release and freed
 * the range anyway — see docs/booking-core-audit.md §2.3.
 */
export async function releaseIfHeld(
  intent: IntentRecord,
  reason: string,
  logger: BookingLogger
): Promise<void> {
  await releaseHoldSaga(intent, reason, logger);
}

export interface HoldSweepOptions {
  /** The clock the lease is judged against. Injected by tests. */
  now?: Date;
  /** Stop STARTING new releases after this many milliseconds; the rest wait for the next tick. */
  budgetMs?: number;
}

export interface HoldSweepResult {
  released: number;
  /** Refused: payment evidence, or no way to rule it out. */
  heldForPayment: number;
  /** One hold's release threw. Recorded; the others still ran. */
  failed: number;
  /** Not started inside the budget. */
  deferred: number;
}

/**
 * Sweep holds whose lease ran out.
 *
 * `evaluateLease` decides, not the clock. A lease running out is permission to
 * ASK whether the guest paid, never permission to cancel — see the header of
 * lib/booking/lease.ts for the ordering this protects against.
 *
 * Safe to run concurrently with itself, with reconciliation and with a
 * payment: every release starts with a compare-and-set transition to
 * `expired`, so of two sweeps exactly one proceeds. Each hold is isolated: one
 * that throws is counted and the next is still tried.
 */
export async function expireStaleHolds(
  intents: IntentRecord[],
  logger: BookingLogger,
  options: HoldSweepOptions = {}
): Promise<HoldSweepResult> {
  const result: HoldSweepResult = { released: 0, heldForPayment: 0, failed: 0, deferred: 0 };
  const started = Date.now();

  for (const intent of intents) {
    if (options.budgetMs !== undefined && Date.now() - started >= options.budgetMs) {
      result.deferred += 1;
      continue;
    }
    try {
      const outcome = await expireOneHold(intent, logger, options.now);
      if (outcome === 'released') result.released += 1;
      else if (outcome === 'held_for_payment') result.heldForPayment += 1;
    } catch (cause) {
      result.failed += 1;
      logger.error('hold.sweep', cause, { reference: intent.reference, status: intent.status, outcome: 'sweep_failed' });
    }
  }

  return result;
}

async function expireOneHold(
  intent: IntentRecord,
  logger: BookingLogger,
  now?: Date
): Promise<'released' | 'held_for_payment' | 'not_released'> {
  const decision = await evaluateLease(intent, logger, now);
  if (decision.action !== 'release') return decision.action === 'hold' ? 'held_for_payment' : 'not_released';

  const expired = await transitionIntent(
    intent.id,
    {
      expected: intent.status,
      to: 'expired',
      reason: 'lease_expired',
      patch: { lastFailureCode: 'BOOKING_LEASE_EXPIRED' },
      outbox: {
        type: 'booking.expired',
        payload: { reference: intent.reference, unitSlug: intent.unitSlug },
      },
    },
    logger
  );
  if (!expired) return 'not_released';
  // Close the open payment attempt (withdrawing an uncaptured order) so a
  // released hold never leaves a capturable order behind. Best-effort: the
  // reconciliation sweep repeats it, and a capture of a closed attempt
  // lands in manual review rather than being silently accepted.
  await closeAttemptForReleasedHold(expired, logger).catch((cause) =>
    logger.warn('payment.order', {
      reference: expired.reference,
      outcome: 'attempt_close_failed',
      errorCode: cause instanceof Error ? cause.name : 'unknown',
    })
  );
  const result = await releaseHoldSaga(expired, 'lease_expired', logger);
  return result.outcome === 'released' || result.outcome === 'nothing_to_release' ? 'released' : 'not_released';
}

/** Holds one pass looks at. Far above what a handful of apartments can have open at once. */
const SWEEP_LIMIT = 50;
/** Under the scheduler's 25-second job budget, leaving room for the release in flight. */
const SWEEP_BUDGET_MS = 12_000;

/**
 * One bounded pass over the expired holds: `POST /api/booking/holds/sweep`,
 * every five minutes, independent of the Beds24 inventory refresh.
 */
export async function runHoldSweep(logger: BookingLogger, now: Date = new Date()): Promise<HoldSweepResult & { scanned: number }> {
  const candidates = await findExpiredHolds(SWEEP_LIMIT, now);
  const result = await expireStaleHolds(candidates, logger, { now, budgetMs: SWEEP_BUDGET_MS });
  return { scanned: candidates.length, ...result };
}

/* ── Inventory synchronisation ─────────────────────────────────────────── */

/**
 * Pull the horizon from Beds24 into Supabase, one bulk call per unit.
 *
 * A failure on one unit does not abandon the rest: the others are still worth
 * refreshing, and the failed one keeps its previous cache until it succeeds.
 */
export async function syncInventory(
  logger: BookingLogger = createLogger(),
  onlySlug?: string
): Promise<InventorySyncResult> {
  const all = await listBookableUnits();
  const units = onlySlug ? all.filter((u) => u.slug === onlySlug) : all;

  const today = propertyToday();
  const to = horizonEnd(today);
  const provider = bookingProvider();

  let days = 0;
  const failed: string[] = [];
  const failures: Partial<Record<ProviderFailureKind, number>> = {};
  let limited = false;

  for (const unit of units) {
    if (!unit.providerRef) continue;
    const started = Date.now();
    if (limited) {
      // The credit limit is per account: asking for the next unit would fail
      // too and spend more of it. The next scheduled run is the retry.
      failed.push(unit.slug);
      failures.rate_limit = (failures.rate_limit ?? 0) + 1;
      continue;
    }
    try {
      const { providerRef } = unit;
      const inventory = await readWithOneRetry(() => provider.fetchAvailability({ unit: providerRef, from: today, to }));
      days += await upsertInventory(unit.id, inventory, unit.currency);
      logger.info('inventory.sync', {
        unitSlug: unit.slug,
        from: today,
        to,
        count: inventory.length,
        mode: provider.mode,
        durationMs: Date.now() - started,
      });
    } catch (cause) {
      const kind = providerFailureKind(cause);
      limited = kind === 'rate_limit';
      failed.push(unit.slug);
      failures[kind] = (failures[kind] ?? 0) + 1;
      logger.error('inventory.sync', cause, { unitSlug: unit.slug, mode: provider.mode, outcome: `failed_${kind}` });
    }
  }

  return { units: units.length, days, failed, failures };
}

export interface InventorySyncResult {
  units: number;
  days: number;
  failed: string[];
  /** Failed units by operational cause (lib/integrations/provider.ts). */
  failures: Partial<Record<ProviderFailureKind, number>>;
}

const RETRY_DELAY_MS = 1_000;

/** One retry of an idempotent read, for a transient failure only — never for a 429 or a refused credential. */
async function readWithOneRetry<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (cause) {
    if (!isTransientFailure(providerFailureKind(cause))) throw cause;
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    return read();
  }
}

/* ── Shared helpers ────────────────────────────────────────────────────── */

/**
 * The launch gate, checked before anything that can reserve inventory or
 * create a payment order.
 *
 * A hidden frontend button is not a gate. This is: a curl request to the
 * command endpoints runs into it, and the per-unit `is_bookable` flag in the
 * database is the second, independent one.
 */
export function requireDirectBooking(logger: BookingLogger = createLogger()): void {
  const gate = directBookingPermitted();
  if (gate.permitted) return;
  if (gate.refusals.length > 0) {
    // The flag says yes and the environment says no. That is a configuration
    // incident, logged as one, and the guest sees the ordinary "not open".
    logger.error('config.validation', undefined, {
      errorCode: 'DIRECT_BOOKING_DISABLED',
      outcome: 'refused_by_environment',
      reason: gate.refusals.join(','),
    });
  }
  throw new BookingError('booking_disabled');
}

async function requireBookableUnit(slug: string): Promise<BookableUnit> {
  if (typeof slug !== 'string' || !/^[a-z0-9-]{2,64}$/.test(slug)) {
    throw new BookingError('invalid_input');
  }
  const unit = await findUnitBySlug(slug);
  if (!unit || !unit.isBookable || !unit.providerRef) throw new BookingError('not_bookable');
  // Two switches must agree: the database row and the published residence. An
  // apartment still in preparation cannot be sold by one stray flag.
  if (getRentalUnit(slug)?.status !== 'available') throw new BookingError('not_bookable');
  return unit;
}

export async function requireIntent(reference: string): Promise<IntentRecord> {
  const { findIntentByReference } = await import('@/lib/booking/repository');
  const intent = await findIntentByReference(reference);
  if (!intent) throw new BookingError('invalid_input');
  return intent;
}

/*
 * The old `transition()` helper lived here.
 *
 * It applied the state machine in TypeScript and wrote the status with a
 * compare-and-set — correct, but only for callers who remembered to use it,
 * and the audit row was a separate write that could fail on its own. Both are
 * now `bolagio_booking_transition()` in PostgreSQL: the machine, the
 * compare-and-set, the audit row and the outbox row in one transaction, with a
 * trigger that refuses any status change made another way.
 *
 * The typed wrapper is `transitionIntent` in lib/booking/commands.ts.
 */

function normaliseGuest(guest: GuestDetails): GuestDetails {
  return {
    firstName: guest.firstName.trim().slice(0, 100),
    lastName: guest.lastName.trim().slice(0, 100),
    email: guest.email.trim().toLowerCase().slice(0, 254),
    phone: guest.phone.trim().slice(0, 40),
    country: guest.country?.trim().toUpperCase().slice(0, 2) || undefined,
    locale: guest.locale === 'en' ? 'en' : 'de',
  };
}

export function toView(intent: IntentRecord): BookingIntentView {
  return {
    reference: intent.reference,
    status: intent.status,
    unitSlug: intent.unitSlug,
    checkIn: intent.checkIn,
    checkOut: intent.checkOut,
    nights: nightsBetween(intent.checkIn, intent.checkOut),
    adults: intent.adults,
    children: intent.children,
    currency: intent.currency,
    totalCents: intent.quotedTotalCents,
    components: intent.quoteComponents,
    holdExpiresAt: intent.holdExpiresAt ?? undefined,
    // What the MONEY is doing, separately from the reservation. The return
    // page needs both to tell "we are still confirming your payment" apart
    // from "your payment did not go through".
    paymentStatus: intent.paymentStatus,
  };
}

/**
 * The quote behind an idempotent replay. The bedroom package is the one in the
 * request — part of the idempotency key, so it is the intent's own. Pricing is
 * `unverified`: the replay is not a fresh offer, so it claims nothing about
 * the package price (the intent's own total is what payment uses).
 */
function quoteFromIntent(intent: IntentRecord, bedroomPackage: BedroomPackage): BookingQuote {
  // The commercial binding travels in the stored components (ADR-002).
  const binding = commercialBindingOf(intent.quoteComponents);
  const totalCents = intent.quotedTotalCents ?? 0;
  return {
    unitSlug: intent.unitSlug,
    checkIn: intent.checkIn,
    checkOut: intent.checkOut,
    nights: nightsBetween(intent.checkIn, intent.checkOut),
    adults: intent.adults,
    children: intent.children,
    bedroomPackage,
    bedroomPricing: { status: 'unverified' },
    currency: intent.currency,
    totalCents,
    components: intent.quoteComponents,
    pricing: binding
      ? {
          tier: binding.tier,
          referenceTotalCents: totalCents + binding.reductionCents,
          adjustmentCents: -binding.reductionCents,
          policy: { id: binding.policyId, version: binding.version },
        }
      : undefined,
    expiresAt: intent.quoteExpiresAt ?? new Date(Date.now() + quoteMinutes() * 60_000).toISOString(),
  };
}
