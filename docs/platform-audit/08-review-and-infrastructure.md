# 8 — Review at €0, then the exact infrastructure still needed

**Status (16 Dec 2026).** All development that does not need a purchase is built, merged and tested
on `claude/bolagio-success-screens`. This document is the owner's guide for (A) reviewing it at no
cost and (B) the exact infrastructure that the remaining, **awaiting infrastructure** items need.
Nothing below has been bought, created, deployed to production, or applied to a remote database.

---

## A. Review everything without buying anything

### A1. The `bolagio-preview` Worker (free, the owner deploys)

`bolagio-preview` is the default deploy target. It runs `APP_ENV=preview` and `ATELIER_PREVIEW=true`
(`wrangler.jsonc`), so it can show **only** labelled demonstration data: no Supabase, no Beds24
(`BEDS24_MODE=mock`), no PayPal/Stripe, no email. Production refuses every preview switch
(`lib/config/environment.ts`, `lib/atelier/config.ts`, `lib/admin/preview.ts`).

On the Mac, in the repository, on this branch:

```bash
git fetch origin && git checkout claude/bolagio-success-screens && git pull
npm ci
# three secrets, typed at the prompt, never pasted into chat or committed:
npx wrangler secret put ADMIN_PREVIEW_DEMO        # value: true
npx wrangler secret put ADMIN_PREVIEW_EMAIL       # any address, e.g. review@example.invalid
npx wrangler secret put ADMIN_PREVIEW_PASSWORD    # 16+ random characters
npm run cf:deploy                                 # deploys bolagio-preview, never production
```

Then open `https://bolagio-preview.popovic-lazar0603.workers.dev/admin/login` and sign in with the
two values. The demo login is a read-only **Viewer**: every write answers "Preview — read-only".

| Review | Path |
|---|---|
| Control: Today, Needs you, Calendar, Reservations, Cleaning, Money, Apartments | `/admin` and the sidebar |
| Enquiries inbox + detail timeline | `/admin/enquiries` → any `ENQ-…` |
| Atelier evenings, orders + timeline, door, profitability | `/admin/atelier`, `/admin/atelier/orders` → any `ATL-DEMO-…`, an evening |
| System: Health, Incidents, Inbound events, Communications, Email gallery (all 67 emails, DE/EN, desktop/mobile), Audit, Version | `/admin/system` tabs |
| Automation Center (10 jobs, n8n W1–W6, outbox, digest) | `/admin/automations` |
| Public Atelier (sales closed, waitlist) | `/atelier`, `/atelier/events/…` |
| Mobile ticket (valid / checked in / refunded / cancelled) | `/atelier/tickets/demo?state=valid` (`checked_in`, `refunded`, `cancelled`) |
| Homepage with Chapter III | `/staging-preview-home` |
| Enquiry forms | `/contact`, apartment pages, Galerie panel (they submit to n8n as today; the database ledger is not on this Worker) |

**Verified in this session:** the exact build for this Worker was run locally with `wrangler dev
--env preview` and the three values. Sign-in worked, 19 Control routes answered 200 with demo labels
and no error, and the public Atelier, ticket demo and preview homepage answered 200 with
`noindex, nofollow` and `no-store`, without horizontal overflow at 390 px. That is a local run of the
deploy artefact, not a deployment; the deployment itself is the owner's step above.

To remove the review afterwards: `npx wrangler secret delete ADMIN_PREVIEW_DEMO` (the demo stops
existing; the Worker keeps serving the public preview).

### A2. Locally

`ADMIN_DEV_FIXTURES=true ADMIN_DEV_FIXTURE_EMAIL=… ADMIN_DEV_FIXTURE_PASSWORD=… npm run dev` serves the
same Control on fixtures (docs/admin-control.md §5). Email HTML:
`EMAIL_PREVIEW_OUT=<dir> npx vitest run tests/email/preview-out.test.ts`.

### A3. What is real and what is simulated

| Surface | Status |
|---|---|
| Control screens, Automation Center, emails, ticket page, enquiry flows | **built and tested**; shown on demo data |
| Webhook verification (Stripe, PayPal, Resend), refunds, ledgers, leases, incidents | **tested against real Postgres locally** (`./scripts/db-test.sh`, `./scripts/atelier-db-test.sh`) and mocked providers |
| Scheduler (`scheduled()` → 10 jobs) | **built, tested; not enabled** (no cron trigger in `wrangler.jsonc`) |
| New database tables (enquiry ledger, mail ledger, incidents, heartbeats, Atelier operations) | **written and tested locally; not applied anywhere.** Against a real database the screens say "awaiting infrastructure" |
| Email sending | **never sent**; transports default to disabled |
| Production Worker `bolagio` | unchanged (holding version) |

---

## B. Remaining infrastructure requirements (only what development cannot replace)

Prices are list prices as known on 16 Dec 2026, in USD, **excluding VAT**; confirm on the
providers' pricing pages before ordering. No item below is ordered or created.

