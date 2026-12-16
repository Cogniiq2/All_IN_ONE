# 1 — Current state: architecture, inventory, integrations

The evidence labels are defined in [README.md](README.md). Everything here describes what *is*, not what should be.

## 1.1 Architecture as it exists (2026-12-16)

```mermaid
flowchart LR
  subgraph Browser
    G[Guest] ; O[Operator]
  end
  subgraph CF["Cloudflare Workers (OpenNext, Next.js 14)"]
    P[bolagio — production<br/>bolagio-residences.de]
    S[bolagio-staging]
    PV[bolagio-preview]
  end
  subgraph DB1["Supabase 'ALL IN ONE' (shared, Free, eu-central-1)"]
    ACC[(bolagio_* tables<br/>booking · finance · ops · messaging)]
    COG[(other Cogniiq apps)]
  end
  DB2[("Atelier Supabase<br/>NOT CREATED")]
  N8N["n8n — n8n-bolagio.cogniiq.co<br/>(hosting undocumented)"]
  M365["Microsoft 365<br/>info@bolagio-residences.de"]
  B24[Beds24 → Booking.com / Airbnb]
  STR[Stripe] ; PP[PayPal] ; RS["Resend (not configured)"]

  G --> P & S
  O -->|/admin| P & S
  S --> ACC
  P -. "no database on production" .- ACC
  S <-->|REST + webhook| B24
  S <-->|API + webhook| STR & PP
  N8N -->|HMAC /api/internal/*| S
  P & S -->|enquiry webhooks| N8N
  N8N -->|Graph sendMail| M365
  N8N -->|SMTP 'BoLaGio SMTP'| G
  S -. "Atelier (preview: no DB)" .- DB2
  DB2 -. "Resend API" .- RS
```

**What is actually live today (V-live):**

- **Production `bolagio`** (bolagio-residences.de and www):
  - Running: public site, Galerie 26 (noindex), website and gallery enquiries via n8n.
  - Not running: no database, no booking engine, no Control. `/admin` redirects with `reason=unconfigured`.
  - Atelier: not deployed (`/atelier` returns 404).
  - Secrets: only `ENQUIRY_WEBHOOK_URL/TOKEN` and `GALLERY_ENQUIRY_WEBHOOK_URL/TOKEN`.
  - Plain vars: `APP_ENV=production`, `BEDS24_MODE=live`, `DIRECT_BOOKING_ENABLED=false`.
  - Last deploy 2026-12-14 10:56 UTC, version `6c95b176`.
- **Staging `bolagio-staging`:**
  - Running: full stack against ALL IN ONE, Beds24, Stripe test, PayPal sandbox, and the Atelier **preview** (labelled demo data, all writes refused).
  - Deployed by the owner on 2026-12-16 at 12:58 UTC (version `52f89d60`). The preview check passed against the live Worker today.
- **`bolagio-preview`:** last deployed 2026-09-19, no secrets. A stale environment; candidate for deletion (owner).
- **Other Workers on the account relevant to BoLaGio:**
  - `drink-paint`: the original Atelier, **workers.dev publicly enabled**.
  - `bolagio-cafe`: workers.dev disabled; future Chapter IV.
- **No cron schedules** on `bolagio`, `bolagio-staging` or `bolagio-preview`.

## 1.2 Component inventory

The Owner column means who is responsible operationally: **App** is the BoLaGio codebase; **Owner** is the owners and their accounts.

