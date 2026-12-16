# BoLaGio platform audit — architecture, automation, guest experience, operations

**Date:** 2026-12-16 · **Branch:** `claude/bolagio-success-screens` @ `9bf7625` · **Type:** read-only audit and target
architecture. Nothing in this audit changed code, configuration, databases, providers or DNS.

This is the entry point. The audit is split into seven documents so each can be reviewed on its own:

| # | Document | Covers (brief §) |
|---|---|---|
| 0 | this file | executive summary, top findings, decisions requested, launch blockers, owner-only actions |
| 1 | [01-current-state.md](01-current-state.md) | architecture today, component and integration inventory, endpoints, webhooks, scheduled jobs, n8n workflows, integration verification matrix (§3, §4, §11, §12, deliverables 2–4, 23) |
| 2 | [02-journeys.md](02-journeys.md) | every customer journey — Residences, Galerie 26, Atelier — with failure modes and recovery (§6, deliverables 6–8) |
| 3 | [03-findings.md](03-findings.md) | the full finding register: observability, finance, security, reliability/DR, SEO, media (§10, §12, §15, §19–22, deliverables 9–13) |
| 4 | [04-target-architecture.md](04-target-architecture.md) | architecture A/B/C comparison, recommendation, operational event model, n8n target inventory, Control, alerting, health (§5, §10, §11, §13, §14, §17, §18, deliverables 14–18, 21, 22) |
| 5 | [05-communications.md](05-communications.md) | email inventory, unified email system, provider strategy, DNS, ticket delivery, the Atelier email journey A–J, visual concepts (§7–§9, deliverables 5, 19, 20) |
| 6 | [06-delivery-plan.md](06-delivery-plan.md) | test strategy and acceptance matrix, costs, priorities, Supabase-free work, owner actions, phased roadmap (§23–§27, deliverables 24–30) |
| — | [email-concepts/](email-concepts/) | rendered visual concepts of the three most important guest emails (concept only, demo data) |

## How to read the evidence labels

Every claim carries one of these labels. Nothing is marked as working merely because its source file exists.

| Label | Meaning |
|---|---|
| **V-code** | Verified by reading the code at the cited path and line |
| **V-test** | Verified in code **and** covered by a named test that passes |
| **V-live** | Verified today against a live system, read-only (Cloudflare API, public HTTP, DNS, Supabase advisors) |
| **V-deploy** | Verified as deployed (the deployed version carries it) |
| **Sim** | Behaviour exercised only against a local simulator or fixture |
| **Doc** | Stated in repository documentation, not re-verified |
| **Assumption** | Inference — must be verified before it is relied upon |
| **Missing** | Functionality that does not exist |
| **Owner** | Only the owners can do or confirm it (accounts, dashboards, legal, money) |

## How the audit was done

- Six parallel read-only code audits (Atelier, Residences booking, n8n/email/enquiries, Control/finance/security,
  SEO/media, and the SV Heinersreuth reference), then a synthesis. The most consequential claims were
  re-verified by hand at the cited lines; those are marked as verified in [03-findings.md](03-findings.md).
- Live read-only checks on 2026-12-16:
  - **Cloudflare API:** Workers, deployments, cron schedules, secret *names*, custom domains and workers.dev exposure.
  - **Public HTTP:** production and staging.
  - **DNS:** email authentication records, via `dns.google`.
  - **Supabase:** security advisors for the shared "ALL IN ONE" project.
  - **Staging:** the Atelier preview check, run against the live Worker.
- Tests run: `tests/atelier` (81/81) and seven n8n/email/enquiry suites (180/180). The full suites passed on
  9bf7625 in the previous session (1648 unit, 159 integration, 54 Playwright).
- **Not available to this audit** (stated wherever it matters): the live n8n instance, the Stripe, PayPal,
  Beds24 and Resend dashboards, the Microsoft 365 tenant, and production database contents. Section 1.9 of
  [01-current-state.md](01-current-state.md) lists the exact manual verification procedure for each.

---

## 1. Executive summary

**The core is better than most systems of its size. The edges are where money, guests and trust will leak.**

The authoritative parts are architecturally sound. That covers booking state machines, payment verification,
ticket inventory, database privilege isolation and fail-closed configuration. They are tested at the SQL level,
including races. n8n is correctly kept out of financial authority.

