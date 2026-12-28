# Owner decision register — direct booking, payments, membership

The short sheet to answer before the launch: `docs/release/owner-decisions.md` (German).

Opened 14 December 2026. Each decision names what is proposed, what it affects and what is built meanwhile.
Nothing marked *proposed* is active on production; staging demonstrates the proposals.

Status: **open** · **proposed** (a recommendation awaits approval) · **decided** (date, by whom).

## A. Infrastructure — blocks any public availability or payment on production

| # | Decision | Recommendation | Why it matters | Status |
|---|---|---|---|---|
| D-01 | Production database | A **separate Supabase project for BoLaGio production** (EU region), migrations applied from this repository; staging stays on the shared project | Production has no database today, so it cannot even show availability. Sharing the Cogniiq project mixes live guests, sandbox bookings, finance and schedulers under one service-role key and one point-in-time restore | open |
| D-02 | How Booking.com / Airbnb are priced in the Beds24 channel manager | Owner check: Beds24 → *Channel Manager* → Booking.com → *Price* (multiplier / rate mapping), the same for Airbnb. Report the multiplier or "none" | If Booking.com is already sold above the Beds24 base, the website is already the better price and a public reduction may be unnecessary | open |
| D-03 | Stripe test-mode setup for staging | Owner: create a restricted test secret key and a test webhook endpoint for staging (instructions in `owner-actions.md`, to follow with Milestone 3) | Card, Apple Pay, Google Pay development and sandbox proof | open |
| D-04 | PayPal sandbox credentials on staging | Confirm the staging secrets `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID` hold **sandbox** values (names only, never values in chat) | PayPal has never been exercised against a real sandbox | open |

## B. Commercial policy (staging demonstrates the proposals with live Beds24 prices)

Worked examples, live prices of 14 Dec 2026:

| Stay | Reference | Public 5 % | Member 8 % (cap €150, never below public) |
|---|---|---|---|
| II · 1 BR · 3 nights Feb | 972.00 | −48.60 → **923.40** | −77.76 → **894.24** |
| I · 2 BR · 3 nights Feb | 1,419.00 | −70.95 → **1,348.05** | −113.52 → **1,305.48** |
| I · 1 BR · 3 nights New Year | 2,244.00 | −112.20 → **2,131.80** | −150.00 → **2,094.00** |
| I · 1 BR · 28 nights Feb | 10,472.00 | −523.60 → **9,948.40** | −523.60 → **9,948.40** (cap binds; member = public) |
| II · 1 BR · 28 nights Feb (Beds24 already −20 %) | 7,257.60 | −362.88 → **6,894.72** (≈ −24 % vs. list) | same |

Reference amounts are computed from the tariff observed through the read-only staging quote on 14 Dec
(audit, *Live pricing*); the New Year row assumes the observed 2× base on all three nights. The two
28-night rows show the effect **without** D-09 — with D-09 approved they carry no reduction.

| # | Decision | Proposal | Notes | Status |
|---|---|---|---|---|
| D-05 | Public direct advantage | 5 % of the accommodation price, all stays 1–27 nights, no checkout fee | Set to 0 % if D-02 shows Booking.com is already priced higher | proposed |
| D-06 | Member total advantage | 8 % of the accommodation price, total (not added to the 5 %) | Only after server-verified membership (Milestone 5) | proposed |
| D-07 | Member cap | €150 per stay, **on the total** member reduction, never below the public reduction | Alternative: cap only the member's *extra* advantage (e.g. +€150 above public). The examples show the difference only on long or peak stays | proposed |
| D-08 | Peak exclusions | No reduction during the Bayreuth Festival (25 Jul – 28 Aug 2027) and 23 Dec – 2 Jan | Demand is highest; the festival nights already sell at €569–999 | proposed |
| D-09 | Extended stays | No public or member reduction from 28 nights (Schulstraße II already gives −20 % in Beds24) | Prevents ≈ −24 % stacking | proposed |
| D-10 | Margin floor | None initially; the engine supports a minimum accommodation proceeds per night | — | proposed |
| D-11 | Wording | *Ihr Direktbuchungsvorteil* / *Your direct booking advantage*; no comparison with Booking.com, no crossed-out prices, no best-price guarantee | Comparison claims need a genuinely equivalent reference | proposed |