| Component | Owner | Responsibility | Env | Depends on | Readiness |
|---|---|---|---|---|---|
| Public site (Residences pages, journal, legal) | App | Marketing, SEO, enquiry entry | prod, staging | Cloudflare | **Live** (V-live) |
| Website enquiry route `/api/enquiry` | App | Validate, forward to n8n | prod, staging | n8n, M365 Graph | **Live**; no durable record (F-09) |
| Galerie 26 `/gallery/**` | App | Catalogue, artwork pages, enquiry | prod (noindex), staging | n8n workflow (not versioned) | **Live**, noindex until `GALLERY.indexable` |
| Booking engine `lib/booking` | App | Quote, hold, pay, finalise, cancel | staging only | ALL IN ONE, Beds24, Stripe, PayPal | **Built, shut** (`DIRECT_BOOKING_ENABLED=false`, units not bookable, legal registries empty) |
| Payments `lib/payments` | App | Provider-neutral Stripe + PayPal adapters | staging | Stripe test, PayPal sandbox | Built; Stripe ingestion blocked until migration #16 |
| Beds24 integration | App | Inventory, holds, reservation import, webhook | staging; `BEDS24_MODE=live` on prod but no secrets | Beds24 | Built; the live `confirmed` write is unproven (Doc) |
| Messaging `lib/messaging` | App + n8n | Guest emails via outbox → n8n SMTP | staging | n8n, SMTP | Built; n8n inactive; HTML defect (F-10) |
| Finance & Tax `lib/finance` | App | Ledger, VAT/tax estimates, imports, invoices, exports | staging | ALL IN ONE | Built; fees zero; DATEV NO-GO |
| Ops `lib/ops` | App | External-operation ledger, alert derivation | staging | ALL IN ONE | Built, tested; shows unknown as green in two views (F-15) |
| Control `/admin` | App | Operator UI | staging (prod unconfigured) | ALL IN ONE Auth + service role | Built; no MFA (F-06), layout-only read auth (F-07) |
| Atelier `lib/atelier` | App | Ticketing, door, refunds, waitlist, enquiries | staging preview only | Own Supabase (missing), own Stripe, Resend | Code-complete; no database; **P0 F-01** |
| n8n booking package (6 workflows) | App (JSON) / Owner (instance) | Outbox pump, guest mail, cleaning, alerts, health, errors | not imported/active (Doc) | n8n instance | **Not running** |
| n8n Website Enquiry workflow | App (JSON) / Owner | Enquiry → Graph mail | prod + staging share it | Graph | Owner-imported (Doc); no error workflow |
| n8n Galerie 26 enquiry workflow | **Owner only** (not in repo) | Gallery enquiry → Graph | prod + staging | Graph | Live (Doc); unauditable |
| Supabase ALL IN ONE | Owner | Accommodation staging DB | staging | — | Live; shared with other Cogniiq apps; Free plan |
| Microsoft 365 tenant | Owner | `info@` mailbox, enquiry mail | — | GoDaddy-provisioned M365 (V-live DNS) | Live |
| Resend | Owner | Atelier email | — | DNS | **Not configured** (no DNS records; V-live) |

## 1.3 Endpoint inventory

