import 'server-only';

/**
 * The live Beds24 V2 provider.
 *
 * Four responsibilities, and nothing else: availability, offers, holds and
 * confirmation. Everything it knows about BoLaGio arrives as arguments — it
 * never reads the database, never reads a content file and never hardcodes a
 * property id.
 */

import { beds24ConfirmedStatus, quoteMinutes } from '@/lib/booking/config';
import type { BedroomPackage, BookingQuote, InventoryDay } from '@/lib/booking/types';
import {
  ProviderError,
  type AvailabilityRequest,
  type BookingProvider,
  type HoldRequest,
  type OfferRequest,
  type ProviderBooking,
} from '@/lib/integrations/provider';
import { beds24Request } from '@/lib/integrations/beds24/client';
import { mapCalendar, mapOffer } from '@/lib/integrations/beds24/mapper';
import { BEDS24_BEDROOM_OFFERS } from '@/lib/integrations/beds24/bedroom-pricing';
import type {
  Beds24Booking,
  Beds24BookingStatus,
  Beds24BookingsResponse,
  Beds24BookingWriteResponse,
  Beds24CalendarResponse,
  Beds24OffersResponse,
} from '@/lib/integrations/beds24/types';

/**
 * ── The hold status, and the Beds24 setting behind it ────────────────────
 *
 * Beds24 has five booking statuses. Which of them BLOCK inventory — and
 * therefore push a closed night out to Booking.com and Airbnb — is a
 * PER-PROPERTY SETTING, not a universal rule. In particular, `request` does
 * NOT block inventory unless the property is explicitly configured to let it.
 *
 * So a hold is created as `new`, which blocks inventory in every documented
 * configuration, and is promoted to `confirmed` once payment is proven. A
 * hold that is not paid for is `cancelled`, which releases the night.
 *
 * If BoLaGio later prefers `request` for holds — so unpaid attempts never
 * appear as real bookings in reports — the property setting
 * "Requests block inventory" must be turned on first in Beds24. Changing the
 * constant below without changing that setting would silently reintroduce
 * overbooking.
 */
const HOLD_STATUS: Beds24BookingStatus = 'new';
const RELEASED_STATUS: Beds24BookingStatus = 'cancelled';

/**
 * The status a paid booking is promoted to. Configurable, because it is the
 * one part of this adapter the live test did not prove — see
 * `beds24ConfirmedStatus()` in lib/booking/config.ts. The finalizer reads the
 * booking back and verifies it, so a wrong value fails loudly.
 */
function confirmedStatus(): Beds24BookingStatus {
  return beds24ConfirmedStatus() as Beds24BookingStatus;
}

/** Marks every reservation this website creates, for channel attribution. */
const DIRECT_REFERER = 'BoLaGio Direct';

/**
 * The `infoItems` code that carries the bedroom setup on a direct booking.
 *
 * At most 20 characters: Beds24 truncates longer codes silently — the live
 * write test of 2026-10-12 stored "BOLAGIO_BEDROOM_SETUP" as
 * "BOLAGIO_BEDROOM_SETU" (booking 94583556). The text is stored in full.
 */
export const BEDROOM_INFO_CODE = 'BOLAGIO_BEDROOMS';

/** Exactly the Beds24 offer name, so the marker reads like the account. */
function bedroomSetupLabel(bedroomPackage: BedroomPackage): string {
  return BEDS24_BEDROOM_OFFERS[bedroomPackage].offerName;
}