| # | Item | Why it is needed (not "nice to have") | Monthly cost |
|---|---|---|---|
| 1 | **Cloudflare Workers Paid** (account `popovic-lazar0603`) | (a) The scheduler: reconciliation, outbox drain, hold expiry and heartbeats exceed the free plan's 10 ms CPU per invocation. (b) **Bundle headroom:** the Worker is now **2 916 KiB gzip of the free plan's 3 072 KiB** (measured, `wrangler deploy --dry-run`), so ~5 % is left; Paid allows 10 MiB. | **$5** (includes 10 M requests, 30 M CPU-ms) |
| 2 | **Supabase Pro — new BoLaGio organisation, project `bolagio-core`** (D-2) | Payment-critical booking, finance and enquiry data need daily backups, no auto-pause and separation from the Cogniiq/ALL IN ONE organisation. Migration #17 (operations platform) and #16 (after G6) go here. | **$25** (includes $10 compute credit = one Micro project) |
| 3 | **Supabase project `bolagio-atelier`** in the same organisation | The Atelier's own database (required by the isolation design; never ALL IN ONE or SV Heinersreuth). Unlocks real Atelier sales, tickets, refunds. | **≈ $10** (second Micro compute) |
| 4 | **Resend** | Guest and staff email (both divisions). Start on **Free** (3 000/month, 100/day, 1 domain). Upgrade to Pro **only** if daily volume nears 100 (e.g. a sold-out evening plus waitlist batches on one day). | **$0** → $20 if needed |
| 5 | Cloudflare Turnstile | Spam protection on forms. | **$0** |
| | **Minimum total** | items 1–3, Resend free | **≈ $40 / month + VAT** |

**What becomes possible per purchase** (each is independent):

- **Workers Paid only** → enable the cron trigger (`"triggers": { "crons": ["*/5 * * * *"] }` in the
  chosen environment block), heartbeats turn from "Not enabled" to measured, bundle headroom.
- **Supabase core** → apply #17 (and #16 after G6) with the existing preflight → migrate → verify →
  rollback rehearsal (`./scripts/db-ops-check.sh`, shared-project scripts), then the enquiry ledger,
  incidents, mail ledger and Control screens show real data.
- **Supabase Atelier** → apply `supabase/atelier/migrations/*`, set `ATELIER_SUPABASE_URL` /
  `ATELIER_SUPABASE_SERVICE_ROLE_KEY` on staging, remove `ATELIER_PREVIEW`, run the Stripe **test**
  journey (docs/atelier/staging-rollout.md). Sales stay closed until the owners approve.

### Owner actions that cost nothing but cannot be done from here

1. **Resend domain verification** — DNS records on `bolagio-residences.de` (SPF/DKIM). Out of this
   session's scope (DNS is unchanged by rule).
2. **Secrets** (per environment, typed by the owner): `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`,
   `ATELIER_RESEND_WEBHOOK_SECRET`, `ATELIER_TICKET_LINK_SECRET`, `ATELIER_NOTIFY_EMAIL`,
   `TURNSTILE_SECRET_KEY` + `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `BOLAGIO_DIGEST_*`, n8n v2 signing secret.
3. **Legal:** Turnstile is a third-party embed — `/datenschutz` must name it and a TDDDG §25 consent
   decision is needed **before** its keys are set in production. The appointment thank-you page's
   "meist am selben Tag" and the response-time promise (D-8) need owner confirmation.
4. **Migration #16:** G6 (`docs/booking-platform/recovery-config-template.md`) → "G6 done".
5. **D-9:** disable the old drink-paint `workers.dev` route.
6. **Production domain:** attach `bolagio-residences.de` to Worker `bolagio` before deploying the
   config with `workers_dev: false` (otherwise production has no public address).

### Not recommended as a €0 substitute

- **Free Supabase projects for live data:** auto-pause after inactivity and no backups — unacceptable
  for payments and tickets. Fine for staging only.
- **Self-hosted Supabase on Hetzner (~€5–15/month):** cheaper on paper, but backups, upgrades,
  security patching and point-in-time recovery become BoLaGio's job; for a payment-critical database
  the saving does not cover the operational risk. Revisit at larger scale.
- **Using ALL IN ONE or SV Heinersreuth as a temporary database:** excluded by rule.

### Open development items (no purchase needed, not yet built)

- An application sender for `enquiry_ack` / `enquiry_notify` (n8n remains the notification path).
- Built since (WP-F, see `docs/atelier/operations.md` §status): the general "next evening" waitlist,
  waitlist notification after cron-expired holds, the edition-cost entry screen and Stripe fee storage.
  Still open: a Control field for `waitlist.per_seat`; wiring `withStoredFees()` into a reconciliation
  fetcher once the Atelier provider is read there.
- `/api/internal/ops/ack`, MFA QR code, an n8n `ops.ack` path; a WAF rule for the login lockout.