| Route | Method | Caller | Authentication | Rate limit | Notes |
|---|---|---|---|---|---|
| `/api/enquiry` | POST | browser | same-origin check (missing Origin allowed) | 6/10 min/isolate | forwards to n8n |
| `/api/gallery/enquiry` | POST | browser | none (honeypot) | 5/10 min/isolate | no Origin check, no body cap |
| `/api/booking/availability` | GET | browser | none | 120/min/isolate | |
| `/api/booking/alternatives` | POST | browser | none | yes | |
| `/api/booking/quote` | POST | browser | none | 30/min/isolate | live Beds24 offer |
| `/api/booking/intent` | POST | browser | `requireDirectBookingFor` gate | 10/min | refuses while shut |
| `/api/booking/payment/config` | GET | browser | none | yes | public keys only |
| `/api/booking/payment/order` | POST | browser | reference acts as bearer | 10/min | |
| `/api/booking/payment/capture` | POST | browser | reference | yes | server-side capture |
| `/api/booking/status` | GET | browser | reference | yes | |
| `/api/booking/reconcile` | POST | scheduler | `BOOKING_SYNC_SECRET` (static) | — | inbox → sweep → queue → operations pass |
| `/api/booking/sync` | POST | scheduler | `BOOKING_SYNC_SECRET` | — | hold expiry + inventory |
| `/api/booking/reservations/sync` | POST | scheduler | `BOOKING_SYNC_SECRET` | — | Beds24 import |
| `/api/booking/finance/backfill` | POST | operator / scheduler | `BOOKING_SYNC_SECRET` | — | |
| `/api/internal/outbox` | POST | n8n | HMAC `v1:<ts>:<body>` | — | claim / ack / fail |
| `/api/internal/messages` | POST | n8n | HMAC | — | prepare / complete |
| `/api/internal/booking` | GET | n8n | HMAC (body = empty for GET) | — | returns guest contact data |
| `/api/internal/health` | GET | n8n | HMAC | — | 200 even when critical |
| `/api/internal/payment-credentials` | GET | n8n / operator | HMAC | — | read-only credential proof |
| `/api/guest/privileges/{signup,verify,unsubscribe}` | POST/GET | browser | token (verify/unsubscribe) | yes | verification email never sent (F-P1) |
| `/api/webhooks/stripe` | POST | Stripe | SDK signature, 300 s tolerance | — | Residences |
| `/api/webhooks/paypal` | POST | PayPal | PayPal verify API | — | Residences |
| `/api/webhooks/beds24` | POST | Beds24 | static secret (header, Bearer or `?token=`) | — | synchronous refresh |
| `/api/atelier/checkout` | POST | browser | sales gate; honeypot | 8/min/isolate | |
| `/api/atelier/waitlist` | POST | browser | consent; honeypot | 5/min | |
| `/api/atelier/enquiry` | POST | browser | consent; honeypot | 4/min | stored first |
| `/api/atelier/webhooks/stripe` | POST | Stripe (Atelier account) | SDK signature, 300 s; `bolagio_area=atelier` | — | |
| `/api/atelier/cron/outbox` | POST | scheduler (**none exists**) | Bearer `ATELIER_CRON_SECRET` (≥32 characters, constant-time compare) | — | every 5 min intended |
| `/api/atelier/cron/reminders` | POST | scheduler (**none exists**) | same | — | hourly intended |

There are also two admin GET export routes: `/admin/reservations/export` (PDF) and `/admin/atelier/editions/[id]/export` (CSV with personal data). Both authorise, but **neither writes an audit row**.

## 1.4 Inbound webhooks (brief §12)

| Aspect | Stripe (Residences) | PayPal (Residences) | Beds24 | Stripe (Atelier) |
|---|---|---|---|---|
| URL | `/api/webhooks/stripe` | `/api/webhooks/paypal` | `/api/webhooks/beds24` | `/api/atelier/webhooks/stripe` |
| Environment | staging (test); prod has no secret | staging (sandbox) | staging | none configured (preview refuses: V-live 503) |
| Events | `payment_intent.*`, `refund.*`, `charge.dispute.*` (`route.ts:117-133`) | order / capture / refund | booking new / modify / cancel | `checkout.session.{completed,expired,async_payment_succeeded,async_payment_failed}`, `refund.{created,updated,failed}` |
| Signature | SDK `constructEventAsync`, raw body, livemode check (`lib/payments/stripe/provider.ts:217-239`) | PayPal `verify-webhook-signature` API, 5 headers | constant-time static secret | SDK, raw body ≤256 KB (`stripe.ts:49-52`) |
| Replay protection | 300 s tolerance + event-id dedupe | event-id dedupe only | none (payload is only a trigger; state is re-read) | 300 s + `stripe_events` PK |
| Idempotency | `UNIQUE(provider, provider_event_id)` | same | SHA-256 of body | `claimStripeEvent` CAS (`repository.ts:234-262`) |
| Durable store | `bolagio_payment_events` (allow-listed payload) | same | `bolagio_integration_events` (**raw payload, may include personal data**) | `atelier.stripe_events` |
| Processing | async (reconcile drain) | async | **synchronous** in request | synchronous, one SQL transaction |
| Response | 200 stored / 200 verification-failed / 500 DB down | same; 500 if PayPal is unreachable | 401 unauthenticated, otherwise **always 200, even when the store failed** (G-W5) | 200 / 400 bad signature / 500 for redelivery |
| Retry | Stripe ≈3 days | PayPal ≈3 days | Beds24: none (the hourly import is the floor) | Stripe |
| Monitoring | `WEBHOOK_BACKLOG`, `PAYMENT_EVENT_UNPROCESSABLE` (CRITICAL) | same | `RESERVATION_REFRESH_FAILED`, `RESERVATIONS_STALE` | **none**: `stripe_events` is on no screen |
| Manual recovery | requeue / reconcile in Control | same | hourly import | Stripe dashboard resend only |
| Known gaps | G-W1 a failed-verification id blocks a genuine resend; F-02 dispute adopted as refund; G-W3 reinstated disputes ignored; #16 needed | G-W1 | G-W5, G-W6 | F-01; 5-minute in-flight window answers a redelivery with 200 "duplicate" |

