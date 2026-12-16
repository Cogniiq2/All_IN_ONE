# 7 — Implementation contract (zero-budget phase)

**Status.** Working contract for the implementation that follows the audit. The owners approved the
target architecture implicitly by ordering implementation ("proceed"), with one hard constraint:
**€0 additional infrastructure**. Everything here is built, tested locally (real Postgres, mocked
providers, Playwright) and made reviewable on the existing staging preview and on the existing
`bolagio-preview` Worker. Anything that needs a purchase is finished in code, configuration
instructions and a verification procedure, and is labelled **awaiting infrastructure**.

## 7.1 Non-negotiable rules for every work package

1. **No weakening.** Fail-closed config, webhook verification, grants, gates (`DIRECT_BOOKING_ENABLED`,
   `ATELIER_SALES_ENABLED`, `ATELIER_PREVIEW`, `ADMIN_PREVIEW_DEMO`) stay exactly as strict.
   Preview/demo data is reachable only where it already is: Control `fixture` (`next dev` +
   `ADMIN_DEV_FIXTURES`) and `preview` (`APP_ENV=preview` + `ADMIN_PREVIEW_DEMO`), and the Atelier
   preview (`APP_ENV≠production` and no Atelier DB). Production refuses all of them.
2. **No live claims.** Every demo screen carries the existing preview labelling ("Vorschau ·
   Beispieldaten" / "Preview · demo data"). Every integration that is not connected shows
   **unknown** or **awaiting infrastructure**, never healthy. Demo people use `example.invalid`.
3. **No database is touched remotely.** New migrations are written, registered and tested against the
   local throwaway Postgres only. Nothing is applied to ALL IN ONE or any other project.
4. **No invented facts.** Unconfirmed values (VAT rates, response-time promise, sender addresses,
   included items, refund commitments) are `undefined` in content and the UI/email omits the
   sentence; `NEEDS CONFIRMATION` comments mark them.
5. **House patterns.** Server `page.tsx` + `*-client.tsx`; bilingual copy; tokens from
   `app/globals.css`/`tailwind.config.ts`; image paths in `lib/content/media.ts`; strict TypeScript;
   no new dependency without a one-line justification in the commit message.
6. **Money** in integer cents. **Secrets** never logged, committed or sent to n8n. Key-shaped test
   fixtures are built with `.join('_')`.
7. **Tests are never weakened.** New behaviour gets tests; changed behaviour updates tests honestly.

## 7.2 Decisions applied

| Decision | Applied as |
|---|---|
| D-1 Architecture C | yes |
| D-2 Supabase org/projects | **awaiting infrastructure**; schemas written for `bolagio-core` (= current core migrations) and `bolagio-atelier` (= `supabase/atelier`) |
| D-3 Resend | code + webhook + delivery states; domain/DNS **awaiting owner** (free tier suffices for development) |
| D-4 Cron | `scheduled()` entry + dispatcher + heartbeats built and tested with `wrangler dev --test-scheduled`; **not enabled** in `wrangler.jsonc` until approved (needs Workers Paid for CPU) |
| D-5 Workers Paid | **awaiting infrastructure** |
| D-6 Tickets | inline QR + signed ticket page + `.ics` |
| D-7 Waitlist | ordered batches, k = 3 per free seat (setting), no hold |
| D-8 Response time | content value `undefined` → sentence omitted until the owner sets it |
| D-9 drink-paint | owner action (documented) |

## 7.3 Schema contract (owned by WP-A)

### Core — `supabase/migrations/20261217120000_operations_platform.sql`

All tables: RLS on, no policies, `revoke all from anon, authenticated`, functions
`security invoker` with `set search_path = ''` (or `pg_catalog, public` as the house style requires).

- **Correctness:** R-01 (refund outcome amount must equal the outstanding decided amount, otherwise
  escalate with code `REFUND_AMOUNT_MISMATCH`; dispute events never count as refund evidence — the
  TS mapper change lives in WP-A too), R-02 (lease expiry on both claim functions), I-02
  (search_path on the 11 functions), C-06 (audit log append-only for `service_role`).
- **`bolagio_enquiries`**: `id uuid pk`, `reference text unique` (`ENQ-` + 4+4 Crockford like the
  Atelier order numbers), `division text check in ('residences','galerie')`, `kind text`,
  `status text check in ('new','in_progress','offer_sent','won','lost','spam') default 'new'`,
  `received_at`, `locale`, `name`, `email`, `phone null`, `details jsonb` (normalised form fields, no
  free HTML), `summary text` (one line for lists), `artwork_slug null`, `owner_operator text null`,
  `follow_up_at timestamptz null`, `outcome_ref text null`, `lost_reason text null check in
  ('price','date','no_answer','other')`, `correlation_id uuid`, `dedupe_key text unique`,
  `created_at`, `updated_at`.
- **`bolagio_enquiry_notes`** (append-only): `id`, `enquiry_id fk`, `author`, `body`, `created_at`.
- **`bolagio_enquiry_record(p jsonb)`** → `(enquiry_id uuid, reference text, created boolean)`:
  inserts (or returns the existing row for the same `dedupe_key`) **and** enqueues the guest
  acknowledgement and the internal notification in the same transaction.
- **Mail ledger** = the existing `bolagio_message_deliveries`, extended (new migration, no edits to
  old ones): `kind` adds `enquiry_ack`, `enquiry_notify`; new nullable columns `division`,
  `subject_type`, `delivery_state text check in ('queued','processing','accepted','delivered',
  'delayed','bounced','complained','suppressed','failed_retryable','dead','unconfirmed')`,
  `delivered_at`, `last_event_at`, `resend_of uuid`; `intent_id` stays nullable.
  **`bolagio_mail_events`**: `id text pk` (provider event id), `provider`, `type`,
  `provider_message_id`, `occurred_at`, `received_at`, `delivery_id uuid null`, `applied boolean`.
- **`bolagio_ops_events`** — the envelope in [04 §4.3.2](04-target-architecture.md).
- **`bolagio_incidents`** — [04 §4.3.3](04-target-architecture.md).
- **`bolagio_heartbeats`**: `key text pk`, `expected_every_seconds int`, `last_started_at`,
  `last_ok_at`, `last_error_at`, `last_error_code`, `details jsonb`.

### Atelier — `supabase/atelier/migrations/20261217120000_atelier_operations.sql`

Same security pattern as the existing Atelier schema (service_role only, append-only audit).

- **A-01:** `confirm_order_paid` sends an order for an edition whose status is not `published` to
  `requires_review` with reason `edition_not_published` (no tickets, no confirmation email; the
  review email to the team is queued).
- **A-10** refund of the remainder for `partially_refunded`; **A-11** monotonic refund state
  (`succeeded` never regresses; a failure after success raises an ops event); **A-12**
  `notify_waitlist_batch(edition_id, per_seat int default 3)` — published, on-sale editions only,
  oldest first, `notified_at` set atomically, returns the rows to email; **A-15** reminders include
  `partially_refunded` orders with valid tickets; **A-16** `record_private_enquiry(...)` inserts and
  enqueues atomically, idempotent per dedupe key.
- **Outbox delivery:** `email_outbox.status` adds `dead`; new columns `next_attempt_at`,
  `provider_message_id`, `delivery_state` (same vocabulary as core), `delivered_at`, `last_event_at`,
  `resend_of`; new kinds `payment_received_pending`, `cancellation_accepted`, `refund_pending`,
  `internal_alert`. **`atelier.email_events`** like `bolagio_mail_events`.
- **`atelier.edition_costs`** per [04 §4.8](04-target-architecture.md).
- **`atelier.ops_events`**, **`atelier.heartbeats`** (same shape as core).
- Ticket page tokens need **no schema**: token = base64url(order uuid bytes ‖ first 16 bytes of
  HMAC-SHA256(`ATELIER_TICKET_LINK_SECRET`, "atelier-ticket:v1:" + order id)). Verified in constant
  time; the page still shows live order/ticket status.

## 7.4 Module contract

| Module (owner) | Exports |
|---|---|
| `lib/email/` (WP-B) | `tokens.ts` (email palette from the brand tokens); `layout.ts` `renderEmail(spec): { html, text }` where `spec = { locale, division: 'residences'|'atelier'|'galerie'|'control', preheader, headline, greeting?, blocks: EmailBlock[], footerReason }` and `EmailBlock` = `facts` · `section` · `tickets` · `actions` · `note` · `divider`; `delivery.ts` `DeliveryState`, `applyProviderEvent(current, event)` (monotonic), `isTerminal`; `previews.ts` `EMAIL_PREVIEWS: { id, division, audience: 'guest'|'internal', name: Localized, render(locale) }[]` with demo data on `example.invalid` |
| `lib/email/resend-webhook.ts` (WP-B) | verification with the official Standard Webhooks/Svix library, never a hand-rolled verifier; `POST /api/webhooks/resend` (core) and `POST /api/atelier/webhooks/resend` (Atelier; own secret, own DB) |
| `lib/ops/` (WP-E) | `sanitise.ts` `sanitiseError`; `events.ts` `recordOpsEvent`; `heartbeat.ts` `beat(key, fn)`; `health.ts` `HealthState = 'healthy'|'degraded'|'unavailable'|'unknown'`, `HealthCard`, `collectHealth()`; `incidents.ts` materialise/acknowledge/resolve; `scheduler.ts` job registry + `dispatch(cron, now)`; `preview.ts` demo cards, heartbeats, events, incidents, automations; `digest.ts` aggregate-only daily/weekly digest |
| `worker-entry.ts` (WP-E) | re-exports OpenNext `fetch`, adds `scheduled` → `dispatch` |
| `lib/n8n/signing.ts` (WP-E) | HMAC v2 `v2:<ts>:<nonce>:<METHOD>:<path?query>:<body>`; v1 accepted only behind an explicit, dated transition flag, default off |
| `lib/reconciliation/` (WP-E) | provider reconciliation (Stripe Residences, Stripe Atelier, PayPal) as pure comparison functions + thin fetchers; fixtures for tests and preview |
| Control (WP-C) | navigation, Overview, Enquiries inbox + detail, Atelier orders + detail timeline, edition profitability, System → Health / Incidents / Inbound events / Communications (+ email gallery) / Automation Center / Audit / Version |
| Public (WP-D) | `/atelier/tickets/[token]` (noindex, no-store), `/atelier/tickets/[token]/calendar.ics`, enquiry routes write the ledger first, Turnstile (test keys in dev), preview demo ticket |

## 7.5 Review surfaces (no purchase needed)

| Surface | How | What it shows |
|---|---|---|
| Local screenshots (delivered in the session) | `next dev` with `ADMIN_DEV_FIXTURES=true`, Atelier preview, Playwright | everything |
| `bolagio-preview` Worker (existing, free) | `npm run cf:deploy` with `APP_ENV=preview`, `ADMIN_PREVIEW_DEMO=true` and the two demo credentials as secrets — **owner deploys** (this container cannot upload assets) | full Control on demo data, Atelier preview, email gallery, demo ticket |
| `bolagio-staging` (existing) | unchanged deploy path | real staging integrations where configured; new tables show "awaiting infrastructure" |
