# Stripe — owner configuration for staging (test mode)

Status (2026-12-14): **code complete on the branch, not configured, not deployed.**

| Item | State | Source |
|---|---|---|
| Restricted sandbox key `bolagio-staging-booking` | **created** by the owner, stored securely outside the repository | owner, 2026-12-14 |
| Its permissions | PaymentIntents Write · Charges and Refunds Write · everything else None | owner, 2026-12-14 — not yet machine-verified (§6) |
| `STRIPE_SECRET_KEY` on `bolagio-staging` | **still the older secret** (account and mode unknown); not yet replaced | owner |
| `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_MODE` | absent | Worker inspection |
| Webhook endpoint | not created | — |
| Migration #16 | **not approved**, not applied | `migration-16-readiness.md` |

This page lists exactly what the owner sets, in which order, and how to verify it without a secret ever
appearing in chat, a log or the repository. A row above moves to "verified" only when the credential check
(§6) or a test-mode run (§7) has shown it — not because a key was created or a file exists.

Production stays as it is: `DIRECT_BOOKING_ENABLED=false`, no Stripe variables, no live keys.

---

## 0. Preconditions — in this order

1. **Migration #16 applied to the staging database.** The Stripe path records every PaymentIntent in
   `bolagio_payment_attempts`. Without #16 the order route fails and the webhook cannot attribute refunds or
   disputes. #16 is **not approved** yet (`migration-16-readiness.md`); Stripe on staging waits for it.
2. **This branch deployed to `bolagio-staging`** from the owner's Mac (the deploy cannot run from the cloud
   session — Cloudflare's asset upload is refused there). The webhook endpoint in §3 needs the route live.
3. **Decide which Stripe account.** See §1.