## C. Legal and tax — owner with lawyer / tax adviser (gates the booking engine in code)

| # | Decision | Current state | Status |
|---|---|---|---|
| D-12 | Approve the five checkout texts: cancellation policy, no-withdrawal notice (§ 312g (2) no. 9 BGB), booking AGB, privacy notice for bookings, price-completeness statement | All five registries empty in `lib/legal/booking-terms.ts`; drafts in `docs/legal/checkout-wording-for-approval.md` | open |
| D-13 | Cancellation terms and refund rules (free until when, what is retained) | Not decided; the engine stores the accepted version per booking | open |
| D-14 | Stripe as a processor in the privacy notice; data processing agreement | Listed in `lib/legal/processors.ts` as its own controller; entity, transfer basis and the role still to be confirmed (`docs/legal/lawyer-brief.md` §7) | open |
| D-15 | VAT treatment: accommodation (7 %), any services, the direct/member reduction as a price reduction of accommodation; Bayreuth overnight tax applicability | Invoice issue gate blocks on review-required tax codes | open |
| D-16 | Invoice timing (at booking, at check-out) and the issuer data (`INVOICE_*` secrets) | Issuer identity complete in `lib/legal/company.ts`; invoice secrets not set | open |

## D. Payments and membership

| # | Decision | Proposal | Status |
|---|---|---|---|
| D-17 | Payment methods at launch | Cards (Visa, Mastercard, debit; Amex if enabled), Apple Pay, Google Pay via Stripe; PayPal. No SEPA, no buy-now-pay-later, no Link | proposed |
| D-18 | Membership qualification | At least one **completed** stay (direct, Booking.com, Airbnb or admin-approved historical stay); claim by verified email that matches the stay, or by admin approval for masked OTA addresses | proposed |
| D-19 | Membership validity | Indefinite while not suspended; reviewable later | proposed |
| D-21 | Operational privileges | Early check-in and extended checkout on request only (max +1 h, configurable); welcome amenity budget €5–10 per stay; products to be chosen by the owners | proposed |

## E. Real-system actions — each needs its own explicit approval

| # | Action | Status |
|---|---|---|
| D-20 | Production activation (direct booking, a payment provider, a policy, membership) | open |
| D-22 | Staging Beds24 write rehearsal: residence, dates, party, test window (the 19–21 Jan 2027 plan for Schulstraße II is historical and must be reconfirmed) | open |
| D-23 | Who writes to booking guests. **Superseded:** the application itself, through Resend, behind `BOLAGIO_GUEST_MAIL` (`docs/guest-messaging.md`); the Microsoft Graph / n8n proposal is dropped | proposed |
| D-24 | Which Stripe account takes BoLaGio payments. Proposal: an account in BoLaGio GmbH's own name, separate from any other business's (e.g. the gallery's); the existing staging `STRIPE_SECRET_KEY` is used only if it belongs to that account and is test-mode (`stripe-configuration.md` §1, §6). 2026-12-14: the owner created a dedicated sandbox key `bolagio-staging-booking` (PaymentIntents Write, Charges and Refunds Write, else None) to replace it; still to confirm that the sandbox's parent account is BoLaGio GmbH's | open |
| D-25 | Privacy policy: name Stripe before card payments are public. Today `lib/legal/processors.ts` and the Datenschutz page name PayPal only — acceptable on staging (authorised testers), **not** for launch. Draft for owner / legal review, not published: *"Kartenzahlungen (einschließlich Apple Pay und Google Pay) wickelt Stripe Payments Europe, Limited, Dublin, Irland, ab. Die Kartendaten geben Sie direkt in Formulare von Stripe ein; wir erhalten sie nicht. Erst wenn Sie bei einer Direktbuchung die Kartenzahlung wählen, wird Stripe.js von Stripe geladen; Stripe setzt dabei zur Betrugsprävention eigene Cookies. Wir erhalten von Stripe die Bestätigung der Zahlung, den Betrag und eine Transaktionskennung — keine Kartendaten."* Stripe's role (processor vs independent controller, per Stripe's DPA) and the entity (depends on D-24) need confirmation; the cookie sentence in the Datenschutz §cookies paragraph needs the same addition | open |
