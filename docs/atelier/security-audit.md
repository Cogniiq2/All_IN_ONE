# Atelier — security audit

Scope: the drink-paint code (`Cogniiq2/drink-paint`, branch `claude/bolagio-atelier-platform-fxtd23`,
head `f51581d`) was **read, never run**. This audit covers its source only. No drink-paint database,
Stripe account or deployment was inspected. For every finding, this document also gives how the Atelier
in this repository closes it and which test proves the fix.

> **Owner action, independent of this repository.** F-01…F-03 can be exploited by anyone who holds the
> project's public anon key, and that key ships to every browser. If drink-paint is deployed anywhere
> with a real Supabase project, take that deployment offline or revoke EXECUTE on the four functions
> now. This audit could not see whether such a deployment exists.

Severity: **Critical**: free tickets or someone else's money · **High**: integrity or availability of
sales · **Medium**: needs a second fault, or harms operations · **Low**: hygiene.

## Summary

| # | Finding (drink-paint) | Severity | Closed by | Proof |
|---|---|---|---|---|
| F-01 | `create_order_with_hold` is `SECURITY DEFINER`, callable by PUBLIC, and the caller sets price, currency and hold length | Critical | Invoker function, service role only; price, currency, VAT and hold are read inside SQL | core.sql A1, A2, B · verify.sql · e2e "the browser cannot set the price…" |
| F-02 | `confirm_order_paid` is `SECURITY DEFINER` and callable by PUBLIC, so tickets can be issued without payment | Critical | Service role only; issuance requires the bound session plus the verified Stripe facts | core.sql A1, C · verify.sql |
| F-03 | `cancel_pending_order(p_reason order_status)` accepts any status, including `paid` | High | Service role only; can only move `pending` to `expired` or `cancelled`; acts on the bound session id, not on an order uuid | core.sql A1, C |
| F-04 | `expire_stale_holds` is `SECURITY DEFINER`, callable by PUBLIC, with `search_path = public` | Low | Invoker, `search_path = ''`, service role only | verify.sql |
| F-05 | Tables in `public`, protected by RLS alone; `public_events` is a definer view (`select e.*`) granted to anon | High | Separate project and schema; no grants to anon/authenticated at schema, table or function level; RLS as a third layer | core.sql A1, A2 · verify.sql · config.test "refuses the accommodation database…" |
| F-06 | The webhook issues tickets on `payment_status = paid` alone; it does not check amount, currency, session, mode or business area | High | Six facts checked in TypeScript, then re-checked in SQL; any mismatch goes to review, not issuance | core.sql C · stripe-and-webhook.test "issues on a paid Atelier session…", "ignores accommodation events…" |
| F-07 | Event id recorded *before* processing; a crash in between loses the event for good | High | `processing → processed \| failed`; failed or stale (>5 min) rows are reclaimed on redelivery; issuance is idempotent per order | e2e journey (failed event reprocessed via redelivery) |
| F-08 | Refunds: `markRefundedAction` marks an order refunded with no Stripe call; `charge.refunded` is the only link to Stripe | High | Refund row first, then Stripe with an idempotency key; tickets voided only on Stripe's `succeeded`; no "mark refunded" action exists | core.sql F · admin.sql H3b · e2e admin "…draft to refund" |
| F-09 | Check-in is a toggle with no audit; a ticket can be un-admitted and admitted again | Medium | Atomic `check_in()`; a second scan reports when it was admitted; every attempt is audited with the operator | core.sql E · e2e admin |
| F-10 | Ticket codes: about 60 bits in the app, 64-bit hex in SQL, two different generators | Medium | One generator in SQL: 100 bits from `gen_random_uuid()` random bytes, no modulo bias (256 % 32 = 0) | core.sql (code format) |
| F-11 | Admin: one shared password, no MFA, no rate limit, no per-person audit | High | Reuses BoLaGio Control: personal accounts, roles, `atelier.*` capabilities, audit. **Control has no MFA yet**, a launch blocker (operations.md) | e2e admin "a viewer…cannot…", "without a session…" |
| F-12 | A `MemoryStore` is used silently when the Supabase env is missing, so sales "work" and data is lost | High | No memory store; no database means no editions and no sales | config.test "refuses sales without a database…" |
| F-13 | Order prefix `BLG-` collides with the accommodation booking references | Low | `ATL-` prefix, enforced by a check constraint | core.sql B |
| F-14 | Payment methods are chosen in the Stripe dashboard, so delayed methods can switch on without a code change | Medium | `allowed_payment_method_types: ['card']` per session (wallets ride on card); delayed settlement needs separate evaluation | stripe-and-webhook.test "charges the order price in EUR, gross, card only" |
| F-15 | QR codes embedded as `data:` URLs, which major mail clients block | Low (ops) | QR as inline CID attachments | email.test "cid QR codes (no data: URLs)" · e2e journey |
| F-16 | `events.vat_rate` defaults to `19.00`, so a VAT rate is assumed | Medium (tax) | No VAT default; publishing requires an explicitly set rate; verify fails if a migration sets one | admin.sql H1 · verify.sql · domain.test "missing VAT" |

