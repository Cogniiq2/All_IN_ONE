import 'server-only';

/**
 * Beds24 API V2 wire shapes — the only file allowed to name them.
 *
 * These are intentionally LOOSE. Beds24 returns numbers as strings in places,
 * omits fields it considers defaulted, and differs between property
 * configurations. Everything here is therefore optional and everything is
 * narrowed by `mapper.ts` before it reaches the domain; nothing downstream
 * ever indexes into one of these objects.
 *
 * ── Verification status ──────────────────────────────────────────────────
 * VERIFIED against a live Beds24 account on 2026-09-17 (GitHub Actions run
 * 35192013491), for the endpoints the booking flow actually depends on:
 *
 *   GET /authentication/token      → { token, expiresIn: 86400 }
 *   GET /properties?propertyId=…   → { data: [ { name, currency, … } ] }
 *   GET /inventory/rooms/calendar  → { data: [ { calendar: [ … ] } ] }
 *
 * The calendar run shape was confirmed exactly as modelled below: `from`/`to`
 * inclusive, `numAvail` a number, `minStay`/`maxStay` numbers, `price1` a
 * number. `closedArrival` and `closedDeparture` were NOT present in the
 * response at all, which the mapper already handles — an absent flag reads as
 * "not closed", which is the correct default.
 *
 * STILL UNVERIFIED: the offers endpoint, the bookings endpoint, and the exact
 * key under which rooms are nested in the properties response. Everything
 * stays optional and `mapper.ts` keeps reading defensively for that reason.
 *
 * ── One endpoint that does NOT exist ─────────────────────────────────────
 * `GET /properties/rooms` returned HTTP 500 with a non-JSON body. It is not a
 * V2 endpoint and nothing in this repository may call it. Rooms are nested
 * inside the properties response — see `Beds24PropertiesResponse`.
 */

/** `GET /inventory/rooms/calendar` — one entry per room per date range. */
export interface Beds24CalendarResponse {
  success?: boolean;
  data?: Beds24RoomCalendar[];
}

export interface Beds24RoomCalendar {
  roomId?: number | string;
  propertyId?: number | string;
  calendar?: Beds24CalendarEntry[];
}

/**
 * A run of identical days. Beds24 compresses the calendar into ranges rather
 * than emitting one object per date, which is why the mapper expands it.
 */
export interface Beds24CalendarEntry {
  from?: string;
  to?: string;
  numAvail?: number | string;
  minStay?: number | string;
  maxStay?: number | string;
  /** 0/1 or boolean depending on configuration. */
  closedArrival?: number | string | boolean;
  closedDeparture?: number | string | boolean;
  price1?: number | string;
}

/**
 * `GET /properties` — the account's properties, and optionally their rooms.
 *
 * Rooms have no endpoint of their own. They arrive nested here when the
 * request carries `includeAllRooms=true`:
 *
 *     GET /properties?includeAllRooms=true
 *
 * This is the call that establishes which Beds24 property and room a BoLaGio
 * unit maps to. It is read-only and is used by `discovery.ts` to build the
 * `bolagio_unit_integrations` rows — never at request time in the guest flow.
 *
 * `name` and `currency` are confirmed present. The nesting key for rooms is
 * accepted under either `roomTypes` or `rooms`, because the two appear in
 * different places in the V2 surface and only the offers endpoint's use of
 * `roomTypes` has been seen first-hand. Whichever is present is read.
 */
export interface Beds24PropertiesResponse {
  success?: boolean;
  data?: Beds24Property[];
}

export interface Beds24Property {
  id?: number | string;
  /** Some responses echo the id under this name instead. */
  propertyId?: number | string;
  name?: string;
  currency?: string;
  /** Not returned by default — absent in the verified live response. */
  timezone?: string;
  city?: string;
  country?: string;
  roomTypes?: Beds24Room[];
  rooms?: Beds24Room[];
}

export interface Beds24Room {
  id?: number | string;
  /** As above: the id is echoed under either key depending on the endpoint. */
  roomId?: number | string;
  name?: string;
  /** Occupancy. `maxPeople` is the V2 name; `qty` is the unit count, not occupancy. */
  maxPeople?: number | string;
  qty?: number | string;
  minStay?: number | string;
  maxStay?: number | string;
}

