# BoLaGio Residences — release handover, 8 December 2026

Branch `claude/bolagio-success-screens` · staging `https://bolagio-staging.popovic-lazar0603.workers.dev`
· production domain `https://bolagio-residences.de` (not yet connected).

This is the single handover for the production-completion task (§1–§28) and the
Beds24 live-account addendum. It links to the existing runbooks instead of
repeating them. **Nothing in here was approved on the owners' behalf**: every
legal text, production deployment, DNS change, live credential and live
transaction below is an owner action.

Evidence labels used throughout:

| Label | Meaning |
|---|---|
| **LIVE** | observed on the real system today (staging Worker, live Supabase data, public DNS) |
| **SIM** | proven against the local stack (real Postgres, PostgREST, Beds24/PayPal simulators) |
| **UNIT** | unit tests only |
| **NOT VERIFIED** | no evidence possible from this environment; says why |

---

## Verdicts at a glance

| Release | Verdict | Why, in one line |
|---|---|---|
| **A — public website** on `bolagio-residences.de` | **NO-GO until four owner steps; then GO** | The code is ready. Blockers: the domain is not on Cloudflare; the production Worker deploy is not authorised; the Impressum still shows two "pending" items; the contact phone number is unconfirmed. |
| **B — direct paid bookings** | **NO-GO** | Legal texts unapproved; no production Beds24 token; no live PayPal app or webhook; the sandbox end-to-end run (§23) is not done; `fees[]` behaviour is unproven on live data. |
| **C — Galerie 26** | **Landing page GO with Release A; works and enquiries NO-GO until 9 Dec content + approvals** | The pipeline is ready and tested. Works, permissions, the enquiry webhook and price wording all depend on owner content and decisions. |

The 20-row matrix is in **J**. The owner checklist is in **F**.

---

## A. Executive summary

**Already finished before this pass.** The public site (15 routes, DE/EN), Galerie 26
(pipeline, QR package, enquiry contract), BoLaGio Control (admin, finance), the
direct-booking engine (shut), the Beds24 reservation import and webhook, and
the n8n package (six workflows, not activated).

**Found broken, and fixed in this pass (11 commits, all on the branch, CI-validated):**

| # | Problem | Fix | Commit |
|---|---|---|---|
| 1 | Real-Postgres CI job failed intermittently: a temp-schema race in the fingerprint, plus order-dependent fixtures | exclude `pg_temp_*` schemas; idempotent fixtures | `7a4ad49` |
| 2 | E2E suite out of date (finance renamed to Money, booking UI changed); two real phone overflows in Money | selectors aligned, CSS fixed | `fc419bb` |
| 3 | Company identity incomplete on Impressum, structured data and messages | verified register, VAT ID, managing director, `info@bolagio-residences.de`; **Steuernummer deliberately not published** | `fad8650` |
| 4 | PayPal: the button offered card/Pay Later/SEPA funding the flow does not support; staging testers were returned to the production domain | PayPal-only funding; `PUBLIC_ORIGIN` return URL on staging only | `76dfa7c` |
| 5 | Horizontal scroll at 320 px from long German compound words in display headings | `overflow-wrap` + 320 px type step | `f3cc3d1` |
| 6 | Integration test depended on a null brand email | test isolated | `0329dc7` |
| 7 | Reservation-sync failures could not be attributed to a window | `failedTasks` in the run record; webhook docs corrected to the live facts | `3d7c7d5` |
| 8 | **Staging and preview were indexable by search engines** (`index, follow`, canonical to production) | `X-Robots-Tag: noindex, nofollow` on every non-production response; production untouched | `0bd3ebf` |
| 9 | **Builds depended on fonts.googleapis.com**, which failed CI twice today and could fail the production build | fonts committed (`next/font/local`, byte-identical files, OFL licences); the build now succeeds with the network off | `db1b4b5` |
| 10 | Apartment pages downloaded ten 1600 px photos for 96 px thumbnails (about 1 MB on a phone) | 320 px thumbnail derivative: **957 → 207 KiB** and **1,081 → 211 KiB** on load | `8458d59` |
| 11 | When Beds24 offered no price because of a rate rule, the guest read "just reserved" | new `stay_unpriced` answer, confirmed against a fresh calendar | latest booking commit |

Doc corrections: PayPal ingress (Worker route only), company identity status, webhook status.

**What remains is not engineering.** It is DNS, credentials, legal approvals,
gallery content and owner authorisation, listed in **F**.

**Can we launch safely?** Release A, yes, once F-1 (domain), F-7 (phone), F-8
(Impressum items) and F-10 (deploy authorisation) are done. The production
configuration fails closed without any further secret (verified, see D-0).
Release B is not safe until its legal and provider prerequisites exist.

---

## B. Preservation report

| Item | Value |
|---|---|
| Baseline | `b16e648` (local tag `baseline-2026-12-08`, not pushed) |
| Final | the head of `claude/bolagio-success-screens` that carries this document (see **I**) |
| Diff since baseline | about 125 files. Most are mechanical: generated media manifest, 79 thumbnail files, fonts, tests. |
| Destructive git operations | none. No reset, clean, force-push or rebase. Every commit was pushed normally. |
| Database modifications | **none**. Every Supabase access was read-only `SELECT`. No migration was added in this pass. |
| External modifications | **none**, except the staging Worker, which Workers Builds redeploys automatically on each push (authorised in §25). Not touched: DNS, Beds24, PayPal, n8n, Cloudflare settings, production. |