Found while building and testing this repository (not drink-paint):

| # | Finding | Severity | Fix | Proof |
|---|---|---|---|---|
| N-01 | PostgREST: on an `UPDATE`, an `or=(…)` filter on the column being set matched no rows. The outbox claim and the reclaim of failed Stripe events silently did nothing, so no email would have been sent and a failed webhook could never have been reprocessed | High | Compare-and-set with `.eq()` on the observed values (`lib/atelier/email/outbox.ts`, `lib/atelier/repository.ts` `claimStripeEvent`) | e2e journey: email delivered; failed event reprocessed on redelivery |
| N-02 | Supabase default privileges grant EXECUTE on new functions to anon and authenticated; revoking from PUBLIC alone left the five admin functions callable | Critical (before fix) | `revoke … from public, anon, authenticated` in `20261216130000_atelier_admin.sql` | admin.sql H6 · verify.sql (this is the check that caught it) |
| N-03 | The browser followed whatever URL the checkout route returned | Medium | `isStripeCheckoutUrl`: https, host `checkout.stripe.com`, no userinfo; the simulator origin only under `APP_ENV=local`. On an invalid URL the pending order is cancelled | stripe-and-webhook.test "Checkout redirect target" |
| N-04 | Outside production, a switched-on email transport would send to any address typed at checkout, so staging could email a real person | Medium | Outside production, `resend` needs `ATELIER_EMAIL_ALLOWED_RECIPIENTS`, or it stays disabled and sales close; other recipients are suppressed without calling the provider; the list is refused in production | config.test "never lets staging email anyone outside the allowlist" · email.test "staging recipient allowlist" |

## Detail

### F-01 — caller-controlled order creation (Critical)

`supabase/migrations/0001_init.sql:230`. `create_order_with_hold(…, p_unit_price_cents, p_currency, …,
p_hold_minutes)` is `SECURITY DEFINER`. Postgres grants EXECUTE on new functions to PUBLIC, and Supabase's
default privileges also grant it to `anon` and `authenticated`. Nothing revokes it. Anyone with the public
anon key can call `POST /rest/v1/rpc/create_order_with_hold`:

- with `p_unit_price_cents = 1`, then pay one cent through the normal flow;
- with `p_hold_minutes = 5000000` and `p_quantity = capacity`, to block every seat for years;
- with any currency.

**Here:** `supabase/atelier/migrations/20261216120000_atelier_core.sql:318`. The signature has no price,
currency, VAT or hold parameter. The function reads the edition row under `FOR UPDATE` and takes the hold
length from `atelier.hold_minutes()` (35 min). It is `SECURITY INVOKER` with `search_path = ''`, and EXECUTE
is granted to `service_role` only. The browser never talks to the database: `/api/atelier/checkout`
validates the input and calls it with the service key on the server.

### F-02 — tickets without payment (Critical)

`0001_init.sql:279`. `confirm_order_paid(p_order_id, p_payment_intent_id)` is callable by PUBLIC. F-01
hands the caller the new order id, so the sequence create → confirm issues real tickets for no money.

**Here:** issuance (`atelier.confirm_order_paid`, core migration line 403) takes the Stripe session id,
PaymentIntent id, amount, currency and livemode from the verified webhook event. It refuses unless:

- the session is the one bound to the order (`attach_checkout_session` binds it once);
- the amount equals the order total and the currency is EUR;
- the mode matches the order.

A mismatch sets `requires_review`; it never issues. It is service role only.

### F-03 — status injection through the cancel function (High)

`0001_init.sql:323`. `p_reason order_status` accepts every enum value, so `pending → paid` is possible with
no tickets and no payment. It also cancels any pending order whose uuid is known.

