'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * THE SHORT-TERM BOOKING DIALOG.
 *
 * Same five screens, same order, same premium furniture: guests, dates,
 * contact, payment, done. What changed is what stands behind them.
 *
 * ── Two modes, decided by data, never by a flag ──────────────────────────
 *
 *   BOOKABLE     the residence is connected to the channel manager. The
 *                calendar shows real reserved nights, the price is a live
 *                Beds24 offer, submitting creates a BoLaGio booking intent,
 *                blocks the inventory, and hands off to Stripe or PayPal.
 *
 *   ENQUIRY      the residence has no connected source — the Opernstraße
 *                flats today, and every unit until its Beds24 mapping exists.
 *                Exactly the previous behaviour, unchanged: a booking request
 *                to the existing endpoint, confirmed by a person afterwards.
 *
 * The switch is `calendar.unsourced`, which the server computes. There is no
 * developer toggle and no way to make a residence look bookable that is not.
 *
 * ── What this component is not allowed to do ─────────────────────────────
 * Compute a total. Decide whether dates are free. Decide whether a booking is
 * confirmed. All three are read from server responses — see lib/booking/client.
 * The confirmation screen says "confirmed" only when the backend status says
 * so, and that status only ever moves through an authenticated callback.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ArrowLeft, Banknote, Check, CreditCard, Loader as Loader2, Minus, Plus, Wallet } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { useTurnstile } from '@/components/shared/turnstile';
import { TURNSTILE_ACTIONS } from '@/lib/security/turnstile';
import { brand } from '@/lib/content/brand';
import { guestReference, submitEnquiry } from '@/lib/enquiry/submit';
import { nightsBetween } from '@/lib/booking/availability';
import { clampGuestsFor, maxGuestsFor, MIN_GUESTS } from '@/lib/booking/occupancy';
import { BEDROOM_PACKAGE_GUEST_LIMIT, bedroomPackageFits } from '@/lib/booking/stay-rules';
import { formatDateOrDash } from '@/lib/booking/date-format';
import { PayPalButton } from '@/components/booking/paypal-button';
import { StripePayment } from '@/components/booking/stripe-payment';
import {
  releaseOwnHold,
  BookingRequestError,
  createBookingIntent,
  fetchAlternatives,
  fetchAvailability,
  fetchPaymentConfig,
  fetchQuote,
  formatMoney,
  type StayAlternativeView,
} from '@/lib/booking/client';
import { track } from '@/lib/booking/analytics';
import type {
  AvailabilityCalendar,
  BedroomPackage,
  BookingErrorCode,
  BookingQuote,
  InventoryDay,
} from '@/lib/booking/types';
import { stayEvent, type ConfirmedStay } from '@/lib/booking/calendar';
import { useStay } from '@/lib/booking/stay-context';
import { DialogModal, Step, StepActions } from '@/components/ui-kit/modal';
import { StayCalendar } from '@/components/booking/stay-calendar';
import { BookingNotice } from '@/components/booking/booking-notice';
import { UnavailablePanel, type UnavailableState } from '@/components/booking/unavailable-panel';
import { getRentalUnit } from '@/lib/content/apartments';
import { useUnitFlow } from '@/components/units/unit-flow-context';
import { CtaButton } from '@/components/ui-kit/cta';
import { ContactFields, EMAIL_PATTERN } from '@/components/enquiry/enquiry-fields';
import { AddToCalendar } from '@/components/booking/add-to-calendar';
import {
  BEDROOM_PACKAGE_LABEL,
  CheckoutSummary,
  checkoutReady,
  ORDER_BUTTON_LABEL,
} from '@/components/booking/checkout-summary';
import { versionsOf } from '@/lib/legal/booking-terms';
import { firstNameOf, saveReceipt } from '@/lib/success/receipt';

/**
 * `paying` is the state where the inventory is HELD and the PayPal button is
 * on screen. It is distinct from `success` because a held booking is not a
 * paid one, and the modal must not show a confirmation screen for either
 * until the server says so.
 */
type Status = 'idle' | 'sending' | 'paying' | 'success' | 'error';

/**
 * The payment providers.
 *
 * `handoff` names the provider that EXECUTES the method against a live
 * inventory hold (lib/payments). A method is offered in bookable mode only
 * when the server lists its provider in /api/booking/payment/config — the
 * deployment, not this file, decides. Without Stripe configured, card is
 * offered only in enquiry mode as a stated preference, exactly as before.
 *
 * Card is deliberately not `paypal` in disguise: it is Stripe's own Payment
 * Element. Showing a card button that opens a PayPal page would be a small lie
 * at the most trust-sensitive moment of the journey.
 *
 * Bank transfer is enquiry-only for a different reason: a fifteen-minute
 * inventory hold and a two-day transfer contradict each other.
 */
const METHODS = [
  { id: 'paypal', handoff: 'paypal', icon: Wallet, de: 'PayPal', en: 'PayPal', note: { de: 'sicher über PayPal', en: 'securely via PayPal' } },
  { id: 'card', handoff: 'stripe', icon: CreditCard, de: 'Karte', en: 'Card', note: { de: 'Kredit- oder Debitkarte, sicher über Stripe', en: 'Credit or debit card, securely via Stripe' }, enquiryNote: { de: 'auf Anfrage', en: 'on request' } },
  { id: 'transfer', handoff: null, icon: Banknote, de: 'Überweisung', en: 'Bank transfer', note: { de: 'auf Rechnung', en: 'on invoice' } },
] as const;
type MethodId = (typeof METHODS)[number]['id'];
type ProviderId = 'paypal' | 'stripe';

/** The methods a guest may pick: executable ones when bookable, every stated preference otherwise. */
function offeredMethods(bookable: boolean, providers: readonly ProviderId[]) {
  return bookable ? METHODS.filter((m) => m.handoff !== null && providers.includes(m.handoff)) : METHODS;
}

/**
 * The accepted means of payment, in words — § 312j Abs. 1 BGB wants them
 * stated at the START of the ordering process, so this reads the same list
 * the payment step offers.
 */
function paymentMeans(providers: readonly ProviderId[], de: boolean): string {
  const names = providers.map((p) => (p === 'paypal' ? 'PayPal' : de ? 'Karte' : 'card'));
  return names.join(de ? ' oder ' : ' or ');
}

const LAST_STEP = 4;

/** A residence that offers no bedroom choice. */
const NO_BEDROOM_PACKAGES: readonly BedroomPackage[] = [];

