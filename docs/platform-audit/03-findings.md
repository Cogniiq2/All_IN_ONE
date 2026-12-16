# 3 — Finding register

## How to read the register

**Priority (brief §23):**

| Priority | Meaning |
|---|---|
| P0 | Security or financial-correctness blocker |
| P1 | Commercial launch blocker |
| P2 | Operational excellence |
| P3 | Growth or future scalability |
| P4 | Optional |

**Class:**

| Code | Meaning |
|---|---|
| **Impl** | Needs new implementation |
| **Impr** | Needs improvement of existing code |
| **Cfg** | Needs configuration |
| **Own** | Needs an owner action or approval |
| **Legal** | Needs legal or tax advice |
| **Paid** | Needs paid infrastructure |
| **Post** | Should be postponed |

**No-Pro:** ✔ means the fix can be built and tested now without a Supabase Pro project. Local Postgres tests count.

**Verified by hand:** ✋ means the claim was re-checked at the cited lines during synthesis, not only by the delegated audit.

The other evidence labels are defined in [README.md](README.md).

**Aliases used in earlier documents:**

| Earlier ID | Register ID |
|---|---|
| F-01…F-15 (README top 15) | shown next to their register ID, e.g. `A-01 / F-01` |
| F-P1 | E-05 |
| G-W1 | R-13 |
| G-W3 | R-14 |
| G-W5 | R-15 |
| G-W6 | R-16 |
| G-H1 | E-12 |
| G-H2 | E-11 |
| G-Q2 | R-19 |

## 3.1 Financial correctness and Atelier ticketing