**Branch reconciliation.** The default branch `claude/bolagio-cloudflare-preview` has 12 commits this branch lacks. They are an older version of `.github/workflows/beds24-readonly-check.yml`, a write-test workflow that was added and then removed, and six raw PNGs under `public/images/portfolio-buildings/` (12.5 MB) that nothing references. This branch serves processed WebPs from `public/media/portfolio-buildings/`. A merge conflicts only in that workflow file. It was **not merged**, per "do not blindly merge". When this branch goes to the default branch through a PR, resolve the workflow in favour of this branch.

**Preserved and re-proven** (results in **I**): every public route, the enquiry
forms, Galerie 26, the admin, finance, the booking engine (shut), reservation
import, webhooks, the n8n package build, and the legal pages.

The screenshot comparison after the font change was pixel-identical on `/`,
`/apartments` and `/impressum` at 390 and 1440 px. The only difference was a
lazily loaded footer badge.

**Rollback:**
- Code: `git revert <sha>` for any single commit. Each one is self-contained.
- Staging: redeploy the previous commit, or use Cloudflare → Workers & Pages → `bolagio-staging` → Deployments → Rollback.
- Production (once deployed): `npx wrangler rollback --env production`.

---

## C. Visual quality report

Screenshots were taken from a production build with reduced motion, after scroll, at 320, 360, 375, 390, 430, 768, 1024, 1440 and 1920 px. Fifteen public pages were captured at every width.

![Mobile 390 px: home, apartments, apartment, contact, Bayreuth, Galerie 26](img/2026-12-08-sheet390.jpg)

![Desktop 1440 px](img/2026-12-08-sheet1440.jpg)

**Results:**
- No horizontal overflow on any page at any width; the 320 px case was fixed.
- The typography, spacing and dark/light rhythm are consistent.
- The photography carries the pages.
- Galerie 26 keeps its own editorial language.

**Design decisions in this pass:** these were surgical, not a redesign. The existing system is already coherent, premium and restrained, so a redesign would have added risk without improving conversion.
- The 320 px type step for display headings keeps the editorial scale on every phone without breaking words.
- Thumbnails are now real thumbnails (sharp at 2x, below): ![thumb](img/2026-12-08-thumb-320.png)
- The contact page has a fourth channel card (e-mail) with a balanced 2×2 / 4-column grid.
- The footer now includes e-mail.

**Remaining visual and copy weaknesses (owner decisions, not defects):**
1. **"Jetzt buchen" / "Buchbar"** labels appear while every stay is enquiry-based. Each CTA opens the enquiry flow, which says plainly that nothing is binding. Still, "Anfragen" would be more accurate until Release B. This is a one-line copy change per label in `lib/translations.ts`. It was not made without your decision, because it affects conversion wording.
2. Journal articles are dated January–March 2025, before the GmbH existed. Re-date or re-attribute them.
3. Headless screenshots show `mm/dd/yyyy` in date fields because the headless browser runs in an English locale. German phones show `TT.MM.JJJJ`; the hint above the field is deliberate.
4. Galerie 26 still shows "Die Ausstellung wird vorbereitet" until content arrives on 9 December.

---

## D. Booking verification report

### D-0. Production configuration without secrets (what Release A ships)

**SIM:** `next start` with `APP_ENV=production BEDS24_MODE=live DIRECT_BOOKING_ENABLED=false` and no Beds24, Supabase or PayPal secret:
- Every public route returns 200, with no noindex header. `robots.txt` allows `/`. The sitemap returns 200.
- `/api/booking/availability` and `/api/booking/status` return `{"error":"provider_unavailable"}`. Nothing is invented.
- Apartment CTAs lead to `/book-direct` and the enquiry forms, which post to the n8n webhook.

| Area | Evidence | Level |
|---|---|---|
| **Availability** | Live `GET /inventory/rooms/calendar` succeeded on staging at 13:30 today (`bolagio_integration_health`). The calendar is live-first with a cache fallback. The UI never claims a night it cannot confirm. | **LIVE** (read) · SIM · UNIT |
| **Pricing** | The website never computes a price. One Beds24 offer per package (Offer 1 "1 Schlafzimmer", Offer 2 "2 Schlafzimmer"); `price` is taken verbatim, re-verified at intent and again before the hold, and PayPal charges `quotedTotalCents`. A live recording from 12 Oct replays in tests: Apartments I/II × 1/2/3/7 nights × 1–4 guests. | UNIT · SIM · LIVE recording |
| **Occupancy** | 1–2 guests → Offer 1; 1–4 guests → Offer 2; 3–4 guests on Offer 1 refused before Beds24 is asked. `numAdults` is passed verbatim. The dialog sends every guest as an adult (`children: 0`), which is harmless while Beds24 prices children and adults alike. | UNIT · SIM |
| **Bedroom configuration** | No fallback to the other or the cheapest offer. A missing offer → "Zimmeraufteilung nicht verfügbar". A name mismatch is logged as an operations incident. | UNIT · SIM |
| **No offer at all** | **Fixed today:** a rate-rule refusal now reads "kein Online-Preis — schreiben Sie uns"; a genuine conflict still reads "soeben reserviert". | UNIT (4 cases, mutation-checked) |
| **Holds** | `new` booking in Beds24 before payment, with an overlap guard and expiry release. Proven live once on 17 Sep (hold → confirm → cancel on 354659/731147, `docs/beds24-contract.md`). | SIM · LIVE (historic) |
| **Payment** | PayPal Orders v2: PayPal-only funding, server-side amount, idempotency keys, capture validated against the quote. | UNIT · SIM. **Sandbox: NOT VERIFIED** (§23 run not done, see below) |
| **Webhooks** | **Beds24: LIVE.** 69 deliveries 22 Sep–6 Dec, all processed, the last one on 6 Dec 16:16. **PayPal:** Worker route `/api/webhooks/paypal`, signature verified against PayPal's API; zero events received (no sandbox webhook is configured). | LIVE · SIM |
| **Finalization** | Confirmed only after a verified capture **and** a Beds24 read-back. A PayPal redirect alone never confirms. | UNIT · SIM |
| **Confirmation** | The success screen reads the server status, never the URL. | SIM (E2E G01) |
| **Email** | The backend renders, and n8n transports through the `BoLaGio SMTP` credential. **NOT VERIFIED:** n8n is not activated (owner). | SIM |
| **Cancellation** | Operator cancellation with a refund decision; refund execution is refused on production until it is proven in the sandbox. | UNIT · SIM |
| **Reconciliation** | Every 3 minutes (pg_cron) and hourly reservation import. **LIVE:** 14 future Booking.com reservations imported (6 + 8), matching your audit. | LIVE · SIM |

