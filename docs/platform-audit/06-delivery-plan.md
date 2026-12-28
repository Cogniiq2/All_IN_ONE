# 6 — Delivery plan

This document covers the brief's §23–§27 and deliverables 24–30. **Nothing in it is executed until the owners have
reviewed decisions D-1…D-9 (README §3).**

## 6.1 Status buckets (brief §23)

| Bucket | Items |
|---|---|
| **Implemented and verified** (V-test / V-live) | Atelier schema isolation + security tests (81/81); capacity race tests; Stripe SDK verification on the raw body; Residences booking core state machine + DB tests; fail-closed environment config; preview mode refused in production; noindex on all non-public routes; enquiry route + n8n contract (180 tests); production gates `false` (V-live); staging preview deployed and remotely checked |
| **Implemented, not externally verified** | Residences Stripe/PayPal sandbox end-to-end (R-12); Beds24 confirmed write + cancellation (R-11); Atelier Stripe test-mode run against a real project; Resend sending; n8n booking package (never active); Galerie n8n workflow (unversioned) |
| **Needs configuration** | `workers_dev: false` (C-03); Cron Triggers (F-04); Resend domain; Stripe webhook endpoints; WAF rate rules; separate staging enquiry workflow (E-09); n8n retention settings |
| **Needs improvement** | A-03, A-08, A-09…A-16, A-30, C-02, C-04, C-06, C-08, C-10, E-02, E-07, E-11, I-02, O-01, R-06, R-07, R-13, R-15, R-23 |
| **Needs new implementation** | A-01 + R-01 + R-02 fixes (migrations), reconciliation jobs (A-04, M-01, M-02), scheduler, shared mail module + delivery webhooks, enquiry ledger, ops events + incidents, MFA, ticket page + `.ics`, payment-pending email, Control tabs, W5 digest |
| **Needs owner approval** | D-1…D-9; any purchase; DNS; live provider accounts; migration #16 (G6) |
| **Needs legal or tax advice** | VAT rates (Atelier tickets incl. drinks? bundle), invoices, ticket conditions, AGB/withdrawal/cancellation (R-08), retention periods, marketing consent, image rights, refund promise in email B |
| **Needs paid infrastructure** | Supabase Pro org (2 projects), Workers Paid, optional Resend paid tier later, optional uptime-monitor paid tier |
| **Can be done without Supabase Pro** | see 6.6 (most engineering work) |
| **Should be postponed** | wallet passes, PDF tickets, reserved-seat waitlist offers, `/en` URLs + umbrella domain migration, post-event survey, CRM-style customer view, PITR, café (Chapter IV) |

### Unnecessary or over-engineered (challenge, including my own work)

| Item | Verdict |
|---|---|
| Residences guest mail through n8n (my earlier design) | **Replace.** Two queues for one email, personal data in n8n, no delivery truth |
| Six-workflow n8n booking package as designed | **Narrow.** The pump becomes ops-only; Guest Message retires |
| Separate SMTP credential "BoLaGio SMTP" | **Remove** with the n8n guest transport |
| `PAYMENT_ENABLED` legacy constant in `brand.ts` | **Deleted** 2026-12-28 (it had no reader). It is a second "gate" that is not a gate |
| `bolagio-preview` Worker | **Delete** (stale since September; owner action) |
| Original `drink-paint` Worker | **Disable** the public route (D-9) |
| Finance: 18 sections before any live money | **Keep, don't extend.** It is built; adding more sections before real data would be speculative |
| Pg_cron staging SQL with a DB-stored secret | **Retire** in favour of Worker cron (R-20) |
| A generic "replay webhook" button | **Do not build.** Re-fetch-and-reapply only (04 §4.5) |

## 6.2 Test strategy (deliverable 24)

| Layer | Tooling | What it proves | Runs |
|---|---|---|---|
| Unit | Vitest | pure logic: sanitiser, alert→incident mapping, template render (facts present in HTML **and** text), availability gating, HMAC v2 canonical string | every commit (CI) |
| SQL | `scripts/db-test.sh`, `scripts/atelier-db-test.sh` (real Postgres) | migrations, invariants (A-01, R-01, R-02 regressions), concurrency (claim lease, capacity), grants, rollback losslessness | every commit (CI) |
| Integration (mocked providers) | Vitest + recorded fixtures + Stripe SDK `generateTestHeaderString` + Svix test signatures | webhook paths end-to-end into a local DB: duplicates, out-of-order events, bad signatures, unknown types | every commit |
| Contract | byte-compare n8n JSON (existing), URL pin test (adopted from SVH) | workflows match the generator; staging never points at production | every commit |
| Browser | Playwright (54 existing) + email render screenshots at 600/375 px | public flows, Control flows, no horizontal overflow, noindex | CI |
| Provider sandbox | Stripe test mode (both accounts), PayPal sandbox, Resend test domain, Beds24 approved test window | the real APIs behave as the mocks assume | manual, per phase, with recorded evidence |
| Chaos (staging only) | stop n8n; revoke the DB key temporarily; block Resend via a bad key; delay webhooks (Stripe CLI `--forward-to` with a pause) | the scenario table in 03 §3.5 | Phase 8 |
| Restore drill | restore the latest dump into a scratch project, run `verify.sql` + reconciliation against it | backups are usable, RPO/RTO measured | Phase 9, then quarterly |

