# ADR-001 — Card, Apple Pay and Google Pay through Stripe; PayPal kept; one capture authority

Status: **accepted for implementation on staging** (14 December 2026). Production activation remains an owner
decision (`decisions.md`, D-20).

## Context

The booking core already owns everything that decides *whether* money may be taken: the authoritative quote,
the inventory lease (15 minutes plus a 120-second grace), the accepted terms, the guest details, the payment
state machine and the recovery of uncertain outcomes. Its PayPal integration works on one rule: **the
browser approves, only the server captures**, and the server captures only after re-checking the lease
(`lib/booking/payments.ts`). That rule is what makes a late payment after the nights were released impossible
rather than merely unlikely.

Stripe must be added without weakening that rule, and a guest switching between Stripe and PayPal must never
end with two payments.

## Options compared

| | A. PaymentIntents + Payment Element + Express Checkout Element | B. Checkout Sessions with a custom UI (Elements on the Checkout Sessions API) |
|---|---|---|
| Who owns the amount | Our server creates the intent from the persisted quote | Our server creates the session from the persisted quote |
| Lifecycle objects | One: the PaymentIntent | Two: the Session (with its own expiry) wrapping a PaymentIntent |
| Manual capture | `capture_method: 'manual'` on the intent | via `payment_intent_data.capture_method`; the intent can be cancelled directly only in `requires_capture` (SDK doc, `PaymentIntents.cancel`), otherwise the session must be expired |
| Fit with the existing adapter (`createOrder / getOrder / captureOrder / refund / verifyWebhook`) | 1:1 — create = create intent, get = retrieve, capture = capture, refund = refund | Adds session expiry next to our lease; two clocks to keep consistent |
| What it adds that we would use | — | Hosted tax/discount/line-item logic we explicitly do not want (Beds24 + our policy own the price) |

**Decision: A.** Checkout Sessions would add a second expiring object on top of a lease that already does that
job, and its main advantages (line items, discounts, tax) are features the booking core must not delegate.
PaymentIntents map one-to-one onto the existing provider interface.

## Decision

1. **Manual capture for every Stripe payment, in this order and no other:**

   | # | Step | Who | Enforced by |
   |---|---|---|---|
   | 1 | Authoritative quote | server, from Beds24 | `lib/booking/service.ts` |
   | 2 | Verified Beds24 inventory hold | server | hold saga + read-back |
   | 3 | **Authorisation** (not a charge) | guest, in Stripe's UI | `capture_method: 'manual'` — Stripe.js can confirm, it cannot capture |
   | 4 | Revalidation of payment **and** inventory | server | `revalidateBeforeCapture` (`lib/booking/payments.ts`): the PaymentIntent is read from Stripe and must be `requires_capture` for exactly the attempt's amount and currency; the Beds24 hold is re-read and must still cover these nights in this room |
   | 5 | Controlled capture | server, once | `capturePaymentOrder`, idempotency key per PaymentIntent, ledgered by `trackedCall` |
   | 6 | Verified Beds24 finalisation | server | `finalizeBooking` re-reads the hold before confirming, then reads the confirmation back |
   | 7 | Guest confirmation | server → guest | shown only when the booking is `confirmed` |

   An earlier status report described Stripe as "charged after the booking is confirmed". That wording was
   wrong; the table above is the design and the code. Money is captured at step 5, **before** the Beds24
   reservation is finalised at step 6 — and step 6 failing never releases the paid nights and never refunds
   automatically (`paid_unfinalized` / `finalization_failed` → reconciliation, then a person).

   If step 4 finds the hold gone or moved, nothing is captured: the PaymentIntent is **cancelled** (which
   releases the authorisation) and the booking is escalated (`BEDS24_HOLD_LOST_BEFORE_CAPTURE`). If either
   authority cannot be read, nothing is captured and nothing is written — the guest may retry while the
   authorisation stands. If the capture's outcome is lost, the payment state becomes `unknown`, a second press
   is refused, and reconciliation reads the PaymentIntent before anything else happens.
2. **One payable attempt per booking, enforced in PostgreSQL.** A new `bolagio_payment_attempts` table records
   each attempt (provider, provider object id, amount, currency, state). A partial unique index allows at most
   one *open* attempt per booking. Switching method closes the previous attempt first (Stripe: cancel the
   intent; PayPal: the order is simply never captured, and the server refuses to capture a superseded order).
   Because both providers are server-captured, the worst case of a switch is two authorisations, of which the
   database lets exactly one be captured.
3. **Payment methods: cards only** (Visa, Mastercard, eligible debit cards, American Express if enabled in the
   account), with Apple Pay and Google Pay as card wallets. The intent is created with
   `allowed_payment_method_types: ['card']` (the pinned API version `2026-11-18.endive` uses this name for
   what older versions called `payment_method_types`) rather than automatic payment methods, so SEPA debit, buy-now-pay-later and
   other delayed-settlement methods cannot appear by accident. Link is off until decided (D-17).