**Not done: the §23 staging provider test** (Schulstraße II, 354658/731146, 19–21 Jan 2027, PayPal sandbox). It needs:
1. Your confirmation that these dates and a **live Beds24 write** (hold → cancel) are still authorised. §23 requires that confirmation.
2. PayPal **sandbox** credentials and a sandbox webhook on staging (F-3).

The script is in `docs/staging-live-test.md`; it takes about 20 minutes once both exist.

**Release B code risks still open:**
- `mapper.ts` adds `fees[]` on top of `price`. If Beds24 ever returns fees that `price` already includes, the guest is double-charged. No fee has ever been observed on this account. Before Release B, read one live offer response with your current rate setup (read-only workflow), then either keep the behaviour or refuse fees.
- Test gaps: verbatim `numAdults` 1/3/4, an occupancy-varying Offer 2, and a 30-night monthly rate. They are listed in the Beds24 addendum (K-3).

---

## E. Cloudflare resource report

| Item | Value | Level |
|---|---|---|
| Worker bundle | **12,814.55 KiB raw / 2,848.38 KiB gzip** (`wrangler deploy --dry-run --env staging`) | measured |
| Free plan limit | 3 MiB compressed (3,072 KiB) → **92.7 % used, 224 KiB headroom** | per Cloudflare docs as known |
| Paid plan limit | 10 MiB compressed. The "64 MiB since 4 Sep 2026" figure you quoted **could not be verified**: Cloudflare's docs were unreachable from this environment (network policy). Treat 3 MiB as binding until the dashboard confirms the plan. | NOT VERIFIED |
| Galerie 26 impact | Twenty fully written works are estimated at +60–90 KiB; the import prints the catalogue size | estimate |
| Workers | `bolagio-preview` (mock), `bolagio-staging` (live Beds24, PayPal sandbox), `bolagio` (production: `APP_ENV=production`, Beds24 live, direct booking off). No routes or custom domains are in config. | `wrangler.jsonc` |
| Cron triggers | none. The scheduler is Supabase pg_cron → staging Worker. | config |
| Account inventory and quota | **NOT VERIFIED**: wrangler is not authenticated here and the dashboard is not reachable. Nothing was listed, changed or deleted. | — |

**Cleanup candidates (do not delete before checking):**
- `bolagio-preview` is useful as a mock-mode sandbox. Delete it only if nobody uses its URL.
- Any old Pages project from before the Workers migration. It does not count towards the Worker size limit, so deleting it would not help the bundle.
- **Deleting other Workers frees no bundle headroom.** The size limit is per Worker, not per account. Cleanup is about hygiene and the account's Worker count limit (100 on Free), not size.

**Production configuration** (`bolagio`; the full matrix is in `docs/environments.md` §3):
- **Release A** needs nothing beyond what `wrangler.jsonc` sets.
- **Before Release B or the admin**, add:
  - `SUPABASE_URL` (var). Production currently has none in `wrangler.jsonc`.
  - Secrets: `SUPABASE_SERVICE_ROLE_KEY`, `BEDS24_REFRESH_TOKEN`, `BEDS24_WEBHOOK_SECRET`, `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID`, `PAYPAL_MODE=live`, `N8N_INTERNAL_SECRET`, `BOOKING_SYNC_SECRET` (the name the code reads — `SCHEDULER_SECRET` was a documentation error), the admin auth secrets, and `INVOICE_ISSUER_*`.

**Domain connection:** `docs/domain-bolagio-residences.md` §4, 14 steps. Its record table matches today's public DNS exactly (verified with DNS-over-HTTPS: MX, SPF, DMARC, both DKIM selectors, autodiscover, M365 verification TXT; NS `ns09/ns10.domaincontrol.com`; no DNSSEC, no CAA).

**Optional, owner decision:** turn on Workers Logs for `bolagio-staging` (Workers & Pages → `bolagio-staging` → Settings → Observability). It would show the exact Beds24 response behind the intermittent 403 (K-4). It is included in the plan's quota, but it is a setting change, so it is yours to make.