**Here:** `atelier.cancel_pending_order(p_session_id, p_reason)` acts only on the order bound to that Stripe
session, can only move a `pending` order to `expired` or `cancelled` whatever the reason says, and is
service role only.

### F-05 — RLS as the only wall (High)

drink-paint keeps orders, tickets, vouchers and webhook records in `public`. In Supabase, that schema is
granted to `anon` and `authenticated` at table level, so a single mistaken policy, or a table created without
RLS, exposes customer data. `public_events` is a definer view with `select e.*`: any internal column later
added to `events` becomes public.

**Here:** there are four independent layers, and each is tested on its own:

1. A separate Supabase project. `lib/atelier/config.ts` refuses sales when the Atelier URL, service key or
   Stripe credentials equal the accommodation ones on staging or production.
2. Schema `atelier`: no USAGE for PUBLIC, anon or authenticated, and default privileges revoked.
3. No table, sequence or function privilege for anon or authenticated. A2 grants schema USAGE *by mistake*
   and shows every object stays closed.
4. RLS enabled on every table, with no policies.

Public pages read through `atelier.public_editions()` on the server, which projects named columns only.

### F-06 — payment verification (High)

drink-paint's webhook fulfils on `metadata.orderId ?? client_reference_id` plus `payment_status = paid`.
The amount paid, the currency, whether this is the session created for the order, live versus test mode, and
whether the event belongs to ticketing at all are all unchecked. The Stripe account may be shared with the
gallery.

**Here:** `lib/atelier/webhook.ts` acts only on events whose session and PaymentIntent carry
`bolagio_area=atelier`. Everything else is acknowledged and ignored, in both directions:

- The accommodation webhook drops Atelier events (integration test `stripe-cases`).
- The Atelier webhook ignores accommodation events (`stripe-and-webhook.test`).

The six facts are then re-checked inside SQL. An *unbound* paid Atelier session is escalated as money
received, not ignored.

### F-07 — event lost between record and process (High)

drink-paint inserts the event id, then processes it, and deletes the row on a caught error. If the Worker is
killed between the two steps (timeout, deploy, crash), the row stays and every retry from Stripe is
answered "duplicate". The tickets are never issued, although the payment was taken.

**Here:** see N-01 for the defect found in the first version of this fix.

### F-08 — refunds (High)

drink-paint's admin has `markRefundedAction(orderId)`: it marks the order refunded with no Stripe call.
Money and records can therefore disagree in either direction.

**Here:** there is no way to mark an order refunded by hand. The order is refunded only when Stripe confirms
it, through the following steps:

1. `request_refund` writes a refund row and blocks entry at the door immediately.
2. `sendRefund` calls Stripe with the idempotency key `atelier-refund-<row id>` and binds the Stripe refund
   id (`attach_refund`).
3. Only Stripe's `succeeded`, via webhook (`record_refund`), voids the tickets and refunds the order.

A Stripe 4xx is shown as refused. Any other failure is shown as **uncertain**, and the retry is safe because
of the idempotency key. A request Stripe never received can be withdrawn (`withdraw_refund_request`); a bound
one cannot. Refunds stay off unless `ATELIER_REFUNDS_ENABLED=true`, and require the `atelier.refund`
capability (admins only). Cancelling an edition never refunds automatically.

### F-11 — admin (High)

A shared password, compared in the app, with no MFA, no lockout and no record of who did what. The spec forbids
a duplicate administration system, so the Atelier lives in BoLaGio Control at `/admin/atelier`:

- Personal operator accounts, sessions and the existing auth hardening are reused.
- New capabilities: viewer gets `atelier.view`; operator adds edit, check-in and export; admin adds publish
  and refund.
- Preview demo mode gets none of them.
- Every write is audited in `atelier.audit_log`, which is append-only even for the service role (core.sql G).
- CSV export requires `atelier.export`, guards against formula injection (`csvCell`, tested) and is itself
  audited.

**Open:** Control has no MFA. This applies to the whole of Control, not only the Atelier, and is a blocker
for live sales.

## What these tests do and do not prove

- **They prove** the behaviour of the code and the migrations against real Postgres 16 with real PostgREST,
  the Stripe API shape (simulator) and the Resend API shape (simulator).
- **They do not prove** the configuration of a real Atelier Supabase project, Stripe account or Resend
  domain, none of which exists yet. After provisioning, `supabase/atelier/ops/verify.sql` must be run
  against the real project, and the anonymous-access probe in operations.md must be repeated with the
  real anon key, before any sale.
