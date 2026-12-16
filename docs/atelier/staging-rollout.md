# Atelier — staging rollout

The sequence for bringing the Atelier up on **staging only**. Production stays on `3287322`. Each step names
who does it and needs its own approval before it starts. Companion to [operations.md](operations.md).

| # | Step | Who | Changes | Cost |
|---|---|---|---|---|
| S1 | Atelier Supabase project (EU) | Claude via the Supabase connector, after approval of the organisation and plan | creates a project | see S1 |
| S2 | Apply `20261216120000` then `20261216130000`, run `verify.sql`, anonymous checks | Claude, after approval | DDL in the new project only | — |
| S3 | Stripe test mode: account, restricted key, webhook endpoint | Owner (dashboard) | Stripe test-mode objects | none (Stripe charges per live transaction only) |
| S4 | Staging configuration: vars in `wrangler.jsonc` (reviewed commit), secrets with `wrangler secret put --env staging` | Claude (vars), owner (secrets) | `bolagio-staging` only | — |
| S5 | Deploy `bolagio-staging` | Owner from the Mac: `npm ci && npm run cf:build && npx wrangler deploy --env staging` | staging Worker | — |
| S6 | Smoke check: `./scripts/atelier-staging-check.sh https://bolagio-staging.popovic-lazar0603.workers.dev` | Claude | read-only | — |
| S7 | Test window: open sales on staging in Stripe **test mode**, test purchase, door, refund, duplicate webhook | Owner (browser, test card) + Claude (database checks), after approval | staging data only | — |
| S8 | Close the window: `ATELIER_SALES_ENABLED=false`, redeploy | Owner | staging Worker | — |

The shared "ALL IN ONE" project (`lqgtmoulqzmrhglabrms`) is not touched by any step. Migration #16 is not part
of this rollout.

## S0 — staging preview (in place now, no database, no cost)

Owner decision, 16 Dec 2026: no paid Supabase plan yet; review the complete Atelier first. Staging therefore runs
the **preview mode** (`ATELIER_PREVIEW=true` in `wrangler.jsonc` → `env.staging.vars`):

- Labelled demonstration evenings, formats and Control rows from `lib/atelier/preview.ts`: titles say
  "Vorschau", descriptions say the evening does not take place, no person is named, no "few left" or sold out,
  prices are the seeded format defaults, no VAT rate, guests are `Demo …@example.invalid`, dates move with today.
- A banner on every Atelier page; badges on the next-evening card and the booking box.
- The homepage shows Chapter III: `middleware.ts` rewrites `/` to `/staging-preview-home` (runtime-rendered,
  `noindex`). Production keeps the static `/`, and `/staging-preview-home` is a 404 there.
- Checkout is a walkthrough: the form renders, the button goes to `/atelier/checkout/success?preview=paid`
  without any request. Waitlist and enquiry forms render with sending switched off. The confirmation page shows
  all four states (`?preview=paid|pending|review|unknown`).
- Nothing can be written: there is no Atelier database. `/api/atelier/waitlist` and `/enquiry` answer 503,
  `/checkout` answers 403/503, every Control command is refused, the CSV export is 404, email and refunds are
  forced off.
- **Fail-closed rules** (`lib/atelier/config.ts`, `tests/atelier/preview.test.ts`): the preview is refused in
  production (and under any unknown `APP_ENV`, which counts as production), refused when `ATELIER_SUPABASE_*` is
  set, and refuses `ATELIER_SALES_ENABLED=true`. Production without Atelier database credentials shows the honest
  empty state and sells nothing.

Check it: `ATELIER_EXPECT_PREVIEW=1 ./scripts/atelier-staging-check.sh https://bolagio-staging.popovic-lazar0603.workers.dev`.

**Leaving the preview (when the Atelier project exists):** apply S2, set `ATELIER_SUPABASE_URL` (var) and
`ATELIER_SUPABASE_SERVICE_ROLE_KEY` (secret). The preview switches itself off the moment both are set; then remove
`ATELIER_PREVIEW` from `wrangler.jsonc` in the same commit, redeploy, and run the check without
`ATELIER_EXPECT_PREVIEW`. No frontend change is needed: the pages read the same `PublicEdition` shapes from the
database.

## S1 — the project

Facts (Supabase billing docs, 16 Dec 2026):

- Free plan: two active free projects per user; "Cogniiq2's Org" already has two (ALL IN ONE, SV Heinersreuth
  Mitglieder), so a third free project cannot be created there.
- Paid plans are per organisation: Pro is $25/month including $10 compute credits, which cover one project
  on the default (Micro) compute. Each further project is about $10/month.