---

## F. Owner action checklist

Each row gives: where → what → value (non-secret only) → depends on → how to verify → what it blocks.
**Never paste a secret into chat or git.** Every secret goes in with `npx wrangler secret put NAME --env <env>` (or the dashboard field named).

### F-1. GoDaddy and domain

| # | Where | Action | Value | Depends | Verify | Blocks |
|---|---|---|---|---|---|---|
| 1.1 | GoDaddy → My Products → bolagio-residences.de → DNS → ⋯ → **Export zone file** | Keep the file. It is the only complete record list. | — | — | Compare it line by line with `docs/domain-bolagio-residences.md` §1 | A, C |
| 1.2 | Cloudflare → **Add a domain** → `bolagio-residences.de` → **Free** plan | Review the imported records. Every mail record must be **DNS only (grey cloud)**. Delete the two parking `A` records (`3.33.130.190`, `15.197.148.33`). | the table in the domain doc §1 | 1.1 | Records match the export plus the table | A, C |
| 1.3 | GoDaddy → DNS → **Nameservers** → Change → "I'll use my own nameservers" | Enter the two nameservers Cloudflare assigns | as shown by Cloudflare | 1.2 | `dig NS bolagio-residences.de` shows Cloudflare; **send a test mail to and from info@** | A, C |
| 1.4 | — | **Do not** transfer the registration, and do not touch Microsoft 365. | — | — | Mail keeps flowing | — |

### F-2. Cloudflare

| # | Where | Action | Value | Depends | Verify | Blocks |
|---|---|---|---|---|---|---|
| 2.1 | Workers & Pages → `bolagio` → Settings → **Domains & Routes** → Add → **Custom domain** | Attach the apex domain | `bolagio-residences.de` | 1.3, 10.1 | `curl -I https://bolagio-residences.de` → 200, no `x-robots-tag` | A, C |
| 2.2 | Same page → Add → Custom domain → `www.bolagio-residences.de`, plus a **Redirect Rule** www → apex (301) | — | `www` | 2.1 | `curl -I https://www…` → 301 to the apex | A |
| 2.3 | Workers & Pages → `bolagio` → Settings → **Variables and Secrets** | Release B prerequisites (E) | `SUPABASE_URL = https://lqgtmoulqzmrhglabrms.supabase.co` only if production shares that project (see 5.1) | 5.1 | Admin → System shows no `*_UNCONFIGURED` | B, admin |
| 2.4 | Your plan page | Confirm whether the 3 MiB (Free) or the paid limit applies | — | — | Plan name | C (size headroom) |
| 2.5 | Optional: Workers & Pages → `bolagio-staging` → Settings → Observability → **Workers Logs: on** | Diagnoses the Beds24 403 (K-4) | — | — | Log lines `beds24.*` visible | — |

### F-3. PayPal