4. **Webhook ingress `/api/webhooks/stripe`** on the Worker, verified with the SDK's
   `webhooks.constructEventAsync(rawBody, signature, secret, …, Stripe.createSubtleCryptoProvider())` over the
   raw body, stored in the existing `bolagio_payment_events` inbox (`provider` extended to `stripe`), processed
   by the existing drain. Events used: `payment_intent.amount_capturable_updated`, `.succeeded`,
   `.processing`, `.payment_failed`, `.canceled`, `refund.created`, `refund.updated`, `refund.failed`,
   `charge.dispute.created`, `.funds_withdrawn`, `.funds_reinstated`, `.closed`. (Corrected from
   `charge.refunded` / `charge.refund.updated`: the refund object's own events carry the refund id and
   status the finance view reads; a refund counts only when `succeeded`.) Events that are not BoLaGio's —
   a PaymentIntent without our reference and environment in its metadata, a refund or dispute on a
   PaymentIntent that is not one of our attempts — are verified, acknowledged and **not stored**.
5. **Library.** `stripe` (server, its `worker` export, `Stripe.createFetchHttpClient()`); `@stripe/stripe-js`
   loaded only on the payment step. Neither is loaded on any other page.
6. **PayPal stays**, completed and validated against the real sandbox. The guest sees two choices: *Card,
   Apple Pay, Google Pay* (Stripe) and *PayPal*. The PayPal button's own card option is hidden so cards are
   offered once.
7. **Metadata on the intent**: booking reference, environment, attempt id, quote hash. No name, email or
   address.

## Consequences

- Prerequisite refactor (Milestone 3): payment attempts table; extend `bolagio_external_provider` with
  `stripe`; remove the PayPal hard-wiring listed in the audit (§3 of `audit-2026-12-14.md`) from the webhook
  drain, `processPaymentEvent`, operation keys and finance ingestion.
- The lease must cover authorisation **and** capture. 3-D Secure can take minutes; the payment step shows the
  remaining hold time calmly and the server refuses to start a new authorisation when less than ~3 minutes
  remain.
- Apple Pay requires the domain to be registered with Stripe (payment method domains). Registration of the
  staging `*.workers.dev` host is **unverified**; Apple Pay may therefore be testable on the production domain
  only. Google Pay and cards are unaffected.
- **Not verified from official documentation in this session** (the Stripe documentation host was unreachable):
  the authorisation validity window for online card payments. The design does not depend on it — capture
  happens within minutes, never days.

## Implementation — M3.1 provider-neutral core (done on the branch)

What exists now, and what each rule is enforced by:

| Rule | Where |
|---|---|
| One open attempt per booking | `bolagio_payment_attempts_one_open` (partial unique index) and `bolagio_open_payment_attempt`, which copies amount and currency from the locked intent row (migration `20261215120000`) |
| Attempt facts are immutable; never deleted; a closed attempt never re-opens (except to record money that arrived) | `bolagio_payment_attempt_guard` trigger |
| A capture closes its own attempt, in the capture's transaction | `bolagio_booking_intents_attempt_capture` trigger; `bolagio_record_payment_capture` itself is **unchanged** |
| Switching method retires the open attempt first: read at the provider, cancelled where the provider can cancel (Stripe), refused while a capture is unknown, pending or already landed | `retireAttempt` in `lib/booking/payments.ts` |
| Only the open attempt's order is captured | `capturePaymentOrder` checks the attempt state before calling the provider |
| An event about a retired order never moves the booking; money on it still reaches the capture validation (→ manual review); an authorisation on it is withdrawn | `processPaymentEvent` |
| An authorisation that arrives after the hold is withdrawn, not applied | `processPaymentEvent`, `approved` branch |
| An approval that lapses is released at the provider before the hold is given back; the open attempt closes when the lease expires | `resolveStaleHold` in `lib/booking/reconciliation.ts` and `expireStaleHolds` in `lib/booking/service.ts`, both via `closeAttemptForReleasedHold` (`lib/booking/payment-attempts.ts`) |
| The provider is chosen by the guest but validated against a server-side list; unknown names are refused, never mapped | `isEnabledPaymentProvider` (`lib/payments/index.ts`), `/api/booking/payment/order` |
| Stored events are re-read by the adapter of the provider that delivered them (row column, not payload) | `drainPaymentInbox` |
| Operation keys: `<provider>:create_order:<attempt id>`, `<provider>:capture|cancel:<order id>`, `<provider>:refund:<capture id>`; PayPal capture/refund keys unchanged | `lib/ops/external-operations.ts` |
| Finance: payment source by provider (`paypal` / `stripe` / `other`); Stripe refunds count only once `succeeded`; `charge.dispute.funds_withdrawn` is a reversal | `lib/finance/ingestion-rules.ts`, `bolagio_finance_refund_events` |

