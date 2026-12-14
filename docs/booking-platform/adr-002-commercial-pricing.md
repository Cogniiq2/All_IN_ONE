# ADR-002 — Direct and member rates: a versioned BoLaGio policy over the authoritative Beds24 offer

Status: **accepted for implementation on staging** (14 December 2026). No reduction is active anywhere until
the owners approve and activate a policy version (`decisions.md`, D-05 – D-09).

## Context

- Beds24 owns the accommodation rate: seasons, festival and holiday prices, the second-bedroom difference,
  short-stay supplements, Schulstraße II's 28-night reduction, minimum stays. Verified live today
  (`audit-2026-12-14.md` §2).
- The offer returned by `/inventory/rooms/offers` is the price Beds24 charges a direct booking. Whether
  Booking.com or Airbnb are sold higher through a channel multiplier is **not visible** to the website (D-02).
- At hold time the website writes the booking to Beds24 **with an explicit price**
  (`lib/integrations/beds24/live.ts`, `createHold`: `price: totalCents / 100`). Whatever total the server
  decides is the amount Beds24, the payment and the guest all see.
- A member rate depends on *who* is booking. Beds24 has no notion of a verified BoLaGio member.

## Options

**A. Native Beds24 direct rate** (a separate offer or rate plan, or channel multipliers on the OTAs).
Clean for one public rate, but: a second offer per package breaks the strict offer mapping that prevents
selling the wrong bedroom setup; member pricing cannot be expressed per guest; caps, exclusions and stacking
rules have no home.

**B. Server-side policy over the authoritative offer.** The server takes the live Beds24 offer as the
*reference amount*, applies a narrowly scoped, versioned BoLaGio policy, and writes the resulting payable
total to the Beds24 booking.

## Decision

**B, with A's best part kept as an owner option.** If the owners prefer the public advantage to live in the
channel manager (Booking.com sold higher via a multiplier, website at the Beds24 base), the public reduction
is simply set to 0 % and the policy carries only the member advantage. Both paths use the same engine.

### Rules of the engine (`lib/pricing/commercial-policy.ts`)

1. **Reference amount** = the sum of quote components that are `mandatory` and `taxCategory: 'accommodation'`.
   Fees, deposits, city tax and anything `unknown` are never reduced. (Beds24 returns only accommodation today.)
2. **Two tiers, not stacked.** `public` (any guest) and `member` (a server-verified member only). The member
   percentage is the **total** advantage against the reference, not an addition to the public one:
   reference 1,000.00 → public 5 % = 950.00 → member 8 % = 920.00.
3. **Integer cents, rounded down** (`floor(reference × basisPoints / 10 000)`): a reduction never exceeds its
   stated percentage.
4. **Caps.** Each tier may have a maximum reduction per stay. The member reduction is never smaller than the
   public reduction would have been — a cap cannot make the member rate worse than the public rate.
5. **Eligibility per tier**: minimum and maximum nights, residences, and excluded periods (festival, holidays,
   blackout). A stay touching an excluded period gets no reduction from that tier — the whole stay, not per
   night, because Beds24 offers carry no reliable per-night breakdown of surcharges.
6. **Margin floor.** An optional minimum accommodation proceeds per night: the reduction is reduced until the
   floor holds; never below zero, never a negative total.
7. **Versioned and binding at intent creation.** Every quote names the policy id and version it was priced
   with. The binding travels **inside the negative `commercial:*` line** of the quote's components
   (`{ policyId, version, tier }`), which the existing `quoted` transition persists in the intent's
   `quote_components` together with `quoted_total_cents` — atomically, covered by the quote hash, and without
   any change to `bolagio_booking_transition` or the state machine. The reference amount is the payable total
   plus that line. A policy change between quote and booking changes the payable total, which the booking core
   already answers with `price_changed`: the guest sees the new total and confirms again. A confirmed booking,
   its payment and its invoice are never re-priced.
   *(Implementation note, 14 Dec: dedicated intent columns were planned first; persisting the binding in the
   components was chosen so the critical transition function did not have to be redefined.)*
8. **The hold compares offers, not totals.** Immediately before the Beds24 hold, the fresh offer is compared
   with the quote *without* its commercial line (`providerQuoteOf`). If Beds24's price is unchanged, the hold
   is written with the **payable** total; if it changed, nothing is created and the guest is shown the fresh
   offer priced with the policy in force at that moment.
9. **Two independent switches.** The deployment flag `COMMERCIAL_POLICY_ENABLED` (off on production) and an
   *active* policy row in the database. Suspension is immediate and needs no deploy. Existing quotes, holds,
   payments and bookings are unaffected by a suspension — they keep the version they were priced with.

### How the guest sees it

One line under the accommodation price: *Ihr Direktbuchungsvorteil* / *Your direct booking advantage*, and for
members *Residence Privileges*. No crossed-out "OTA price", no "x % cheaper than Booking.com", no countdown.

### Accounting

The payable total is the revenue. The reference amount and the reduction are recorded on the intent for
analysis and are never booked as revenue. The reduction is a price reduction of accommodation (same tax
category as the accommodation line) — to be confirmed by the tax adviser (D-15).