**Outcome per scenario in brief §12:**

| Scenario | Residences | Atelier |
|---|---|---|
| Duplicate | dropped by unique key ✔ | 200 duplicate ✔ |
| Out of order | compare-and-set transitions ✔ | checkout events ✔; refund events ✘ (`record_refund` overwrites; P2) |
| Delayed | reconciliation every 3 min (once scheduled) | the cron expires the hold, then the late payment → capacity re-check → issue or review ✔ |
| Missing | reconciliation reads the provider order ✔ | **✘ no sweep**: the paid order is auto-`expired` by the cron, so money taken shows as "expired" (P1) |
| Invalid signature | stored as failed, 200 ✔ (but G-W1) | 400 ✔ |
| Unexpected type | `ignored` ✔ | `ignored` ✔ |
| Provider timeout | `outcome_unknown` → read-back ✔ | Stripe redelivers ✔ |
| DB unavailable | 500 → redelivery ✔ (Beds24 ✘ 200) | 500 → redelivery ✔ |
| Crash after partial processing | transactional commands + ledger ✔; claims stuck (**F-03**) | single SQL transaction ✔ |
| Payment received, booking not confirmed | `paid_unfinalized` → CRITICAL alert, retries, hold kept ✔ | `requires_review` + internal mail; **no guest mail** |
| Payment received, tickets not issued | n/a | review path ✔ / cancelled evening ✘ (**F-01**) |
| Refund received, ticket still valid | n/a | full refund voids tickets ✔; partial keeps them valid (by design); refund failing *after* success raises no alert (P2) |
| Email accepted but response lost | delivery ledger lease → resend possible (duplicate risk on SMTP timeout) | Resend `Idempotency-Key` ✔ |

## 1.5 Scheduled jobs

| Job | Endpoint | Intended caller and interval | Actual caller | Heartbeat |
|---|---|---|---|---|
| Reconcile (payment inbox, sweep, jobs, operations pass, Beds24 retries) | `/api/booking/reconcile` | pg_cron + pg_net, 3 min | staging only (`ops/staging/cron.sql`, Doc); **production none** | `reconcile`, `operations` |
| Hold expiry + inventory | `/api/booking/sync` | pg_cron, 30 min | staging only | `inventory_sync` |
| Reservation import | `/api/booking/reservations/sync` | pg_cron, hourly at :07 | staging only | `reservation_sync` |
| Outbox pump | `/api/internal/outbox` | n8n, 60 s | **inactive** (repo `active:false`) | `n8n:last_claim` |
| Health poll | `/api/internal/health` | n8n, 5 min | **inactive** | — |
| Atelier outbox (holds + emails) | `/api/atelier/cron/outbox` | "owner / any scheduler", 5 min | **none** | none |
| Atelier reminders | `/api/atelier/cron/reminders` | hourly | **none** | none |

