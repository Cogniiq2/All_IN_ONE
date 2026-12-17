# 8 — Review at €0, then the exact infrastructure still needed

**Status (17 Dec 2026).** All development that does not need a purchase is built, merged and tested
on `claude/bolagio-success-screens`. This document is the owner's guide for (A) reviewing it at no
cost and (B) the exact infrastructure that the remaining, **awaiting infrastructure** items need.
Nothing below has been bought, created, deployed to production, or applied to a remote database.

---

## A. Review everything without buying anything

### A1. The `bolagio-preview` Worker (free, the owner deploys)

`bolagio-preview` runs `APP_ENV=preview`, `BEDS24_MODE=mock`, `DIRECT_BOOKING_ENABLED=false` and
`ATELIER_PREVIEW=true` (`wrangler.jsonc`, `env.preview`), with no cron trigger and no custom route.
It can show **only** labelled demonstration data. Production refuses every preview switch
(`lib/config/environment.ts`, `lib/atelier/config.ts`, `lib/admin/preview.ts`).

**Isolation — what makes it unable to reach a real system** (`lib/platform/preview-sandbox.ts`,
`tests/security/preview-isolation.test.ts`):

| Layer | Behaviour on `APP_ENV=preview` |
|---|---|
| Outbound guard | `worker-entry.ts` wraps `fetch` before any application code loads. Only `localhost` and `bolagio-preview.*.workers.dev` are reachable; every other host is refused **before** a connection is made, and only the host name is logged (`preview-sandbox · blocked`). It cannot be switched off for the life of the isolate. |
| Enquiry forms (`/api/enquiry`, Galerie panel) | Validated and rate-limited exactly as live, then **not delivered**: no n8n call, no database ledger, no email. The visitor sees the normal thank-you page plus a "Preview — nothing was sent" note; the API answers `"status":"preview"` / `"test"`. |
| Control | Demo sign-in is a read-only **Viewer**. Write forms are not offered; server actions refuse `preview` ("Preview — read-only. Nothing was saved."). Run now, requeue and cost entry are refused. |
| Atelier | Sales closed (`ATELIER_SALES_ENABLED` unset): checkout answers `403 sales_closed`; no database, no Stripe, no waitlist mail, no fee reads. |
| Booking | `DIRECT_BOOKING_ENABLED=false`; Beds24 is the mock. |
| Deploy preflight | `scripts/deploy-preview.sh` refuses to deploy if the preview Worker carries **any** secret other than the three demo values, if `wrangler.jsonc` gains a var/trigger/route, or if a `NEXT_PUBLIC_SUPABASE_URL` / Turnstile key would be baked into the client bundle. |

**Verified in this session against the built preview Worker** (`wrangler dev --env preview`, the
deploy artefact, three runs):

| Scenario | Result |
|---|---|
| Clean demo | login page `noindex` + `no-store`; unauthenticated `/admin` → login; wrong password refused; demo login sets `bolagio_control_preview` (HttpOnly, Secure, SameSite=Lax, path `/admin`); every screen labelled demo; no write control offered; enquiry `200 preview` ×6 then `429` (6 per 10 min); gallery `200 test`; unsigned Stripe/Atelier webhooks refused (500/503); unsigned `/api/internal/ops/ack` `401`; Atelier checkout `403 sales_closed`; booking API `404`; sign-in limiter (8/min per isolate) engaged. |
| **Stale real-looking secrets left on the Worker** (Supabase URL + service key, n8n webhook URLs + tokens, Resend, Stripe, `BOLAGIO_ENQUIRY_NOTIFY_VIA=app`, demo off) | enquiry still `preview`, gallery `test`, n8n never contacted; the login's three Supabase calls were **blocked by the outbound guard** (`host: stale-project.supabase.co`), no request left the Worker. |
| Same build with `APP_ENV=production` and the preview switches on | `/staging-preview-home` and `/atelier/tickets/demo` → `404`; demo credentials do not sign in; enquiry fails closed `503 not_configured`; no demo wording on public pages. |
| Secret scan of the client bundle (`.open-next/assets`, 82 MB) | no key-shaped string (`sk_`, `rk_`, `whsec_`, `re_`, JWT, private key); the only server variable **name** present is help text in an admin message; no value. No `.env`/`.dev.vars` tracked. |

