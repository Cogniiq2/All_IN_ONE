# 4 — Target architecture

This document covers deliverables 14–18, 21 and 22, and the brief's §5, §10–§14, §16–§18. Everything here is a
**design for review**. Nothing in it has been implemented.

## 4.1 Three architectures compared (brief §5)

All three keep the non-negotiables already in the code:

- provider webhooks end in the app and are verified by the SDK;
- prices, inventory, state transitions and ticket issuance live in SQL functions under row locks;
- n8n holds no database key and no payment key.

They differ in **who moves the work after a business event** and **where the operator looks**.

| | **A — App does everything; n8n schedules and monitors** | **B — App is authority; all side effects dispatched through n8n** | **C — Hybrid: app owns critical processing and delivery; one event history; n8n orchestrates operations; independent monitor** |
|---|---|---|---|
| Who sends guest email | the app, via an email API | n8n (SMTP or Graph), fed by the outbox | the app, via an email API |
| What n8n does | calls cron endpoints; health poll | outbox pump, every email, cleaning, alerts, enquiries | ops alerts, digests, watchdog, cleaning routing, error handler |
| Scheduler | n8n (single point of failure) | n8n | Cloudflare Cron Triggers; n8n and an external monitor are watchdogs |
| Operator's view | Control only (no execution view) | n8n executions + Control | Control timeline (primary); n8n executions for ops automations (secondary) |

The table scores each architecture from 1 (worst) to 5 (best) on the brief's criteria. The note after each score explains it.