The sync secret is stored as a database setting (`app.booking_sync_secret`), which any database session can read (P3).

## 1.6 n8n workflows (existing)

| Workflow | Trigger | Calls | Personal data in executions | Error handling | State |
|---|---|---|---|---|---|
| Outbox Event Pump | schedule 60 s | `/api/internal/outbox` claim/ack/fail | claim returns event payloads verbatim (includes the privileges token) | sub-calls continue on error; lease lapses | inactive (V-code) |
| Guest Message | sub-workflow | `/api/internal/messages` + SMTP | **yes**: address and full text | send error → retryable fail | inactive |
| Cleaning Routing | sub-workflow | `BOLAGIO_CLEANING_WEBHOOK_URL` | reference, unit, dates | fail → retry | inactive; transport disabled |
| Operational Alert | sub-workflow | webhook or SMTP | reference and code only | continue | inactive |
| Health Poll | schedule 5 min | `/api/internal/health` | up to 5 references | continue | inactive; pages only on *new* CRITICAL/HIGH |
| Error Handler | error trigger | webhook or SMTP | masked | none (loop-safe) | inactive |
| Website Enquiry | webhook (Header Auth) | M365 Graph `sendMail` | success not saved; errors saved | **no error workflow**; a Graph failure ends as a "success" execution and is not saved | owner-imported (Doc); shared by prod and staging |
| Galerie 26 Enquiry | webhook | Graph | unknown | unknown | live (Doc); **not in the repository** |

**Retention.** No workflow sets save options. The proposed compose file saves all successful executions for 168 h. The live instance (`n8n-bolagio.cogniiq.co`) cannot be the documented compose deployment, which is localhost-only with no webhooks. Its hosting, version, retention, `N8N_BLOCK_ENV_ACCESS_IN_NODE`, encryption-key backup, processor agreement (DPA) and 2FA are **unknown** (see §1.9).

## 1.7 External services

| Service | Use | Account owner | Configured where | Verified today |
|---|---|---|---|---|
| Cloudflare Workers | hosting | Owner | `wrangler.jsonc` | V-live (API, read-only) |
| Supabase "ALL IN ONE" | accommodation staging DB | Owner (Cogniiq org, Free, 2-project limit reached) | staging secrets | V-live advisors |
| Supabase "SV Heinersreuth Mitglieder" | *other client: not BoLaGio* | Owner | — | listed only; untouched |
| Beds24 | PMS / channel manager | Owner | staging secrets | not checked (no dashboard access) |
| Stripe (Residences) | payments | Owner | staging test keys | not checked |
| Stripe (Atelier) | tickets | Owner | none | — |
| PayPal | payments | Owner | staging sandbox | earlier session: OAuth proven (Doc) |
| Microsoft 365 (GoDaddy tenant `NETORGFT21196354`) | `info@` mailbox, Graph sendMail | Owner | n8n credential | V-live DNS (MX, SPF, DKIM, DMARC) |
| n8n (`n8n-bolagio.cogniiq.co`) | automation | Owner / Cogniiq | — | not reachable from this session |
| SMTP behind "BoLaGio SMTP" | guest mail (planned) | Owner | n8n credential | **provider unknown** |
| Resend | Atelier mail (planned) | — | — | not configured (V-live DNS) |

**Email DNS for `bolagio-residences.de` (V-live):**

| Record | Value |
|---|---|
| MX | `bolagioresidences-de01i.mail.protection.outlook.com` |
| SPF | `v=spf1 include:spf.protection.outlook.com -all`. This settles the contradiction between two release docs: `production-launch.md` is right |
| DKIM | `selector1` / `selector2` CNAMEs to Microsoft |
| DMARC | `p=quarantine; adkim=r; aspf=r; rua=mailto:dmarc_rua@onsecureserver.net` (GoDaddy-hosted reports) |
| Resend | no records |

## 1.8 SV Heinersreuth as reference (brief §4)