export const beds24LiveProvider: BookingProvider = {
  mode: 'live',

  async fetchAvailability({ unit, from, to }: AvailabilityRequest): Promise<InventoryDay[]> {
    // One call for the whole horizon. Never one call per date — a year of
    // inventory for five units would be 1,825 requests and an immediate rate
    // limit.
    const response = await beds24Request<Beds24CalendarResponse>({
      path: '/inventory/rooms/calendar',
      query: {
        roomId: unit.externalRoomId,
        propertyId: unit.externalPropertyId,
        startDate: from,
        // Beds24's calendar `endDate` is inclusive; our `to` is exclusive.
        endDate: previousDay(to),
        includeNumAvail: 'true',
        includeMinStay: 'true',
        includeMaxStay: 'true',
        includePrices: 'true',
      },
    });
    return mapCalendar(response, from, to);
  },

  async fetchOffer(request: OfferRequest): Promise<BookingQuote> {
    const response = await beds24Request<Beds24OffersResponse>({
      path: '/inventory/rooms/offers',
      query: {
        propertyId: request.unit.externalPropertyId,
        roomId: request.unit.externalRoomId,
        arrival: request.checkIn,
        departure: request.checkOut,
        // PLURAL on this endpoint. `numAdult` is refused with HTTP 400, code
        // 2002 "Occupancy not defined" — verified live 2026-10-12. (The
        // booking WRITE below uses the singular `numAdult`/`numChild`.)
        // No `offerId` filter: every offer is fetched and the bedroom seam
        // selects, so a missing offer is seen as missing, not as "no offers".
        numAdults: request.adults,
        numChildren: request.children,
      },
    });

    const expiresAt = new Date(Date.now() + quoteMinutes() * 60_000).toISOString();
    // The quote is the ONE offer mapped to the bedroom package, verbatim —
    // see resolveBeds24BedroomPricing. Nothing is selected by price.
    return mapOffer(
      response,
      {
        unit: request.unit,
        unitSlug: request.unitSlug,
        checkIn: request.checkIn,
        checkOut: request.checkOut,
        adults: request.adults,
        children: request.children,
        bedroomPackage: request.bedroomPackage,
      },
      expiresAt
    );
  },

  async createHold(request: HoldRequest): Promise<ProviderBooking> {
    const setup = bedroomSetupLabel(request.bedroomPackage);
    const response = await beds24Request<Beds24BookingWriteResponse>({
      path: '/bookings',
      method: 'POST',
      idempotencyKey: request.idempotencyKey,
      body: [
        {
          roomId: Number(request.unit.externalRoomId) || request.unit.externalRoomId,
          propertyId: Number(request.unit.externalPropertyId) || request.unit.externalPropertyId,
          status: HOLD_STATUS,
          arrival: request.checkIn,
          departure: request.checkOut,
          numAdult: request.adults,
          numChild: request.children,
          firstName: request.guest.firstName,
          lastName: request.guest.lastName,
          email: request.guest.email,
          phone: request.guest.phone,
          country: request.guest.country,
          // Beds24 prices in major units. The VERIFIED total from the fresh
          // offer, written explicitly so the booking carries exactly the
          // amount the guest is charged.
          price: request.totalCents / 100,
          // The offer the total belongs to — a documented field of the V2
          // booking object (`booking.offerId`, integer). This is how Beds24
          // itself records which bedroom setup was sold.
          offerId: request.providerOfferId,
          // Housekeeping-readable, structured, and not guest-facing: a
          // documented `infoItems` entry (code + text) on the booking.
          infoItems: [{ code: BEDROOM_INFO_CODE, text: `Bedroom setup: ${setup}` }],
          // Channel attribution, and the BoLaGio reference so a person looking
          // at Beds24 can find the same reservation the guest is quoting.
          referer: DIRECT_REFERER,
          reference: request.reference,
          // Internal notes (not shown to the guest): the same marker, where a
          // person scanning the booking list will see it first.
          notes: `BoLaGio ${request.reference} · Bedroom setup: ${setup} · hold until ${request.holdExpiresAt}`,
        },
      ],
    });

    return readWriteResponse(response, 'hold');
  },

  async getBooking(externalBookingId: string): Promise<ProviderBooking | null> {
    // The authoritative read. Every write in this adapter is followed by one:
    // a write response is Beds24's account of what it did, this is what is
    // actually there.
    const response = await beds24Request<Beds24BookingsResponse>({
      path: '/bookings',
      query: { id: externalBookingId, includeInvoiceItems: 'false' },
    });
    const booking = response.data?.[0];
    if (!booking || booking.id === undefined || booking.id === null) return null;
    return toProviderBooking(booking);
  },

  async findBookings({ unit, arrivalFrom, arrivalTo }): Promise<ProviderBooking[]> {
    // Used only to reconcile an `outcome_unknown` create, never in the guest
    // flow. Filtered as narrowly as Beds24 allows so a reconciliation sweep
    // cannot become an account-wide scan.
    const response = await beds24Request<Beds24BookingsResponse>({
      path: '/bookings',
      query: {
        propertyId: unit.externalPropertyId,
        roomId: unit.externalRoomId,
        arrivalFrom,
        arrivalTo,
        includeInvoiceItems: 'false',
      },
    });
    return (response.data ?? [])
      .filter((b) => b.id !== undefined && b.id !== null)
      .map(toProviderBooking);
  },

  async confirmBooking(externalBookingId: string): Promise<ProviderBooking> {
    const response = await beds24Request<Beds24BookingWriteResponse>({
      path: '/bookings',
      method: 'POST',
      // The booking id IS the idempotency domain here: confirming twice must
      // be the same as confirming once.
      idempotencyKey: `confirm:${externalBookingId}`,
      body: [{ id: Number(externalBookingId) || externalBookingId, status: confirmedStatus() }],
    });
    return readModifyResponse(response, externalBookingId);
  },

  async releaseHold(externalBookingId: string, reason: string): Promise<void> {
    await beds24Request<Beds24BookingWriteResponse>({
      path: '/bookings',
      method: 'POST',
      idempotencyKey: `release:${externalBookingId}`,
      body: [
        {
          id: Number(externalBookingId) || externalBookingId,
          status: RELEASED_STATUS,
          // Kept short and factual; it is visible to whoever reads the booking
          // in Beds24 and carries no guest detail.
          notes: `BoLaGio released: ${reason}`,
        },
      ],
    });
  },
};