**Bundle:** **2 770.6 KiB gzip** of the free plan's 3 072 KiB (`wrangler deploy --dry-run --env
preview`, after every package below): **~9.8 % headroom**, up from ~5 %. Gained by bundling
`@supabase/supabase-js` once instead of per server layer (−110 KiB) and serving the share image and
icons as static files instead of embedded metadata routes (−72 KiB); the new features since cost
+67 KiB. Side effect fixed: `/about`, `/journal`, journal articles, `/bayreuth-2026`, `/mieten`,
apartment pages and `/atelier` had **no `og:image`** (Next replaces a parent's `openGraph`); every
page now carries it (`tests/share-image.test.ts`). Next lever if ever needed: move `/admin` into its
own Worker (~2.7 MB raw of the bundle).

#### Exact commands (owner's Mac, in the repository)

```bash
git fetch origin && git checkout claude/bolagio-success-screens && git pull --ff-only
npm ci
npx wrangler login                                   # once; opens the browser

# Three secrets, typed at the prompt — never pasted into chat, never committed:
npx wrangler secret put ADMIN_PREVIEW_DEMO     --env preview   # type: true
npx wrangler secret put ADMIN_PREVIEW_EMAIL    --env preview   # e.g. review@example.invalid
npx wrangler secret put ADMIN_PREVIEW_PASSWORD --env preview   # 16+ random characters

./scripts/deploy-preview.sh --check                  # preflight + build + size, deploys nothing
./scripts/deploy-preview.sh                          # same, then deploys bolagio-preview and smoke-tests
```

The script asks for the Worker URL for the smoke test (or set
`BOLAGIO_PREVIEW_BASE=https://bolagio-preview.popovic-lazar0603.workers.dev`). If the preflight
reports an unexpected secret on `bolagio-preview` (an old webhook URL, a Supabase key), it prints the
exact `npx wrangler secret delete <NAME> --env preview` line; delete it and run again. It never
touches `bolagio` (production) or `bolagio-staging`, never changes DNS and never reads a secret value.

Then sign in at `https://bolagio-preview.popovic-lazar0603.workers.dev/admin/login`. If you mistype
the password eight times within a minute, wait one minute.

**What to review:**

| Review | Path |
|---|---|
| Control: Today, Needs you, Calendar, Reservations, Cleaning, Money, Apartments | `/admin` and the sidebar |
| Enquiries inbox + detail timeline | `/admin/enquiries` → any `ENQ-…` |
| Atelier evenings, orders + timeline, door, **costs and profitability** (budget vs actual, voided/corrected entries, verified Stripe fees, contribution) | `/admin/atelier` → an evening; `/admin/atelier/orders` |
| System: Health (incl. Email card), Incidents, Inbound, Communications, Email gallery (all emails incl. `waitlist_next_evening`, DE/EN, desktop/mobile), Audit, Version | `/admin/system` tabs |
| Automation Center: 11 jobs, **Mail, fees and pages** (application sender, Stripe fees, incident pages), outbox/dead letters, n8n W1–W6, digest | `/admin/automations` |
| Public Atelier (sales closed, waitlist incl. "next evening") | `/atelier`, `/atelier/events/…` |
| Mobile ticket (valid / checked in / refunded / cancelled) | `/atelier/tickets/demo?state=valid` (`checked_in`, `refunded`, `cancelled`) |
| Homepage with Chapter III | `/staging-preview-home` |
| Enquiry forms end to end (nothing is sent) | `/contact`, apartment pages, Galerie panel |