| ID | Prio | Finding | Evidence | Class | Fix (one line) | No-Pro |
|---|---|---|---|---|---|---|
| **A-01 / F-01** | **P0** | Cancelling an evening does not expire open Stripe sessions. `confirm_order_paid` never checks `editions.status`. A guest who pays within ≈31 minutes is charged, gets valid tickets and a confirmation, and no cancellation email ✋ | `atelier_admin.sql:64-98`; `atelier_core.sql:420-447`; no test | Impl | New migration: treat a non-published edition as `requires_review` (`edition_not_published`); `cancelEditionAction` expires open sessions through the Stripe API; SQL test | ✔ |
| **R-01 / F-02** | **P0** | Refund evidence is adopted without an amount check. `charge.dispute.funds_withdrawn` maps to `refunded` with the charge id as refund id, so a dispute or a different-amount dashboard refund can mark a decided refund `completed` ✋ | `lib/payments/stripe/mapper.ts:244-256`; `lib/booking/payments.ts:958-966`; `platform_completion.sql:541-600` | Impl | New migration: require `p_amount_cents = refund_required_cents` (or escalate); exclude dispute-sourced events; map disputes to their own state | ✔ |
| R-02 / F-03 | P1 | `bolagio_claim_payment_events` and `_reconciliation_jobs` reclaim only `pending`/`failed`. A killed run leaves rows `claimed` forever, so a paid-unfinalised booking loses automatic recovery (the alert still fires) ✋ | `booking_core_hardening.sql:927,1040` | Impl | New migration: add `claimed_at < now() - lease` to both claim functions; concurrency test | ✔ |
| A-03 / F-05 | P1 | `render()` ignores Supabase errors, and any exception marks the outbox row `suppressed` / `nothing_to_render`. A transient error loses the ticket email for good ✋ | `lib/atelier/email/outbox.ts:51-59,108-118` | Impr | Distinguish "transient" (retry) from "nothing to send" (suppress); check every `{error}` | ✔ |
| A-04 | P1 | A lost fulfilment is invisible. Nothing sweeps Stripe for paid sessions. The cron later marks the unpaid-looking order `expired` (money shows as "expired"). `UnboundPaymentError` raises no alert. A `processing` row answers redelivery with "duplicate" for 5 minutes | `repository.ts:250-252`; `webhook.ts:70-75`; grep | Impl | Daily and 15-minute Stripe reconciliation (paid session without paid order, and the reverse); alert; never auto-expire an order with a completed session | ✔ (Stripe test mode with a local DB) |
| A-05 | P1 | Seat-hold denial of service: 35-minute holds, 8 checkouts/min/IP per isolate, 6 seats each, no Turnstile, no per-email cap. A 20-seat evening can be held empty indefinitely | `lib/atelier/http.ts:17-29`; `core.sql:315` | Impl + Cfg | Turnstile on checkout; per-email and per-edition active-hold cap in SQL; Cloudflare WAF rate rule | ✔ (code) / Own (WAF) |
| A-06 / F-12 | P1 | No receipt or invoice. The confirmation shows "inkl. MwSt." without rate or amount (`vatRateBp` unused). No invoice for corporate buyers | `templates.ts:29,121` | Impl + Legal | VAT line in the confirmation; receipt section; invoice-on-request flow once the tax adviser sets the rate (and the bundle question) | ✔ (template) |
| A-07 | P1 | No guest message for "payment received, confirmation pending" (`requires_review`); the guest only sees the success page | outbox kinds | Impl | New `payment_received_pending` guest email (§5.7 B) | ✔ |
| A-08 | P1 | The cancellation email promises "Wir erstatten den vollen Betrag", but refunds are manual and may be disabled; no bulk refund | `templates.ts:181` | Impr | Honest wording tied to the actual refund path; bulk-refund command (idempotent per order) when refunds are enabled | ✔ |
| A-30 / F-11 | P1 | Availability ignores the global sales gate: "Buchbar" and JSON-LD `InStock` while sales are closed (announce phase) ✋ | `availability.ts:21-36`; `seo.ts:61` | Impr | Pass `salesPermitted` into `deriveAvailability`: state `announced` / `PreOrder`, or omit offers | ✔ |
| M-01 | P1 (before direct booking) | Provider fees are hard-coded `fee_cents: 0`. `bolagio_finance_record_payment` is idempotent and returns the existing row, so a later import's fee is discarded. No Stripe balance or payout ingestion | `lib/finance/ingestion-rules.ts:123,147,186`; `finance_foundation.sql:1390-1391` | Impl | Fee as a separate append-only posting keyed by the provider balance transaction; Stripe balance-transaction sync | ✔ |
| M-02 | P1 (Atelier launch) | Atelier: no fee capture, payout association, provider reconciliation or orphan-payment watchdog | grep | Impl | Same job as A-04, plus fees via `balance_transaction`, payouts via the payouts list | ✔ |
| A-09 | P2 | Outbox has no backoff (docs claim it does); permanent 4xx failures are re-tried; no dead-letter state or alert at 8 attempts | `outbox.ts:26-49,71`; `docs/atelier/operations.md:115` | Impr | `next_attempt_at` with exponential backoff, `dead` status, alert | ✔ |
| A-10 | P2 | Partially refunded orders cannot be topped up in Control; no guest email for a partial refund; not counted under "Needs a person" | `core.sql:581`; `(control)/atelier/page.tsx:41` | Impr | Allow the remainder; partial-refund email; attention count | ✔ |
| A-11 | P2 | `record_refund` overwrites the status regardless of event order. A late `pending` regresses `succeeded`, and a failure after success raises no alert | `core.sql:656-659` | Impr | Monotonic refund state machine; alert on regression | ✔ |
| A-12 | P2 | Waitlist: broadcast to ≤200 with no fairness policy; can notify for a cancelled edition; the general waitlist promise is never fulfilled; `notified_at` is not atomic | `admin-actions.ts:401-427`; `core.sql:706` | Impr | Policy D-7: ordered batches = k × free seats; exclude cancelled; general-list notify on publish; atomic marking | ✔ |
| A-14 | P2 | `stripe_events` failed or stuck rows appear on no screen; `attempts` never incremented; logs carry `event.type` but not `event.id` | `route.ts:74`; grep | Impr | Webhook inbox view in Control; log event id + order number; attempts counter | ✔ |
| A-15 | P2 | Reminders skip `partially_refunded` guests; `reminder_sent_at` is stamped at queue time and its error ignored | `cron.ts:24,33` | Impr | Include partial refunds; stamp on send | ✔ |
| A-16 | P2 | Enquiry insert and two enqueues are not atomic (duplicate on retry); internal notification silently suppressed without `ATELIER_NOTIFY_EMAIL` | `app/api/atelier/enquiry/route.ts:19-33`; `outbox.ts:164` | Impr | One SQL function for insert + enqueue; config refuses launch without a notify address | ✔ |
| A-25 | P2 | No `.ics` / add-to-calendar (the original drink-paint repo had one) | grep | Impl | Port `ics.ts` to a signed ticket-page link + attachment | ✔ |
| A-28 | P2 | With the transport disabled and no cron, acknowledgements queue up and would go out as a stale backlog when enabled | outbox design | Impr | `expires_at` per email kind; stale rows suppressed with a reason | ✔ |
| M-03 | P2 | Atelier revenue is absent from Finance (by isolation design); company VAT and P&L understate unless merged by hand | `tests/atelier/isolation.test.ts` | Impl | Signed, aggregate-only Atelier→Finance daily export (no personal data); keeps isolation | ✔ |
| M-04 | P2 | Airbnb has no adapter; Booking.com is a manual statement CSV; Booking.com payout timing is an estimate (14 days) | `lib/finance/import/adapters.ts:168-169`; `cash-flow/page.tsx:51` | Impl | Airbnb CSV adapter; label estimates as estimates everywhere | ✔ |
| M-05 | P2 | Revenue is also posted for `paid_unfinalized` / `finalization_failed` (Doc) | `docs/booking-platform/audit-2026-12-14.md:109` | Impr | Post as suspense until finalised | ✔ |
| C-07 | P2 | Finance: `setTransactionStateAction` lets `finance.edit` (operator) set `paid` with an optional reason and no evidence | `lib/finance/actions.ts:179-196` | Impr | Evidence reference + admin role + reason required; four-eyes above a threshold | ✔ |
| C-09 | P2 | `issueInvoice` allocates the number before a conditional update whose row count is unchecked; a concurrent issue burns a number | `lib/finance/commands.ts:1004-1044` | Impr | Allocate and issue in one SQL function | ✔ |
| R-06 | P2 | A guest who approves the payment and closes the tab is never captured; the authorisation is withdrawn at lease expiry; the docstring claims otherwise | `payments.ts:891-914,492` | Impr | Server capture on the `approved` event while the hold is valid | ✔ |
| R-07 | P2 | A crash during `finalizing` maps to `BOOKING_HOLD_STALE` and is escalated, not re-finalised | `reconciliation.ts:292-296` | Impr | Map to `PAID_BOOKING_UNFINALIZED` | ✔ |
| R-13 | P2 | A webhook stored as `verification='failed'` gets 200; a later genuine resend with the same id hits `on conflict do nothing` and is lost (Stripe and PayPal) | `core_hardening.sql:1021` | Impr | Upgrade the row on a verified duplicate | ✔ |
| R-14 | P2 | Dispute `funds_reinstated` / `closed` ignored | `mapper.ts` | Impl | Map and record | ✔ |
| A-27 | P3 | "Net" in Atelier figures means gross minus refunds, not net of VAT; `availability.thresholds` setting unused | `admin.sql:149`; `core.sql:773` | Impr | Rename to "after refunds"; read the setting | ✔ |