**Rule.** Tests are never weakened to get green CI (standing instruction). A provider behaviour that differs from
the mock is fixed in the mock **and** the code, and the sandbox evidence is attached.

## 6.3 Acceptance matrix (brief §26)

**GO** = all evidence is present and matches. **NO-GO** = any listed failure.

| # | Scenario | Expected outcome | Evidence | NO-GO if |
|---|---|---|---|---|
| 1 | Accommodation booking | quote from Beds24 → hold → PayPal/Stripe → verified webhook → finalised in Beds24 `confirmed` → confirmation delivered | DB rows (hold, payment event, booking `confirmed`), Beds24 booking id, Resend `delivered`, timeline screenshot | confirmation before verification; any manual step |
| 2 | Atelier booking | checkout → `checkout.session.completed` verified → order `paid` → tickets = quantity → email A delivered | order + tickets + stripe_events rows; Resend delivered; ticket page renders | tickets ≠ quantity; email before `paid` |
| 3 | Artwork enquiry | stored → ack to the guest → notification to the team → Control record | enquiry row; 2 deliveries `delivered` | no row; success shown without a row |
| 4 | Private event enquiry | same as 3, Atelier ledger | same | same |
| 5 | Duplicate webhook | second delivery is a no-op, 200 | one state change; event count 2, applied 1 | second email, second ticket set |
| 6 | Missing webhook | reconciliation finds the paid session within 15 min, opens P0, or the re-fetch applies it | incident row; timeline | paid money unseen > 30 min |
| 7 | Failed payment | hold released at expiry; no tickets; no confirmation; guest may retry | order `expired`/`failed`; no outbox confirmation | capacity leaked |
| 8 | Abandoned checkout | session expires; hold released; seats back | seat count before/after | seats stuck |
| 9 | Email delivery failure | retry with backoff → `dead` after N → P1 | delivery attempts, incident | silent loss; suppressed on transient error (A-03 regression) |
| 10 | Email bounce | webhook `bounced` → delivery `bounced` → P1 on transactional; address suppressed for that kind | mail_events row, incident | shown as "sent" |
| 11 | Email retry | resend from Control creates a new delivery linked by `resend_of`; audit entry | rows + audit | old row mutated; no audit |
| 12 | Duplicate email prevention | lost provider response → retry with the same idempotency key → one message | Resend log shows one id | two messages |
| 13 | Event reminder | T-24 h reminder to paid + partially refunded holders, once | deliveries; heartbeat | duplicates; missed group |
| 14 | Sold out | last seat sold → checkout refuses; "Ausverkauft"; JSON-LD `SoldOut`; waitlist offered | page + API response | oversell |
| 15 | Concurrent checkout | N parallel checkouts for the last seats → exactly the capacity succeeds | DB race test + staging run | capacity exceeded |
| 16 | QR issuance | one unique code per ticket; QR decodes to the code only; ticket page shows the same | test + manual scan | code reused; personal data in QR |
| 17 | Duplicate QR scan | second scan → "bereits eingecheckt um …", no second check-in row | check-in table | double admission |
| 18 | Refund initiated | Control shows "requested/pending"; ticket invalidated per policy; no "completed" wording | refund row `pending`; email copy | "erstattet" before the provider confirms |
| 19 | Refund completed | provider `succeeded` → refund `succeeded` → email "completed" → finance posting | webhook + rows + delivery | amount mismatch accepted (R-01 regression) |
| 20 | Refund failure | provider `failed` → P1; no guest "completed" email | incident; email absent | silent |
| 21 | n8n outage (staging, 30 min) | bookings, tickets, guest mail unaffected; watchdog/external monitor pages "n8n silent" | monitor alert; deliveries continue | any guest-facing failure |
| 22 | Database outage (staging) | checkout answers 503, no partial state; recovery automatic; provider redelivery applied | logs; reconciliation clean afterwards | money without order after recovery |
| 23 | Unauthorized access | anon/authenticated keys cannot read any BoLaGio/Atelier table; revoked operator loses access on next request; MFA required | advisor output; revocation test; login test | any read succeeds |
| 24 | Cross-environment contamination | staging keys refused in production config; staging workflows cannot reach production URLs; staging mail only to authorised test inboxes | config tests; URL pin test; Resend log | any crossing |
| 25 | Financial reconciliation | daily report: provider totals = ledger totals; fees imported and labelled verified; estimates labelled | report + zero open P0/P1 | unlabelled estimate; unexplained difference |
| 26 | Complete traceability | for a random order, booking and enquiry: one Control screen shows every step from 1–4 with provider references in < 10 s | screenshot + timing | any step only visible in a provider dashboard or n8n |