/**
 * A Beds24 booking, narrowed. Nothing INTERPRETED — the caller compares these
 * against what it asked for; deciding here what "matches" means would put the
 * verification rule in the adapter, where a second provider could not reuse it.
 */
function toProviderBooking(booking: Beds24Booking): ProviderBooking {
  return {
    externalBookingId: String(booking.id),
    snapshot: booking,
    status: booking.status ? String(booking.status) : undefined,
    externalPropertyId: booking.propertyId !== undefined ? String(booking.propertyId) : undefined,
    externalRoomId: booking.roomId !== undefined ? String(booking.roomId) : undefined,
    checkIn: booking.arrival,
    checkOut: booking.departure,
    reference: booking.reference,
    offerId: readOfferId(booking.offerId),
    adults: readCount(booking.numAdult),
    children: readCount(booking.numChild),
  };
}

/** A party size Beds24 states, or undefined — never a guess. */
const readCount = (value: unknown): number | undefined => readOfferId(value);

function readOfferId(value: unknown): number | undefined {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof n === 'number' && Number.isInteger(n) ? n : undefined;
}

function previousDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Read a booking id out of Beds24's array response.
 *
 * Beds24 answers a write with per-item success. A response that does not
 * contain a booking id is a failure even when the HTTP status was 200 —
 * treating it as a success would mean recording a hold that does not exist and
 * selling the night twice.
 */
/**
 * Read Beds24's answer to a MODIFY of an existing booking.
 *
 * Unlike a create, Beds24 echoes only the fields that changed: the live
 * confirm of booking 94599996 (write-test run 38356575930, 2026-10-13)
 * answered HTTP 201 `[{ success: true, modified: { status: "confirmed" } }]`
 * — no `id` — and had applied the change. So the booking is identified by
 * the id we addressed, and acceptance needs an explicit `success: true` plus
 * a `modified` object; an id that IS echoed must be ours. The status is
 * Beds24's claim only: the finalizer reads the booking back and verifies it.
 */
function readModifyResponse(response: Beds24BookingWriteResponse, externalBookingId: string): ProviderBooking {
  const first = Array.isArray(response) ? response[0] : undefined;
  const modified = first?.modified;
  const echoedId = modified?.id;
  const echoesAnotherBooking = echoedId !== undefined && echoedId !== null && String(echoedId) !== String(externalBookingId);

  if (first?.success !== true || !modified || typeof modified !== 'object' || echoesAnotherBooking) {
    throw new ProviderError('rejected', 'Beds24 rejected the confirm');
  }

  return {
    externalBookingId: String(externalBookingId),
    snapshot: modified,
    status: modified.status ? String(modified.status) : undefined,
    externalPropertyId: modified.propertyId !== undefined ? String(modified.propertyId) : undefined,
    externalRoomId: modified.roomId !== undefined ? String(modified.roomId) : undefined,
    checkIn: modified.arrival,
    checkOut: modified.departure,
    reference: modified.reference,
    offerId: readOfferId(modified.offerId),
  };
}

function readWriteResponse(
  response: Beds24BookingWriteResponse,
  operation: 'hold'
): ProviderBooking {
  const first = Array.isArray(response) ? response[0] : undefined;
  const booking = first?.new ?? first?.modified;
  const id = booking?.id;

  if (first?.success === false || id === undefined || id === null || id === '') {
    // Beds24's own error text is deliberately not carried into the message: it
    // can echo request parameters, and nothing a provider writes may reach a
    // guest-facing screen.
    throw new ProviderError('availability_conflict', `Beds24 rejected the ${operation}`);
  }

  return {
    externalBookingId: String(id),
    snapshot: booking,
    status: booking?.status ? String(booking.status) : undefined,
    externalPropertyId: booking?.propertyId !== undefined ? String(booking.propertyId) : undefined,
    externalRoomId: booking?.roomId !== undefined ? String(booking.roomId) : undefined,
    checkIn: booking?.arrival,
    checkOut: booking?.departure,
    reference: booking?.reference,
    offerId: readOfferId(booking?.offerId),
  };
}