This section is based on a read-only reading of the `Cogniiq2/SVHeinersreuth` repository at `977ae6c`. Nothing was modified or run. Its n8n instance was not accessed, and the repository holds **no workflow exports**, so workflow internals are unverifiable.

| Dimension | SV Heinersreuth | BoLaGio today | Verdict for BoLaGio |
|---|---|---|---|
| Authority | n8n is authoritative for bookings, pricing and refunds; writes the DB with the **service-role key** | the app is authoritative; n8n can only claim/ack outbox events and prepare/complete messages | **Keep BoLaGio's model.** Never give n8n a database key |
| Webhooks | 13 unauthenticated browser→n8n webhooks start money movements (client-computed totals; refund on `bookingId+token`) | provider webhooks terminate in the app with SDK verification | **Keep** |
| Stripe verification | hand-rolled HMAC, no timestamp tolerance, non-constant-time compare, fallback secret | Stripe SDK, 300 s tolerance | **Keep** |
| Operational history | n8n execution history is the only audit trail (incident SVH-SEC-2026-001 depended on it) | DB ledgers (`external_operations`, `payment_events`, `outbox`, `message_deliveries`, `admin_audit_log`, `atelier.audit_log`) | **Keep and extend**: history belongs in the DB |
| Execution visibility | the n8n UI shows every execution (what the owner likes) | nothing active, so nothing visible | **Adopt the visibility, not the dependency**: show automation runs and outcomes in Control (§4.6) |
| Provider ledger + orphan-payment watchdog | `finance_provider_transactions` + a 15-minute pg_cron watchdog; incidents never deleted; feed-staleness gate | none for the Atelier; Residences reconciles per booking but not provider→order | **Adopt.** This is SVH's best idea: "money without an order" detection |
| Health cards | separate axes; "not checked" distinct from OK | `notInstrumented` exists; two views still show green | **Adopt** the presentation discipline |
| Outbox | `floodlight_sync` (status, attempts, last_error) | richer outboxes already exist | already ahead |
| Environments | one production n8n for all environments | name and variable prefix isolation in JSON; the instance is unknown | **Improve**: separate instance or at least separate credentials, verified |
| Enquiries | n8n + Make.com in parallel; `Promise.allSettled` + unconditional success redirect hides loss | no false success; but no DB record | **Improve**: durable-first |
| Paging | dashboard only | operational alert workflow (inactive) | **Improve**: external watchdog + push |

**Conclusion.** The transparency the owner experiences in SVH comes from n8n's execution list. In SVH that list is also the system's only memory, which is the cause of its worst weaknesses: incident reconstruction and personal data retained in a third-party tool. BoLaGio should get the same at-a-glance transparency from a timeline in Control, built on its own ledgers. n8n keeps a useful but secondary execution view, of operational automations only.

## 1.9 What must be verified manually (no access from this audit)

| System | Read-only procedure | Who |
|---|---|---|
| n8n instance | (1) Workflows list: which `BoLaGio ·` / `BoLaGio STAGING ·` workflows exist and are active, their tags, and whether Execute Workflow targets resolve. (2) Workflow settings: error workflow, save options. (3) Open one successful Galerie 26 and one Website Enquiry execution and check whether personal data is stored. (4) On the host: `n8n --version`; `env \| grep -E 'EXECUTIONS_DATA\|N8N_BLOCK_ENV\|NODE_FUNCTION_ALLOW\|N8N_ENCRYPTION'` (names only). (5) Credentials: `BoLaGio SMTP` (which host?) and the Graph credential's app and consent. (6) Data tables: `bolagio_website_enquiries`. (7) User management: 2FA enforced? (8) Where the encryption key is backed up. (9) DPA with the host | Owner / Cogniiq |
| Stripe (both accounts) | Developers → Webhooks: endpoints, events, recent deliveries and failures. Settings → Emails: customer receipts on or off. Restricted key permissions. Payout schedule | Owner |
| PayPal | Webhooks list: URL, events; recent delivery status | Owner |
| Beds24 | Webhook URL (no `?token=`, use the header), "include booking data" setting, API v2 token scopes | Owner |
| Microsoft 365 | Graph app registration: permissions (`Mail.Send` scoped by an application access policy to `info@` only?); mailbox rules; whether SMTP AUTH is used by "BoLaGio SMTP" (deprecation risk) | Owner |
| Supabase ALL IN ONE | Auth → Providers: public sign-ups, email confirmation; MFA settings; Backups page (Free = none); leaked-password protection (currently off per the advisor) | Owner |
| Cloudflare | WAF rules on the zone (login, checkout, enquiry rate limits); Workers plan (Free/Paid); cron trigger count already used on the account | Owner |