**Launch GO per division** = every scenario relevant to that division is GO, **plus** the blockers in 6.4 are closed.

## 6.4 Production launch blockers (deliverable 29)

| Division | Blockers (IDs from 03) | Acceptance |
|---|---|---|
| **Atelier sales** | A-01, A-02 (scheduler), A-03, A-04/M-02 (reconciliation), A-05 (Turnstile + caps + WAF), A-07 (email B), A-08 (honest cancellation), A-06/F-12 (VAT line, receipt), A-30, C-01 (MFA), C-02, C-03, E-19 (Resend DNS), I-01 (dedicated project), I-04 (backups), I-05 (Workers Paid), S-03 (media), O-02; owner/legal: ticket conditions, VAT rate, sender address, Stripe live account + webhook | matrix 2, 5–20, 23–26 GO on staging with a real Atelier project + Stripe test mode |
| **Residences direct booking** | R-01, R-02, R-03, R-04 (#16, production DB), R-05, R-09, R-10, R-11, R-12, E-02, E-03, M-01, C-01…C-03, I-04, I-05; legal R-08 | matrix 1, 5–12, 18–26 GO |
| **Control in production** | C-01, C-02, C-03, C-06, O-01, production DB | matrix 23 GO; audit-log immutability test |
| **Enquiries (live now)** | E-01 (ledger) is the top business risk today; E-04, E-07, E-09, E-14 | matrix 3, 4 GO |

## 6.5 Owner-only actions (deliverable 28)

| # | Action | Needed for | Phase |
|---|---|---|---|
| O-1 | Approve D-1…D-9 | everything | now |
| O-2 | Confirm "G6 done" (migration #16 recovery config); then the G7 preflight + final approval | Residences | independent |
| O-3 | Replace the accommodation Stripe staging secret (pending from before) | R-12 | 8 |
| O-4 | Create the "BoLaGio GmbH" Supabase org, Pro plan, two projects (EU, Frankfurt) | I-01, Atelier | 7 |
| O-5 | Confirm or upgrade to Workers Paid | I-05 | before 7 |
| O-6 | Create a Resend account (EU region), add `mail.bolagio-residences.de`, publish its DKIM/SPF/MX records; confirm sender addresses | E-19 | 2 → 7 |
| O-7 | Set `workers_dev: false` approval + a WAF rate-limit rule for `/admin/login`, `/api/*/checkout`, enquiry routes | C-03, A-05 | 3 |
| O-8 | Cloudflare Turnstile site (free) | A-05, E-14 | 3 |
| O-9 | External uptime monitor account (free tier, e.g. UptimeRobot / Better Stack) | E-12 | 4 |
| O-10 | n8n facts (01 §1.9 checklist): hosting, version, retention, 2FA, DPA, encryption-key backup; import W1–W6 when ready; export the Galerie workflow until it retires | E-06, E-08 | 4 |
| O-11 | Stripe live accounts: Atelier webhook endpoint `/api/atelier/webhooks/stripe` (live), restricted `rk_` key, receipts **off** | Atelier | 10 |
| O-12 | Tax adviser: ticket VAT (incl. bundled drinks/materials), invoice duty, Kleinunternehmer N/A check, Airbnb/Booking.com treatment | A-06, M-07, R-10 | 6 |
| O-13 | Lawyer: ticket conditions, AGB, withdrawal notice (§312g BGB exception for leisure events with a date), cancellation policy, privacy notice update (Resend, Stripe Atelier, Turnstile), marketing consent, image releases | R-08, A-23, S-03 | 6/9 |
| O-14 | Response-time promise (D-8); refund commitment wording in email B; per-format "included" list | emails | 2 |
| O-15 | Photography session + model releases + Galerie rights (03 shot list) | S-03 | 6 |
| O-16 | Retention periods (`NEEDS CONFIRMATION` items) | A-17/I-10 | 9 |
| O-17 | Delete `bolagio-preview`; disable `drink-paint` workers.dev | I-06, I-07 | any |
| O-18 | Shared Auth: disable public sign-ups / enable leaked-password protection on ALL IN ONE **after** checking the other Cogniiq apps (affects them) | C-05 | 3 |
| O-19 | Decide the storage buckets `document`, `invoices`, `reports` ownership | I-03 | 7 |
| O-20 | Confirm someone reads the DMARC `rua` reports | email | 7 |

## 6.6 Work possible without Supabase Pro (brief §24; deliverable 27)

All of these run against the local Postgres stack (`scripts/test-stack.sh`) and the staging preview. None touches
ALL IN ONE or SV Heinersreuth, and preview mode stays refused in production.

| Area | Work |
|---|---|
| Correctness migrations | A-01, R-01, R-02, I-02 as new migrations + rollbacks + `verify.sql` assertions + DB tests (applied to production databases only after approval) |
| Email | shared layout + design system; all templates A–J and Residences/Galerie restyle; text parts; render tests; ticket page + `.ics`; Resend webhook route (Svix) with fixtures; delivery states |
| Scheduler | `worker-entry.ts` + dispatcher + heartbeats; local `wrangler dev --test-scheduled` runs; **not** enabled in `wrangler.jsonc` for production until approved |
| Observability | ops events + incidents migrations, sanitiser, writer; health states incl. unknown; `/api/health/live`; version metadata |
| Control | incidents, inbound events, communications, automations tabs; timelines; enquiry inbox — all rendered against preview fixtures (labelled demo data) on staging |
| Reconciliation | Stripe/PayPal reconciliation jobs with recorded fixtures; fee postings |
| Security | MFA (aal2), per-page authorisation, session revocation, CSV escaping, JsonLd escaping, HMAC v2, `sk_live_` refusal, audit-log revokes, widened isolation test, Turnstile integration (test keys) |
| n8n | W1 narrowing, W3/W4 extensions, W5 digest, HMAC v2 nodes, URL pin test; generated JSON only, nothing imported |
| SEO and media | A-30/F-11 availability gating, og:image + metadata fixes, Event schema fixes, `@id` graph, internal links, Galerie 26 band image slot, image pipeline |
| Docs | provider setup runbooks (Resend, Stripe Atelier, Turnstile, monitor), incident runbooks, restore drill procedure |
| Enquiry ledger | migration + route changes + Control inbox **built and tested locally**; going live needs a production database (core) — on ALL IN ONE it would be the only acceptable interim if the owners explicitly approve that migration, otherwise it waits for `bolagio-core` |

**Preview separation** stays as built: `ATELIER_PREVIEW` is labelled demonstration data with every write refused,
and it is refused when `APP_ENV=production`. New Control screens receive a preview data source the same way, never
a fallback to a shared database.

## 6.7 Recurring costs (deliverable 25)

List prices are approximate as of the audit date. **Verify before purchase.** Purchases are owner actions.

| Item | Today | Target | Monthly (approx.) | Why |
|---|---|---|---|---|
| Cloudflare Workers | Free? (unverified) | Paid | ~$5 | CPU and bundle limits; cron |
| Supabase | Free (shared, at the 2-project limit) | Pro org + 2nd project compute | ~$25 + ~$10 | backups, isolation, no pausing |
| Resend | — | Free (3,000/month, 100/day) → Pro if volume grows | $0 → ~$20 | delivery webhooks, suppression |
| Uptime monitor | — | free tier | $0 | independent watchdog |
| Turnstile | — | free | $0 | bot protection |
| Off-site backups | — | R2 (10 GB free) or existing storage | ~$0–1 | nightly encrypted dumps |
| n8n | existing (cost unknown, owner/Cogniiq) | unchanged | — | — |
| M365 | existing | unchanged | — | — |
| **Total new** | | | **≈ $40–45 / month** (≈ €37–42) | |

Not recommended now: PITR (~$100/month), Postmark (only if Resend deliverability disappoints), wallet passes
($99/year), a paid status page.

## 6.8 Priorities and dependencies (deliverable 26)

```mermaid
flowchart TD
  D[Owner decisions D-1..D-9] --> P2 & P3 & P4 & P5
  P0fix[P0/P1 correctness migrations<br/>A-01 R-01 R-02] --> P8
  P2[Phase 2 Email system] --> P4
  P3[Phase 3 Ops events, incidents, scheduler, health] --> P4 & P5
  P4[Phase 4 n8n W1–W6] --> P8
  P5[Phase 5 Control] --> P8
  P6[Phase 6 Media, SEO, legal inputs] --> P10
  P7[Phase 7 Supabase org/projects, providers, DNS] --> P8
  P8[Phase 8 E2E staging verification] --> P9[Phase 9 Security, legal, ops sign-off] --> P10[Phase 10 Controlled launch]
```

**Order of engineering work:**

1. The two P0s and R-02 come first. They are small and independent of every decision.
2. Then the scheduler and the ops-event foundation (Phase 3), because email delivery states, reconciliation and
   Control all write into them.
3. Then email (Phase 2) and reconciliation.
4. Control and n8n follow.

## 6.9 Roadmap (brief §27; deliverable 30)

Effort is in engineering days for one developer working with me, excluding owner waiting time.

| Phase | Content | Depends on | Effort | Risk | Acceptance | Business value | Parallel with |
|---|---|---|---|---|---|---|---|
| **1** Architecture audit and gap analysis | this report | — | done | — | owners approve D-1…D-9 | shared picture; launch blockers known | — |
| **1b** Correctness fixes | A-01, R-01, R-02, A-03, A-30 (migrations + code + tests) | — | 2–3 | low (additive migrations) | DB + unit tests; matrix 5, 18–20 regressions | removes the two money defects | 2, 3, 6 |
| **2** Premium communication | shared layout, all templates (A–J, Residences, Galerie), text parts, ticket page + `.ics`, Resend webhook + delivery states, render tests | D-3, D-6, D-8, O-14 | 6–8 | medium (client rendering) | render screenshots Gmail/Apple/Outlook (Litmus-free: real test inboxes); matrix 9–12 with mocks | guest trust; fewer "where are my tickets" contacts | 3, 6 |
| **3** Event observability | ops events, incidents, sanitiser, scheduler + heartbeats, health states, reconciliation jobs, fee postings, version display, enquiry ledger | D-1, D-4 | 8–10 | medium | matrix 6, 25, 26 with fixtures; unknown never green | no silent failures; verified fees | 2, 6 |
| **4** n8n | W1 narrowing, W3/W4/W5/W6, HMAC v2, URL pin, external monitor, retire Guest Message | 3, O-9, O-10 | 3–4 | low | matrix 21 on staging; digest received | owner sees the day at a glance | 5 |
| **5** Control | navigation regroup, enquiry inbox, incidents, inbound events, communications, automations, timelines, profitability tab, MFA, per-page auth, session revocation | 3 | 8–10 | medium | matrix 23, 26; phone usability check | understand any order in seconds | 4 |
| **6** Photography, SEO, commercial prep | shoot, image slots + pipeline, og:image, schema, internal links, keyword copy (no invented volumes), legal/tax inputs | O-12, O-13, O-15 | 3–4 (eng.) | low; owner lead time is the risk | Lighthouse ≥ previous; rich-result test; no indexable demo route | discoverability; conversion | 1b–5 |
| **7** Dedicated Atelier Supabase + real providers | create projects (owner), apply migrations with preflight/verify, Resend domain, Stripe test-mode endpoints, Turnstile, Workers Paid | O-4…O-8 | 2–3 | medium (configuration) | `verify.sql` green; advisors clean; secrets per environment | real isolation; backups | — |
| **8** E2E staging verification | full matrix on staging with sandbox providers; chaos tests; Beds24 test window | 2–5, 7 | 4–5 | medium | all 26 rows GO (staging) | evidence instead of assumption | — |
| **9** Security, legal, ops sign-off | restore drill, security review, legal texts published, runbooks, retention jobs | 8, O-13, O-16 | 2–3 | low | signed checklist; RPO/RTO measured | defensible launch | — |
| **10** Controlled launch | production deploy (approval), Atelier sales for one edition with a capped capacity, monitored 72 h; Residences direct booking separately later | 9 + explicit owner approval per gate | 1–2 | controlled | first real orders reconcile to the cent; zero P0 | revenue | — |

**Total engineering:** ≈ 40–52 days. Phases 1b, 2, 3 and 6 can start immediately in parallel, and none of them needs Supabase Pro.

**Fastest safe path to the first Atelier sale:** 1b → 3 (scheduler and reconciliation part) → 2 (A, B, C, D, H) → 5 (MFA and auth only) → 7 → 8 (Atelier rows) → 9 → 10. That is ≈ 25–30 days plus owner lead times.

**Highest-value thing to do first for the business as it runs today:** the enquiry ledger with acknowledgement emails (E-01, E-04). Enquiries are the only live revenue channel.