export function BookingModal() {
  const { locale } = useI18n();
  const ts = useTurnstile(TURNSTILE_ACTIONS.enquiry, locale);
  const de = locale === 'de';
  const { unit, stage, backToDetail, close, openBooking } = useUnitFlow();
  const { stay, setStay } = useStay();
  const router = useRouter();

  /**
   * Leave for a confirmation page. The dialog lives in the persistent layout,
   * so it closes first — otherwise it would sit on top of the page it led to.
   */
  const finishAt = (path: string) => {
    close();
    router.push(path);
  };

  const open = stage === 'booking' && Boolean(unit);
  const upcoming = unit?.status === 'in-preparation';
  const maxGuests = maxGuestsFor(unit);

  const [step, setStep] = useState(1);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [status, setStatus] = useState<Status>('idle');
  const [touched, setTouched] = useState(false);

  /** Everyone who sleeps here. `children` is how many of them are children. */
  const [guests, setPartySize] = useState(clampGuestsFor(stay.guests, maxGuests) ?? 2);
  const [children, setChildren] = useState(0);
  const setGuests = useCallback((n: number) => {
    setPartySize(n);
    setChildren((c) => Math.min(c, Math.max(0, n - 1)));
  }, []);
  /**
   * The bedroom setup — a separate, explicit choice, never derived from the
   * party size and never pre-selected. Offered only where the residence's data
   * lists packages; see `bedroomPackages` in lib/content/apartments.ts.
   */
  const [bedroomPackage, setBedroomPackage] = useState<BedroomPackage | undefined>(undefined);
  const [dates, setDates] = useState({ arrival: stay.arrival, departure: stay.departure });
  const [method, setMethod] = useState<MethodId>('card');
  const [contact, setContact] = useState({ name: '', email: '', phone: '' });

  /** Real inventory for this residence, or an `unsourced` answer. */
  const [calendar, setCalendar] = useState<AvailabilityCalendar | null>(null);
  const [calendarLoading, setCalendarLoading] = useState(false);

  /** The live Beds24 offer. The only source of a price anywhere on screen. */
  const [quote, setQuote] = useState<BookingQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);

  /** Whatever went wrong last, as a code the notice component has copy for. */
  const [notice, setNotice] = useState<{ code: BookingErrorCode; meta?: Record<string, number | string | boolean> } | null>(null);

  /** Beds24 refused the chosen dates: what was refused, and the nearest free stays instead. */
  const [unavailable, setUnavailable] = useState<UnavailableState | null>(null);

  /** Set only when the backend confirms. Never inferred from a successful POST. */
  const [confirmed, setConfirmed] = useState<ConfirmedStay | null>(null);
  const [reference, setReference] = useState<string | null>(null);

  /**
   * The providers this deployment executes — the server's list, read when the
   * dialog opens in bookable mode. PayPal alone until it answers, which is
   * what every deployment without Stripe offers anyway.
   */
  const [providers, setProviders] = useState<readonly ProviderId[]>(['paypal']);
  /** The provider of the payment in progress. Fixed for the hold; changed only through "another method". */
  const [payingWith, setPayingWith] = useState<ProviderId | null>(null);
  /** When the held nights are released if unpaid — shown as a clock time, not a countdown. */
  const [holdUntil, setHoldUntil] = useState<string | null>(null);
  /** A confirmation or capture is in flight — switching method now could strand a payment. */
  const [paymentBusy, setPaymentBusy] = useState(false);


  /**
   * One id per opening of the dialog.
   *
   * It rides along on the booking request so the server can tell a deliberate
   * retry from a double-click. The idempotency guarantee itself is the unique
   * index on the server; this is the part the client can usefully contribute.
   */
  const attemptId = useRef<string>('');

  /** Give back the nights this guest held, before anything else is asked for. */
  const freeOwnHold = useCallback(async () => {
    const held = readOwnHold();
    if (!held) return;
    rememberOwnHold(null);
    setReference(null);
    await releaseOwnHold(held);
  }, []);

  /*
   * Bookable needs a connected calendar AND an open launch gate. With the gate
   * shut the calendar is still the real one — taken nights are taken — but the
   * last step sends a booking request rather than a checkout the server would
   * refuse. The gate is the server's answer, never a client flag.
   */
  const bookable = Boolean(calendar && !calendar.unsourced && calendar.directBooking !== false) && !upcoming;

  const bedroomOptions: readonly BedroomPackage[] =
    unit && 'bedroomPackages' in unit ? unit.bedroomPackages ?? NO_BEDROOM_PACKAGES : NO_BEDROOM_PACKAGES;
  // A residence with no choice needs none; one with a choice needs a chosen
  // package that fits the party. 1 Bedroom with three or four guests is not a
  // stay this dialog will send.
  const bedroomValid =
    bedroomOptions.length === 0 ||
    (bedroomPackage !== undefined && bedroomOptions.includes(bedroomPackage) && bedroomPackageFits(bedroomPackage, guests));
  const days: InventoryDay[] = calendar?.days ?? [];

  // In bookable mode only executable providers are offered, so the selection
  // must be one of them: a hold that ends on the success screen without a
  // payment route would be a booking nobody pays for.
  useEffect(() => {
    if (!bookable) return;
    const offered = offeredMethods(true, providers);
    if (!offered.some((m) => m.id === method) && offered[0]) setMethod(offered[0].id);
  }, [bookable, method, providers]);

  // Which providers exist here. Read once per opening in bookable mode; a
  // failure keeps PayPal alone, the behaviour of every deployment before card.
  useEffect(() => {
    if (!open || !bookable) return;
    const controller = new AbortController();
    fetchPaymentConfig(controller.signal)
      .then((config) => {
        const known = config.providers.filter((p): p is ProviderId => p === 'paypal' || p === 'stripe');
        if (known.length > 0) setProviders(known);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [open, bookable]);

  // Adopt whatever the hero bar and detail view already know, on each open —
  // and ONLY on open. `book()` and `requestBooking()` write the chosen stay
  // back to the shared context mid-flight; re-running this reset then would
  // throw the guest back to step one with a hold already taken.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (!open) {
      wasOpen.current = false;
      return;
    }
    if (wasOpen.current) return;
    wasOpen.current = true;
    setPartySize(clampGuestsFor(stay.guests, maxGuests) ?? 2);
    setChildren(0);
    setBedroomPackage(undefined);
    setDates({ arrival: stay.arrival, departure: stay.departure });
    setStep(1);
    setDirection(1);
    setStatus('idle');
    setTouched(false);
    setConfirmed(null);
    setReference(null);
    setPayingWith(null);
    setHoldUntil(null);
    setPaymentBusy(false);
    setQuote(null);
    setNotice(null);
    setUnavailable(null);
    attemptId.current =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Date.now());
  }, [open, stay.arrival, stay.departure, stay.guests, maxGuests]);

  /**
   * Load the calendar once per opening.
   *
   * From the Supabase cache, so paging through months afterwards costs
   * nothing — the whole horizon arrives in one response and the calendar
   * component pages through it locally.
   */
  useEffect(() => {
    if (!open || !unit || upcoming) return;
    const controller = new AbortController();
    setCalendarLoading(true);
    track('booking_calendar_opened', { unitSlug: unit.slug });

    // Their own unpaid nights from a moment ago would show as taken.
    freeOwnHold()
      .then(() => fetchAvailability(unit.slug, {}, controller.signal))
      .then(setCalendar)
      .catch((cause) => {
        if (controller.signal.aborted) return;
        // A calendar that could not load is NOT an empty calendar. It falls
        // back to the enquiry behaviour, which claims nothing.
        setCalendar(null);
        if (cause instanceof BookingRequestError && cause.code === 'provider_unavailable') {
          setNotice({ code: 'provider_unavailable' });
        }
      })
      .finally(() => !controller.signal.aborted && setCalendarLoading(false));

    return () => controller.abort();
  }, [open, unit, upcoming, freeOwnHold]);

  /**
   * Re-read the calendar quietly: on entering the dates step, every minute
   * while it is on screen, and after a refusal. The server reads Beds24 live,
   * so a night booked on Booking.com a moment ago shows as taken here without
   * waiting for any sync. A failed refresh keeps the calendar already shown.
   */
  const refreshCalendar = useCallback(() => {
    if (!unit || upcoming) return;
    fetchAvailability(unit.slug, {})
      .then(setCalendar)
      .catch(() => undefined);
  }, [unit, upcoming]);

  useEffect(() => {
    if (!open || step !== 2 || status === 'success') return;
    refreshCalendar();
    const timer = window.setInterval(refreshCalendar, 60_000);
    return () => window.clearInterval(timer);
  }, [open, step, status, refreshCalendar]);

  /**
   * Beds24 said no to these dates. Not an error screen: the dates step, with
   * the refusal stated once, the calendar re-read so the taken nights show,
   * and the nearest free stays of the same length offered in their place.
   */
  const showUnavailable = useCallback(
    (checkIn: string, checkOut: string) => {
      if (!unit) return;
      setQuote(null);
      setNotice(null);
      setDates({ arrival: undefined, departure: undefined });
      setUnavailable({ checkIn, checkOut, loading: true, alternatives: [] });
      refreshCalendar();
      track('booking_dates_unavailable', { unitSlug: unit.slug });
      fetchAlternatives({ unitSlug: unit.slug, checkIn, checkOut, adults: guests - children, children })
        .then(({ alternatives }) =>
          setUnavailable((u) => (u && u.checkIn === checkIn ? { ...u, loading: false, alternatives } : u))
        )
        .catch(() => setUnavailable((u) => (u && u.checkIn === checkIn ? { ...u, loading: false } : u)));
    },
    [unit, guests, children, refreshCalendar]
  );

  /** Take a suggested stay: its dates, and its apartment if it is another one. Re-quoted live like any choice. */
  const adoptAlternative = (a: StayAlternativeView) => {
    setUnavailable(null);
    if (unit && a.unitSlug !== unit.slug) {
      const next = getRentalUnit(a.unitSlug);
      if (!next) return;
      const options = 'bedroomPackages' in next ? next.bedroomPackages ?? NO_BEDROOM_PACKAGES : NO_BEDROOM_PACKAGES;
      setCalendar(null);
      openBooking(next);
      // The setup chosen for one apartment carries over only if the other offers it.
      if (bedroomPackage && !options.includes(bedroomPackage)) {
        setBedroomPackage(undefined);
        setDates({ arrival: a.checkIn, departure: a.checkOut });
        setDirection(-1);
        setStep(1);
        return;
      }
    }
    setDates({ arrival: a.checkIn, departure: a.checkOut });
  };

  const nights = nightsBetween(dates.arrival, dates.departure);
  const complete = Boolean(dates.arrival && dates.departure && nights);

  /**
   * Re-quote whenever the stay changes.
   *
   * Live, server-side, every time. A stale total is never carried forward and
   * the browser never adjusts one — change the party size by one and this runs
   * again rather than multiplying anything locally.
   */
  const loadQuote = useCallback(
    (signal?: AbortSignal) => {
      if (!unit || !bookable || !dates.arrival || !dates.departure) return;
      // No package, or one the party does not fit: there is nothing honest to
      // quote, and the server would refuse it. The checkout stays "on request".
      if (!bedroomPackage || !bedroomPackageFits(bedroomPackage, guests)) return;
      setQuoteLoading(true);
      setNotice(null);
      const stayWanted = {
        unitSlug: unit.slug,
        checkIn: dates.arrival,
        checkOut: dates.departure,
        adults: guests - children,
        children,
        bedroomPackage,
      };
      // A changed stay is priced without the nights already held for the old one.
      freeOwnHold()
        .then(() => fetchQuote(stayWanted, signal))
        .then((next) => {
          setQuote(next);
          track('booking_quote_loaded', {
            unitSlug: unit.slug,
            nights: next.nights,
            guests,
            amountCents: next.totalCents,
            currency: next.currency,
          });
        })
        .catch((cause) => {
          if (signal?.aborted) return;
          setQuote(null);
          if (cause instanceof BookingRequestError && cause.code === 'availability_conflict') {
            showUnavailable(dates.arrival!, dates.departure!);
            return;
          }
          setNotice(toNotice(cause));
        })
        .finally(() => !signal?.aborted && setQuoteLoading(false));
    },
    [unit, bookable, dates.arrival, dates.departure, guests, children, bedroomPackage, showUnavailable, freeOwnHold]
  );

  useEffect(() => {
    if (!open || !complete || !bookable) return;
    const controller = new AbortController();
    loadQuote(controller.signal);
    return () => controller.abort();
  }, [open, complete, bookable, loadQuote]);

  const nameValid = contact.name.trim().length >= 2;
  const emailValid = EMAIL_PATTERN.test(contact.email.trim());
  // A booking needs a number for the arrival; a request does not.
  const contactValid = nameValid && emailValid && (!bookable || contact.phone.trim().length >= 5);

  const canAdvance = useMemo(() => {
    if (step === 1) return guests >= MIN_GUESTS && guests <= maxGuests && bedroomValid;
    if (step === 2) return complete;
    if (step === 3) return contactValid;
    return true;
  }, [step, guests, maxGuests, bedroomValid, complete, contactValid]);

  const go = (delta: 1 | -1) => {
    if (delta === 1 && !canAdvance) { setTouched(true); return; }
    if (delta === 1 && step === 2 && unit) {
      track('booking_dates_selected', { unitSlug: unit.slug, nights: nights ?? undefined, guests });
    }
    if (delta === 1 && step === 3 && unit) {
      track('guest_details_completed', { unitSlug: unit.slug });
    }
    setDirection(delta);
    setStep((s) => Math.min(LAST_STEP, Math.max(1, s + delta)));
    setTouched(false);
  };

  /**
   * ── The booking path ─────────────────────────────────────────────────
   *
   *  1. create the intent — the server revalidates availability LIVE at
   *     Beds24, prices it, and blocks the inventory before any money moves;
   *  2. render the PayPal button, which asks OUR server for an order;
   *  3. on approval, OUR server captures and PayPal decides.
   *
   * The guest does not leave the page. Nothing here concludes that a payment
   * succeeded: `onSettled` receives the SERVER's view, and even that is only
   * rendered as a status — the word "confirmed" comes from the booking status,
   * never from having got this far.
   *
   * If the dates went while the guest was typing, step 1 comes back as a
   * conflict and the guest is returned to the calendar with everything they
   * typed still in place.
   */
  /**
   * The SERVER's answer to a capture, from either provider. The confirmation
   * screen reads the status: only a server-reported `confirmed` fills the
   * confirmed stay; `paid` and the rest stay honest. Both pages read the
   * booking back from the backend by reference rather than trusting this.
   */
  const settled = (ref: string, result: { status: string }) => {
    rememberOwnHold(null);
    saveReceipt('booking', { firstName: firstNameOf(contact.name), reference: ref });
    finishAt(
      result.status === 'confirmed'
        ? `/booking/confirmed?ref=${encodeURIComponent(ref)}`
        : `/booking/payment-received?ref=${encodeURIComponent(ref)}`
    );
  };

  const book = async () => {
    // Fail closed: no approved terms on screen, no booking. The button is
    // already withheld; this is the second line, not the first.
    if (!unit || !checkoutReady(quote)) return;
    // The quote on screen must be the quote for the setup on screen.
    if (!bedroomPackage || quote.bedroomPackage !== bedroomPackage) return;
    setStatus('sending');
    setNotice(null);
    setStay({ arrival: dates.arrival, departure: dates.departure, guests });

    const { firstName, lastName } = splitName(contact.name);
    const chosen = METHODS.find((m) => m.id === method);

    try {
      track('payment_method_selected', { unitSlug: unit.slug, paymentProvider: chosen?.handoff ?? 'none' });

      const { intent } = await createBookingIntent({
        unitSlug: unit.slug,
        checkIn: dates.arrival!,
        checkOut: dates.departure!,
        adults: guests - children,
        children,
        bedroomPackage,
        guest: {
          firstName,
          lastName,
          email: contact.email.trim(),
          phone: contact.phone.trim(),
          locale,
        },
        attemptId: attemptId.current,
        ...(readOwnHold() ? { replacesReference: readOwnHold()! } : {}),
        // Exactly the versions rendered above the button. The server refuses
        // the booking if they are no longer the ones in force, and stores
        // them with the booking as evidence of what the guest agreed to.
        acceptedTerms: versionsOf(quote.terms),
        // The total on screen. The server compares it with a fresh Beds24
        // offer and refuses (`price_changed`) rather than charge anything else.
        expectedTotalCents: quote.totalCents,
      });

      setReference(intent.reference);
      rememberOwnHold(intent.reference);
      setHoldUntil(intent.holdExpiresAt ?? null);

      /*
       * The server priced the stay again, live, before holding it. If that
       * price differs from the one on screen, the guest must see the new
       * total and press the button again — never pay an amount they were not
       * shown. The hold stands; pressing again replays the same attempt.
       */
      if (intent.totalCents !== null && intent.totalCents !== quote.totalCents) {
        setQuote({ ...quote, totalCents: intent.totalCents, components: intent.components.length > 0 ? intent.components : quote.components });
        setNotice({ code: 'quote_expired' });
        setStatus('idle');
        return;
      }

      track('booking_started', {
        unitSlug: unit.slug,
        nights: intent.nights,
        guests,
        amountCents: intent.totalCents ?? undefined,
        currency: intent.currency,
      });

      if (!chosen?.handoff) {
        // Not reachable in bookable mode — only executable providers are
        // offered there — but a hold with no payment route is still a held
        // booking, so it ends on the honest confirmation screen.
        setStatus('success');
        setDirection(1);
        return;
      }

      track('payment_started', { unitSlug: unit.slug, paymentProvider: chosen.handoff });
      // The nights are held. The chosen provider's own control renders in
      // place of the submit button; the guest stays on this page.
      setPayingWith(chosen.handoff);
      setStatus('paying');
    } catch (cause) {
      setNotice(toNotice(cause));
      setStatus('idle');

      // An availability conflict sends the guest back to the calendar with
      // their contact details intact — losing a filled-in form because someone
      // else booked first would be a second insult — and the nearest free
      // stays already on offer.
      if (cause instanceof BookingRequestError && cause.code === 'availability_conflict') {
        showUnavailable(dates.arrival!, dates.departure!);
        setDirection(-1);
        setStep(2);
      }
      // Beds24 re-priced the stay: show the server's fresh quote (never a
      // locally adjusted one) and let the guest confirm the new total.
      if (cause instanceof BookingRequestError && cause.code === 'price_changed' && cause.quote) {
        setQuote(cause.quote);
      }
      // The terms changed under the guest: fetch the current ones so they are
      // what is on screen when the button is pressed again.
      if (cause instanceof BookingRequestError && (cause.code === 'terms_changed' || cause.code === 'terms_unavailable')) {
        loadQuote();
      }
    }
  };

  /**
   * ── The enquiry path ─────────────────────────────────────────────────
   * Unchanged from before this integration. A residence with no connected
   * source cannot be reserved, so nothing pretends otherwise: this is a
   * request, a person answers it, and the confirmation screen says so.
   */
  const requestBooking = async () => {
    if (!ts.ready) return ts.nudge();
    setStatus('sending');
    setStay({ arrival: dates.arrival, departure: dates.departure, guests });
    // A request (or, for a residence in preparation, a note to be told):
    // each has its own confirmation page. Whatever the enquiry webhook
    // answers, a request is never shown as a confirmed stay — only the
    // booking engine, after Beds24 holds the nights, can confirm one.
    const kind = upcoming ? 'waitlist' : 'booking-request';

    try {
      const sent = await submitEnquiry(kind, {
        type: 'booking-request',
        apartment: unit ? { slug: unit.slug, name: unit.name.de } : null,
        stay: {
          arrival: dates.arrival ?? null,
          departure: dates.departure ?? null,
          nights: nights ?? null,
          guests: clampGuestsFor(guests, maxGuests) ?? MIN_GUESTS,
          // The guest's stated setup, for the person answering. No price.
          bedroomPackage: bedroomPackage ?? null,
        },
        payment: {
          // A stated preference, not a transaction. No provider is contacted
          // on this path.
          preferredMethod: method,
          captured: false,
        },
        guest: {
          name: contact.name.trim(),
          email: contact.email.trim(),
          phone: contact.phone.trim(),
          locale,
        },
        meta: { source: 'website-booking', brand: brand.name },
        turnstile: ts.token,
      });
      saveReceipt(kind, {
        firstName: firstNameOf(contact.name),
        reference: guestReference(sent.reference),
        unitSlug: unit?.slug,
        ...(upcoming
          ? {}
          : { arrival: dates.arrival, departure: dates.departure, guests: clampGuestsFor(guests, maxGuests) ?? MIN_GUESTS }),
      });
      finishAt(`/thank-you/${kind}`);
    } catch {
      ts.reset();
      setNotice({ code: 'unexpected' });
      setStatus('idle');
    }
  };

  const submit = () => (bookable && quote ? book() : requestBooking());

  if (!unit) return null;

  // A unit in preparation cannot be booked. It reaches this dialog only via
  // "Informiert werden", which is a note, not a reservation.
  const title = upcoming
    ? de ? 'Informiert werden' : 'Keep me posted'
    : bookable ? (de ? 'Buchung' : 'Booking') : de ? 'Anfrage' : 'Enquiry';

  return (
    <DialogModal
      open={open}
      onOpenChange={(next) => !next && close()}
      eyebrow={`${brand.name} · ${unit.name[locale]}`}
      title={title}
      description={
        status === 'success'
          ? undefined
          : upcoming
          ? de ? 'Wir sagen Ihnen Bescheid, sobald dieses Apartment buchbar ist.'
              : 'We will let you know as soon as this apartment can be booked.'
          : bookable
          // § 312j Abs. 1 BGB: the accepted means of payment, stated at the
          // start of the ordering process rather than discovered at the end.
          ? de ? `Vier Schritte. Bezahlung sicher per ${paymentMeans(providers, true)}.`
              : `Four steps. Payment securely via ${paymentMeans(providers, false)}.`
          : de ? 'Vier Schritte. Alles außer Ihren Kontaktdaten wählen Sie aus.'
              : 'Four steps. Everything but your contact details is a choice.'
      }
    >
      {status !== 'success' && !upcoming && <Progress step={step} />}

      <div className="px-6 py-6">
        <AnimatePresence mode="wait" initial={false}>
          {status === 'success' ? (
            <SuccessState
              key="done"
              firstName={contact.name.split(' ')[0]}
              upcoming={upcoming}
              confirmed={confirmed}
              reference={reference}
              unitName={unit.name[locale]}
              onClose={close}
            />
          ) : upcoming ? (
            <Step key="notify" direction={1}>
              <ContactFields
                locale={locale}
                idPrefix="notify"
                values={contact}
                onChange={(k, v) => setContact((c) => ({ ...c, [k]: v }))}
                touched={touched}
              />
              {touched && !(nameValid && emailValid) && (
                <p role="alert" className="mt-3 text-[12px]" style={{ color: 'hsl(var(--destructive))' }}>
                  {de ? 'Bitte ergänzen Sie Name und E-Mail.' : 'Please add your name and email.'}
                </p>
              )}
              {notice && <div className="mt-5"><BookingNotice code={notice.code} meta={notice.meta} locale={locale} /></div>}
              {ts.widget && <div className="mt-5">{ts.widget}</div>}
              <div className="mt-7">
                <CtaButton
                  full
                  disabled={status === 'sending'}
                  onClick={() => (nameValid && emailValid ? requestBooking() : setTouched(true))}
                >
                  {status === 'sending' ? <Sending /> : de ? 'Benachrichtigen' : 'Notify me'}
                </CtaButton>
              </div>
            </Step>
          ) : (
            <Step key={step} direction={direction}>
              {step === 1 && (
                <StepGuests
                  guests={guests}
                  setGuests={setGuests}
                  childCount={children}
                  setChildCount={setChildren}
                  bookable={bookable}
                  maxGuests={maxGuests}
                  bedroomOptions={bedroomOptions}
                  bedroomPackage={bedroomPackage}
                  setBedroomPackage={setBedroomPackage}
                  touched={touched}
                />
              )}
              {step === 2 && (
                <StepDates
                  arrival={dates.arrival}
                  departure={dates.departure}
                  nights={nights}
                  days={days}
                  loading={calendarLoading}
                  quote={quote}
                  quoteLoading={quoteLoading}
                  touched={touched}
                  onSelect={(next) => {
                    setUnavailable(null);
                    setDates((d) => ({ ...d, ...next }));
                  }}
                  panel={
                    unavailable && (
                      <UnavailablePanel
                        state={unavailable}
                        unitName={unit.name[locale]}
                        onAdopt={adoptAlternative}
                        onDismiss={() => setUnavailable(null)}
                      />
                    )
                  }
                />
              )}
              {step === 3 && (
                <StepContact
                  contact={contact}
                  setContact={setContact}
                  touched={touched}
                  valid={contactValid}
                  bookable={bookable}
                />
              )}
              {step === 4 && (
                <StepPayment
                  method={method}
                  setMethod={setMethod}
                  unitName={unit.name[locale]}
                  arrival={dates.arrival}
                  departure={dates.departure}
                  nights={nights}
                  guests={guests}
                  bedroomPackage={bedroomPackage}
                  quote={quote}
                  quoteLoading={quoteLoading}
                  bookable={bookable}
                  providers={providers}
                  locked={status === 'paying' || status === 'sending'}
                />
              )}

              {step === LAST_STEP && status === 'paying' && reference && payingWith === 'stripe' && (
                <div className="mt-6">
                  <StripePayment
                    reference={reference}
                    onSettled={(result) => settled(reference, result)}
                    onBusy={setPaymentBusy}
                    onError={(cause) => {
                      setNotice(toNotice(cause));
                      setStatus('idle');
                      setPayingWith(null);
                    }}
                  />
                </div>
              )}

              {step === LAST_STEP && status === 'paying' && reference && (
                <PayingNote holdUntil={holdUntil} busy={paymentBusy} onOtherMethod={() => {
                  // The hold stands and nothing was charged. Choosing again and
                  // pressing the order button replays the SAME booking; the
                  // server retires the open order before it opens another.
                  setStatus('idle');
                  setPayingWith(null);
                  setNotice(null);
                }} />
              )}

              {step === LAST_STEP && !bookable && ts.widget && <div className="mt-5">{ts.widget}</div>}

              {notice && !(unavailable && notice.code === 'availability_conflict') && (
                <div className="mt-5"><BookingNotice code={notice.code} meta={notice.meta} locale={locale} /></div>
              )}

              {!(step === LAST_STEP && status === 'paying' && payingWith === 'stripe') && (
              <StepActions>
                <div className="flex items-center gap-3 [&>*:last-child]:min-w-0 [&>*:last-child]:flex-1">
                  {step > 1 && (
                    <button
                      type="button"
                      onClick={() => go(-1)}
                      className="cta-secondary !min-h-[48px] !px-4"
                      aria-label={de ? 'Zurück' : 'Back'}
                    >
                      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                  {step === LAST_STEP && status === 'paying' && reference && payingWith === 'paypal' ? (
                    /*
                     * The nights are held and the guest is paying. The submit
                     * button is gone — pressing it again is the double-charge
                     * the whole idempotency chain exists to prevent, and the
                     * simplest way to make that impossible is not to render it.
                     */
                    <PayPalButton
                      reference={reference}
                      onSettled={(result) => settled(reference, result)}
                      onBusy={setPaymentBusy}
                      onCancel={() => {
                        // The hold stands. The lease check verifies there is no
                        // payment before anything is released, so an abandoned
                        // checkout costs the guest nothing and loses nothing.
                        setStatus('idle');
                        setNotice(null);
                      }}
                      onError={(cause) => {
                        setNotice(toNotice(cause));
                        setStatus('idle');
                        setPayingWith(null);
                      }}
                    />
                  ) : step < LAST_STEP ? (
                    <CtaButton full withArrow onClick={() => go(1)}>
                      {de ? 'Weiter' : 'Continue'}
                    </CtaButton>
                  ) : (
                    <CtaButton
                      full
                      // Disabled while a quote is in flight so nobody can
                      // submit against a price that is being replaced. The
                      // real duplicate-submit guarantee is the server's
                      // idempotency key, not this attribute.
                      // Withheld, not merely styled, while there is no quote
                      // with approved terms: no cancellation terms on screen
                      // means no booking and no payment. The server refuses
                      // independently (lib/legal/readiness.ts).
                      disabled={status === 'sending' || (bookable && (quoteLoading || !checkoutReady(quote)))}
                      onClick={submit}
                    >
                      {status === 'sending'
                        ? <Sending />
                        : bookable
                        ? ORDER_BUTTON_LABEL[locale]
                        : de ? 'Anfrage senden' : 'Send enquiry'}
                    </CtaButton>
                  )}
                </div>
              </StepActions>
              )}

              {step === LAST_STEP && (
                <p className="mt-4 text-center text-[12px] leading-relaxed"
                   style={{ color: 'hsl(var(--muted-foreground))' }}>
                  {bookable
                    ? de
                      ? `Nach „Zahlungspflichtig buchen“ reservieren wir Ihren Zeitraum, und Sie bezahlen den Gesamtpreis sicher ${method === 'card' ? 'per Karte über Stripe' : 'über PayPal'}.`
                      : `After “Book and pay” we hold your dates and you pay the total price securely ${method === 'card' ? 'by card via Stripe' : 'via PayPal'}.`
                    : de
                    ? 'Mit dem Absenden entsteht noch kein Vertrag und es wird nichts abgebucht. Wir prüfen Ihren Zeitraum und schicken Ihnen Bestätigung und Zahlungsweg.'
                    : 'Submitting creates no contract and charges nothing. We check your dates and send you confirmation and the payment details.'}
                </p>
              )}
            </Step>
          )}
        </AnimatePresence>

        {step > 1 && step <= LAST_STEP && status !== 'success' && !upcoming && (
          <button
            type="button"
            onClick={backToDetail}
            className="mx-auto mt-6 block text-[12px] underline-offset-4 hover:underline"
            style={{ color: 'hsl(var(--muted-foreground))' }}
          >
            {de ? 'Zurück zum Apartment' : 'Back to the apartment'}
          </button>
        )}
      </div>
    </DialogModal>
  );
}

/*
 * The reference of the nights this browser holds, kept across a reload so the
 * guest is not refused by their own hold. Session storage, nothing else in it.
 */
const OWN_HOLD_KEY = 'bolagio.hold';

function readOwnHold(): string | null {
  try {
    return window.sessionStorage.getItem(OWN_HOLD_KEY);
  } catch {
    return null;
  }
}

function rememberOwnHold(reference: string | null): void {
  try {
    if (reference) window.sessionStorage.setItem(OWN_HOLD_KEY, reference);
    else window.sessionStorage.removeItem(OWN_HOLD_KEY);
  } catch {
    // Storage refused: the hold lapses by itself.
  }
}

/**
 * A thrown value, reduced to something the notice component has copy for.
 * Anything unrecognised becomes `unexpected` — no raw message ever surfaces.
 */
function toNotice(cause: unknown): { code: BookingErrorCode; meta?: Record<string, number | string | boolean> } {
  if (cause instanceof BookingRequestError) return { code: cause.code, meta: cause.meta };
  // The PayPal SDK itself could not be loaded or rendered: the hold stands,
  // nothing was charged, and the copy for a payment page that would not open
  // says exactly that.
  if (cause instanceof Error && /^(paypal_sdk_|stripe_js_)/.test(cause.message)) return { code: 'payment_handoff_failed' };
  return { code: 'unexpected' };
}

/**
 * One typed name into the two fields a reservation needs.
 *
 * The contact form asks for a name in one field, which is what the site has
 * always done and is less friction than two. The last whitespace-separated
 * token is taken as the surname, the rest as the given name — which is right
 * for the overwhelming majority of German and international guests, and wrong
 * in a way that is corrected on arrival rather than blocking a booking. A
 * single token becomes the surname, because that is the name a reservation is
 * looked up under.
 */
function splitName(value: string): { firstName: string; lastName: string } {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: '', lastName: '' };
  if (parts.length === 1) return { firstName: parts[0], lastName: parts[0] };
  return { firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1] };
}