## Implementation — M3.2 Stripe adapter and ingress (done on the branch)

| Rule | Where |
|---|---|
| Official SDK (`stripe@23.2.0`, pinned exactly), its Worker build (`workerd` condition), fetch HTTP client, no SDK retries (the operation ledger owns retries), pinned API version | `lib/payments/stripe/client.ts`; `next.config.js` keeps `stripe` external so the Cloudflare bundle resolves the Worker build |
| Answered vs unanswered: 4xx → `PaymentProviderError`; timeout, connection loss, 5xx → uncertain (`outcome_unknown`) | `stripeCall` / `translate` |
| Manual capture, card only, metadata = reference, attempt id, quote hash, environment; idempotency key per attempt / order | `lib/payments/stripe/provider.ts` |
| Server-side revalidation of payment and Beds24 hold before every capture (PayPal and Stripe alike) | `revalidateBeforeCapture` |
| Signature verified by `constructEventAsync` over the raw body, 300 s tolerance; `livemode` must match `STRIPE_MODE` | `stripeAdapter.verifyWebhook` |
| Only BoLaGio events are stored; payloads are an allow-list (no names, emails, addresses, card details, client secrets) | `app/api/webhooks/stripe/route.ts`, `sanitizeStripeEvent` |
| Stripe is offered only when its whole configuration is present and consistent; never live outside production; the simulator only on `APP_ENV=local` | `stripeConfig`, `enabledPaymentProviders`, `lib/config/environment.ts` |
| A replacement order after an authorisation keeps the booking in `awaiting_payment` (no new edge) | `createPaymentOrder` |

Verified: unit tests (`tests/stripe-adapter.test.ts`, `tests/payment-guards.test.ts`) and integration tests
with the real SDK against `tests/simulators/stripe-sim.mjs` (`tests/integration/stripe-cases.test.ts`).
**Not verified:** Stripe's real API, 3-D Secure, real declines, Apple Pay / Google Pay, dashboard webhook
delivery — none of these has been exercised. Owner configuration: `stripe-configuration.md`.

Migration #16 is not applied on any environment and must be before this code reaches staging
(`migration-16-readiness.md`).

## Implementation — M3.3 (guest payment step)

| Rule | Where |
|---|---|
| The methods offered are the server's list: `/api/booking/payment/config` returns `providers` and the Stripe publishable key only when the whole Stripe configuration is valid; card stays "on request" otherwise | `app/api/booking/payment/config/route.ts`, `offeredMethods` in `booking-modal.tsx` |
| § 312j BGB: the accepted means are named at the start of the dialog from the same list ("PayPal oder Karte") | `paymentMeans` |
| Stripe.js is loaded only when the guest pays by card, from js.stripe.com, through `@stripe/stripe-js@10.5.0/pure` (pinned; a lazy chunk, in no page bundle) | `components/booking/stripe-payment.tsx` |
| Stripe's own Payment Element (card) and Express Checkout Element (Apple Pay / Google Pay only where the device and domain support them; Link, PayPal, Klarna, Amazon Pay off) — no imitation buttons, no card data on BoLaGio's pages | same |
| Confirm with `redirect: 'if_required'`; then OUR server captures after `revalidateBeforeCapture`. A decline shows Stripe's message and retries the SAME PaymentIntent | same |
| A redirect return (rare for cards) asks the server to capture once, then reads the status; `redirect_status` is never evidence | `app/(site)/booking/return/return-client.tsx` |
| No NEW authorisation with less than 3 minutes of hold left; reusing the guest's open order is not limited; checked before any open order is retired | `MIN_AUTHORISATION_WINDOW_MS` in `lib/booking/payments.ts` |
| The hold's end is shown as a clock time while paying; the method is fixed during payment and changed only through "Andere Zahlungsart wählen", which is hidden while a confirmation or capture is in flight | `PayingNote`, `onBusy` |

Verified: unit tests (config route, 3-minute rule) and Playwright G20–G23 against the Stripe simulator
with a Stripe.js stand-in (authorise → capture → confirmed; decline → retry on the same PaymentIntent;
card → PayPal cancels the PaymentIntent; Stripe.js unavailable → nothing charged, hold intact).
**Not verified:** the real Stripe.js, real Elements rendering, 3-D Secure, wallets.

**Legal, open (D-25):** the privacy policy names PayPal but not Stripe. It must name Stripe before card
payments are offered to the public; the draft is in `decisions.md` D-25.

## Rejected

- *Automatic capture with a refund on lease expiry*: moves money for nights we do not hold and turns every
  slow payment into a refund with fees.
- *Stripe as the only provider*: PayPal is already built and is a material share of European guests' preference.
- *PayPal card fields as the card path*: duplicates the card offer and keeps Apple Pay / Google Pay out of reach.