Replacing `STRIPE_SECRET_KEY` with the new sandbox key does **not** have to wait for #16. Stripe is offered
to guests only when `STRIPE_MODE` is set (`stripeConfig()` treats an absent `STRIPE_MODE` as "not
configured"), and `STRIPE_MODE` is added only with the deploy that follows #16. Until then the new key is
inert on staging — but the credential check (§6) can already verify it. That is the recommended next step.

## 1. Which Stripe account — a decision, not a setting

The staging Worker already holds a `STRIPE_SECRET_KEY`. Its account and mode are **unknown** to this
session (secret values are not readable, by design). Before configuring anything:

- BoLaGio GmbH should take payments on **a Stripe account in BoLaGio GmbH's name**. An account belonging to
  another business (for example the gallery's) would put guest payments, payouts, invoices, the statement
  descriptor and dispute liability under the wrong legal entity — an accounting and consumer-law problem,
  not a technical one.
- If the existing key belongs to another business's account, **do not use it for BoLaGio**: create or use
  BoLaGio's own account, and remove the old secret from `bolagio-staging` once the new one is in place.
- **Sandboxes.** The key was created in a Stripe *sandbox*. A sandbox is an isolated test environment that
  belongs to one Stripe account: its keys are test-mode keys (`rk_test_…`, `pk_test_…`), it moves no real
  money, and its data is separate from the account's other sandboxes and from live mode. Two consequences:
  1. The sandbox inherits its **parent account** — confirm that parent is BoLaGio GmbH's account (decision
     D-24 stays open until the owner confirms it). A sandbox under another business's account would carry the
     wrong entity into the later live launch.
  2. The **publishable key and the webhook endpoint must come from the same sandbox** as the secret key. A
     `pk_test_` from another sandbox or from the account's plain test mode looks valid by prefix but cannot
     confirm the secret key's PaymentIntents; a webhook endpoint in another sandbox never receives the events.
     The prefix check cannot tell sandboxes apart — the §7 run does.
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

Created by the owner on 2026-12-14 in the sandbox: **`bolagio-staging-booking`**. The current dashboard
combines Charges and Refunds into **one** permission, so the key holds:

| Dashboard permission | Set to | What BoLaGio uses it for |
|---|---|---|
| Payment Intents | **Write** | create (manual capture, card only), retrieve, capture, cancel |
| Charges and Refunds | **Write** | read `latest_charge` (the capture id) and its refunds; create refunds |
| everything else | **None** | no customers, products, prices, payouts, webhook-endpoint management |

**Why Write on Charges and Refunds, when BoLaGio only reads Charges.** Creating a refund needs Write, and
the dashboard no longer offers Refunds Write separately from Charges. The extra capability — writing
Charges through the legacy Charges API — is never called by this code (`lib/payments/stripe/` uses
PaymentIntents, `charges.retrieve` via `expand`, and `refunds.create` only). That is an accepted, bounded
widening because:

- the key is server-only: a Cloudflare secret, never in the browser bundle, a log, n8n or the repository;
- it is a sandbox key and moves no money;
- refunds still pass BoLaGio's own refund execution gate, unchanged — holding the permission does not
  make a refund happen, and a refund is never recorded as completed on the API request alone;
- the production key, when it comes, is created separately under the same rule, and re-reviewed then.

If Stripe later separates the two permissions again, prefer **Charges: Read + Refunds: Write**.

The key never needs webhook-endpoint permissions: the endpoint is created by hand (§4).

**Verifying the scope without revealing the key** — the credential check (§6) probes, read-only:
PaymentIntents, Charges and Refunds must be readable; Customers (a resource the integration never uses)
must be **denied**. Write access cannot be probed without creating something, so it is proven by the
first test-mode run (§7), not by the check.

## 4. Webhook endpoint

In the **same sandbox** as the key: Dashboard → Developers (Workbench) → Webhooks / *Event destinations* →
*Add destination* → **Webhook endpoint**, events from **your account** (not connected accounts):

- **URL:** `https://bolagio-staging.popovic-lazar0603.workers.dev/api/webhooks/stripe`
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

The first command can run now (it replaces the older `STRIPE_SECRET_KEY` with `bolagio-staging-booking`;
see §0 for why that is inert). The publishable key and webhook secret follow once the endpoint exists.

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
- `scope.charges`, `scope.refunds`: `readable` expected (`denied` = the Charges and Refunds permission is
  missing)
- `scope.unrelated`: `denied` expected — a GET on Customers. `readable` on a restricted key means it holds
  more than this page specifies. One sample resource, not a proof that every other permission is None;
  the dashboard remains the record of the full list.
- presence and mode agreement of the publishable key, the webhook secret and `STRIPE_MODE` (these report
  as missing until §4–§5 are done; that is expected while only the secret key has been replaced)

Every probe is a GET of a non-existent id: nothing is created, captured, refunded or changed.

`scripts/check-staging-payment-credentials.sh` deploys and calls it with a one-time token and deletes the
token afterwards; it prints the JSON report, which contains no secret.

This answers "is the existing secret a test-mode credential?" — **from its prefix, without revealing it**.
Until the check has run, that question is open.

## 7. First test-mode run (after §0–§6)

Use Stripe's documented test cards only, an authorised test mailbox, and an owner-approved Beds24 test
window (staging's `BEDS24_MODE=live` writes real holds). Cases, each observed in the admin and the Stripe
dashboard: authorise + capture + finalise; decline; 3-D Secure challenge; abandon after authorise (the
authorisation is cancelled when the hold lapses); switch card → PayPal (the PaymentIntent is cancelled).

The guest-side card step (M3.3) appears only when §2 is complete; until then card stays "on request".
Card data is entered only into Stripe's Elements. Use Stripe's test cards (e.g. 4242 4242 4242 4242;
decline and 3-D Secure cards from Stripe's testing page).

## 8. Apple Pay and Google Pay

Both are card wallets and need no extra API permission. Apple Pay additionally requires the domain to be
registered with Stripe (*Payment method domains*). Registering the staging `*.workers.dev` host is
**unverified**; Apple Pay may only be testable on the production domain. Google Pay and cards are not
affected. The wallet buttons are Stripe's own Express Checkout Element (M3.3) — never imitation buttons.

## 9. Not covered here

- Production keys and the production webhook: a separate, owner-approved launch step. Sandbox/test values
  are never copied to production.
- Asynchronous methods (SEPA debit, buy-now-pay-later): not enabled; require separate evaluation.