That is a materially stronger foundation than the SV Heinersreuth model. There, n8n holds a service-role key,
13 unauthenticated browser webhooks start money movements, and n8n's execution history is the only audit
trail.

What is **not** yet production-grade is everything that happens *around* a correct state transition:

1. **Nothing is scheduled.**
   - No BoLaGio Worker has a cron trigger (V-live).
   - All six n8n booking workflows are `active:false` in the repository.
   - The only schedule file covers staging accommodation jobs.
   - Atelier reminders would never send. Outbox retries, hold expiry and reconciliation only happen when
     unrelated traffic triggers them.
2. **Guest communication is not premium yet, and in places it is incorrect.** There are three unrelated
   email palettes, none matching the site. Specifically:
   - The Residences booking confirmation's HTML part is the raw plain text, so legal text collapses into
     one paragraph in HTML mail clients.
   - Residences and Galerie 26 enquirers receive **no acknowledgement**.
   - No guest email exists for cancellation, refund, failed payment or "payment received, confirmation
     pending".
   - The Atelier cancellation email promises a refund the system does not perform.
   - The Residence Privileges sign-up tells guests "we sent you an email" — nothing is ever sent.
3. **"Sent" means "a provider accepted an HTTP request".** No provider delivery webhook exists anywhere:
   no delivered, bounced, complained or suppressed states.
4. **Enquiries for the two divisions that earn money today have no system of record.** Residences and
   Galerie 26 enquiries live only in the `info@` mailbox: no record, no owner, no status, no follow-up
   deadline.
5. **Observability is per-subsystem, not per-customer.** The accommodation side has good ledgers and an
   alert model. The Atelier has its own. Neither is correlated with email delivery or n8n executions, and
   Control shows green ("Nothing is alerting.") when signals are *unknown*.
6. **The financial picture is incomplete.**
   - Stripe and PayPal fees are hard-coded to 0 in the ledger.
   - There is no Stripe reconciliation for the Atelier.
   - Atelier revenue is absent from Finance.
   - There is no receipt or invoice for Atelier tickets, and the confirmation omits the VAT rate and amount.
7. **Security is solid at the database layer and thin at the edge.**
   - Control has no MFA (Supabase MFA is silently bypassed).
   - 37 of 41 Control pages authorise only in the layout, so a revoked operator keeps read access for up to
     12 h.
   - Production exposes `/admin/login` on `workers.dev`, outside any WAF rule.
   - Rate limits are per-isolate memory only.
