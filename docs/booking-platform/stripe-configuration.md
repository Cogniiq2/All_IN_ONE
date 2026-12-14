# Stripe — owner configuration for staging (test mode)

Status: **code complete on the branch, not configured, not deployed.** Nothing below has been done on any
Stripe account or Worker. This page lists exactly what the owner sets, in which order, and how to verify it
without a secret ever appearing in chat, a log or the repository.

Production stays as it is: `DIRECT_BOOKING_ENABLED=false`, no Stripe variables, no live keys.

---

## 0. Preconditions — in this order

1. **Migration #16 applied to the staging database.** The Stripe path records every PaymentIntent in
   `bolagio_payment_attempts`. Without #16 the order route fails and the webhook cannot attribute refunds or
   disputes. #16 is **not approved** yet (`migration-16-readiness.md`); Stripe on staging waits for it.
2. **This branch deployed to `bolagio-staging`** from the owner's Mac (the deploy cannot run from the cloud
   session — Cloudflare's asset upload is refused there). The webhook endpoint in §3 needs the route live.
3. **Decide which Stripe account.** See §1.

## 1. Which Stripe account — a decision, not a setting

The staging Worker already holds a `STRIPE_SECRET_KEY`. Its account and mode are **unknown** to this
session (secret values are not readable, by design). Before configuring anything:

- BoLaGio GmbH should take payments on **a Stripe account in BoLaGio GmbH's name**. An account belonging to
  another business (for example the gallery's) would put guest payments, payouts, invoices, the statement
  descriptor and dispute liability under the wrong legal entity — an accounting and consumer-law problem,
  not a technical one.
- If the existing key belongs to another business's account, **do not use it for BoLaGio**: create or use
  BoLaGio's own account, and remove the old secret from `bolagio-staging` once the new one is in place.
- The gallery's Stripe products are not touched by this integration in any way: BoLaGio creates no
  products and no prices — one PaymentIntent per booking, for the amount Beds24 quoted.

## 2. Variables on `bolagio-staging`

| Name | Kind | Value | Notes |
|---|---|---|---|
| `STRIPE_MODE` | plain var | `test` | Exactly `test`. No default — absent or anything else means Stripe is not offered. |
| `STRIPE_SECRET_KEY` | **secret** | restricted test key, `rk_test_…` | Must start `rk_test_` (or `sk_test_`, which the credential check flags — use a restricted key). A `*_live_*` key on staging is refused by the environment rules. |
| `STRIPE_PUBLISHABLE_KEY` | secret (public by nature) | `pk_test_…` | Same account, same mode. Served to the payment step only, from the server. |
| `STRIPE_WEBHOOK_SECRET` | **secret** | `whsec_…` | The signing secret of the endpoint created in §4. |

`STRIPE_SIMULATOR_URL` must **never** be set outside a local machine; staging refuses it.

Stripe is offered to guests only when all four are present and consistent (`stripeConfig().problem === null`).
Half a configuration is no Stripe at all — PayPal keeps working either way.

## 3. Restricted API key — permissions

Dashboard → Developers → API keys → *Create restricted key* (in **test mode**). Name it
`bolagio-staging-booking`. Set:

| Resource | Permission | Why |
|---|---|---|
| PaymentIntents | **Write** | create (manual capture), retrieve, capture, cancel |
| Refunds | **Write** | refunds — still behind BoLaGio's own refund execution gate |
| Charges | **Read** | `latest_charge` (the capture id) and its refunds, read by reconciliation |
| everything else | None | no customers, no products, no prices, no webhook-endpoint management |

The key never needs webhook-endpoint permissions: the endpoint is created by hand (§4). If a permission name
in the dashboard differs from the table, choose the narrowest one that grants the operation; the credential
check (§6) reports a missing permission as `missing_permission` without revealing anything else.

## 4. Webhook endpoint

Dashboard (test mode) → Developers → Webhooks → *Add endpoint*:

- **URL:** `https://bolagio-staging.popovic-lazar0603.workers.dev/api/webhooks/stripe`
- **Listen to:** events on *your account*
- **API version:** `2026-11-18.endive` (the version the code pins), if the dashboard offers a choice
- **Events (exactly these 12):**
  `payment_intent.amount_capturable_updated`, `payment_intent.succeeded`, `payment_intent.processing`,
  `payment_intent.payment_failed`, `payment_intent.canceled`,
  `refund.created`, `refund.updated`, `refund.failed`,
  `charge.dispute.created`, `charge.dispute.funds_withdrawn`, `charge.dispute.funds_reinstated`,
  `charge.dispute.closed`

Register **one** endpoint for this URL. Then reveal its signing secret and store it as
`STRIPE_WEBHOOK_SECRET` (§5) — never paste it anywhere else.

Events that are not BoLaGio bookings (other payments on the same account) are verified and acknowledged
but not stored.

## 5. Setting the values — owner's Mac

```bash
cd ~/path/to/All_IN_ONE   # the repository, on the deployed branch

# Each command PROMPTS for the value; it is not echoed and not stored in shell history.
npx wrangler secret put STRIPE_SECRET_KEY      --env staging
npx wrangler secret put STRIPE_PUBLISHABLE_KEY --env staging
npx wrangler secret put STRIPE_WEBHOOK_SECRET  --env staging
```

`STRIPE_MODE=test` belongs in `wrangler.jsonc` under `env.staging.vars` (a reviewed commit, not a
dashboard edit), followed by a staging deploy. Do not put any Stripe value in `wrangler.jsonc` other than
`STRIPE_MODE`.

## 6. Verifying without revealing — the credential check

`GET /api/internal/payment-credentials` (deployed with this branch; authenticated by `OPS_CHECK_TOKEN`
or the n8n signature) returns verdict codes only:

- `secretKey.mode`: `test` / `live` / `unrecognised` — read from the documented key prefix, never the value
- `secretKey.kind`: `restricted` / `standard` (standard is flagged: use a restricted key)
- `auth`: `ok` (Stripe answered 404 for a non-existent PaymentIntent — the key authenticates and may read
  PaymentIntents), `invalid_key` (401), `missing_permission` (403)
- presence and mode agreement of the publishable key, the webhook secret and `STRIPE_MODE`

`scripts/check-staging-payment-credentials.sh` deploys and calls it with a one-time token and deletes the
token afterwards; it prints the JSON report, which contains no secret.

This answers "is the existing secret a test-mode credential?" — **from its prefix, without revealing it**.
Until the check has run, that question is open.

## 7. First test-mode run (after §0–§6)

Use Stripe's documented test cards only, an authorised test mailbox, and an owner-approved Beds24 test
window (staging's `BEDS24_MODE=live` writes real holds). Cases, each observed in the admin and the Stripe
dashboard: authorise + capture + finalise; decline; 3-D Secure challenge; abandon after authorise (the
authorisation is cancelled when the hold lapses); switch card → PayPal (the PaymentIntent is cancelled).

## 8. Apple Pay and Google Pay

Both are card wallets and need no extra API permission. Apple Pay additionally requires the domain to be
registered with Stripe (*Payment method domains*). Registering the staging `*.workers.dev` host is
**unverified**; Apple Pay may only be testable on the production domain. Google Pay and cards are not
affected. The wallet buttons are Stripe's own Express Checkout Element (M3.3) — never imitation buttons.

## 9. Not covered here

- Production keys and the production webhook: a separate, owner-approved launch step. Sandbox/test values
  are never copied to production.
- Asynchronous methods (SEPA debit, buy-now-pay-later): not enabled; require separate evaluation.