| Option | Monthly | Consequence |
|---|---|---|
| **A (recommended): new organisation "BoLaGio", Pro** | **$25** (the Atelier project is covered by the credits); a later production Atelier project adds about $10 | BoLaGio's costs are invoiced separately from Cogniiq; daily backups; no pausing. Only you can create the organisation and add the payment method |
| B: upgrade "Cogniiq2's Org" to Pro | about $45 ($25 + 3 × $10 − $10) | Changes billing for SV Heinersreuth and ALL IN ONE too; mixes BoLaGio and Cogniiq costs |
| C: free organisation owned by a BoLaGio account with unused free quota | $0 | Free projects pause after a week of inactivity and have no backups: acceptable for staging review only, not for sales |

Region: `eu-central-1` (Frankfurt), as ALL IN ONE. Project name: `bolagio-atelier-staging`.

## S2 — migrations and checks (run by Claude)

1. Apply `supabase/atelier/migrations/20261216120000_atelier_core.sql`, then `…130000_atelier_admin.sql`.
2. Run `supabase/atelier/ops/verify.sql` → `atelier verify: ok`.
3. As the `anon` and `authenticated` roles (`set local role` in a rolled-back transaction): reading orders,
   tickets, refunds, waitlist, enquiries, outbox, audit log and calling every function must fail with
   `permission denied`.
4. Settings → Data API → exposed schemas: add `atelier` (owner, dashboard). Then the HTTP probe in
   operations.md §1.5 from the Mac (this session's network cannot reach `*.supabase.co`).

Rollback: `ops/rollback_20261216130000.sql`, then `ops/rollback_20261216120000.sql`; or delete the project
(it holds no other data).

## S3 — Stripe, test mode only (owner)

Recommendation A-1: a separate Stripe account "BoLaGio Atelier" in your Stripe organisation (no monthly fee).
The gallery's products and the accommodation keys and endpoints are not touched.

1. **Test mode** → Developers → API keys → *Create restricted key* `bolagio-atelier-staging`:
   Checkout Sessions **Write**, Refunds **Write**, everything else **None**.
2. **Test mode** → Webhooks → *Add destination*:
   - URL `https://bolagio-staging.popovic-lazar0603.workers.dev/api/atelier/webhooks/stripe`
   - API version `2026-11-18.endive`
   - events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
     `checkout.session.async_payment_failed`, `checkout.session.expired`, `refund.created`,
     `refund.updated`, `refund.failed`
3. Keep both values only in your password manager until S4. Do not paste them into chat.

## S4 — staging configuration

Vars (a reviewed commit to `wrangler.jsonc` → `env.staging.vars`; Claude prepares it once S1 gives the URL):

```
ATELIER_SUPABASE_URL      = https://<atelier-staging-ref>.supabase.co
ATELIER_STRIPE_MODE       = test
ATELIER_SALES_ENABLED     = false
ATELIER_REFUNDS_ENABLED   = false
ATELIER_EMAIL_TRANSPORT   = disabled
```

Secrets (owner, on the Mac, each prompts for the value):

```bash
npx wrangler secret put ATELIER_SUPABASE_SERVICE_ROLE_KEY --env staging   # Atelier project → Settings → API (service_role / secret key)
npx wrangler secret put ATELIER_STRIPE_SECRET_KEY        --env staging   # rk_test_… from S3.1
npx wrangler secret put ATELIER_STRIPE_WEBHOOK_SECRET    --env staging   # whsec_… from S3.2
npx wrangler secret put ATELIER_CRON_SECRET              --env staging   # openssl rand -hex 32
```

What this staging deployment cannot do:

- **Charge money:** test-mode key only; `live` is refused outside production.
- **Email anyone:** transport `disabled`. If email is ever enabled on staging, `ATELIER_EMAIL_ALLOWED_RECIPIENTS`
  is required, and anything else is suppressed.
- **Sell:** sales are off. Even when switched on, checkout refuses without published terms
  (`sales.terms_url`).
- **Touch accommodation data:** a separate project, key and endpoint. Configuration refuses equal URLs or keys.

## S7 — test window (separate approval)

1. Vars: `ATELIER_SALES_ENABLED=true`, `ATELIER_REFUNDS_ENABLED=true`; redeploy.
2. Claude sets `sales.terms_version` and `sales.terms_url` to a placeholder **for staging only**, plus one
   published test evening.
3. The owner buys two seats with Stripe test card `4242 4242 4242 4242` and completes the payment.
4. Claude checks in the database:
   - the order is paid, with the database's amount and EUR;
   - 2 unique tickets exist;
   - the Stripe event is processed once.
5. The owner sends the same event again (Stripe dashboard → event → *Resend*). Claude confirms nothing changed.
6. Declined card `4000 0000 0000 0002`: no order is paid. An abandoned checkout: the seats return after expiry.
7. Door: an admin scans one ticket twice; the second scan says "already admitted".
8. Refund from Control. Tickets become void only after Stripe's `refund.updated`/`succeeded` arrives.
9. S8: close sales and refunds again, then redeploy.