/**
 * `GET /inventory/rooms/offers` — bookable offers for a concrete stay.
 *
 * ── VERIFIED against the live account on 2026-10-12 ──────────────────────
 * Both Schulstraße rooms, 1/2/3/7 nights, 1–4 guests (workflow
 * beds24-readonly-check.yml, Part A2; recorded in
 * tests/fixtures/beds24-offers-live-2026-10-12.json):
 *
 *   { "success": true, "type": "offer", "count": 1,
 *     "pages": { "nextPageExists": false, "nextPageLink": null },
 *     "data": [ { "roomId": 731147, "propertyId": 354659,
 *                 "offers": [ { "offerId": 1, "offerName": "1 Schlafzimmer",
 *                               "price": 434, "unitsAvailable": 1 },
 *                             { "offerId": 2, "offerName": "2 Schlafzimmer",
 *                               "price": 473, "unitsAvailable": 1 } ] } ] }
 *
 *   (Prices as recorded, under the account's 2026-10-12 configuration of
 *   +€39/night for 2 Schlafzimmer; the canonical rule is now +€99 — see
 *   lib/integrations/beds24/bedroom-pricing.ts. The shape is what matters.)
 *
 *   • rooms sit DIRECTLY in `data` — there is no `roomTypes` level;
 *   • `offerId` (integer) identifies the offer; `offerName` is its label;
 *   • `price` is the TOTAL for the stay in major units, every length-of-stay
 *     rule already applied. No fee lines were returned in any case;
 *   • an offer with no valid price for the party is simply ABSENT (Offer 1
 *     for three or four guests);
 *   • the query takes `numAdults` / `numChildren` (plural). `numAdult` is
 *     refused: HTTP 400, code 2002 "Occupancy not defined".
 */
export interface Beds24OffersResponse {
  success?: boolean;
  type?: string;
  count?: number;
  data?: Beds24RoomOffers[];
}

export interface Beds24RoomOffers {
  roomId?: number | string;
  propertyId?: number | string;
  offers?: Beds24Offer[];
}

export interface Beds24Offer {
  offerId?: number | string;
  offerName?: string;
  /** The total for the stay, major units. */
  price?: number | string;
  unitsAvailable?: number | string;
  /** Not observed on this account; read if a property ever sends it. */
  currency?: string;
  cancellationPolicy?: string;
  /** Not observed on this account; rendered as separate lines if Beds24 ever sends them. */
  fees?: Array<{ name?: string; amount?: number | string; type?: string }>;
}

/** `POST /bookings` — create or modify. Beds24 takes and returns an array. */
export type Beds24BookingWriteResponse = Array<{
  success?: boolean;
  new?: Beds24Booking;
  modified?: Beds24Booking;
  errors?: Array<{ field?: string; message?: string }>;
}>;

/**
 * `GET /bookings` — the read-back and the reconciliation search.
 *
 * UNVERIFIED against this account. In particular it is NOT established that
 * Beds24 returns the `reference` field we write on a hold; if it does not, the
 * reconciliation of an uncertain create finds nothing, the operation stays
 * unresolved and escalates to a human — which is the safe failure, and is
 * what the code does. See docs/booking-core-audit.md §5.4.
 */
export interface Beds24BookingsResponse {
  success?: boolean;
  data?: Beds24Booking[];
  /**
   * Pagination, where V2 supplies it. UNVERIFIED, and deliberately not relied
   * on: the reader stops when a page comes back short or empty, and only uses
   * this to stop EARLIER. A missing `pages` object therefore costs one extra
   * request per window, never a missed booking.
   */
  count?: number;
  pages?: {
    nextPageExists?: boolean;
    nextPageLink?: string;
  };
}