8. **The shared "ALL IN ONE" Supabase project is not a fit for BoLaGio production.**
   - It holds other Cogniiq applications, including 8 anon-callable SECURITY DEFINER functions (none BoLaGio's).
   - BoLaGio's service-role key reaches them.
   - On the Free plan it has no automatic backups.

I found **two financial-correctness defects (P0) and one recovery defect (P1)**. All three must be fixed before
the relevant sales open. None is exploitable today: Atelier sales are closed, direct booking is shut, and
Stripe on Residences cannot ingest until migration #16.

- **Atelier — a cancelled evening can still sell tickets** (V-code, verified by hand).
  - `atelier.cancel_edition` cancels pending orders but does not expire their open Stripe Checkout sessions.
  - `atelier.confirm_order_paid` never checks the edition's status.
  - Result: a guest paying in the remaining ~31 minutes is charged, receives valid tickets and a confirmation
    for a cancelled evening, and never receives the cancellation email.
- **Residences — refund evidence is adopted without an amount check** (V-code, verified by hand).
  - A Stripe `charge.dispute.funds_withdrawn`, or a dashboard refund of a different amount, can mark a decided
    refund as `completed`.
  - `bolagio_record_refund_outcome` never compares the amount with `refund_required_cents`.
- **Residences — stuck claims stop recovery** (P1; V-code, verified by hand).
  - Payment-event and reconciliation-job claims never expire.
  - A reconcile run killed mid-job leaves a paid-but-unfinalised booking permanently out of automatic recovery.

**Recommendation in one line:** keep the application as the sole authority (the current philosophy is right).
Then add five things:

1. One scheduler (Cloudflare Cron Triggers).
2. One app-owned transactional email system for all divisions, with provider delivery webhooks.
3. One durable enquiry ledger.
4. A common event envelope across the per-division ledgers, federated into a per-customer timeline in Control.
5. n8n repositioned as the operations layer: alerts, digests, watchdog, cleaning routing. It no longer
   carries guest personal data or sits on the critical path of a guest email.

This is Architecture **C**, detailed and justified in
[04-target-architecture.md](04-target-architecture.md). It reduces the n8n workflow count from 8 to 6. It
adds no new service apart from an email provider for Residences, which the Atelier already designed in.

## 2. Top findings (the 15 that matter most)

| # | Prio | Finding | Evidence |
|---|---|---|---|
| F-01 | **P0** | Atelier: tickets issued and money taken for a cancelled evening | V-code `supabase/atelier/migrations/20261216130000_atelier_admin.sql:64-98`, `…120000_atelier_core.sql:420-447`; untested |
| F-02 | **P0** | Residences: refund evidence adopted without amount check; dispute withdrawal treated as our refund | V-code `lib/payments/stripe/mapper.ts:244-256`, `lib/booking/payments.ts:958-966`, `supabase/migrations/20260921120000_platform_completion.sql:541-600` |
| F-03 | P1 | Residences: payment-event and reconciliation-job claims never expire (the alert still fires; automatic recovery stops) | V-code `supabase/migrations/20260917110000_booking_core_hardening.sql:927,1040` |
| F-04 | P1 | No scheduler anywhere: no CF cron triggers, n8n workflows inactive, Atelier cron endpoints never called | V-live (CF API: schedules `[]` on `bolagio`, `bolagio-staging`, `bolagio-preview`); V-code `n8n/workflows/*.json` `active:false` |
| F-05 | P1 | Atelier: a transient DB or QR error permanently suppresses the ticket email | V-code `lib/atelier/email/outbox.ts:51-59,108-118` |
| F-06 | P1 | Control: no MFA; Supabase MFA silently bypassed | V-code (no `mfa`/`aal` anywhere in `lib/admin`, `app/(admin)`) |
| F-07 | P1 | Control: 37/41 pages authorise only in layouts, so a revoked operator keeps read access to PII up to 12 h | V-code `app/(admin)/admin/(control)/layout.tsx:15`; 4/41 pages re-check |
| F-08 | P1 | Production `workers_dev: true` exposes `/admin/login` outside the zone WAF; login rate limit per isolate only | V-code `wrangler.jsonc:65`; V-live (`bolagio` workers.dev enabled) |
| F-09 | P1 | Residences/Galerie enquiries have no durable record, owner, status or acknowledgement | V-code `lib/enquiry/website.ts`, `n8n/website-enquiry/render.mjs:17` |
| F-10 | P1 | Residences guest email HTML part is the raw text (legal terms unreadable in HTML clients) | V-code `n8n/workflows/bolagio-guest-message.json:205-207` |
| F-11 | P1 | Atelier "Buchbar" badge and JSON-LD `InStock` while sales are globally closed (misleading offer) | V-code `lib/atelier/availability.ts:21-36`, `lib/atelier/seo.ts:61` |
| F-12 | P1 | Atelier: no receipt/invoice; confirmation lacks VAT rate/amount; no Stripe reconciliation | V-code `lib/atelier/email/templates.ts:29,121`; grep |
| F-13 | P1 | No delivery-status tracking for any email provider | V-code (no webhook route for Resend, Graph or SMTP) |
| F-14 | P1 | Shared ALL IN ONE project unfit for production: other tenants, no automatic backups, service key reaches Cogniiq tables | V-live advisors; `supabase/ops/bolagio_app_role.sql` not applied |
| F-15 | P2 | Control shows green when signals are unknown | V-code `app/(admin)/admin/(control)/system/page.tsx:67`, `operations/page.tsx:44` |

The full register is in [03-findings.md](03-findings.md): 2 P0, 30 P1, 46 P2, and about 25 P3/P4 items.

## 3. Decisions requested from the owners

| # | Decision | Recommendation | Why it matters |
|---|---|---|---|
| D-1 | Target architecture | **C** (app authority + shared email system + scheduler + event envelope + n8n as operations layer) | Everything below depends on it |
| D-2 | Database home for production | **BoLaGio GmbH Supabase Pro org** with two projects: `bolagio-core` (Residences, Galerie 26, Control, Finance) and `bolagio-atelier` | ALL IN ONE is shared, unbacked and multi-tenant; the Atelier needs its own project anyway |
| D-3 | Transactional email provider | **One API provider with delivery webhooks** (Resend fits, already integrated for the Atelier) on a sending subdomain, Reply-To the M365 mailboxes | Delivery truth, bounce handling, brand control; M365 stays for human correspondence |
| D-4 | Scheduler | **Cloudflare Cron Triggers** on each Worker (one multiplexed trigger), heartbeats in DB, n8n + an external monitor as watchdogs | Zero new infrastructure, environment-isolated, no secrets in the DB |
| D-5 | Workers plan | **Workers Paid** (about $5/month) before any production payment traffic | Free plan: 10 ms CPU per request (Stripe verification, QR rendering) and a 3 MiB bundle; we are at 2,589 KiB. The plan could not be verified (the token cannot read subscriptions) |
| D-6 | Ticket delivery | **Inline QR in email + secure mobile ticket page + .ics**; no PDF at launch | See [05-communications.md](05-communications.md) §5.4 |
| D-7 | Waitlist fairness | Launch with **ordered, batched, no-guarantee notification**; reserved-seat offers later | Avoids overselling and false promises without new inventory states |
| D-8 | Enquiry response-time promise | The owner sets the number (e.g. "within one working day") | It appears in three acknowledgement emails |
| D-9 | The old `drink-paint` Worker | Disable its workers.dev route (owner action) | It is the original Atelier site, still publicly reachable at `drink-paint.<account>.workers.dev` |

## 4. Production launch blockers, per division

Full detail with acceptance criteria is in [06-delivery-plan.md](06-delivery-plan.md) §6.4.

- **Atelier sales:**
  - Engineering: F-01, F-04, F-05, F-11, F-12, hold-DoS protection (Turnstile + WAF), the payment-pending
    guest email, the honest cancellation email, MFA (F-06), reconciliation.
  - Infrastructure and owners: dedicated Supabase project; Resend domain and DNS; Stripe live account and
    webhook; ticket conditions; VAT rate from the tax adviser; sender address; media.
- **Residences direct booking:**
  - Engineering: F-02, F-03, F-10, migration #16, a production database, guest emails for
    cancellation/refund/failure, check-in instructions, refund execution proven in sandbox.
  - Owners and legal: the legal registries (AGB, cancellation policy, withdrawal notice, privacy, price
    completeness).
  - Live proof that Beds24 accepts a `confirmed` write and a cancellation.
- **Control in production:** F-06, F-07, F-08, a production database, audit-log immutability.
- **Enquiries (live today):** F-09 is the largest business risk that exists *right now*. Enquiries are
  currently the only revenue channel for Residences and Galerie 26.

## 5. Owner-only actions

Full list in [06-delivery-plan.md](06-delivery-plan.md) §6.5.

- Purchases and plans: Supabase org and plan, Workers plan, Resend plan.
- DNS records for the sending domain.
- Stripe and PayPal live accounts, webhook endpoints, receipts setting.
- n8n instance facts: hosting, version, retention, 2FA, DPA, encryption-key backup.
- Microsoft 365: mailboxes, shared mailboxes, Graph app consent.
- Legal and tax inputs: VAT rates, ticket conditions, AGB, cancellation policy, review-request legal basis,
  retention periods.
- Response-time promise.
- Photography and model releases.
- The two pending items from before: migration #16 G6 ("G6 done"), and replacing the accommodation Stripe
  staging secret.

## 6. What this audit deliberately did not do

No implementation, no deploy, no migration, no DNS or provider change, no email sent, no subscription changed.
SV Heinersreuth was read as a reference only (a read-only clone) and was not modified. The Atelier staging
preview is untouched and verified working on the live staging Worker. `DIRECT_BOOKING_ENABLED=false` and
`ATELIER_SALES_ENABLED=false` are unchanged everywhere (V-live).

## 7. After the audit

- [07 — Implementation contract (zero-budget phase)](07-implementation-spec.md)
- [08 — Review at €0, then the exact infrastructure still needed](08-review-and-infrastructure.md)
