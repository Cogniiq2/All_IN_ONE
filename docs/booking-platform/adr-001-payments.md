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

1. **Manual capture for every Stripe payment.** The guest confirms in the Payment Element (or Apple Pay /
   Google Pay in the Express Checkout Element); Stripe authorises; the intent stops in `requires_capture`. Our
   server then verifies amount, currency, reference metadata, environment and the lease, and captures. If the
   lease is gone, the server **cancels** the intent — the SDK documents that cancelling in `requires_capture`
   releases the authorised amount. Money never moves for nights we no longer hold.
2. **One payable attempt per booking, enforced in PostgreSQL.** A new `bolagio_payment_attempts` table records
   each attempt (provider, provider object id, amount, currency, state). A partial unique index allows at most
   one *open* attempt per booking. Switching method closes the previous attempt first (Stripe: cancel the
   intent; PayPal: the order is simply never captured, and the server refuses to capture a superseded order).
   Because both providers are server-captured, the worst case of a switch is two authorisations, of which the
   database lets exactly one be captured.
3. **Payment methods: cards only** (Visa, Mastercard, eligible debit cards, American Express if enabled in the
   account), with Apple Pay and Google Pay as card wallets. The intent is created with
   `payment_method_types: ['card']` rather than automatic payment methods, so SEPA debit, buy-now-pay-later and
   other delayed-settlement methods cannot appear by accident. Link is off until decided (D-17).
4. **Webhook ingress `/api/webhooks/stripe`** on the Worker, verified with the SDK's
   `webhooks.constructEventAsync(rawBody, signature, secret, …, Stripe.createSubtleCryptoProvider())` over the
   raw body, stored in the existing `bolagio_payment_events` inbox (`provider` extended to `stripe`), processed
   by the existing drain. Events used: `payment_intent.amount_capturable_updated`, `.succeeded`,
   `.payment_failed`, `.canceled`, `charge.refunded`, `charge.refund.updated`, `charge.dispute.*`.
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

## Rejected

- *Automatic capture with a refund on lease expiry*: moves money for nights we do not hold and turns every
  slow payment into a refund with fees.
- *Stripe as the only provider*: PayPal is already built and is a material share of European guests' preference.
- *PayPal card fields as the card path*: duplicates the card offer and keeps Apple Pay / Google Pay out of reach.