export interface Beds24Booking {
  id?: number | string;
  roomId?: number | string;
  propertyId?: number | string;
  status?: Beds24BookingStatus;
  arrival?: string;
  departure?: string;
  numAdult?: number | string;
  numChild?: number | string;
  price?: number | string;
  referer?: string;
  /** The BoLaGio reference we write on a hold. Echoed back where supported. */
  reference?: string;
  /**
   * The Beds24 offer the booking was made on. Part of the booking object
   * (spec: `booking.offerId`, integer) and observed on every live booking —
   * `0` on the existing channel reservations, which carry no website offer.
   */
  offerId?: number | string;
  /** Internal notes (not guest-facing). The hold writes the bedroom marker here too. */
  notes?: string;
  /** Structured key/value notes on the booking (spec: `infoItems[].code/.text`). */
  infoItems?: Array<{ id?: number; code?: string; text?: string }>;

  /*
   * ── Fields the RESERVATION IMPORT reads ─────────────────────────────────
   *
   * Every one of them is optional and every one is narrowed defensively in
   * `reservations.ts`: a booking missing all of them still imports, with the
   * missing facts left null rather than invented. None of them is read by the
   * direct-booking saga, so a wrong guess here cannot affect a hold, a
   * payment or a confirmation.
   *
   * UNVERIFIED against this account — the live read validation in
   * docs/beds24-contract.md §4 has not been run. What IS established is that
   * the V2 booking object carries `id`, `roomId`, `propertyId`, `status`,
   * `arrival` and `departure`, because the write response is read through the
   * same shape today.
   */
  /**
   * WHERE THE BOOKING CAME FROM.
   *
   * `apiSourceId` is Beds24's own NUMBER for the channel and is the strongest
   * evidence available: 19 is Booking.com, 46 is Airbnb (XML). It is defined
   * by the provider, cannot be localised, and does not change when a property
   * renames a channel in its own interface.
   *
   * `apiSource` is V2's own channel NAME, and its vocabulary is Beds24's, not
   * the channel's marketing one — Booking.com is `booking`, not
   * `booking.com`. Reading only for strings resembling "booking.com" sends
   * every real Booking.com reservation to `unknown`.
   *
   * Note that `apiSource` also uses `direct` for anything that did not arrive
   * through a channel — typed into the Beds24 interface, a Beds24-hosted
   * booking page, any API client on the account. That is NOT evidence of a
   * BoLaGio direct booking, and `reservations.ts` never reads it as one.
   *
   * The remaining keys are alternate spellings seen in different places in
   * the V2 surface; all are read, in descending order of how official they
   * are. Numbers may arrive as strings.
   */
  apiSourceId?: number | string;
  apiSource?: string;
  channel?: string;
  bookingSource?: string;
  source?: string;
  /** The channel's own confirmation number (a Booking.com reference). */
  apiReference?: string;
  channelReference?: string;
  /** Guest contact. Written by the hold; expected back on a read. */
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  /** A second number Beds24 keeps beside `phone` (field present on live bookings, 2026-10-13). */
  mobile?: string;
  /** ISO-3166 alpha-2 in every form seen; anything else is dropped. */
  country?: string;
  /** Occupancy, in the two spellings V2 uses across endpoints. */
  numAdults?: number | string;
  numChildren?: number | string;
  numGuests?: number | string;
  /** Currency of `price`. */
  currency?: string;
  /** Timestamps. Formats vary; anything unparseable is dropped, not guessed. */
  bookingTime?: string;
  bookingDate?: string;
  modifiedTime?: string;
  modified?: string;
  cancelTime?: string;
  cancelledTime?: string;
}

/**
 * Beds24 booking statuses.
 *
 * Which of these BLOCK inventory is a per-property SETTING, not a universal
 * rule — see the note in `bookings.ts`. This repository uses `new` for a hold
 * and `confirmed` after payment, because `new` blocks inventory in every
 * documented configuration, and `cancelled` to release.
 */
export type Beds24BookingStatus = 'new' | 'request' | 'confirmed' | 'cancelled' | 'black' | 'inquiry';

/** The webhook body Beds24 posts on a booking change. */
export interface Beds24WebhookPayload {
  action?: string;
  booking?: Beds24Booking;
  bookingId?: number | string;
  propertyId?: number | string;
  roomId?: number | string;
  timeStamp?: string;
}