To end the review: `npx wrangler secret delete ADMIN_PREVIEW_DEMO --env preview` (the demo login
stops existing; the Worker keeps serving the public preview).

### A2. Locally

`ADMIN_DEV_FIXTURES=true ADMIN_DEV_FIXTURE_EMAIL=… ADMIN_DEV_FIXTURE_PASSWORD=… npm run dev` serves the
same Control on fixtures as an operator (forms visible, refused). Email HTML:
`EMAIL_PREVIEW_OUT=<dir> npx vitest run tests/email/preview-out.test.ts`.

### A3. What is real and what is simulated

| Surface | Status |
|---|---|
| Control screens, Automation Center, emails, ticket page, enquiry flows | **built and tested**; shown on demo data |
| Application enquiry sender (`BOLAGIO_ENQUIRY_NOTIFY_VIA=app`), Residences + Atelier Stripe fee storage, Atelier general/next-evening waitlist and post-expiry notices, edition cost entry/void/correct, ops ack, Run now, bulk requeue, stale-heartbeat incidents, MFA QR | **built and tested against real Postgres locally**; not applied to any remote database; default remains n8n for enquiry mail |
| Webhook verification (Stripe, PayPal, Resend), refunds, ledgers, leases, incidents | **tested against real Postgres locally** and mocked providers |
| Scheduler (`scheduled()` → 11 jobs) | **built, tested; not enabled** (no cron trigger) |
| New database objects (#17 core, Atelier operations) | **written and tested locally; not applied anywhere** |
| Email sending | **never sent**; transports default to disabled |
| Production Worker `bolagio` | unchanged (holding version) |

**Test evidence (17 Dec 2026, merged head):** typecheck and lint clean; unit suite 2 988 passed /
1 skipped; integration suite against the local Postgres + PostgREST stack 159/159; **full Playwright
suite against the local stack 54/54** (guest desktop + mobile, card/PayPal/failure cases, Control,
finance, Atelier); `db-test`, `db-ops-check`, `atelier-db-test`, `shared-project-check`,
`shared-project-migration-check` all exit 0. The previously skipped browser suite had been failing
only because its reset helper predated migration #17; fixed, no test weakened.

---

## B. Remaining infrastructure requirements (only what development cannot replace)

Prices are list prices as known in Dec 2026, in USD, **excluding VAT**; confirm on the providers'
pricing pages before ordering. No item below is ordered or created.

| # | Item | Why it is needed (not "nice to have") | Monthly cost |
|---|---|---|---|
| 1 | **Supabase Pro — new BoLaGio organisation, project `bolagio-core`** (D-2) | Payment-critical booking, finance, enquiry and fee data need daily backups, no auto-pause and separation from the Cogniiq/ALL IN ONE organisation. Migration #17 (and #16 after G6) go here. Every "awaiting infrastructure" screen becomes real. | **$25** (includes $10 compute credit = one Micro project) |
| 2 | **Supabase project `bolagio-atelier`** in the same organisation | The Atelier's own database (isolation design; never ALL IN ONE or SV Heinersreuth). Unlocks real Atelier orders, tickets, refunds, waitlist mail, costs, fees. | **≈ $10** (second Micro compute) |
| 3 | **Cloudflare Workers Paid** | Needed **when the scheduler is switched on**, not before: the free plan allows 10 ms CPU and 50 subrequests per invocation, and a 5-minute tick that drains the outbox, reconciles and reads fees makes one subrequest per database/provider call. Bundle size no longer forces it (~10 % headroom). | **$5** (10 M requests, 30 M CPU-ms) |
| 4 | **Resend** | Guest and staff email (both divisions). Start on **Free** (3 000/month, 100/day, 1 domain); Pro only if daily volume nears 100. | **$0** → $20 if needed |
| 5 | Cloudflare Turnstile | Spam protection on forms. | **$0** |
| | **Minimum total** | items 1–3, Resend free | **≈ $40 / month + VAT** |

**Recommended order** (each step is independent and reversible):

1. **Supabase core** → apply #17 with the rehearsed preflight → migrate → verify → rollback
   (`./scripts/db-ops-check.sh`, shared-project scripts). Enquiry ledger, incidents, mail ledger,
   fee storage and Control screens show real data. #16 only after "G6 done".
2. **Supabase Atelier** → apply `supabase/atelier/migrations/*`, set the Atelier URL/key on staging,
   remove `ATELIER_PREVIEW` there, run the Stripe **test** journey (docs/atelier/staging-rollout.md).
   Sales stay closed until the owners approve.
3. **Workers Paid** → add the cron trigger to the chosen environment; heartbeats turn from "Not
   enabled" to measured; stale-heartbeat incidents start.
4. **Resend** domain verification, then `BOLAGIO_ENQUIRY_NOTIFY_VIA=app` if the owners want the
   application, not n8n, to send enquiry acknowledgements.

### Owner actions that cost nothing but cannot be done from here

1. **Resend domain verification** — DNS records on `bolagio-residences.de` (SPF/DKIM). Out of scope
   here (DNS unchanged by rule).
2. **Secrets** (per environment, typed by the owner): `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`,
   `ATELIER_RESEND_WEBHOOK_SECRET`, `ATELIER_TICKET_LINK_SECRET`, `ATELIER_NOTIFY_EMAIL`,
   `BOLAGIO_MAIL_NOTIFY`, `TURNSTILE_SECRET_KEY` + `NEXT_PUBLIC_TURNSTILE_SITE_KEY`,
   `BOLAGIO_DIGEST_*`, n8n v2 signing secret. **Never on `bolagio-preview`** (the preflight refuses).
3. **Cloudflare rate-limiting rule for `/admin/login`** (free plan, dashboard only; the in-isolate
   limit is per isolate): docs/admin-control.md "Cloudflare rate-limiting rule".
4. **Legal:**
   - Turnstile is a third-party embed: `/datenschutz` must name it, and a TDDDG §25 consent
     decision is needed **before** its keys are set in production.
   - The general Atelier waitlist sends one "next evening" notice per sign-up. That relies on the
     consent given at sign-up, so it needs a legal check.
   - "meist am selben Tag" and the response-time promise (D-8) need owner confirmation.
5. **Migration #16:** G6 (`docs/booking-platform/recovery-config-template.md`) → "G6 done".
6. **D-9:** disable the old drink-paint `workers.dev` route.
7. **Production domain:** attach `bolagio-residences.de` to Worker `bolagio` before deploying the
   config with `workers_dev: false`.

### Not recommended as a €0 substitute

- **Free Supabase projects for live data:** auto-pause after inactivity and no backups. That is unacceptable
  for payments and tickets. They are fine for staging only.
- **Self-hosted Supabase on Hetzner (~€5–15/month):** cheaper on paper, but backups, upgrades,
  patching and point-in-time recovery become BoLaGio's job. For a payment-critical database, the
  saving does not cover the operational risk. Revisit at larger scale.
- **Using ALL IN ONE or SV Heinersreuth as a temporary database:** excluded by rule.

### Open development items (small; no purchase needed)

- Requeue Atelier email-outbox dead letters from Control (counted there today).
- A Control field for `waitlist.per_seat` (default 3), and a timed next batch.
- Reconciliation fetchers that call `withStoredFees()` once provider reads are configured. PayPal
  fees are not stored yet.
- `pages_delivered` is read-then-written and can undercount under concurrent acks.
  `last_paged_at` is always correct.
- In `app` mode, a lost ledger answer can cause one duplicate staff email: the n8n fallback and
  the sender both send it. This is documented.
- Unused helpers `loadEditionProfitability`, `demoEditionCosts` and `demoEditionFees` can be removed.