## 3.2 Security (brief §20)

Exploitability (**Expl.**) and **Impact** are rated for the current deployment state.

| ID | Prio | Finding | Expl. | Impact | Evidence | Fix | No-Pro |
|---|---|---|---|---|---|---|---|
| C-01 / F-06 | P1 | No MFA on Control. `signInWithPassword` aal1 is accepted; Supabase MFA is bypassed. `docs/admin-control.md:92` is misleading ✋ | password reuse or guessing | full operator access incl. refunds | grep: no `mfa`/`aal` | Impl | Enforce TOTP: require aal2 at sign-in, store the factor requirement per operator | ✔ |
| C-02 / F-07 | P1 | 37 of 41 Control pages rely on the layout's `requireOperator`; soft navigation does not re-run the layout, so a deactivated operator keeps **read** access (guest personal data, finance) up to the 12 h cookie TTL ✋ | needs a once-valid cookie | personal-data and finance disclosure | `(control)/layout.tsx:15`; 4/41 pages check | Impr | `requireOperator(cap)` in every page or in the query layer; revocation test | ✔ |
| C-03 / F-08 | P1 | Production `workers_dev: true` exposes `/admin/login` (and everything) on `*.workers.dev` outside zone WAF rules; login limit 8/min per isolate, no lockout ✋ | credential stuffing | account takeover (with C-01) | `wrangler.jsonc:65`; V-live | Cfg + Impl | `workers_dev: false` on prod; durable login throttle (DB or Durable Object); WAF rule | ✔ (code) / Own (WAF) |
| I-01 / F-14 | P1 | Shared project "ALL IN ONE": other Cogniiq apps with 8 anon-callable and 158 authenticated-callable SECURITY DEFINER functions (none BoLaGio's); BoLaGio's service-role key reaches all of them; the `bolagio_app` least-privilege role is written but not applied; no automatic backups on Free ✋ | needs the BoLaGio key or another app's bug | cross-tenant blast radius; data loss | V-live advisors; `supabase/ops/bolagio_app_role.sql` | Own + Paid | Dedicated BoLaGio org/projects (D-2); until then apply `bolagio_app` on staging | partial |
| C-05 | P2 | Shared Supabase Auth: operator binding falls back to email match; leaked-password protection is **off** (V-live advisor); sign-up/confirmation settings unknown | if public sign-up without confirmation: pre-register an allow-listed email | operator impersonation before first binding | `lib/admin/auth.ts:241,251` | Cfg + Impr | Bind by `auth_user_id` set at invite; enable leaked-password protection; disable public sign-ups (owner, after checking other apps on the shared project) | ✔ (code) |
| E-11 | P2 | n8n HMAC signs `v1:<ts>:<body>` only (no method, path, nonce). A signed empty-body GET (health poll every 5 min) is replayable for 300 s against `/api/internal/booking?ref=` (guest contact data) ✋ | needs a captured signature (n8n execution data stores Code-node output) | personal-data disclosure | `lib/n8n/signing.ts:119` | Impr | Sign `method:path?query:body`; nonce cache; shorter window | ✔ |
| C-04 | P2 | Sign-out only clears the cookie; no server-side revocation, rotation or "sign out everywhere" UI | stolen cookie | 12 h of access | `lib/admin/actions.ts:106` | Impr | Per-session id + `sessions_invalidated_before` on sign-out | ✔ |
| C-06 | P2 | `bolagio_admin_audit_log` is append-only by comment only; `audit()` swallows write failures; the two personal-data exports are not audited | tamper by service role | loss of accountability | `20260919120000_admin_operators.sql:57-83` | Impr | Revoke update/delete/truncate (as the Atelier does); audit the exports; alert on audit-write failure | ✔ |
| C-08 | P2 | Finance CSV formula injection: `csvEscape` quotes but does not neutralise `= + - @` from imported bank/PayPal text | low effort | code execution in the accountant's spreadsheet | `lib/finance/import/csv.ts:65-68` | Impr | Prefix `'` on formula-leading cells (as the Atelier export does) | ✔ |
| C-10 | P2 | `JsonLd` does not escape `<`, so `</script>` in operator-entered text breaks out | operator only | stored XSS on public pages | `components/shared/json-ld.tsx` | Impr | Escape `<` as `\u003c` | ✔ |
| E-14 | P2 | Rate limits are in-memory per isolate on every public POST; no Turnstile on enquiries; missing `Origin` header accepted | scripts | spam to `info@`; hold DoS (A-05) | `lib/booking/http.ts:158-189` | Impl + Cfg | Turnstile on all forms; WAF rate rules; durable counters for login and checkout | ✔ / Own |
| E-13 | P2 | The privileges verification token travels in n8n execution data (claim payload) | n8n access | account linking abuse | `lib/n8n/internal-api.ts:71` | Impr | App-side delivery (Architecture C) removes it | ✔ |
| I-02 | P2 | 11 BoLaGio functions have a role-mutable `search_path` (guards and triggers) ✋ | low (SECURITY INVOKER triggers) | defence in depth | V-live advisor | Impr | New migration: `set search_path = ''` | ✔ |
| I-03 | P2 | Storage buckets `document`, `invoices`, `reports` grant `authenticated` full control (owner undecided; possibly another app's) | any authenticated user of the shared project | document disclosure | `supabase/ops/shared_project_hardening.sql:68-70` | Own | Decide ownership; move BoLaGio documents to the dedicated project | — |
| A-17 / I-10 | P2 | No erasure or SAR mechanism; retention periods "NEEDS CONFIRMATION"; Atelier tables not in the retention policy; raw Beds24 payloads with personal data kept indefinitely (R-16) | — | GDPR Art. 5(1)(e), 15, 17 | `lib/retention/policy.ts`; `docs/data-retention.md` | Legal + Impl | Owner sets periods; then scheduled pseudonymisation jobs | ✔ (code) |
| A-18 | P2 | A full `sk_` Stripe key is accepted where docs require a restricted `rk_` key | misconfiguration | larger blast radius | `lib/atelier/config.ts:158` | Impr | Refuse `sk_live_` in production | ✔ |
| R-20 | P3 | Sync secret stored as a database setting readable by any session; Beds24 secret accepted in `?token=` (lands in logs) | — | — | `ops/staging/cron.sql:31` | Impr | Vault or Worker cron (no DB secret); header only | ✔ |
| C-11 | P3 | Control CSP allows `script-src 'unsafe-inline'` | — | — | `lib/admin/headers.ts` | Impr | Nonces | ✔ |
| C-12 | P3 | Ops and finance views run with owner rights (mitigated by revokes) | — | — | migrations | Impr | `security_invoker = on` | ✔ |
| C-13 | P3 | The isolation test parses only `@/` imports and skips `app/(admin)`, `components` | — | — | `tests/atelier/isolation.test.ts` | Impr | Widen the test | ✔ |
| A-24 | P3 | Ticket codes stored in plaintext and included in the guest CSV | DB access | ticket forgery | `core.sql:165` | Impr | Hash at rest or omit from export | ✔ |

**What is strong and should not be weakened** (V-code / V-test):

| Area | What is in place |
|---|---|
| Atelier schema | `USAGE` granted to `service_role` only; RLS on with no policies; every function `SECURITY INVOKER` with `search_path=''`; audit log and check-ins append-only even for `service_role`; enforced by `verify.sql` |
| Accommodation tables | RLS deny-all; anon and authenticated revoked (V-live advisor: none of BoLaGio's functions callable by anon) |
| Webhooks | SDK verification on the raw body |
| Money and capacity | Integer cents everywhere; prices taken from the DB; capacity under row locks, race-tested |
| Control session | HMAC-signed session; role re-read on every request |
| Operator actions | No operator path marks a booking paid; refund execution refused in production |
| Configuration | Fail-closed: preview mode refused in production; Atelier refuses the accommodation credentials |

## 3.3 Communications, enquiries and n8n

| ID | Prio | Finding | Evidence | Class | No-Pro |
|---|---|---|---|---|---|
| E-01 / F-09 | P1 | Residences and Galerie enquiries have no durable record. The `info@` mailbox is the system of record; no owner, status, deadline or conversion | `lib/enquiry/website.ts`; `render.mjs:17` | Impl | ✘ needs a production DB (design and code ✔) |
| E-02 / F-10 | P1 | Residences guest mail is plain text; the n8n node sends the raw text as the HTML part; no Reply-To ✋ | `bolagio-guest-message.json:205-207`; `deliveries.ts:235-247` | Impr | ✔ |
| E-03 / F-13 | P1 | No delivery-status tracking for any provider; "sent" = accepted | grep | Impl | ✔ (Resend test mode) |
| R-05 | P1 | Residences: transport undecided; no cancellation, refund, failed-payment or hold-expired guest emails; no check-in instructions | `lib/messaging/templates.ts` | Impl + Own | ✔ |
| E-05 | P1 (before linking) | Privileges double opt-in never sends, yet the page says it did (false success) | `signup.ts:71-95`; `success.ts:530-539` | Impl | ✔ |
| E-12 | P1 | n8n is both the outbox consumer and the only monitor; the health poll pages only on *new* CRITICAL/HIGH; no external watchdog | `n8n/build.mjs`; Health Poll | Impl + Own | ✔ |
| E-19 | P1 (Atelier launch) | No Resend domain; with DMARC `p=quarantine`, unaligned mail would be junked ✋ | V-live DNS | Own (DNS) | — |
| E-04 | P2 | No acknowledgement email to Residences or Galerie enquirers | `render.mjs:17` | Impl | ✔ |
| E-06 | P2 | The live n8n hosting is undocumented and contradicts the compose file; retention and personal-data storage unknown; `lib/n8n/internal-api.ts:33-36` claims personal data never sits in execution history, which is false if executions are saved | docs vs code | Own | — |
| E-07 | P2 | Website Enquiry workflow: no error workflow; Graph failures end as an unsaved "success" | `n8n/website-enquiry/build.mjs:194-200` | Impr | ✔ |
| E-08 | P2 | The Galerie 26 enquiry workflow is not under version control | Doc | Own + Impl | ✔ |
| E-09 | P2 | Staging and production share the enquiry workflow, token, Data Table and inbox | `docs/website-enquiry.md:63` | Cfg | ✔ |
| E-10 | P2 | Three email palettes, none matching the site; no image logo (brand PNGs are white masks); no dark-mode handling; no Outlook conditionals; thin Atelier text parts; inaccurate Atelier footer on non-booking mails | templates | Impl | ✔ |
| E-15 | P2 | Galerie 26: no availability or sale ledger; two buyers can both be invited to purchase; hidden price sent to n8n | `artworks.json`; `enquiry.ts:188-194` | Impl | ✘ DB (design ✔) |
| E-16 | P2 | SMTP provider behind "BoLaGio SMTP" unknown; if it is M365 SMTP AUTH with basic auth, Microsoft's retirement of basic auth is a risk (Assumption) | n8n credential | Own | — |
| R-23 | P2 | A `disabled` transport completes real messages as `skipped` (final) instead of holding them | `docs/guest-messaging.md` §6 | Impr | ✔ |
| R-17 | P2 | `guest_privileges_verify` is not in the pump vocabulary and dead-letters | `n8n/build.mjs:371-391` | Impr | ✔ |
| A-29 | P3 | Atelier footer "Diese E-Mail betrifft Ihre Buchung" appears on waitlist and enquiry mails | `templates.ts:71-91` | Impr | ✔ |
| A-19 | P3 | Artist, DJ, theme and description changes notify nobody; a doors-only time change is deduplicated away | `admin-actions.ts:114-133` | Impr | ✔ |
| A-23 | P3 | No post-event thank-you (`thank_you` kind reserved, never rendered) | `core.sql:248` | Impl + Legal (marketing consent) | ✔ |
| E-17 | P3 | Gallery enquiry route: no Origin check, no body cap | `app/api/gallery/enquiry/route.ts` | Impr | ✔ |

## 3.4 Observability and operations

| ID | Prio | Finding | Evidence | No-Pro |
|---|---|---|---|---|
| F-04 / R-03 / A-02 | P1 | No scheduler anywhere: CF schedules `[]` (V-live); n8n workflows `active:false`; staging-only pg_cron SQL; the Atelier cron is never called | V-live; `ops/staging/cron.sql` | ✔ |
| O-01 / F-15 | P2 | Control shows green "Nothing is alerting." / "All clear." when sources are unknown or degraded; the badge shows 0 when the attention load fails; null `oldestSync` dropped | `system/page.tsx:67`; `operations/page.tsx:44`; `layout.tsx:19`; `alerts.ts:273` | ✔ |
| O-02 | P2 (P1 for the Atelier launch) | No Atelier signals (webhook inbox, outbox age, cron heartbeat, reconciliation) in alerts or health | grep | ✔ |
| O-03 | P2 | No cross-system correlation: Stripe, Resend and n8n references are not linked to one timeline | design | ✔ |
| O-04 | P2 | No per-customer, per-order or per-enquiry timeline in Control | design | ✔ |
| I-08 | P2 | No deployed commit or version shown anywhere (no `CF_VERSION_METADATA`) | `wrangler.jsonc` | ✔ |
| R-15 | P2 | The Beds24 webhook returns 200 when it could not store the event (delivery lost until the hourly import) | `webhooks/beds24/route.ts:174` | ✔ |
| R-18 | P2 | Channel (OTA) turnovers emit no cleaning automation (board only) | `20261014120000_channel_turnovers.sql:25-31` | ✔ |
| R-19 | P3 | `bolagio_fail_outbox_event` does not check `claimed_by` | `core_hardening.sql` | ✔ |
| R-22 | P4 | Stale comments: "n8n confirms" in `return-client.tsx` and `status/route.ts:16-19`; `payments.ts:492`; `schedulers.md` "three jobs" | — | ✔ |

## 3.5 Infrastructure, reliability and disaster recovery (brief §19)

| ID | Prio | Finding | Class |
|---|---|---|---|
| I-04 | P1 | ALL IN ONE (Free) has **no automatic backups**; the only recovery point is the owner's manual backup of 2026-12-14; no restore drill on record; no off-site schedule | Own + Paid |
| I-05 | P1 | Workers plan unverified. If Free: 10 ms CPU per request (Stripe verification, QR PNG generation and PDF export can exceed it) and the 3 MiB bundle limit (we are at 2,589 KiB) | Own + Paid |
| R-04 | P1 | No production database; migration #16 not applied (G6 pending) | Own |
| R-08 | P1 | Legal registries empty (AGB, cancellation policy, withdrawal notice, privacy, price completeness) | Legal |
| R-09 | P1 | Refund execution has no caller and is unproven in sandbox | Impl |
| R-10 | P1 | Invoices: `invoice.required` only alerts | Impl + Legal |
| R-11 | P1 | The Beds24 `confirmed` write and cancellation are unproven on the live account | Own (test window) |
| R-12 | P1 | No real-account Stripe or PayPal sandbox end-to-end run | Own + Impl |
| I-06 | P2 | The original `drink-paint` Worker is publicly reachable on workers.dev: duplicate Atelier brand and content; whether it still holds payment keys is unknown | Own |
| I-07 | P4 | `bolagio-preview` Worker stale since 2026-09-19 | Own |
| I-09 | P3 | No rollback files for 20260916, 20260917 ×2, 20260919, 20260924; the shared-project scan test covers September migrations only | Impr |

### Disaster scenarios

| Scenario | Bookings and tickets continue? | Money at risk? | Inventory correct? | Email recovers? | Duplicates prevented? | Visible how? | Recovery |
|---|---|---|---|---|---|---|---|
| n8n offline 10 min | yes (n8n is not in the payment path) | no | yes | Residences guest mail delayed (lease/backoff ✔); Atelier unaffected | ✔ outbox at-least-once + delivery dedupe | today: **nothing** (n8n is the monitor); target: external monitor + `N8N_SILENT` | automatic |
| n8n offline 24 h | yes | no | yes | Residences mail backlog sends late; enquiries **fail with 502** (n8n is their transport today) and are lost unless the guest retries | ✔ | today: guests see errors, nobody is paged; target: app-side enquiries are unaffected, watchdog pages | restore n8n; today lost enquiries are unrecoverable |
| Resend unavailable | yes | no | yes | ✔ retries (target: backoff); acknowledgements late | ✔ idempotency key | outbox age alert (target) | automatic |
| Outlook / Graph auth expires | yes | no | yes | enquiry mails fail → 502 to guests (today); target: enquiry stored, notification retried | ✔ | today: guest error only; target: P1 alert "notification failing" | reconnect the credential |
| Stripe webhooks delayed | yes | no | ✔ holds re-checked on late payment | confirmation late; the success page shows "pending" ✔ | ✔ | target: reconciliation sweep + webhook-age alert | automatic, or sweep |
| Supabase temporarily down | **no**: checkout, holds and bookings fail closed (503) | no | ✔ | queued work resumes | ✔ | 503s; health 503 | automatic on return; Stripe and PayPal redeliver |
| Cloudflare fails during checkout | Stripe-hosted checkout completes; return page may fail | no | ✔ the webhook is authoritative | ✔ | ✔ | Stripe dashboard; reconciliation (target) | webhook redelivery |
| Payment succeeds just before a deploy | yes | no | ✔ | ✔ | ✔ (event dedupe, idempotent issuance) | — | none needed (stateless Workers; DB is authoritative) |
| Database restored from backup | **danger** | yes: payments and tickets after the restore point vanish from the DB but not from Stripe | ✘ seats sold after the backup are free again | — | ✘ | today: **nothing**; target: provider-ledger reconciliation flags "money without order" | freeze sales; replay from Stripe events and the reconciliation report before reopening (runbook needed) |
| Admin attempts a duplicate refund | — | no | — | — | ✔ Atelier: `refund_in_flight` + Stripe idempotency per row; Residences: refund executed by hand in the dashboard → duplicate detection `PAYMENT_REFUND_DUPLICATE` after the fact | audit + alert | escalation |

### Backup coverage, RPO and RTO

| Item | Today | Target |
|---|---|---|
| Accommodation DB | manual backup only (Free plan); RPO = time since the last manual dump (≥2 days today); RTO unknown, no drill | Pro daily backups (7 days) + nightly encrypted `pg_dump` off-site; RPO ≤ 24 h; RTO ≤ 4 h; quarterly restore drill |
| Atelier DB | none (not created) | same |
| Point-in-time recovery | — | not recommended now (≈$100/month add-on). Payments are reconstructible from Stripe and PayPal; revisit at volume |
| n8n | unknown (encryption key backup unknown) | export workflows to git (already, except Galerie); back up the encryption key off-site |
| Configuration | `wrangler.jsonc` in git; secrets only in Cloudflare | secret inventory doc (names, owners, rotation), already partly in `docs/booking-platform/recovery-config-template.md` (G6) |

Do **not** self-host payment-critical Postgres to save the subscription; the earlier Hetzner assessment stands.

## 3.6 SEO and media (brief §21, §22)

| ID | Prio | Finding | Evidence |
|---|---|---|---|
| S-03 | P1 (Atelier launch) | No Atelier photography exists. The only real image slot is the per-edition hero (a URL field: no upload, resizing or `srcset`); the Galerie 26 band has no real-image branch | `public/images`; `atelier-landing.tsx:143` |
| S-02 | P2 | Atelier pages have no `og:image` (`openGraph` without images, no `twitter` block). Live: `/apartments/schulstrasse-i` also lacks `og:image`, and its `twitter:title` falls back to the homepage copy | `lib/atelier/seo.ts:9-19`; V-live |
| S-04 | P3 | English is client-side only: no `/en` URLs, no hreflang, yet `alternateLocale: en_US` is advertised | `lib/i18n.tsx:17-35`; `app/layout.tsx:65` |
| S-05 | P3 | Titles carry a double brand (`… — BoLaGio Atelier \| BoLaGio Bayreuth`, ~90 characters); the `/atelier` h1 is the bare brand; the private-events h1 lacks "Firmen" or "Bayreuth" | `content.ts:29`; `atelier-landing.tsx:43` |
| S-06 | P3 | Event schema gaps: cancelled editions emitted on `/atelier` but hidden visually; cancelled pages noindexed (Google prefers indexed + `EventCancelled`); no `EventRescheduled` / `previousStartDate`; edition URLs not in the sitemap; one image ratio | `atelier/page.tsx:17`; `seo.ts:37-64` |
| S-07 | P3 | No `@id` entity graph (Organization → LodgingBusiness, ArtGallery or EventVenue, Events); `/gallery` has no JSON-LD | `json-ld.tsx` |
| S-08 | P3 | Weak internal linking: Residences → Atelier only through the homepage band (when announced); Residences → Galerie only through a footer flag (off) | `footer.tsx:47` |
| S-11 | P3 | Topic gaps: Paint and Sip, Kreative Events, Freizeitaktivitäten, Date Night, Teamevent/Firmenfeier (partial), Malkurs (different intent). Erlebnisgeschenke deliberately absent while vouchers are disabled | copy review |
| S-09 | P4 | Noindex pages inherit the homepage canonical; `og:url` = homepage on `/apartments` (V-live); stale `robots.ts` comment; `lastModified: now` | V-live |
| S-10 | P4 | JSON-LD publishes exact `remainingAttendeeCapacity`, though the UI deliberately hides counts | `seo.ts` |

Every demo, staging, checkout, success and admin route was checked and **none is indexable** (V-code; production sitemap V-live: 16 URLs, no gallery or Atelier).

### Atelier media manifest (brief §22)

| # | Slot (file) | Subject | Ratio · max rendered (desktop / tablet / mobile) | Deliver (master → served) | Format and max size | German alt text (proposal) | Readiness |
|---|---|---|---|---|---|---|---|
| 1 | Edition hero (`atelier-pages.tsx:82-86`) | The evening's motif or format; guests painting | 3:2 · 604 / ~960 / ~520 px | 2400×1600 → 1600×1067; plus 16:9, 4:3 and 1:1 crops for JSON-LD | WebP q75 or JPEG ≤250 KB | „Gäste malen an einem langen Tisch in der Galerie 26, vor jedem eine Leinwand mit dem Motiv des Abends“ | code ready, **no asset** |
| 2 | Galerie 26 band (`atelier-landing.tsx:143`) | Gallery room with works on the walls, the long table set | 4:3 · 522 / 960 / 520 px | 2000×1500 | ≤200 KB | „Ausstellungsraum der Galerie 26 in der Schulstraße 1 mit gedecktem Maltisch“ | **needs code** (placeholder only) |
| 3 | Landing hero (`atelier-landing.tsx:35-89`) | Atmospheric evening detail | 16:9 or 4:5 · up to 1180 px | 2400×1350 / 1600×2000 | ≤300 KB, preload | „Abendstimmung im BoLaGio Atelier: Pinsel, Farbpalette und Weinglas auf dem Maltisch“ | slot missing (P3) |
| 4 | Format cards (`atelier-landing.tsx:96-111`) | Session in daylight; After Dark in evening light, DJ desk without logos | 4:3 · 522 / 960 / 343 px | 1600×1200 | ≤180 KB | „Atelier Session: angeleitetes Malen am langen Tisch“ / „Atelier After Dark: Malen bei Abendlicht und Musik“ | slot missing (P4) |
| 6 | Private events (`atelier-pages.tsx:263-290`) | A group around one table | 3:2 · 420 / 960 / 343 px | 1800×1200 | ≤200 KB | „Private Gruppe beim gemeinsamen Malabend im BoLaGio Atelier“ | slot missing (P3) |
| 8 | Homepage Chapter III band (`components/home/atelier-section.tsx:19-34`) | Hand with brush at a half-finished canvas | 21:9 or 16:9 · up to 1180 px | 2400×1029 | ≤250 KB, lazy | „Detail: Hand mit Pinsel an einer halbfertigen Leinwand im BoLaGio Atelier“ | slot missing (P3) |
| 9 | Atelier share image (`lib/atelier/seo.ts:17`) | Typographic plate + photo: „BoLaGio Atelier · Drink & Paint · Galerie 26 Bayreuth“ | 1200×630 | static, like `app/opengraph-image.png` | JPEG ≤300 KB | `og:image:alt` „BoLaGio Atelier – Drink & Paint in der Galerie 26, Bayreuth“ | **P2**, needs a metadata fix |
| 10 | Edition share image | Hero crop | 1200×630 | from #1 | ≤300 KB | as #1 | P3 |

Slots 5 (date rows), 7 (FAQ) and 11 (checkout, success, cancelled, gutscheine) are intentionally image-free.

**Image rights (applies to every slot):** every recognisable person needs a model release. Galerie works and the guided motif need the rights holder's permission (see the shot list).

**Minimum launch set (≈4–6 images):**
- one hero per format (Session, After Dark), with crops;
- one room photograph, plus the code for slot 2;
- one share image, plus the metadata fix.

**Ideal package (≈25–35 selects):** adds slots 3, 4, 6 and 8, a 6–9 image gallery strip (4:5 and 1:1), motif close-ups, a host portrait, and a 9:16 social set. It also needs a resize and `srcset` pipeline, or a reconsidered `images.unoptimized`.

**Photographer's shot list** (one session, staged as a rehearsal evening with consenting adults; captions must never present it as a specific past event):

1. Empty room set for the evening (wide 16:9, 3:2, vertical; no people).
2. Table details: brushes, tubes, water jars, a half-finished canvas, a welcome drink (1:1, 4:3).
3. Hands painting, faces out of frame.
4. Guided moment: the host demonstrating. Needs the host's written release, and a confirmed person record if named.
5. Wide group at the table, 6–10 adults, with and without faces.
6. After Dark mood: lower light, DJ desk without brand logos, no bottle labels, 18+ only.
7. Finished pictures held up ("take it home").
8. Exterior and entrance of Schulstraße 1 at dusk (location and Business Profile).

**Rights:**
- Written model releases (KUG §22, GDPR Art. 6(1)(a)/7), revocable, with a takedown process. No minors.
- Permission from the rights holder for Galerie 26 works visible in shots (e.g. Milan Marin); Panoramafreiheit does not apply indoors.
- A licence for reproducing the guided motif.
- The photographer's licence must cover unlimited web, social and advertising use.
- The admin consent tick is app-level only; keep the signed releases outside the system. *(Legal review flagged, not assumed.)*

### Umbrella domain (planning only; `bolagio-residences.de` stays as it is)

What moving to the umbrella domain involves:

- **Code.** `SITE_URL` (`lib/content/brand.ts:37`) is used in about 30 files: canonicals, JSON-LD, the PayPal and Stripe return URLs, email links, unsubscribe links and the gallery QR URLs. There are also literals in `middleware.ts:106`, `scripts/gallery/qr.mjs:66` and the n8n enquiry renderer.
- **Path conflict.** `/residences` already 301-redirects to `/apartments` (`next.config.js:44-52`). That redirect must be retired before `/residences` can become a section.
- **Printed QR codes.** Codes in print point to `bolagio-residences.de/gallery/werke/…`, so the old domain and those redirects must live permanently. Keep that redirect at the Cloudflare edge, independent of the app.
- **Migration plan:**
  - split `SITE_URL` into an origin plus per-section base paths;
  - a one-to-one, chain-free 301 map;
  - a sitemap index;
  - Search Console change of address;
  - an `@id` graph;
  - Business Profile decisions (Residences, and possibly Galerie 26 / Atelier at Schulstraße 1);
  - provider URL updates (Stripe, PayPal, Beds24, n8n, Supabase);
  - re-run `scripts/gallery/qr.mjs --live`.
- **English URLs.** If `/en` URLs come, introduce them in the same migration so URLs change only once.

## 3.7 Counts

| Priority | Count | IDs |
|---|---|---|
| **P0** | **2** | A-01, R-01 |
| **P1** | **30** | R-02, A-02/F-04, A-03, A-04, A-05, A-06, A-07, A-08, A-30, M-01, M-02, C-01, C-02, C-03, I-01, I-04, I-05, E-01, E-02, E-03, E-05, E-12, E-19, R-04, R-05, R-08, R-09, R-10, R-11, R-12, S-03 |
| **P2** | **46** | the rest of §3.1–3.6 marked P2 (including O-02, which is P1 for the Atelier launch) |
| P3 / P4 | ~25 | as marked |

The P1 list has 31 IDs but 30 findings, because A-02 and F-04 are one finding listed in two places. In the tables above, the A-02/F-04 scheduler finding is listed as `F-04 / R-03 / A-02`.