| Criterion | A | B | C |
|---|---|---|---|
| Reliability | 4: one runtime, but n8n is still the only scheduler | 2: every guest email depends on n8n, its SMTP credential and its retention settings | **5**: critical paths and the scheduler run in the Worker; n8n failure delays only operations |
| Security | 4 | 2: guest personal data and verification tokens in execution logs (today's E-13 pattern, multiplied) | **5**: n8n sees aggregates, references and staff-facing data only |
| Guest experience | 4 | 3: extra hop, plain SMTP, no delivery truth | **5**: same as A, plus delivery-state-driven resends |
| Operational transparency | 2: no n8n-like view | 4: execution list, but split across n8n and Control | **5**: one timeline per order, booking and enquiry; n8n view kept for what n8n does |
| Ease of debugging | 3 | 2: two state machines (outbox and n8n) to correlate by hand | **4**: correlation id everywhere; one place to start |
| Ease of maintenance | 4 | 2: workflow JSON plus app templates plus SMTP | **4**: templates and sending in one codebase, typed and tested |
| Scalability (more divisions) | 4 | 3 | **5**: Chapter IV (café) adds a division code, templates and event types, nothing else |
| Cost | lowest | + n8n hosting at higher load | **low**: Resend free/low tier + Workers Paid (both needed in A too) |
| Latency (payment → email) | seconds | up to 60 s pump interval + n8n | seconds |
| Recovery after failure | good (DB outbox) | fair (two queues) | **good**: DB outbox + reconciliation + watchdog |
| Risk of duplicate actions | low | medium: at-least-once across two systems | **low**: idempotency key per delivery, enforced in the DB |
| Dependency on n8n uptime | high (scheduler) | **very high** | low (alerts and digests only) |
| Dependency on external providers | email API, Stripe/PayPal/Beds24 | + SMTP, n8n host | email API, Stripe/PayPal/Beds24; an uptime monitor (free tier) |
| Fit for the café / new divisions | good | fair | **best** |

**Recommendation: C.** It is A's processing model plus B's transparency, without B's cost of putting guest
personal data and the critical path into n8n.

It is also the smallest change from today:

- the Atelier already sends directly through Resend from an app outbox;
- the Residences pipeline already has an app outbox, delivery ledger and lease model, and only its *transport* changes (n8n SMTP → the shared sender);
- the scheduler is one custom Worker entry point.

**No new microservice.**

**Challenge to my own earlier design.** The Residences messaging package routes guest email through n8n. I
designed that earlier. It is the weaker choice:

- **F-10:** the HTML part is the raw text;
- **E-03:** there is no delivery truth;
- **E-13:** a token sits in execution data;
- the SMTP provider is unknown.

The Atelier's direct transport is better and should become the shared one.

**Rejected alternatives:**

- **A separate "operations service" or event bus** (Kafka, Queues, a second Worker). Not justified at this volume; Postgres outboxes already give durable, ordered, leased delivery.
- **Make.com.** Duplicates n8n.
- **Self-hosted Postgres to save the Supabase subscription.** Payment-critical, and rejected again (03 §3.5).

## 4.2 Target system (diagram)

```mermaid
flowchart LR
  subgraph Providers
    STR[Stripe Residences]:::p
    STA[Stripe Atelier]:::p
    PP[PayPal]:::p
    B24[Beds24]:::p
    RS[Resend]:::p
  end
  subgraph CF["Cloudflare Worker (bolagio / bolagio-staging)"]
    WEB[Public site + checkout]
    WH[Webhook ingress<br/>SDK-verified]
    CRON[scheduled&#40;&#41;<br/>one multiplexed trigger]
    MAIL[Shared transactional<br/>mail module]
    CTL[BoLaGio Control]
    INT[/api/internal/*<br/>signed, aggregate-only/]
  end
  subgraph CORE["Supabase bolagio-core"]
    L1[(booking, payment, finance ledgers)]
    ENQ[(enquiry ledger)]
    OPS[(ops_events · incidents · heartbeats ·<br/>mail_deliveries)]
  end
  subgraph AT["Supabase bolagio-atelier (isolated)"]
    L2[(orders, tickets, stripe_events,<br/>email_outbox, audit_log)]
    OPS2[(ops_events · heartbeats)]
  end
  N8N[n8n — ops layer<br/>alerts · digests · watchdog · cleaning]
  MON[External uptime monitor]
  M365[M365 info@ — human replies]

  STR & PP & B24 --> WH --> L1
  STA --> WH --> L2
  RS -- delivery webhooks --> WH
  CRON --> L1 & L2 & MAIL
  MAIL --> RS
  RS -. Reply-To .-> M365
  CTL --> L1 & ENQ & OPS
  CTL -- federated read, references only --> L2
  INT --> N8N
  N8N -- signed ops calls --> INT
  MON --> INT
  MON -. pages if n8n silent .-> N8N
```

Rules the diagram encodes:

1. **The Atelier stays a separate database.**
   - Control reads it through its own service client (already the case).
   - The per-customer timeline **federates at read time by reference**.
   - No guest personal data is copied between projects.
   - Finance receives an **aggregate-only** daily export (M-03).
2. **n8n never receives:**
   - a payment key or a database key;
   - a raw webhook body;
   - guest contact data.
   - It receives event *references*, staff-facing summaries and aggregates, and can call only signed internal endpoints that cannot change money or inventory.
3. **Every scheduled task writes a heartbeat.** A missing heartbeat is itself an alert, raised by n8n *and* by the external monitor, so no single silent component hides another.

## 4.3 Operational event model (brief §10; deliverable 17)

### 4.3.1 Two kinds of record

| Kind | Examples | Mutability | Retention |
|---|---|---|---|
| **Authoritative ledgers** (already exist) | `bolagio_payment_events`, `bolagio_external_operations`, `bolagio_finance_*`, `atelier.orders/tickets/refunds/stripe_events`, `audit_log`s | append-only or state-machine-guarded; never edited to "fix" a number | statutory (finance 10 years, GoBD/AO §147); booking 10 years where accounting-relevant, otherwise the owner's retention decision |
| **Operational events** (new, thin) | "confirmation email delivered", "cron outbox ran: 3 sent", "webhook verified", "incident opened" | append-only; resolution recorded as a new row or a status column on the incident only | 180 days, then aggregated; error text sanitised at write time |

Operational events **reference** ledger rows. They never duplicate amounts or personal data. Raw provider
bodies stay in the ledgers (service role only); the event carries the provider *reference*.

### 4.3.2 Envelope (one shape, one table per database)

```sql
-- bolagio-core: public.bolagio_ops_events   |   bolagio-atelier: atelier.ops_events  (same columns)
id                 uuid primary key            -- unique event id
event_type         text not null               -- dotted, versioned vocabulary, e.g. 'payment.verified'
schema_version     smallint not null default 1
division           text not null check (division in ('residences','galerie','atelier','platform','cafe'))
environment        text not null               -- 'staging' | 'production' (from APP_ENV; checked)
occurred_at        timestamptz not null
recorded_at        timestamptz not null default now()
correlation_id     uuid not null               -- one per business transaction (see 4.3.4)
causation_id       uuid                        -- the event that caused this one
subject_type       text not null               -- 'booking' | 'order' | 'enquiry' | 'edition' | 'system'
subject_ref        text                        -- human reference: BLG-…, ATL-…, ENQ-…
origin             text not null               -- 'stripe' | 'paypal' | 'beds24' | 'resend' | 'app' | 'cron' | 'n8n' | 'operator'
component          text not null               -- e.g. 'webhook.stripe', 'mail.sender', 'cron.reconcile'
status             text not null check (status in ('ok','pending','retrying','failed','dead','skipped'))
attempt            smallint not null default 0
last_attempt_at    timestamptz
next_attempt_at    timestamptz
error_code         text                        -- stable code, e.g. 'RESEND_429', 'EDITION_NOT_PUBLISHED'
error_detail       text                        -- sanitised, ≤ 500 chars, no PII/secrets (enforced in code + test)
provider_ref       text                        -- evt_…, PAYID-…, Beds24 booking id, Resend email id
workflow_ref       text                        -- n8n execution id when n8n acted
delivery_ref       uuid                        -- mail_deliveries.id when an email is involved
actor              text                        -- operator id for manual interventions
incident_id        uuid                        -- set when the event opened or joined an incident
```

Grants: `service_role` only, with no anon or authenticated access. Control reads through the server only, and
reading is gated by the `ops.read` capability.

`error_detail` goes through one sanitiser, `lib/ops/sanitise.ts`. The sanitiser is unit-tested against:

- email addresses;
- IBAN- and card-shaped numbers;
- `sk_` / `rk_` / `whsec_` / Bearer tokens;
- URLs with query strings.

### 4.3.3 Incidents (the only "resolution" state)

```sql
bolagio_incidents(id, dedupe_key unique where open, priority P0..P3, title, division, subject_ref,
                  opened_at, last_seen_at, occurrences, acknowledged_by/at, resolved_by/at,
                  resolution_note, verification text)   -- 'auto: reconciliation clean at …' or operator note
```

The existing derived alerts (`lib/ops/alerts.ts`) keep their logic. What changes is that the cron **materialises** them into incidents: open, bump `last_seen_at`, or auto-resolve when the condition clears. Incidents can therefore be:

- acknowledged;
- escalated by age;
- counted in a digest.

**Auto-resolve applies only to conditions the system can re-check.** Money mismatches are never auto-resolved: they need an operator note.

### 4.3.4 Correlation across systems

| System | How the correlation id travels |
|---|---|
| Browser → app | created at checkout or enquiry start; stored on the booking, order or enquiry row |
| Stripe | `metadata.correlation_id` on the Checkout Session and PaymentIntent (no personal data in metadata, as today) |
| PayPal | `custom_id` already carries the booking reference; correlation is looked up from the reference |
| Beds24 | our reference is in the booking notes field (already); correlation is looked up |
| Supabase | a column on the subject row and on each ops event |
| Cloudflare | the `cf-ray` of the request is logged with the correlation id (structured `console.log` JSON) |
| n8n | the app sends `correlation_id` in every signed call; n8n echoes `workflow_ref` (execution id) back through `/api/internal/ops/ack` |
| Resend | `headers: { 'X-BoLaGio-Correlation': … }` and a `tags` entry; the delivery webhook returns the Resend id, which maps to `mail_deliveries` |
| Control | timeline query: `where correlation_id = $1 or subject_ref = $2` |

## 4.4 Recommended n8n inventory (brief §11; deliverable 16)

Today there are **8** workflows:

- 6 in the booking package (JSON in the repo, none active);
- Website Enquiry (live);
- Galerie 26 enquiry (live, not in the repo).

The target is **6** active workflows. All are operational, and none is on a money, inventory or guest-email path.

### 4.4.1 The 15 candidates, decided

| # | Candidate | Decision | Reason |
|---|---|---|---|
| 1 | Atelier outbox processing | **App (cron)** | Delivery is the app's job. n8n would add a hop and personal data in the logs. Visible in Control and the digest |
| 2 | Event reminder scheduling | **App (cron)** | It already exists as `runReminders`; it needs only a trigger |
| 3 | Private enquiry handling | **App** (ledger + mail) | Durable-first; personal data stays in the DB |
| 4 | Corporate enquiry follow-up | **App** (SLA on the enquiry) + **n8n W5** digest line | The deadline is data; the reminder is an ops nudge |
| 5 | Email delivery event monitoring | **App** (Resend webhook → `mail_deliveries`) + incident | Delivery truth must sit next to the outbox |
| 6 | Payment and order reconciliation | **App (cron)** | Needs payment keys, which must not go to n8n |
| 7 | Failed webhook alerts | **App** detects → **n8n W3** routes | Detection needs the ledger; routing is ops |
| 8 | Failed email alerts | same as 7 | |
| 9 | Waitlist notifications | **App** (guest email; D-7 policy) | Guest personal data + fairness logic |
| 10 | Event readiness monitoring | **App** computes → **n8n W5** reports | Readiness rules are business data (artist confirmed, materials, staffing, sales threshold) |
| 11 | Daily operational summary | **n8n W5** | Pulls `/api/internal/digest` (aggregate only) and formats and sends to staff |
| 12 | Weekly financial summary | **n8n W5** (weekly branch) | Same endpoint, `period=week`; figures labelled verified or estimated |
| 13 | System health checks | **n8n W4** + **external monitor** | Two independent observers |
| 14 | Backup monitoring | **n8n W4** branch | Checks the off-site dump's manifest age (object storage listing, no DB key) |
| 15 | Central error handler | **n8n W6** | Catches failures in W1–W5 themselves |

### 4.4.2 The six workflows

| | W1 Ops Event Pump | W2 Cleaning Routing | W3 Alert Router | W4 Watchdog | W5 Digest | W6 Error Handler |
|---|---|---|---|---|---|---|
| Origin | today's Outbox Pump, narrowed | today's | today's Operational Alert, extended | today's Health Poll, extended | new | today's |
| Necessary because | staff-facing side effects need a durable consumer with visible executions | cleaners use n8n-friendly channels | one place for routing, deduplication and escalation repeat | an observer outside the Worker | the owner wants an at-a-glance summary without opening Control | n8n's own failures must page |
| Trigger | Schedule, 60 s | Execute Workflow from W1 | Execute Workflow from W1 (events `incident.*`) | Schedule, 5 min | Cron 07:30 Europe/Berlin daily; Monday weekly | n8n error trigger |
| Input | claims `ops`-audience outbox rows only (`turnover.*`, `incident.*`, `enquiry.sla_due`) | turnover summary: unit, date, time window. **No guest name** | incident: id, priority, title, ref, Control deep link | `GET /api/internal/health` (+ `/heartbeats`) | `GET /api/internal/digest?period=` | failed execution metadata |
| Credentials | HMAC signing secret | cleaning channel (email/Telegram) | staff channels (email, push/SMS provider if adopted) | HMAC; object-storage read-only key (backup manifest) | HMAC; staff email | staff email |
| Endpoints | `/api/internal/outbox` claim/ack/fail | — | `/api/internal/ops/ack` (records `workflow_ref`) | health, heartbeats | digest | — |
| Auth | HMAC v2: `method:path?query:body` + nonce (fixes E-11) | n/a | HMAC v2 | HMAC v2 | HMAC v2 | n/a |
| Boundary | cannot change bookings, payments, inventory or tickets; the claim API serves only ops-audience kinds | notify only | notify and acknowledge-link only. **Acknowledgement happens in Control** (authenticated), never by a link click in email | read-only | read-only, aggregates, no personal data | notify only |
| Output | ack/fail per row | message to the cleaner | message; repeat P0 every 15 min until acknowledged in Control | P0 "app unhealthy" / "scheduler silent" / "backup stale" alerts via W3 | one email or message | message to the owner |
| Retry / backoff | app-side lease + exponential backoff; `dead` after N | node retry 3× exponential | node retry 3×; fallback channel | — (next tick) | 2 retries | — |
| Idempotency | outbox row id = delivery key | outbox row id | incident id + occurrence | stateless | `digest_date` key in the app; a second call returns the same payload | — |
| Timeout | 20 s per HTTP call | 20 s | 20 s | 10 s; two consecutive failures = down | 30 s | — |
| Escalation | dead row → incident P1 (app) | → W6 | channel failure → W6 → secondary channel | own failure → external monitor sees n8n's heartbeat stale | missing digest → W4 notices | external monitor (n8n heartbeat) |
| Retention | executions: errors 30 days, success 7 days (no personal data in payloads by design) | same | same | success not saved | 30 days | 30 days |
| Env isolation | separate staging/prod workflows, credentials and secrets; base URL pinned by a repo test (adopted from SVH) | | | | | |
| Admin visibility | Control → Automations: last run, last ok, backlog, dead letters; link to the execution via `workflow_ref` | | | | | |
| Cost | n8n hosting, already paid | | | | | |

**Retired** once their replacements are live:

| Workflow | Replaced by |
|---|---|
| Guest Message | the app sender |
| Website Enquiry | the enquiry ledger + app mail |
| Galerie 26 Enquiry | the same |

Retiring them also removes the unversioned Galerie workflow (E-08) and the shared staging/prod enquiry path (E-09).

**Direct Resend vs n8n as the email transport (brief §11 last ask).** Direct is superior on every axis except
"see it in n8n". That one is covered by the Control timeline and the W5 digest, which reports sent, delivered,
bounced and failed counts. Mirroring every send into n8n would duplicate state and personal data for no
operational gain, so I do not recommend it.

### 4.4.3 Scheduler (D-4)

One Cron Trigger per Worker (`*/5 * * * *`) calls a single `scheduled()` handler. The handler dispatches by minute:

| Job | Cadence | Database | Heartbeat key |
|---|---|---|---|
| mail outbox drain (all divisions) | every run | core + atelier | `mail.outbox` |
| Atelier hold expiry + reminders | every run / hourly | atelier | `atelier.cron` |
| Residences reconcile (payment events, jobs, lease expiry) | every run | core | `booking.reconcile` |
| Beds24 reservations import | hourly | core | `beds24.import` |
| Stripe/PayPal provider reconciliation | 15 min (recent), 03:00 (full day) | core + atelier | `recon.*` |
| incident materialisation | every run | core | `ops.incidents` |
| retention jobs | daily 03:30 | both | `retention.*` |

Implementation notes:

- **Wrapper.** OpenNext's worker is wrapped by `worker-entry.ts`, which re-exports `fetch` and adds `scheduled`.
- **Job routing.** Each job is the existing HTTP-handler logic called in-process. The existing cron routes stay, so tests and manual runs keep working.
- **Job budget.** Each job is time-boxed and leased, so overlapping runs are safe.
- **Plan.** Workers Paid is required (CPU limits; D-5).

## 4.5 Webhook observability and recovery (brief §12)

The per-endpoint inventory and the scenario outcomes are in [01-current-state.md](01-current-state.md) §1.4. The target adds:

1. **One "Inbound events" view** in Control → System, built over a SQL view that unions:
   - `bolagio_payment_events` (Stripe + PayPal);
   - `bolagio_beds24_webhook_events`;
   - Resend delivery events;
   - `atelier.stripe_events`, read through the Atelier client.

   Columns: provider, event id, type, received, verification, processing status, attempts, subject reference, and age.

   Raw bodies are **never** displayed. Only verification outcome and type are shown.
2. **Missing-webhook detection.** The provider reconciliation (4.7) finds provider objects with no matching
   event or state. This is what makes "missing", "delayed" and "lost response" visible.
3. **Replay is not a button that re-runs fulfilment.** The only replay is **"re-fetch from provider and
   re-apply"**:
   - The app retrieves the object by id from Stripe or PayPal with its own key.
   - It feeds the object through the *same* verified path that webhooks use.
   - The SQL functions are already idempotent, so a replay of an applied event is a no-op.

   Access and record-keeping:
   - Requires `payments.manage`, a reason, and an audit entry.
   - Writes an ops event with `actor`.
4. **Signature failures** are counted per provider. A burst raises an incident (P1), which could indicate an attack or a rotated secret. Verification is never relaxed.
5. **Fixes from 03:**
   - R-13: a verified duplicate upgrades a `failed` row.
   - R-15: Beds24 answers 5xx when it could not store the event.
   - A-14: attempts counter and event id in logs.

## 4.6 BoLaGio Control (brief §13; deliverable 18)

### 4.6.1 Navigation (smallest coherent version)

Today's Control has these sections:

- Overview, Calendar, Bookings, Operations, Properties, Payments, System;
- Finance (18 sections);
- Atelier (editions, check-in, enquiries).

The proposal regroups them into **seven top-level items** and adds **three screens**. It adds no new division apps.

| Top level | Contains | New? |
|---|---|---|
| **Overview** | all-division KPIs (today, 7 days); open incidents by priority; today's arrivals, departures and events; recent activity (last 20 ops events) | extend the existing overview |
| **Residences** | Calendar · Bookings · Properties · Cleaning board | existing, regrouped |
| **Atelier** | Editions (incl. profitability tab) · Orders · Check-in · Waitlist · Private enquiries | existing + orders list + profitability tab |
| **Galerie 26** | Artworks (read from the catalogue) · Enquiries | enquiries list is new (ledger) |
| **Enquiries** (inbox) | every enquiry from all divisions: status, owner, deadline; one screen | **new** |
| **Finance** | the existing 18 sections, with Payments and Refunds moved in | existing |
| **System** | Health · Incidents · Inbound events · Communications (all outgoing mail with delivery state) · Automations (heartbeats, n8n runs, backlog, dead letters) · Audit log · Version | Incidents, Inbound events, Communications, Automations are **new tabs** on the existing System page |

What is deliberately **not** built:

- **A cross-division "Customers" CRM.** It would combine Residences guests, art buyers and Atelier attendees without a clear legitimate purpose (GDPR Art. 5(1)(b)).
  - Instead, the timeline **searches** by email across divisions **on demand**.
  - The search needs `customers.search`, is audited, and shows only references.
- **Template editing in the UI.** Templates are code: reviewed, tested and bilingual.

Mobile: every list collapses into cards with the status chip first. The incident acknowledgement and the door check-in are the two primary phone tasks.

### 4.6.2 Timelines (brief §14; deliverable 21)

**Atelier order, example (demo data):**

```
ATL-7K3Q · BoLaGio Atelier Session · Fr 13.03.2027 19:00 · 2 Tickets · 2 × 49,00 € = 98,00 € (inkl. 7 % MwSt. 6,41 €)¹
Customer: A. M. (email shown to atelier.read only)        Payment: Stripe · pi_…a91 · paid · fee 1,72 € (verified ✓)
Tickets: 2 issued · 1 checked in 19:04 · 1 open            Refunds: —

14:02:11  app       order.created          hold until 14:37                       corr 3f1c…
14:02:12  app       checkout.session       cs_…7Fa created
14:05:40  stripe    payment.verified       evt_…Q2 · 98,00 EUR ✓ amount ✓ currency
14:05:40  app       tickets.issued         2 tickets
14:05:41  app       mail.queued            order_confirmation (de)
14:05:43  resend    mail.accepted          re_…9c
14:05:49  resend    mail.delivered         ✓
03:00:12  cron      recon.matched          session ↔ order ↔ charge ✓ · fee imported
12.03 10:00  cron   mail.queued            reminder_24h → delivered 10:00:07
13.03 19:04  door   ticket.checked_in      ticket 1/2 by operator K.
```

¹ The VAT rate is a placeholder until the tax adviser confirms it (M-07).

Actions, each gated by capability, audited, idempotent, and confirmed with a typed reason where noted:

| Action | Behaviour | Capability |
|---|---|---|
| Resend confirmation | new delivery of the same template with the same idempotency scope + `resend_n`; disabled while the last attempt is < 5 min old | `atelier.manage` |
| Retry failed delivery | moves a `dead` row back to `pending` once | `atelier.manage` |
| Open in Stripe | deep link to the dashboard object (no API call) | `payments.read` |
| Open n8n execution | link via `workflow_ref`, when present | `ops.read` |
| Re-fetch from Stripe | see 4.5 (3) | `payments.manage` + reason |
| Refund (full or remaining) | existing two-step flow + amount confirmation; shows "requested" until Stripe confirms | `atelier.refund` |
| Resolve incident | requires a note; money incidents also need a verification reference | `ops.resolve` |

**Enquiry, example (demo data):**

```
ENQ-24-0187 · Atelier · Privater Malabend · received Mo 09:12 · owner: unassigned → K. (09:40) · due Di 09:12 (1 working day)
Request: 14 people · Firmenfeier · Wunschtermin Fr 23.04 · Budget n/a        Status: Angebot gesendet
09:12  app     enquiry.received   stored ✓                  09:12  mail  acknowledgement → delivered
09:12  mail    internal notify → delivered (info@)          09:40  K.    assigned · note: "call back"
Mo 15:20  K.   status → offer_sent · note                   (reply is handled in Outlook; Control records the outcome)
```

**Enquiry states:** `new → in_progress → offer_sent → won | lost | spam`, with `follow_up_at`.

**The service level comes from D-8.**
- If nothing happens by the deadline, an `enquiry.sla_due` ops event opens a P2 incident.
- The incident appears in the daily digest.

**Conversion outcome:**
- `won` links to the booking, order or sale reference.
- `lost` requires a reason code: price, date, no answer, other.

## 4.7 Reconciliation (brief §15)

**Daily at 03:00 (previous Berlin day).** Every 15 minutes the same checks run for the last 2 hours.

| Check | Source of truth | Result on mismatch |
|---|---|---|
| Paid provider transaction without an order or booking | Stripe: Checkout Sessions `complete` + charges; PayPal: captures | **P0** incident "money without order" |
| Paid order or booking without a verified provider payment | DB ↔ provider retrieve | **P0** |
| Amount or currency mismatch | provider amount vs the DB's authoritative price | P1; order stays `requires_review` |
| Paid order with tickets ≠ quantity (incl. 0) | DB | P0 (missing) / P1 (excess) |
| Duplicate fulfilment (two paid orders on one session; two confirmations) | DB uniqueness + outbox | P1 |
| Refund mismatch: provider refund total ≠ DB refunded total; ticket valid after a full refund | provider refunds list | P1 |
| Missing payment reference on a paid row | DB | P1 |
| Missing accounting document (paid, finalised, no invoice where required) | finance | P2 (P1 after period close) |
| Inconsistent booking status vs Beds24 | Beds24 read | P1 (existing alerts) |

Rules:

- **Read-only.** The job writes incidents and fee postings, nothing else. Fees come from Stripe balance transactions and PayPal capture breakdowns as **separate append-only postings**, which fixes M-01. A correction goes through the existing finance commands, with a reason and audit.
- **Estimates are labelled.**
  - Booking.com and Airbnb payouts are expected values.
  - A fee shows "estimated" until the provider's balance transaction is imported.
  - Reports never sum estimated and verified figures into one total without a label.
- **Monthly.** Period close with the existing finance period lock, plus a "provider statement vs ledger" sheet per provider for the tax adviser.

## 4.8 Event profitability (brief §16)

There is **one new table**, plus the data we already have. No accounting application.

```sql
atelier.edition_costs(id, edition_id, category, kind 'budget'|'actual', amount_cents, vat_rate_bp null,
                      supplier text null, document_ref text null, entered_by, entered_at, note)
-- category: artist | dj | staff | materials | cleaning | marketing | venue_allocation | drinks_cogs | other
```

| Figure | Source | Kind |
|---|---|---|
| Capacity, sold, occupancy | DB | computed |
| Gross ticket revenue, VAT, revenue net of VAT | DB orders × authoritative price; the VAT rate from settings (after M-07) | computed |
| Refunds | DB refunds (provider-confirmed only) | computed |
| Payment fees | Stripe balance transactions (reconciliation) | imported, **verified** |
| Additional drink revenue | POS export or manual entry per edition | manual (import later if a POS exists) |
| Artist, DJ, staff, materials, cleaning, marketing, venue allocation | `edition_costs`, budget and actual | manual |
| Contribution = net revenue − refunds − fees − actual costs; margin % | computed; shows "incomplete" when actuals are missing | computed |
| Customer acquisition cost | marketing actual ÷ new buyers (first order per email hash) | computed, labelled approximate |
| Repeat bookings | count of orders by email hash with a previous paid order | computed (hash, not email, in the analytics query) |
| Enquiry conversion | enquiry ledger `won/total` per division and month | computed |
| Customer satisfaction | post-event survey, **only after a consent and legal decision** (A-23) | later |

**Reports:**

| When | What |
|---|---|
| Daily | W5 digest: sales and occupancy per upcoming edition, incidents |
| Weekly | per edition: budget vs actual, contribution forecast |
| Monthly | contribution per edition and format, fees, refunds, conversion. CSV for the tax adviser, with formula-escaped cells |

## 4.9 Alerting (brief §17; deliverable 22)

| Priority | Examples (from the brief, mapped) | Detection | Recipient | Channel | Escalation | Deduplication / suppression | Acknowledge / resolve | Recovery verification |
|---|---|---|---|---|---|---|---|---|
| **P0** | security incident; unauthorised access; tickets without verified payment; money without order (reconciliation); production unavailable (W4 + external monitor); scheduler silent > 15 min | reconciliation, invariant checks in SQL (A-01 fix emits `edition_not_published`), heartbeats, external monitor | owner + named deputy | push/SMS **and** email; never digest-only | repeats every 15 min until acknowledged; deputy after 30 min | one open incident per `dedupe_key`; occurrences counted, not re-sent | acknowledge in Control; resolve with note + verification | reconciliation clean, or health green for 2 consecutive checks |
| **P1** | paid order in review; booking confirmation failed; refund inconsistency; inventory mismatch; webhook repeatedly failing; email permanently failed (dead or bounced) | outbox dead letter, Resend bounce webhook, existing alert derivation | operator on duty | email + push | P0-style repeat after 4 h unacknowledged | per subject | same | the subject reaches a terminal good state |
| **P2** | enquiry past due; event readiness gap (T-7 days: artist unconfirmed, materials unordered, below sales threshold); scheduled task delayed; capacity threshold; backup not verified (> 26 h); task overdue | SLA fields, readiness rules, heartbeats, backup manifest | operator | daily digest + Control badge | to P1 if still open after 48 h (enquiry: 24 h) | daily digest lists it once | resolve in Control | condition clears |
| **P3** | new order or enquiry; sold out; weekly report | events | owner (opt-in) | digest only | — | batched | — | — |

**Fatigue controls:**

- P3 is never sent one by one.
- P2 is delivered by digest only.
- P0 and P1 use a separate channel from routine mail.
- The P0 channel sends nothing else.

**Today's derived alerts** (`lib/ops/alerts.ts`, ~20 codes) map one-to-one onto these priorities. There is no new detection logic for Residences, only materialisation into incidents.

## 4.10 Health dashboard (brief §18)

States: **healthy · degraded · unavailable · unknown**. *Unknown is grey and never counts as healthy.* The
overview's "all clear" appears only when every source is healthy (fixes O-01).

| Card | Check (non-mutating) | Unknown when |
|---|---|---|
| Application | this request rendered + `CF_VERSION_METADATA` (commit, deployed at) | — |
| Supabase core / Atelier | `select 1` with a 2 s timeout, through the service client | timeout |
| Stripe (Residences / Atelier) | last verified webhook age + `GET /v1/balance` (read-only key) cached 5 min | no key configured or no event in 7 days |
| PayPal | OAuth token fetch cached; last verified webhook age | not configured |
| Beds24 | last import heartbeat + token refresh age | no heartbeat |
| Email provider | last delivery webhook age; failure rate 24 h | no sends in 24 h → unknown, not healthy |
| n8n | the n8n heartbeat (W4 calls in every 5 min) | never seen |
| Scheduler | every heartbeat key vs its expected cadence | — |
| Webhooks | failed or unverified counts 24 h; oldest unprocessed | — |
| Outbox | backlog, oldest pending age, dead letters (core + atelier) | — |
| Payment discrepancies | open P0/P1 reconciliation incidents | reconciliation never ran |
| Backups | off-site dump manifest age; last restore drill date (manual entry) | no manifest |
| Environment | `APP_ENV`, gate states (`DIRECT_BOOKING_ENABLED`, `ATELIER_SALES_ENABLED`, `ATELIER_PREVIEW`), Beds24 mode | — |

`/api/internal/health` answers **503** when any card is unavailable (O-06), so the external monitor needs no
authentication to detect an outage. A separate unauthenticated `/api/health/live` returns only `ok` and a
version hash, with nothing sensitive.

## 4.11 What this changes in the code (overview; detail in 06)

| Change | Approximate size |
|---|---|
| ops events and incidents migrations (core + Atelier) + sanitiser + writer | S–M |
| `worker-entry.ts` + scheduled dispatcher + heartbeats | S |
| shared mail module (from `lib/atelier/email`): templates, design system, Resend webhook, delivery table for core | M |
| enquiry ledger (core) + Control inbox | M |
| reconciliation jobs (Stripe both accounts, PayPal) + fee postings | M–L |
| Control: incidents, inbound events, communications, automations tabs, timelines | M |
| n8n: W1 narrowing, W3/W4 extension, W5 new, HMAC v2 | S–M |
| `edition_costs` + profitability tab | S |