function Sending() {
  const { locale } = useI18n();
  return (
    <span className="inline-flex items-center gap-2">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      {locale === 'de' ? 'Wird gesendet …' : 'Sending …'}
    </span>
  );
}

/**
 * The step rail: one unbroken line, with a gold fill that travels along it.
 *
 * It was four separate segments with gaps between them, which read as four
 * unrelated marks rather than one journey. Now a single hairline spans the
 * whole width and the gold advances across it as the visitor moves — a
 * continuous movement from where it was to where it now is, not a jump.
 *
 * ── How it moves ─────────────────────────────────────────────────────────
 * One CSS transform on one element: `scaleX` from a left origin, so the
 * browser animates it on the compositor and nothing lays out again. The
 * easing is the site's own curve and the duration is long enough to read as
 * deliberate rather than as a loading bar.
 *
 * ── Not colour alone ─────────────────────────────────────────────────────
 * The rail is decoration (`aria-hidden`); the state a screen reader gets is
 * the list beneath it, where the current step carries `aria-current="step"`
 * and every label spells out whether it is done, current or still to come.
 * Sighted users get the same distinction in weight and in a small mark on the
 * completed labels, so the gold is never the only signal.
 */
function Progress({ step }: { step: number }) {
  const { locale } = useI18n();
  const de = locale === 'de';
  const reduce = useReducedMotion();

  const labels = de
    ? ['Personen', 'Zeitraum', 'Kontakt', 'Zahlung']
    : ['Guests', 'Dates', 'Contact', 'Payment'];

  const state = de
    ? { done: 'abgeschlossen', current: 'aktueller Schritt', todo: 'offen' }
    : { done: 'completed', current: 'current step', todo: 'not started' };

  // The fill reaches the centre of the step it is on, so the gold ends under
  // the active label rather than short of it or past it.
  const progress = (step - 0.5) / labels.length;

  return (
    <div className="border-b border-border/70 px-6 py-4">
      <div className="relative" aria-hidden="true">
        {/* One continuous base line, corner to corner. */}
        <span
          className="absolute left-0 right-0 top-0 block h-[2px]"
          style={{ background: 'hsl(var(--border))' }}
        />
        {/* The gold, travelling along it. */}
        <span
          className="absolute left-0 top-0 block h-[2px] origin-left"
          style={{
            width: '100%',
            transform: `scaleX(${progress})`,
            background:
              'linear-gradient(90deg, hsl(var(--champagne-dark)) 0%, hsl(var(--gold)) 60%, hsl(var(--gold-bright)) 100%)',
            transition: reduce
              ? 'none'
              : 'transform 900ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        />
        {/* The labels sit under the line, one per logical position. */}
        <div className="flex items-start pt-2.5">
          {labels.map((label, i) => {
            const n = i + 1;
            const active = n === step;
            const done = n < step;
            return (
              <span
                key={label}
                className="flex-1 text-[10px] font-semibold uppercase tracking-[0.1em] transition-colors duration-500"
                style={{
                  color: active
                    ? 'hsl(var(--champagne-dark))'
                    : done
                    ? 'hsl(var(--foreground))'
                    // Full muted tone: at 75% opacity these 10px labels fell to
                    // 3.9:1, below the WCAG AA 4.5:1 for small text.
                    : 'hsl(var(--muted-foreground))',
                }}
              >
                {label}
              </span>
            );
          })}
        </div>
      </div>

      {/* What assistive technology reads: the same four steps, in words. */}
      <ol className="sr-only">
        {labels.map((label, i) => {
          const n = i + 1;
          const active = n === step;
          return (
            <li key={label} aria-current={active ? 'step' : undefined}>
              {`${n}. ${label} — ${active ? state.current : n < step ? state.done : state.todo}`}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/* ── Steps ──────────────────────────────────────────────────────────────── */

function StepGuests({
  guests, setGuests, childCount, setChildCount, bookable, maxGuests, bedroomOptions, bedroomPackage, setBedroomPackage, touched,
}: {
  guests: number; setGuests: (n: number) => void; maxGuests: number;
  childCount: number; setChildCount: (n: number) => void; bookable: boolean;
  bedroomOptions: readonly BedroomPackage[];
  bedroomPackage?: BedroomPackage;
  setBedroomPackage: (p: BedroomPackage) => void;
  touched: boolean;
}) {
  const { locale } = useI18n();
  const de = locale === 'de';

  return (
    <div>
      <h3 className="display-3 text-[20px]">{de ? 'Wie viele Personen reisen an?' : 'How many of you are coming?'}</h3>
      <p className="body-copy mt-2 text-[14px]">
        {bookable
          ? de
            ? 'Zählen Sie bitte alle mit, auch Kinder.'
            : 'Please count everyone, children included.'
          : de
          ? 'Die genaue Belegung stimmen wir mit Ihnen ab — sagen Sie uns fürs Erste, mit wie vielen Sie planen.'
          : 'We agree the exact occupancy with you — for now, tell us how many you are planning for.'}
      </p>

      <div className="mt-8 flex items-center justify-center gap-7">
        <StepperButton onClick={() => setGuests(Math.max(MIN_GUESTS, guests - 1))} disabled={guests <= MIN_GUESTS}
                       label={de ? 'Weniger' : 'Fewer'}><Minus className="h-4 w-4" /></StepperButton>
        <div className="text-center" style={{ minWidth: 92 }}>
          <p className="font-serif text-[52px] leading-none" style={{ color: 'hsl(var(--foreground))' }} aria-live="polite">
            {guests}
          </p>
          <p className="mt-2 text-[12px] uppercase tracking-[0.14em]" style={{ color: 'hsl(var(--muted-foreground))' }}>
            {de ? (guests === 1 ? 'Person' : 'Personen') : guests === 1 ? 'Guest' : 'Guests'}
          </p>
        </div>
        <StepperButton onClick={() => setGuests(Math.min(maxGuests, guests + 1))} disabled={guests >= maxGuests}
                       label={de ? 'Mehr' : 'More'}><Plus className="h-4 w-4" /></StepperButton>
      </div>

      <div className="mt-8 flex flex-wrap justify-center gap-2">
        {/* Every party size this residence takes. Read from the unit, not from
            a constant — see lib/booking/occupancy.ts. */}
        {Array.from({ length: maxGuests - MIN_GUESTS + 1 }, (_, i) => MIN_GUESTS + i).map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => setGuests(n)}
            aria-pressed={guests === n}
            aria-label={de ? `${n} ${n === 1 ? 'Person' : 'Personen'}` : `${n} ${n === 1 ? 'guest' : 'guests'}`}
            className="min-h-[44px] px-4 text-[13px] font-medium transition-colors"
            style={{
              borderRadius: 'var(--radius-sm)',
              border: `1px solid ${guests === n ? 'hsl(var(--champagne-dark))' : 'hsl(var(--border))'}`,
              background: guests === n ? 'hsl(var(--champagne) / 0.16)' : 'transparent',
            }}
          >
            {n}
          </button>
        ))}
      </div>

      {/* Asked only where the booking is made here: the party goes to the
          reservation as adults and children. */}
      {bookable && guests > 1 && (
        <div className="mt-8 flex items-center justify-between gap-4 pt-6" style={{ borderTop: '1px solid hsl(var(--border))' }}>
          <p className="text-[14px]">{de ? 'Davon Kinder' : 'Of these, children'}</p>
          <div className="flex items-center gap-4">
            <StepperButton onClick={() => setChildCount(Math.max(0, childCount - 1))} disabled={childCount <= 0}
                           label={de ? 'Weniger Kinder' : 'Fewer children'}><Minus className="h-4 w-4" /></StepperButton>
            <span className="min-w-[2ch] text-center font-serif text-[24px] leading-none" aria-live="polite">{childCount}</span>
            <StepperButton onClick={() => setChildCount(Math.min(guests - 1, childCount + 1))} disabled={childCount >= guests - 1}
                           label={de ? 'Mehr Kinder' : 'More children'}><Plus className="h-4 w-4" /></StepperButton>
          </div>
        </div>
      )}

      {bedroomOptions.length > 0 && (
        <BedroomSetup
          options={bedroomOptions}
          value={bedroomPackage}
          onChange={setBedroomPackage}
          guests={guests}
          touched={touched}
        />
      )}
    </div>
  );
}

/**
 * The bedroom setup, as its own choice beside the party size.
 *
 * Nothing is pre-selected and nothing switches automatically when the party
 * changes: if 1 Bedroom no longer fits, the guest is told why and chooses. No
 * price or supplement is shown — what a setup costs comes from Beds24, and is
 * only ever rendered from a server quote at checkout.
 */
function BedroomSetup({
  options, value, onChange, guests, touched,
}: {
  options: readonly BedroomPackage[];
  value?: BedroomPackage;
  onChange: (p: BedroomPackage) => void;
  guests: number;
  touched: boolean;
}) {
  const { locale } = useI18n();
  const de = locale === 'de';
  const headingId = 'booking-bedroom-setup';

  const describe = (p: BedroomPackage) => {
    const limit = BEDROOM_PACKAGE_GUEST_LIMIT[p];
    return p === 'one_bedroom'
      ? de ? `Für bis zu ${limit} Personen` : `For up to ${limit} guests`
      : de ? `Die vollständige Wohnung mit zwei Schlafzimmern · 1–${limit} Personen` : `The full two-bedroom setup · 1–${limit} guests`;
  };

  const misfit = value !== undefined && !bedroomPackageFits(value, guests);

  return (
    <div className="mt-10">
      <h4 id={headingId} className="display-3 text-[17px]">
        {de ? 'Zimmeraufteilung' : 'Bedroom setup'}
      </h4>
      <div role="radiogroup" aria-labelledby={headingId} className="mt-4 grid gap-2.5 sm:grid-cols-2">
        {options.map((p, index) => {
          const active = value === p;
          return (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={active}
              // One tab stop for the group; the arrow keys move and choose.
              tabIndex={active || (value === undefined && index === 0) ? 0 : -1}
              onClick={() => onChange(p)}
              onKeyDown={(event) => {
                const step = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 0;
                if (!step) return;
                event.preventDefault();
                const next = (index + step + options.length) % options.length;
                onChange(options[next]);
                (event.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
              }}
              className="flex min-h-[64px] flex-col justify-center px-4 py-3 text-left transition-colors"
              style={{
                borderRadius: 'var(--radius-md)',
                border: `1px solid ${active ? 'hsl(var(--champagne-dark))' : 'hsl(var(--border))'}`,
                background: active ? 'hsl(var(--champagne) / 0.14)' : 'transparent',
              }}
            >
              <span className="block text-[14px] font-semibold">{BEDROOM_PACKAGE_LABEL[p][locale]}</span>
              <span className="mt-0.5 block text-[12px]" style={{ color: 'hsl(var(--muted-foreground))' }}>
                {describe(p)}
              </span>
            </button>
          );
        })}
      </div>

      {misfit ? (
        <p role="alert" className="mt-3 text-[12px]" style={{ color: 'hsl(var(--destructive))' }}>
          {de
            ? `${BEDROOM_PACKAGE_LABEL[value].de} ist für bis zu ${BEDROOM_PACKAGE_GUEST_LIMIT[value]} Personen vorgesehen. Bitte wählen Sie eine andere Zimmeraufteilung oder passen Sie die Personenzahl an.`
            : `${BEDROOM_PACKAGE_LABEL[value].en} is intended for up to ${BEDROOM_PACKAGE_GUEST_LIMIT[value]} guests. Please choose another bedroom setup or adjust the number of guests.`}
        </p>
      ) : touched && value === undefined ? (
        <p role="alert" className="mt-3 text-[12px]" style={{ color: 'hsl(var(--destructive))' }}>
          {de ? 'Bitte wählen Sie eine Zimmeraufteilung.' : 'Please choose a bedroom setup.'}
        </p>
      ) : null}
    </div>
  );
}

function StepperButton({
  onClick, disabled, label, children,
}: { onClick: () => void; disabled: boolean; label: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="flex h-12 w-12 items-center justify-center transition-colors disabled:opacity-30"
      style={{ borderRadius: 'var(--radius-sm)', border: '1px solid hsl(var(--border))' }}
    >
      {children}
    </button>
  );
}

function StepDates({
  arrival, departure, nights, days, loading, quote, quoteLoading, touched, onSelect, panel,
}: {
  arrival?: string; departure?: string; nights?: number;
  days: InventoryDay[];
  loading: boolean;
  quote: BookingQuote | null;
  quoteLoading: boolean;
  touched: boolean;
  onSelect: (n: { arrival?: string; departure?: string }) => void;
  /** The "no longer free" panel, when Beds24 has just refused the chosen dates. */
  panel?: React.ReactNode;
}) {
  const { locale } = useI18n();
  const de = locale === 'de';
  return (
    <div>
      {panel}
      <h3 className="display-3 text-[20px]">{de ? 'Wann möchten Sie kommen?' : 'When would you like to come?'}</h3>
      <p className="body-copy mt-2 text-[14px]">
        {nights
          ? de ? `${nights} ${nights === 1 ? 'Nacht' : 'Nächte'} gewählt.` : `${nights} ${nights === 1 ? 'night' : 'nights'} selected.`
          : de ? 'Wählen Sie Anreise und Abreise.' : 'Choose your arrival and departure.'}
      </p>
      <div className="mt-6">
        <StayCalendar
          arrival={arrival}
          departure={departure}
          onSelect={onSelect}
          days={days}
          loading={loading}
        />
      </div>

      {touched && !nights && (
        <p role="alert" className="mt-4 text-[12px]" style={{ color: 'hsl(var(--destructive))' }}>
          {de ? 'Bitte wählen Sie Anreise und Abreise im Kalender.' : 'Please choose your arrival and departure in the calendar.'}
        </p>
      )}

      {/*
        The price, the moment the stay is complete. It is the live offer and
        nothing else — while it is loading the row says so rather than showing
        a stale number, and if there is no offer there is no price on screen.
      */}
      {nights && (quote || quoteLoading) && (
        <div
          role="status"
          className="mt-6 flex items-baseline justify-between gap-4 p-4"
          style={{ background: 'hsl(var(--secondary) / 0.55)', borderRadius: 'var(--radius-md)' }}
        >
          <span className="text-[13px]" style={{ color: 'hsl(var(--muted-foreground))' }}>
            {de ? 'Gesamtpreis' : 'Total'}
          </span>
          <span className="font-serif text-[22px] leading-none" style={{ color: 'hsl(var(--foreground))' }}>
            {quoteLoading || !quote ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span className="sr-only">{de ? 'wird geladen' : 'loading'}</span>
              </>
            ) : (
              formatMoney(quote.totalCents, quote.currency, locale)
            )}
          </span>
        </div>
      )}
    </div>
  );
}

function StepContact({
  contact, setContact, touched, valid, bookable,
}: {
  contact: { name: string; email: string; phone: string };
  setContact: (fn: (c: { name: string; email: string; phone: string }) => { name: string; email: string; phone: string }) => void;
  touched: boolean;
  valid: boolean;
  bookable: boolean;
}) {
  const { locale } = useI18n();
  const de = locale === 'de';
  return (
    <div>
      <h3 className="display-3 text-[20px]">{de ? 'Wie erreichen wir Sie?' : 'How do we reach you?'}</h3>
      <p className="body-copy mt-2 text-[14px]">
        {bookable
          ? de
            ? 'Wir schicken Ihnen Bestätigung und Anreisedetails an diese Adresse.'
            : 'We send your confirmation and arrival details to this address.'
          : de
          ? 'Wir melden uns persönlich mit Bestätigung und Preis — meist am selben Tag.'
          : 'We reply personally with confirmation and price — usually the same day.'}
      </p>
      <div className="mt-6 space-y-5">
        <ContactFields
          locale={locale}
          idPrefix="bk"
          values={contact}
          onChange={(k, v) => setContact((c) => ({ ...c, [k]: v }))}
          touched={touched}
          phoneRequired={bookable}
        />
      </div>
      {touched && !valid && (
        <p role="alert" className="mt-3 text-[12px]" style={{ color: 'hsl(var(--destructive))' }}>
          {bookable
            ? de ? 'Bitte ergänzen Sie Name, E-Mail und Telefonnummer.' : 'Please add your name, email and phone number.'
            : de ? 'Bitte ergänzen Sie Name und E-Mail.' : 'Please add your name and email.'}
        </p>
      )}
      {/* Art. 13 GDPR: the notice is reachable at the point of collection. */}
      <p className="mt-4 text-[12px] leading-relaxed" style={{ color: 'hsl(var(--muted-foreground))' }}>
        {de
          ? 'Wir verwenden Ihre Angaben, um Ihre Buchung bzw. Anfrage zu bearbeiten. Mehr dazu in unserer '
          : 'We use your details to process your booking or enquiry. More in our '}
        <a href="/datenschutz" className="underline underline-offset-2" target="_blank" rel="noopener noreferrer">
          {de ? 'Datenschutzerklärung' : 'privacy notice'}
        </a>
        .
      </p>
    </div>
  );
}

/**
 * Under the payment control while the nights are held: until when, as a clock
 * time — calm, not a ticking countdown — and the way back to the method choice.
 */
function PayingNote({ holdUntil, busy, onOtherMethod }: { holdUntil: string | null; busy: boolean; onOtherMethod: () => void }) {
  const { locale } = useI18n();
  const de = locale === 'de';
  const at = holdUntil ? new Date(holdUntil) : null;
  const time = at && !Number.isNaN(at.getTime())
    ? new Intl.DateTimeFormat(de ? 'de-DE' : 'en-GB', { hour: '2-digit', minute: '2-digit' }).format(at)
    : null;
  return (
    <div className="mt-4 flex flex-col items-center gap-2 text-center text-[12px]" style={{ color: 'hsl(var(--muted-foreground))' }}>
      {time && (
        <p data-hold-until>
          {de ? `Ihr Zeitraum ist bis ${time} Uhr für Sie reserviert.` : `Your dates are held for you until ${time}.`}
        </p>
      )}
      {!busy && (
        <button type="button" onClick={onOtherMethod} className="underline-offset-4 hover:underline">
          {de ? 'Andere Zahlungsart wählen' : 'Choose another payment method'}
        </button>
      )}
    </div>
  );
}

function StepPayment({
  method, setMethod, unitName, arrival, departure, nights, guests, bedroomPackage, quote, quoteLoading, bookable,
  providers, locked,
}: {
  method: MethodId; setMethod: (m: MethodId) => void;
  unitName: string; arrival?: string; departure?: string; nights?: number; guests: number;
  bedroomPackage?: BedroomPackage;
  quote: BookingQuote | null;
  quoteLoading: boolean;
  bookable: boolean;
  providers: readonly ProviderId[];
  /** While the nights are being held or paid for, the method is fixed; "another method" unlocks it. */
  locked: boolean;
}) {
  const { locale } = useI18n();
  const de = locale === 'de';
  // One date shape across the whole site — see lib/booking/date-format.ts.
  const fmt = (d?: string) => formatDateOrDash(d);

  // Only the providers that can actually be executed are offered against a
  // live inventory hold. See the note on METHODS.
  const methods = offeredMethods(bookable, providers);

  return (
    <div>
      <h3 className="display-3 text-[20px]">{de ? 'Wie möchten Sie zahlen?' : 'How would you like to pay?'}</h3>

      <div className="mt-5">
        <CheckoutSummary
          locale={locale}
          unitName={unitName}
          arrival={arrival}
          departure={departure}
          nights={nights}
          guests={guests}
          bedroomPackage={bedroomPackage}
          quote={quote}
          quoteLoading={quoteLoading}
          bookable={bookable}
        />
      </div>

      <div className="mt-6 flex flex-col gap-2.5">
        {methods.map((m) => {
          const active = method === m.id;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => setMethod(m.id)}
              disabled={locked && !active}
              className="flex min-h-[56px] disabled:opacity-50 items-center gap-3.5 px-4 py-3 text-left transition-colors"
              style={{
                borderRadius: 'var(--radius-md)',
                border: `1px solid ${active ? 'hsl(var(--champagne-dark))' : 'hsl(var(--border))'}`,
                background: active ? 'hsl(var(--champagne) / 0.14)' : 'transparent',
              }}
              aria-pressed={active}
            >
              <m.icon className="h-4 w-4 shrink-0" style={{ color: 'hsl(var(--champagne-dark))' }} aria-hidden="true" />
              <span className="flex-1">
                <span className="block text-[14px] font-semibold">{de ? m.de : m.en}</span>
                <span className="block text-[12px]" style={{ color: 'hsl(var(--muted-foreground))' }}>
                  {!bookable && 'enquiryNote' in m ? m.enquiryNote[locale] : m.note[locale]}
                </span>
              </span>
              <span
                aria-hidden="true"
                className="h-3.5 w-3.5 shrink-0 rounded-full"
                style={{
                  border: `1px solid ${active ? 'hsl(var(--champagne-dark))' : 'hsl(var(--border))'}`,
                  background: active ? 'hsl(var(--champagne-dark))' : 'transparent',
                }}
              />
            </button>
          );
        })}
      </div>

      {!bookable && (
        <p className="mt-5 text-[12px] leading-relaxed" style={{ color: 'hsl(var(--muted-foreground))' }}>
          {de
            ? 'Hier wird noch nicht bezahlt. Sie wählen nur, wie Sie später zahlen möchten — den Zahlungsweg schicken wir Ihnen mit der Bestätigung.'
            : 'Nothing is paid here. You are only choosing how you would like to pay later — we send the payment details with your confirmation.'}
        </p>
      )}
    </div>
  );
}

/* ── Confirmation ───────────────────────────────────────────────────────── */

/*
 * The in-dialog confirmation is the fallback now. Every ordinary outcome has
 * its own page — /thank-you/booking-request, /thank-you/waitlist,
 * /booking/confirmed, /booking/payment-received — and this renders only for
 * the two cases no page can describe from a reference: a stay the enquiry
 * endpoint itself confirmed, and a hold with no payment route.
 */

function SuccessState({
  firstName, upcoming, confirmed, reference, unitName, onClose,
}: {
  firstName: string;
  upcoming: boolean;
  /** A booking the backend actually confirmed, or null. Never inferred here. */
  confirmed: ConfirmedStay | null;
  /** The BoLaGio reference, when one was created. Never a Beds24 id. */
  reference: string | null;
  unitName: string;
  onClose: () => void;
}) {
  const { locale } = useI18n();
  const de = locale === 'de';
  const reduce = useReducedMotion();

  return (
    <motion.div
      initial={reduce ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
      className="py-8 text-center"
    >
      <Seal />
      <h3 className="display-3 mt-7">
        {upcoming
          ? de ? 'Wir melden uns' : 'We will be in touch'
          : confirmed
          ? de ? 'Ihre Buchung ist bestätigt' : 'Your booking is confirmed'
          : de ? 'Ihre Buchungsanfrage ist bei uns' : 'Your booking request has arrived'}
      </h3>
      <p className="body-copy mx-auto mt-3 text-[14.5px]">
        {upcoming
          ? de
            ? `Danke, ${firstName}. Wir sagen Ihnen Bescheid, sobald dieses Apartment buchbar ist.`
            : `Thank you, ${firstName}. We will let you know as soon as this apartment can be booked.`
          : confirmed
          ? de
            ? `Danke, ${firstName}. Ihr Aufenthalt vom ${formatDateOrDash(confirmed.arrival)} bis ${formatDateOrDash(confirmed.departure)} ist bestätigt. Alle Anreisedetails schicken wir Ihnen per E-Mail.`
            : `Thank you, ${firstName}. Your stay from ${formatDateOrDash(confirmed.arrival)} to ${formatDateOrDash(confirmed.departure)} is confirmed. We are sending you all the arrival details by email.`
          : de
          ? `Danke, ${firstName}. Wir prüfen Ihren Zeitraum persönlich und melden uns mit Bestätigung, Preis und Zahlungsweg — meist am selben Tag.`
          : `Thank you, ${firstName}. We check your dates personally and come back with confirmation, price and payment details — usually the same day.`}
      </p>

      {/* BoLaGio's own reservation number. Never a provider identifier. */}
      {reference && (
        <p className="mt-4 text-[12px] uppercase tracking-[0.14em]" style={{ color: 'hsl(var(--champagne-dark))' }}>
          {de ? 'Referenz' : 'Reference'} · {reference}
        </p>
      )}

      {/*
        The calendar entry belongs to a confirmed stay and to nothing else. A
        request that a person still has to answer gets the sentence below
        instead, which says exactly where it stands.
      */}
      {!upcoming && confirmed && (
        <div className="mt-7 flex justify-center">
          <AddToCalendar event={stayEvent(confirmed, unitName, locale)} />
        </div>
      )}

      {!upcoming && !confirmed && (
        <p className="mx-auto mt-4 max-w-[42ch] text-[12px] leading-relaxed"
           style={{ color: 'hsl(var(--muted-foreground))' }}>
          {de
            ? 'Ihre Buchung ist damit noch nicht bestätigt und es wurde nichts abgebucht.'
            : 'Your booking is not confirmed yet, and nothing has been charged.'}
        </p>
      )}
      <div className="mt-8">
        <CtaButton variant="secondary" onClick={onClose}>{de ? 'Schließen' : 'Close'}</CtaButton>
      </div>
    </motion.div>
  );
}

/**
 * The confirmation mark: a ring that draws itself once, then the check.
 * Restrained on purpose — a satisfying beat, not a celebration.
 */
function Seal() {
  const reduce = useReducedMotion();
  return (
    <div className="relative mx-auto h-[74px] w-[74px]">
      <svg viewBox="0 0 74 74" className="absolute inset-0 h-full w-full" aria-hidden="true">
        <motion.circle
          cx="37" cy="37" r="35" fill="none"
          stroke="hsl(var(--champagne-dark))" strokeWidth="1.25"
          initial={reduce ? false : { pathLength: 0, opacity: 0 }}
          animate={{ pathLength: 1, opacity: 1 }}
          transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
          style={{ rotate: -90, transformOrigin: '50% 50%' }}
        />
      </svg>
      <motion.div
        className="absolute inset-0 flex items-center justify-center"
        initial={reduce ? false : { scale: 0.7, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ delay: 0.45, duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
      >
        <Check className="h-7 w-7" style={{ color: 'hsl(var(--champagne-dark))' }} aria-hidden="true" />
      </motion.div>
    </div>
  );
}