## 1.10 Integration verification matrix (deliverable 23)

✔ = verified · ✘ = absent or failing · — = not applicable · ? = unknown or unverified.

| Integration | Code | Unit/integration tests | Local or simulator | Staging live | Production config | Provider-side config |
|---|---|---|---|---|---|---|
| Beds24 read (inventory, quote) | ✔ | ✔ | ✔ | ✔ (Doc: earlier sessions) | ✘ no secrets | ? |
| Beds24 hold create | ✔ | ✔ | ✔ | ? | ✘ | ? |
| Beds24 `confirmed` write / cancel | ✔ | ✔ | Sim | **✘ unproven live** | ✘ | ? |
| Beds24 webhook | ✔ | ✔ | ✔ | ? delivery not observed this audit | ✘ | ? URL and auth mode |
| Stripe (Residences) PaymentIntent + capture | ✔ | ✔ (stripe-cases) | Sim | ✘ blocked by #16 | ✘ | ? |
| Stripe (Residences) webhook | ✔ | ✔ | Sim | ✘ (#16) | ✘ | ? |
| PayPal order + capture | ✔ | ✔ (paypal-cases) | Sim | ? sandbox E2E not run (Doc) | ✘ | ? |
| PayPal webhook | ✔ | ✔ | Sim | ? | ✘ | ? |
| Refund execution (either) | ✔ (no caller) | ✔ | Sim | ✘ | refused by design | ? |
| Atelier Stripe Checkout + webhook | ✔ | ✔ (81 unit + e2e on local DB) | ✔ local stack | ✘ (no DB; preview refuses: V-live) | ✘ | ✘ no account or endpoint |
| Atelier Resend | ✔ | ✔ (simulator) | Sim | ✘ | ✘ | ✘ no domain |
| n8n outbox pump | ✔ JSON | ✔ (byte-compare) | ✔ earlier local n8n (Doc) | ✘ inactive | ✘ | ? |
| n8n guest message SMTP | ✔ JSON | ✔ | ? | ✘ | ✘ | ? SMTP host |
| n8n Website Enquiry → Graph | ✔ JSON | ✔ | — | ✔ (Doc: 12 Dec) | ✔ secrets present (V-live) | ? error handling |
| n8n Galerie 26 Enquiry → Graph | ✘ not in repo | route only ✔ | — | ✔ (Doc) | ✔ secrets (V-live) | ? |
| Supabase accommodation | ✔ | ✔ (SQL, races) | ✔ | ✔ (ALL IN ONE) | ✘ no production DB | advisors: 11 mutable search_path |
| Supabase Atelier | ✔ | ✔ (SQL A–H, race) | ✔ | ✘ | ✘ | ✘ not created |
| Health endpoint | ✔ | ✔ | ✔ | ✔ responds 401 unauthenticated (V-live) | ✔ 401 (V-live) | — |
| Cron / scheduler | partial (staging SQL) | — | — | ✘ | ✘ | ✘ (V-live) |
| Email DNS (M365) | — | — | — | — | ✔ SPF, DKIM, DMARC (V-live) | ✔ |
| Email DNS (transactional provider) | — | — | — | ✘ | ✘ | ✘ |