| # | Where | Action | Value | Depends | Verify | Blocks |
|---|---|---|---|---|---|---|
| 3.1 | developer.paypal.com → **Apps & Credentials** → toggle **Sandbox** → Create App (Merchant) | Sandbox app for staging | name e.g. `BoLaGio Staging` | — | App shows a Client ID | B (§23) |
| 3.2 | The app → **Webhooks** → Add Webhook | Staging webhook | URL `https://bolagio-staging.popovic-lazar0603.workers.dev/api/webhooks/paypal`; events `PAYMENT.CAPTURE.COMPLETED`, `.DENIED`, `.PENDING`, `.REFUNDED`, `.REVERSED`, `CHECKOUT.ORDER.APPROVED`, `CUSTOMER.DISPUTE.CREATED` | 3.1 | "Webhooks simulator" → COMPLETED → row in `bolagio_payment_events` with verification `verified` | B |
| 3.3 | Terminal | `npx wrangler secret put PAYPAL_CLIENT_ID --env staging`, then `PAYPAL_CLIENT_SECRET` and `PAYPAL_WEBHOOK_ID` (the webhook's **ID**, not its URL) | `PAYPAL_MODE=sandbox` is already a var | 3.2 | Admin → System: PayPal "sandbox, configured" | B |
| 3.4 | Later, **Live** toggle | A separate live app and live webhook (URL `https://bolagio-residences.de/api/webhooks/paypal`), then the same three secrets with `--env production` and `PAYPAL_MODE=live` | — | Release B approval | One real low-value booking + refund (§25: needs your explicit approval) | B |
| 3.5 | — | Do **not** deploy the Supabase `paypal-webhook` function. It belongs to the archived app; the Worker route is the only ingress. | — | — | — | — |

### F-4. Beds24

| # | Where | Action | Value | Depends | Verify | Blocks |
|---|---|---|---|---|---|---|
| 4.1 | Beds24 → Settings → **Marketplace → API** (API v2 "invite code"; some accounts show it under Settings → Account → API) | Generate an **invite code for production** with the minimum scopes in K-1 and access to properties **354659 and 354658** | name `BoLaGio Production Website` | — | The code is shown once | B |
| 4.2 | Terminal | `curl -H "code: <invite code>" https://beds24.com/api/v2/authentication/setup`, then pass the returned `refreshToken` straight to `npx wrangler secret put BEDS24_REFRESH_TOKEN --env production` | — | 4.1 | `GET /authentication/details` with that token lists the scopes; the production System page shows Beds24 "configured" | B |
| 4.3 | — | **Keep the staging refresh token separate.** Do not revoke anything until 4.2 is verified. | — | 4.2 | — | — |
| 4.4 | Beds24 → each property → Booking **Webhook** (the per-property setting that delivers today) | At the production cut-over, change the URL from staging to production and set the same secret on production: `npx wrangler secret put BEDS24_WEBHOOK_SECRET --env production`. **Do not add a second webhook.** | `https://bolagio-residences.de/api/webhooks/beds24` (custom header `x-bolagio-signature` if offered, otherwise `?token=`) | 2.1 | A test modification lands in production's System → "Last webhook" | B |
| 4.5 | — | Long-life token "BoLaGio Staging Read Sync" (expires 20 Dec): **nothing in this repository uses it**. Let it expire, or revoke it after confirming no external tool (e.g. a channel or reporting app) uses it. | — | — | — | — |
| 4.6 | — | Do **not** change prices, offers, mappings or rate plans for website work | — | — | — | — |

### F-5. Supabase

| # | Where | Action | Depends | Verify | Blocks |
|---|---|---|---|---|---|
| 5.1 | Decision | Will production use the same "ALL IN ONE" project as staging (today's live data) or a new one? Today the staging Worker **is** the live data path: the cron jobs, the webhook and the 14 imported reservations all run through it. | — | — | B, admin |
| 5.2 | Supabase → Integrations → **Cron** | At the production cut-over, repoint the four BoLaGio jobs (`bolagio-reservation-sync`, `-inventory-sync`, `-reconcile`, `-operations`) from staging to production. This is a database change; I have not made it. | 5.1, 2.1 | Heartbeats on production's System page | B |
| 5.3 | — | No migration is pending from this pass | — | — | — |

### F-6. n8n — see **H**

| # | Action | Blocks |
|---|---|---|
| 6.1 | Confirm the existing enquiry workflow `contact-allinone` on `n8n.cogniiq.co` receives all five enquiry types and notifies a monitored mailbox | A |
| 6.2 | Import and activate the six BoLaGio workflows per `n8n/runbooks/staging-activation.md`, then `production-activation.md` | B (emails) |
| 6.3 | Galerie 26 enquiry workflow + `GALLERY_ENQUIRY_WEBHOOK_URL/TOKEN` secrets (`docs/gallery-enquiry.md`) | C |

### F-7. Business information

| # | Action | Where it goes | Blocks |
|---|---|---|---|
| 7.1 | Confirm the public phone and WhatsApp numbers. Today they are `NEEDS CONFIRMATION`. | `lib/content/brand.ts` (I make the change once you confirm) | A |
| 7.2 | Confirm that `info@bolagio-residences.de` is monitored daily | — | A |
| 7.3 | Invoice issuer: set `INVOICE_ISSUER_TAX_ID` to the **VAT ID `DE466656055`**, not the Steuernummer | Cloudflare secret (production) | B |
| 7.4 | Journal articles dated Jan–Mar 2025: keep, re-date or re-attribute | `lib/articles.ts` | — |
| 7.5 | "Jetzt buchen" → "Anfragen" until Release B? (C-1) | `lib/translations.ts` | — |

### F-8. Legal approvals — see **G**

### F-9. Gallery content — `GALERIE-26-WEDNESDAY-CONTENT-IMPORT.md`

Sheet + photographs (9 Dec), artist and photographer permission, seller of record and VAT wording, logo, exhibition title.

### F-10. Final production authorisation

| # | Action | Blocks |
|---|---|---|
| 10.1 | Authorise deploying the release candidate (**I**) to `bolagio` | A, C |
| 10.2 | Authorise connecting the domain (F-1/F-2) | A, C |
| 10.3 | Authorise label printing only after `node scripts/gallery/qr.mjs --live` passes for every hung work | C |

---

## G. Legal approval package

The drafts already exist. This is the index with each item's status. Nothing is approved; `lib/legal/readiness.ts` keeps the booking gate shut until the approvals are recorded in code.

| # | Item | Draft | Owner decision | Professional review |
|---|---|---|---|---|
| G1 | **Impressum § 18 Abs. 2 MStV** (journal = editorial content) | Proposal: "Verantwortlich nach § 18 Abs. 2 MStV: Dr. Milica Popovic, Harburgerstraße 5, 95444 Bayreuth" | Who is responsible | Whether it applies |
| G2 | **§ 36 VSBG** | `docs/legal/checkout-wording-for-approval.md` §5: "Wir sind nicht bereit und nicht verpflichtet, an Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teilzunehmen." | Willingness to take part | Applicability (headcount) |
| G3 | Cancellation policy | same doc §1 (DE/EN) | Commercial terms, consistency with Booking.com | Wording |
| G4 | Withdrawal (§ 312g Abs. 2 Nr. 9 BGB) and the online stay limit `maxNights` | §2 | Longest stay sold online | Exemption scope for long stays |
| G5 | Price completeness (VAT, on-site charges, any local tax) | §3 | Is cleaning included? Are there on-site charges? | VAT treatment, PAngV |
| G6 | Booking AGB | `docs/legal/agb-booking-draft.md` (structure, not text) | — | **The text itself** |
| G7 | Privacy notice: processor entities and locations (n8n, mail, Cloudflare, Supabase, PayPal) | `lib/legal/processors.ts` (shown as "pending") | Which providers and contracts (DPA) | Transfers (Art. 44 ff.) |
| G8 | Galerie 26 privacy addition and 14 gallery decisions | `docs/legal/gallery-privacy-draft.md` | Seller of record, VAT, prices, retention | § 2 questions |
| G9 | Residence Privileges consent and double opt-in | §6, `docs/guest-privileges.md` §6 | Campaign | UWG § 7 wording |
| G10 | Checkout button wording ("zahlungspflichtig buchen", § 312j BGB) | `components/booking/checkout-summary.tsx` | — | Confirm |
| G11 | Bayreuth: Zweckentfremdung, use permit, guest registration (Meldeschein) | §13 | Facts | Municipal law |
| G12 | Finance: which entity owns August–September 2026 Booking.com revenue and commission (nextbnb vs BoLaGio, Vorgesellschaft) | K-5 | — | **Steuerberater** |

Already resolved in this pass: company identity (register, VAT ID, managing director, e-mail). The Steuernummer, share capital, bank details and shareholders are deliberately unpublished.

---

## H. n8n handover

I changed nothing on any n8n instance. Every file is in the repository.

| Workflow | File | Trigger | Needs | Status |
|---|---|---|---|---|
| **Website enquiries** (existing, yours) | on `n8n.cogniiq.co`, path `/webhook/contact-allinone` | POST from the browser | — | Live today. Types: `availability-enquiry`, `booking-request`, `general-question`, `long-term-rental-enquiry` (×2 forms). The browser treats **any 2xx** as success, so answer 2xx only after the notification is safely queued. A 2xx sent before the mail step fails loses the enquiry silently. |
| Outbox Event Pump | `n8n/workflows/bolagio-outbox-event-pump.json` | every 60 s | `BOLAGIO_SITE_URL`, `BOLAGIO_N8N_INTERNAL_SECRET`, `BOLAGIO_ENVIRONMENT` | not imported |
| Guest Message | `bolagio-guest-message.json` | called by the pump | `BOLAGIO_MESSAGING_TRANSPORT`, `BOLAGIO_MAIL_FROM`, credential **`BoLaGio SMTP`** | not imported |
| Cleaning Routing | `bolagio-cleaning-routing.json` | called by the pump | `BOLAGIO_CLEANING_TRANSPORT`, `_WEBHOOK_URL` | not imported |
| Operational Alert | `bolagio-operational-alert.json` | pump / health | `BOLAGIO_ALERT_TRANSPORT`, `_WEBHOOK_URL`, `_EMAIL_TO` | not imported |
| Health Poll | `bolagio-health-poll.json` | every 5 min | as the pump | not imported. **Pushes only HIGH/CRITICAL**, so a dead Beds24 token (MEDIUM) would not page anyone. Consider adding `SCHEDULER_LAST_RUN_FAILED` for `reservation_sync`. |
| Error Handler | `bolagio-error-handler.json` | Error Trigger | alert transport | not imported |
| Galerie 26 enquiry | build per `docs/gallery-enquiry.md` | POST from the Worker | `Authorization: Bearer`; respond `{"accepted":true,"id":…}` within 8 s | not built |

**Contracts:**
- `docs/n8n-booking-contract.md`: HMAC `v1:<ts>:<body>`, outbox claim/ack/fail, messages prepare/complete.
- `n8n/credentials-matrix.md`: every variable and where it lives.
- `n8n/runbooks/`: activation and rollback.

**Mail sender:** `BOLAGIO_MAIL_FROM` should be an address on `bolagio-residences.de` sent through Microsoft 365. SPF already includes Outlook (via `secureserver.net`), and DKIM selectors 1 and 2 are published. Do not send as `info@cogniiq.de`.

**Known gap:**
- Event `guest_privileges_verify` (Residence Privileges double opt-in) has no route in the pump. It would be rejected as "unsupported".
- That is harmless today, because no campaign is active and the flow is gated (`docs/guest-privileges.md` §7, item 2).
- The template must exist before any campaign goes live.

---

## I. Release candidate

| Item | Value |
|---|---|
| Branch | `claude/bolagio-success-screens` |
| Commit | the head that carries this file (`git log -1`); every functional change is in the commits listed in **A** |
| Pull request | none opened (not requested). Use a PR to the default branch for the record before production (see **B**, reconciliation). |
| CI | GitHub Actions `ci.yml` on each push: typecheck/lint/unit, Real Postgres, Integration, E2E, Next + OpenNext build |
| Staging | `https://bolagio-staging.popovic-lazar0603.workers.dev`. Workers Builds deploys each push automatically. Evidence that the latest commit is deployed: the public pages carry `x-robots-tag: noindex, nofollow` (from `0bd3ebf`) and the apartment pages reference `-320.webp` thumbnails (from `8458d59`). |

**Local test results on the release head:**

| Suite | Result |
|---|---|
| `npm run typecheck`, `npm run lint` | clean |
| Unit (`npm test`) | **83 files, 1,339 tests passed** |
| Integration (real code vs local Postgres + PostgREST + simulators) | **146 passed** |
| E2E (Playwright against a production build + local stack) | **37 passed** |
| Real Postgres (`scripts/db-test.sh`), ops (`scripts/db-ops-check.sh`: preflight → migrate → verify → rollback → re-apply) | **all passed**. Both scripts reported exit 1 after a green run against an existing cluster; that script bug is fixed in this pass. |
| `npm run build`, `npm run cf:build` | OK. The build is hermetic: it passed with outbound network disabled. |
| `wrangler deploy --dry-run --env staging` | 12,814.55 KiB / gzip 2,848.38 KiB |
| Staging smoke | all public routes 200 + noindex; `/admin` 307 to login with `noindex, nofollow, noarchive` |

Simulated vs real: the Beds24 and PayPal behaviours in the integration and E2E suites run against **simulators**. Real-provider evidence is the LIVE rows in **D** (Beds24 reads, webhook deliveries, reservation import) and the historic 17 Sep write test. PayPal has **no** real-provider evidence yet.

**Production deployment (after F-10.1):**
1. `git checkout <release sha> && npm ci && npm run cf:build`
2. `npx wrangler deploy --env production`, which deploys the `bolagio` Worker (`APP_ENV=production`, direct booking off)
3. Attach the domain (F-2.1)
4. Smoke test:
   - `/`, `/apartments`, `/apartments/schulstrasse-i`, `/contact`, `/impressum`, `/gallery` → 200, no `x-robots-tag`
   - `robots.txt` → `Allow: /`; `sitemap.xml` → 200
   - one real enquiry arrives in the mailbox
5. Submit `https://bolagio-residences.de/sitemap.xml` in Google Search Console

**Rollback:**
- `npx wrangler rollback --env production` restores the previous version instantly.
- Detaching the custom domain restores the old state (DNS keeps the mail records).
- **New bookings cannot start, whatever happens**, because `DIRECT_BOOKING_ENABLED=false` and `is_bookable=false`.
- Existing reservations and payment reconciliation live in Supabase and Beds24, and a Worker rollback does not touch them.

---

## J. GO / NO-GO matrix

| # | Area | Verdict | Blocker → owner → next action |
|---|---|---|---|
| 1 | Public website | **GO (code)** | Ships with Release A once F-1/F-2/F-10 are done |
| 2 | Premium design | **GO** | Optional copy decision C-1 (owner) |
| 3 | Mobile experience | **GO** | 15 pages × 9 widths (320–1920 px) with no overflow; gallery controls 44 px |
| 4 | Performance | **GO** | Fonts self-hosted and preloaded; apartment pages −80 % image bytes; Worker 92.7 % of the Free limit → **watch** (F-2.4) |
| 5 | Security | **GO** | Admin noindex + session gate, webhook signatures, HMAC n8n contract, no secrets in the repo, fail-closed config |
| 6 | SEO | **GO** | Production indexable with canonical, sitemap and structured data; staging, preview and admin noindex (verified LIVE on staging) |
| 7 | Legal information | **NO-GO** | Impressum shows 2 pending items (G1, G2) → owner + counsel → decide, then I enter the text |
| 8 | Business email | **GO for mail; NO-GO as an operational channel** | Mail is LIVE (M365 MX/SPF/DKIM/DMARC). Monitoring is unconfirmed (F-7.2), and the n8n sender is not configured (H). |
| 9 | Accommodation enquiries | **GO (conditional)** | The forms work. Confirm the `contact-allinone` workflow and its mailbox (F-6.1) → owner |
| 10 | Beds24 | **GO for reads/import (LIVE); NO-GO for production** | No production token (F-4.1/4.2), webhook still pointing at staging (F-4.4), intermittent 403 (K-4) → owner |
| 11 | PayPal | **NO-GO** | No sandbox or live app/webhook (F-3) → owner → then the §23 run |
| 12 | Direct booking | **NO-GO** | Rows 7, 10, 11 + G3–G6 approvals + the §23 run + `fees[]` check (D) → owner |
| 13 | Confirmation emails | **NO-GO** | n8n not activated (F-6.2), SMTP credential → owner |
| 14 | Admin | **GO on staging; NO-GO on production** | Production needs `SUPABASE_URL` + secrets (F-2.3, F-5.1) → owner |
| 15 | Finance | **GO with a procedure** | Prior-entity guard missing (K-5) → follow the procedure; accountant ruling (G12) → owner |
| 16 | Production Worker | **NO-GO (authorisation only)** | F-10.1 → owner |
| 17 | Production domain | **NO-GO** | F-1, F-2.1/2.2 → owner |
| 18 | Gallery landing page | **GO with Release A** | Shows "Ausstellung wird vorbereitet" until works are published |
| 19 | Gallery artwork publication | **NO-GO until 9 Dec content** | Sheet, photos, permissions, price wording (F-9) → owner, then a 5-minute import |
| 20 | Gallery enquiry delivery | **NO-GO** | n8n workflow + 2 secrets (F-6.3) → owner |

(Twenty rows: the nineteen requested, with "Beds24" split from "Direct booking" so that neither hides the other.)

---

## K. Beds24 live-account addendum — verified findings

### K-1. Credentials (answers to your seven questions)

1. **What staging uses:** a refresh token in the Cloudflare secret `BEDS24_REFRESH_TOKEN --env staging`. The Worker exchanges it at `GET /authentication/token` and caches the access token per isolate. That is the only Beds24 credential the code reads (`lib/booking/config.ts`, `lib/integrations/beds24/auth.ts`).
2. **What production will use:** its own refresh token (`--env production`). **None exists yet**, which matches your audit. The docs require it to be separate from staging's.
3. **Keep-alive:**
   - Supabase pg_cron calls the staging Worker hourly (`reservation_sync` at :07) and every 30 minutes (`inventory_sync`).
   - LIVE: 24 sync runs per day; the last successful Beds24 calendar read today was at 13:30.
   - The refresh token's 8 Jan expiry fits continuous use.
   - Nothing keeps the long-life "Staging Read Sync" token alive. Its 20 Dec expiry suggests last use around 21–22 Sep, which is when the webhook and platform work happened, probably from a one-off tool.
4. **Scopes for the full lifecycle** (confirm the names in the invite dialog):
   - `read:inventory`
   - `read:bookings`, `read:bookings-personal`, `read:bookings-financial`
   - `write:bookings`, `write:bookings-personal`, plus `write:bookings-financial` if Beds24 requires it for `price` on a new booking
   - optional `read:properties`
   - **Not needed:** inventory/property/account/channel writes.
5. **Expiry behaviour:** Beds24 refresh tokens expire after a period **without use**. The pattern above, a 30-day horizon refreshed by use, fits that. I could not confirm it from Beds24's documentation in this environment, so treat it as strong inference, not fact.
6. **Separate production credential:** yes (F-4.1).
7. **Missing or over-broad:**
   - Missing: the production token.
   - Unused: the long-life token (F-4.5).
   - Unknown: the staging token's scope set. `GET /authentication/details` shows it, and the read-only workflow can print it without the value.
   - No IP allow-listing is assumed anywhere. Worker egress IPs are not static, so do not IP-lock a token.

### K-2. Webhooks: why the dashboard showed none

The repository's hook is **per property** ("Booking Webhook" in each property's settings), not an account-level webhook list. **LIVE proof that it works:**
- 69 Beds24 deliveries in `bolagio_integration_events` (22 Sep – 6 Dec 2026), all processed, 17 in the last 30 days, the last one on 6 Dec 16:16.
- They reach the **staging** Worker.

So: do **not** create another subscription. At the production cut-over, repoint the existing per-property URL (F-4.4). The docs that still said "not verified live" were corrected (`docs/beds24-contract.md`, `docs/beds24-webhook.md`).

### K-3. Pricing: how the website handles your rate structure

The website handles your rate structure without computing anything:
- Seasons, occupancy pricing, short-stay rules, weekly/monthly rates and the Apartment II derivation all live in Beds24. The website takes Offer 1 / Offer 2 `price` verbatim and re-verifies it twice before charging.
- **Booking.com "Per Day + Single" has no coupling to the website.** The Booking.com ids appear only as reference data.

Verified behaviours:
- 1–2 adults on 1 bedroom, 1–4 on 2 bedrooms; 3–4 on 1 bedroom refused before Beds24.
- Stays of 1–90 nights, capped by the approved withdrawal limit.
- A no-offer rule now gets correct copy (fixed today).

Open items:
- the `fees[]` double-count risk (D);
- children are sent as adults (harmless today);
- test gaps for `numAdults` 1/3/4 verbatim, an occupancy-varying Offer 2, and a 30-night rate. Add these when Release B is scheduled.

No Beds24 price, offer, mapping or rate plan was touched.

### K-4. The intermittent 403 (since 24 Nov)

**LIVE facts:**
- 1–4 of 24 hourly runs per day fail with "Beds24 refused the credentials (HTTP 403)", even with a fresh access token.
- It is always the run that covers the **oldest backfill windows**, at the end of the 40-request budget (around request 38).
- The next rotation (about 3 h later) re-reads those windows successfully, so **no reservation data is lost**.

**Inference:** the pattern looks like a Beds24 rate or credit limit, or a scope limit on very old bookings, more than a dead credential.

**Now instrumented:** from `3d7c7d5`, every run records `failedTasks` (window | unit @ budget left).

**Your check:**
- Beds24 → Settings → Marketplace → API → **API usage / credit log** for the failing hours (06:07 and similar).
- Optionally Workers Logs (F-2.5).
- If credits are the cause, lowering the sync budget is a one-line config change; tell me and I will make it.

### K-5. Finance: Booking.com invoices from the previous entity

**Verified in code:**
- The Booking.com statement importer has **no entity, LEID or property column and no cut-over date**. A nextbnb-era file (LEID 13602883) would validate and post into the GmbH ledger on the check-out month.
- There is no commission-invoice importer. Invoices are documents only and create no ledger entry.
- The VAT and income views read Beds24 stays with no date floor, so August and early-September 2026 stays already appear in GmbH figures.

**Your procedure until the accountant rules (no code change needed):**
1. Do not stage or commit any Booking.com statement, payout or invoice file dated before the GmbH contract (LEID 16754286).
2. Keep the August invoices outside the system, or upload them as documents of type `other`, **unlinked**, with the note "nextbnb GmbH (LEID 13602883) — prior entity, pending accountant decision".
3. Get the Steuerberater's written ruling on August–September 2026, including any Vorgesellschaft phase (G12).
4. Once agreed, lock 2026-08 and earlier in Money → Settings → Periods. Any posting there then fails loudly.
5. Do not file VAT for August or September from the current views without the accountant's confirmation.

**Proposed guard (not built; it needs a migration, a rollback script and your approval):**
- an effective-dated `entity_start_date` policy;
- statement rows before it kept as evidence and never posted;
- a ledger guard;
- a date floor in the views;
- an `out_of_scope` batch status.

It would extend the existing finance system, not add a new one.
