# BoLaGio Control — Residence Operations

The internal operations interface at `/admin`. A read-mostly layer over the
booking core: it shows what the database, the payment inbox, the external
operations ledger, the outbox and the reconciliation queue hold, and offers
exactly one kind of write — running the existing reconciliation engine.

It is **not** a second booking engine. Nothing in it sets a booking status,
releases a hold, refunds a payment, edits a channel-manager mapping or talks
to Beds24 or PayPal from a browser.

---

## 1. Routes

| Route | Purpose |
|---|---|
| `/admin/login` | Sign-in. The only unauthenticated screen. |
| `/admin` | Today: attention first, arrivals/departures/in-house, residence status, key figures, upcoming, health. |
| `/admin/calendar` | Multi-property reservation calendar (read-only). `?days=14\|31\|62`, `?start=YYYY-MM-DD`, `?unit=slug`. |
| `/admin/reservations` | The reservations explorer, built in the order people ask. **Apartment** tabs (sliding underline) → a **Staying** rail (upcoming, staying now, this/next month, next 30 days, this year, past, any time, dates) → **Refine** (booked when — Europe/Berlin days on `booked_at`; show booked / cancelled / everything; channel; arrival or newest bookings). Every refinement is a removable pill, so nothing filters invisibly; "Start over" resets. The selection is repeated as a sentence, with five figures that roll from the old value to the new (bookings, nights, guests, gross booked value, cancelled) and the split per apartment and channel. Rows are grouped by month (arrival, or booking month when sorted by booking), lead with a date tile, and mark *In house / Arrives today / Arrives tomorrow / Leaves today*. A slim sticky bar keeps the count, the way back to the filters and the PDF in reach while scrolling. `/` focuses search, Esc clears it. All state is in the URL. **Save as PDF** downloads exactly that view. |
| `/admin/reservations/export` | GET, same query string as the explorer → `bolagio-reservations-YYYY-MM-DD.pdf`. Read-only; session-gated by the middleware and re-checked against the operator allowlist (401 otherwise); `no-store`. Built by a dependency-free writer (`lib/admin/pdf/`) with the standard PDF fonts, so nothing is embedded or licensed. Guest names only — the list query never selects email or phone. |
| `/admin/reservations/[id]` | One imported reservation: stay, party, bedroom setup, guest contact (as the channel supplied it), gross value, channel ids, Beds24 offer, timestamps, freshness. Read-only. |
| `/admin/bookings` | Direct-booking index with URL-backed search, filters, sort and pagination; upcoming channel reservations below. |
| `/admin/performance` | Occupancy, ADR, RevPAR, average stay and gross booking value by channel, unit and month, from the reservation import. |
| `/admin/bookings/[reference]` | One booking: facts, lifecycle, payment, channel state, reconciliation, cancellation, guest messages, technical detail. |
| `/admin/operations` | The attention inbox, ordered by cost of ignoring. |
| `/admin/cleaning` | The turnover board: one turnover per booked departure from every channel (migration 20261014) — overdue, today, upcoming, recently done — each with the departing and arriving guest, party, bedroom setup, same-day flag and a Pending / In progress / Done status. Departures the derivation has not reached yet are listed separately. |
| `/admin/automations` | **Automation Center** (scheduler jobs with heartbeat state, outbox backlog and dead letters for both divisions, n8n W1–W6 with what each may and may not do, digest preview), then the guest-message delivery ledger, automation outbox, last-heard-from signals per provider. Requeue controls. While `wrangler.jsonc` has no cron trigger every job reads "Scheduler not enabled — awaiting infrastructure (Cloudflare Workers Paid)", never "late". |
| `/admin/enquiries` | Enquiries inbox (`enquiries.view`): filters division / status / owner / overdue, each row with reference `ENQ-XXXX-XXXX` and one-line summary, overdue first. |
| `/admin/enquiries/[reference]` | One enquiry: timeline (received, mails with delivery state, notes, status/owner/follow-up changes) and, with `enquiries.edit`, set status (lost needs `lost_reason`), owner, follow-up date (Berlin time), add note — server actions with audit entry. |
| `/admin/properties` | One card per apartment: tonight's state, current and next guest, booked revenue this month and year to date, ADR, next-60-day bookings and channel split, booking-system link freshness; ids and configuration folded away. Read-only. |
| `/admin/payments` | Local payment records beside their bookings; recent webhook events. |
| `/admin/system` | Measured health, queues, recent jobs/operations/outbox, operator audit. Tabs to the sub-pages below; `?tab=<name>` redirects to them. |
| `/admin/system/health` | Health cards from the live health collectors. Unknown and awaiting-infrastructure are grey and never count as healthy. |
| `/admin/system/incidents` | Open and recent incidents, P0/P1 first; acknowledge / resolve (`ops.resolve`; money incidents need a verification note). |
| `/admin/system/inbound` | Inbound provider events (Stripe both accounts, PayPal, Beds24, Resend): type, received, verification, applied. Explicit columns only — never a raw body. |
| `/admin/system/communications` | Mail ledger of both divisions with delivery state, and whether that state came from the provider or was derived from the send status. Addresses masked. |
| `/admin/system/emails` | Email gallery: every `EMAIL_PREVIEWS` entry, DE/EN, desktop/mobile, rendered in `<iframe sandbox="" srcdoc>`, plus the plain-text version. Sends nothing. |
| `/admin/system/audit` | Operator audit log, read-only. |
| `/admin/system/version` | Deployed version from `lib/ops/version.ts`. |
| `/admin/atelier/orders` | Atelier orders (`atelier.view`), filter by status incl. "needs a person" (requires_review, partially refunded with remainder, refund pending). |
| `/admin/atelier/orders/[orderNumber]` | One order `ATL-XXXX-XXXX`: timeline (checkout, webhook-verified payment, tickets, mails, check-ins, refunds — succeeded only on Stripe's confirmation — reviews). No "mark as paid", no "re-run fulfilment", no state override; the existing gated refund action only. |
| `/admin/atelier/editions/[id]` | Now also **Costs and profitability**: verified payments − Stripe-confirmed refunds − verified fees (`atelier.payment_fees`) − live actual `edition_costs`, integer cents; budget vs actual per category. Costs are added, voided or corrected (void + replacement, reason + operator, audited) — never edited or deleted; `atelier.edit`; refused in preview. Budget lines are shown, never subtracted; fees are never estimated. |
| `/admin/finance` … | **Finance & Tax** (18 sections: overview, inbox, revenue, expenses, transactions, documents, VAT, taxes, P&L, cash flow, properties, reconciliation, Booking.com, minibar, invoices, imports, accountant, settings). Requires `finance.view`. See `docs/finance/architecture.md`. |

Every `/admin` response carries `X-Robots-Tag: noindex, nofollow, noarchive`,
`Cache-Control: no-store`, a strict `Content-Security-Policy`
(`frame-ancestors 'none'`, `connect-src 'self'`, `form-action 'self'`),
`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and a
`Permissions-Policy` (`lib/admin/headers.ts`, applied by the middleware and
asserted by `tests/admin-middleware.test.ts`). The CSP allows inline scripts
for the App Router's hydration payload; a nonce-based policy is a later
refinement. The admin is absent from `app/sitemap.ts` and linked from nowhere
on the public site.

---

## 2. Authentication and authorisation

```
browser ──form POST──▶ server action ──password──▶ Supabase Auth (anon key, server-side)
                                    ──email/uid──▶ bolagio_operators (service role)
                                    ◀── signed session cookie ──
```

| Layer | What | Where |
|---|---|---|
| Identity | Supabase Auth verifies the password. Server-side only; the browser never holds a Supabase client or key. | `lib/admin/auth.ts` → `authenticate()` |
| Authorisation | `bolagio_operators` allowlist: `email`, `role` (`viewer` / `operator` / `admin`), `active`. Read with the service role on **every request**. | `lib/admin/auth.ts` → `currentOperator()` |
| Session | HMAC-SHA256-signed cookie `bolagio_control_session` (HttpOnly, Secure in production, SameSite=Lax, path `/admin`, 12 h). Carries the Supabase user id and email — never a role. | `lib/admin/session.ts` |
| Outer gate | `middleware.ts` verifies signature + expiry on every `/admin` request (no I/O) and redirects to login. | `middleware.ts` |
| Inner gate | `app/(admin)/admin/(control)/layout.tsx` calls `requireOperator()` before rendering anything protected. | `lib/admin/auth.ts` |
| Revocation | `active = false`, or `sessions_invalidated_before = now()` on the operator row. Takes effect on the next request. | SQL |
| Audit | Every sign-in, refused sign-in, sign-out and manual command is a row in `bolagio_admin_audit_log`. | `lib/admin/auth.ts` → `audit()` |

Fail-closed: no `ADMIN_SESSION_SECRET` (or one shorter than 32 characters),
no `SUPABASE_ANON_KEY`, no Supabase at all, or no allowlist row → nobody
signs in. There is no configuration that admits a request by default.

CSRF: writes are Next.js server actions (origin-checked) behind a
`SameSite=Lax` cookie. Sign-in is rate-limited per isolate (8/min) on top of
Supabase Auth's own limits.

### Environment

Set as Cloudflare Worker secrets (and in `.env.local` for development):

```
ADMIN_SESSION_SECRET=   # openssl rand -hex 32 — at least 32 characters
SUPABASE_ANON_KEY=      # the project's anon/publishable key, server-side only
SUPABASE_URL=           # already required by the booking core
SUPABASE_SERVICE_ROLE_KEY=
```

`SUPABASE_ANON_KEY` is deliberately **not** `NEXT_PUBLIC_`: the operations
interface has no browser-side Supabase client.

### First operator

1. Apply `supabase/migrations/20260919120000_admin_operators.sql` (after the
   three booking-core migrations).
2. Supabase Dashboard → Authentication → Users → *Add user* with the
   person's email and a password. Password reset and MFA are managed there.
3. `insert into bolagio_operators (email, display_name, role) values ('name@example.com', 'Name', 'operator');`
4. They sign in at `/admin/login`. The first successful sign-in binds
   `auth_user_id`; a later sign-in by a *different* Supabase user with the
   same email is refused.

---

## 3. Roles

| Capability | viewer | operator | admin |
|---|---|---|---|
| Read every screen | ✓ | ✓ | ✓ |
| Reconcile one booking | | ✓ | ✓ |
| Run one reconciliation pass | | ✓ | ✓ |
| Cancel a booking without payment evidence | | ✓ | ✓ |
| Authorise cancellation of a booking with payment evidence (also needs `OPERATOR_PAID_CANCELLATION_ENABLED=true`) | | | ✓ |
| Change a turnover's status or assignee | | ✓ | ✓ |
| Requeue a failed delivery or dead-lettered event | | ✓ | ✓ |
| Manage operators (reserved; no UI yet) | | | ✓ |
| Read enquiries (`enquiries.view`; also allowed for the preview viewer) | ✓ | ✓ | ✓ |
| Set enquiry status, owner, follow-up; add notes (`enquiries.edit`) | | ✓ | ✓ |
| Acknowledge / resolve incidents (`ops.resolve`) | | ✓ | ✓ |
| Run a safe scheduled job now (`automation.run`; `booking.reconcile` also needs `run_reconciliation_pass`) | | ✓ | ✓ |
| Read finance (`finance.view`) | ✓ | ✓ | ✓ |
| Post expenses, upload documents, record minibar, stage/commit imports (`finance.edit`) | | ✓ | ✓ |
| Reclassify, reverse, confirm matches, hand a period to review (`finance.review`) | | ✓ | ✓ |
| Export ledgers and reports (`finance.export`) | | ✓ | ✓ |
| Accountant path: lock periods and lines, record tax stages, notices, adjustments (`finance.tax_review`) | | | ✓ |
| Finance policy, rates, counterparties, accounts (`finance.configure`) | | | ✓ |

Defined in `lib/admin/permissions.ts`; checked server-side in every action.

---

## 4. The one write

**Reconcile now** (booking page) and **Run one reconciliation pass** (System
page) both call the existing engine in `lib/booking/reconciliation.ts`:

- *Reconcile now* queues, through `queueReconciliation`, exactly the job the
  scheduled sweep would queue for the booking's state
  (`reconciliationReasonFor`), then runs one bounded `runReconciliation`.
- *Run one pass* is `runReconciliation(logger, 25)` — identical to what the
  scheduler triggers via `POST /api/booking/reconcile`.

Both are audited, both revalidate the affected screens, and both inherit the
engine's guarantees: read the provider before writing, never retry an
unknown outcome blind, never release or refund a booking with payment
evidence. In development-fixture mode they refuse and say so.

### 4a. The completion-phase writes

Added in the platform-completion phase, each following the same seven steps:

| Action | Command it calls | What it can never do |
|---|---|---|
| **Cancel booking** (booking page) | `cancelBooking` → `bolagio_request_cancellation`, the release saga, `bolagio_complete_cancellation` | Move a booking with payment evidence without `cancellation_authorized_by` (the trigger refuses). Send money: the refund decision is recorded; execution is a separate command gated by `PAYMENT_REFUND_EXECUTION_ENABLED`, which no screen triggers. |
| **Start / Mark done / Reopen / Assign** (Cleaning) | `bolagio_set_turnover_status`, `bolagio_assign_turnover` | Void a turnover (only the sync does, when its departure disappears). Create one. |
| **Requeue delivery** (Automations) | `bolagio_requeue_message_delivery` | Requeue a sent message. Send anything itself. |
| **Requeue event** (Automations) | `bolagio_requeue_outbox_event` | Move anything but an `exhausted` event. |

A cancellation needs the reference typed back. A booking with payment
evidence additionally needs the `admin` role, the deployment switch, and an
explicit refund decision (none / full / partial, in cents, never above the
captured amount). The action re-derives the case server-side from the
booking row; the client's classification is only used to choose the form.

There is still no action for: setting a status directly, releasing a hold
outside the saga, executing a refund, editing a mapping or bookability,
moving dates, or deleting a guest.

---

## 5. Data access

```
page.tsx (server) ─▶ lib/admin/queries.ts ─▶ lib/admin/source.ts ─▶ Supabase (service role)
                          │                                    └▶ dev/fixtures.ts  (next dev + flag only)
                          └─▶ DTOs (lib/admin/dto.ts) ─▶ components
```

- `rows.ts` — the read-only `RowSource` interface and snake_case row shapes.
- `source-supabase.ts` — explicit column lists. `idempotency_key`,
  `provider_snapshot` and raw webhook `payload` are never selected.
- `queries.ts` — composes rows into DTOs; answers `QueryResult` so a page
  can render what loaded and name what did not. A database error is never
  shown as "0 bookings".
- `dto.ts` — the only shapes a screen sees. Lists carry `guestLabel`
  (surname + initial); only the booking detail carries contact details.
- `presentation.ts` — label/tone/glyph/summary per domain state. Describes
  `lib/booking/states.ts`; never redefines it. Unknown values → neutral
  "Unknown", never healthy.
- `attention.ts` — deterministic "needs a person" derivation, ordered like
  `bolagio_ops_attention`. Severity is not permission: no item says "retry".

### Development fixtures

`ADMIN_DEV_FIXTURES=true` under `next dev` (and only there — `NODE_ENV` is
inlined at build, so the branch is dead in a production build) serves
synthetic rows from `lib/admin/dev/fixtures.ts`. Sign-in then accepts
`ADMIN_DEV_FIXTURE_EMAIL` / `ADMIN_DEV_FIXTURE_PASSWORD` (both required;
no default). Every screen labels itself "Development fixtures".

---

## 6. Preview demo mode

For reviewing the interface on a Cloudflare preview without applying the
booking migrations or pointing anything at production Supabase.

### The guard

A Cloudflare preview **is a production build** — `NODE_ENV` is `production`
there — so `NODE_ENV` proves nothing and is not consulted. What is required
instead is that the deployment says what it is, and that the demo is
switched on deliberately:

| Variable | Required value | Why |
|---|---|---|
| `APP_ENV` | exactly `preview` | The deployment declares itself. Unset, empty, mis-cased or any other word reads as **production**. |
| `ADMIN_PREVIEW_DEMO` | exactly `true` | The deliberate switch. |
| `ADMIN_PREVIEW_EMAIL` | any address | No default. |
| `ADMIN_PREVIEW_PASSWORD` | ≥ 16 characters | No default. Also the session key material. |

**All four, or the demo does not exist** — no branch runs, no cookie
verifies, no credential is accepted. `ADMIN_PREVIEW_DEMO=true` left on a
worker whose `APP_ENV` is `production` (or unset) does nothing at all, and
the demo password cannot even be probed there: `previewCredentialsMatch`
returns `false` before looking at its arguments.

The single gate is `isPreviewDemoEnabled()` in `lib/admin/preview.ts`; every
preview code path in the application asks that one function.

### What the demo is, and is not

- Serves the same synthetic rows as the development fixtures
  (`lib/admin/dev/fixtures.ts`). It never constructs a Supabase client, so
  it needs **no `SUPABASE_SERVICE_ROLE_KEY`**, **no `SUPABASE_URL`**, **no
  `ADMIN_SESSION_SECRET`** and **no `bolagio_*` tables**.
- Never reads or writes production booking data, never calls Beds24, never
  calls PayPal, never calls the reconciliation engine.
- The session is a **separate cookie** (`bolagio_control_preview`), signed
  with a key **derived from the demo credentials** (SHA-256 over a
  domain-separated string) and carrying an explicit `aud: preview-demo`
  claim. An operator verifier refuses any token with an audience and a
  preview verifier refuses any token without one, so neither session can
  ever be accepted as the other even if the keys coincided.
- The viewer is hard-coded to the `viewer` role, and **every** capability
  except `view` is refused a second time by `previewAllows()` — so widening
  `viewer` later still cannot open a write path in the demo.
- `Reconcile now` and `Run one reconciliation pass` are not rendered, and
  are refused server-side with `reason: 'preview'` if called anyway.
- `Preview data` is shown persistently — sidebar footer on desktop, top bar
  on a phone, the login screen, the overview chips and the System page.
- `/admin` keeps `noindex, nofollow, noarchive` and `no-store` exactly as
  on any other deployment.

### Precedence

`preview` outranks `supabase` in `adminMode()` deliberately: a deployment
that has declared itself a preview and switched the demo on serves fixtures
to **every** request, so there is no path on it that reaches production
booking data — not through a demo session and not through an operator one.
The consequence is worth knowing: setting these variables on a worker that
does have production Supabase configured turns that worker into a demo. The
failure direction is safe (no data exposed), but it is a real switch.

Production operator authentication is untouched — same code, same cookie,
same Supabase path — and is simply not reachable on a preview-demo
deployment: `authenticate()` returns `unconfigured` there rather than
sending demo credentials to Supabase.

---

## 6a. Security review findings (2026-09-20)

Reviewed against the code: session signing, expiry and audience separation;
allowlist re-read per request; `sessions_invalidated_before`; CSRF (server
actions, Lax cookie); open redirect on `next` (prefix-checked); enumeration
(one message for every refusal); rate limit (per isolate, documented; WAF rule
required); PII (lists carry surname + initial only; detail carries contact
data; nothing in URLs beyond the reference); query abuse (search reduced to a
safe character set; page size capped at 200); error leakage (Postgres codes
mapped to sentences). Fixed: a redirect loop on a preview deployment that
carried an operator cookie; missing CSP / frame / nosniff / permissions
headers. Remaining: the in-isolate login rate limit is not global (Cloudflare
WAF rule on `/admin/login`); no MFA beyond what Supabase Auth offers; the CSP
permits inline scripts.

## 7. What is measured, and what is not

The System page reports only what can be measured from BoLaGio's own data:

| Section | Measured | Not measured (says so) |
|---|---|---|
| Database | Supabase answers a read | — |
| Booking core | Operations views readable (migrations applied) | — |
| Channel manager | Mapping present, cache age per unit, config posture | Live reachability (no call from the admin) |
| Payments | Config posture (mode, credentials, webhook id) | Settlement — proven by verified inbox events, not by config |
| Payment inbox / outbox / reconciliation | Queue counts and ages | — |
| Schedulers | Last run per job from the heartbeat, age, overdue | A job that never ran (reported as not instrumented) |
| Beds24 reservations | Last import run, last webhook received, upcoming reservations unseen for 24 h, unrepaired webhook refreshes (also on the overview) | Beds24 itself — the comparison is with what the syncs last saw |
| Configuration | Environment declaration and contradiction findings | — |
| Alerts | The CRITICAL / HIGH / MEDIUM list, same as `/api/internal/health` | Provider reachability |

Reserved event names (`guest.prearrival_ready`, `guest.checkin_ready`,
`cleaning.required`, `review.requested`) are not emitted and are not shown
as if they were. Access codes, invoices and date changes are not built;
channel stays get a turnover (Pending / Done) but no automation event — see docs/beds24-reservations.md §13.

---

## 8. Relationship to the public site

Routes were moved into `app/(site)/` (URLs unchanged) so the public layout
— providers, navigation, footer, modals, JSON-LD — wraps the site only. The
root `app/layout.tsx` carries the document, fonts and default metadata; the
admin has its own layout, stylesheet (`app/(admin)/admin/control.css`,
every rule scoped under `.bc`) and metadata. No public component imports
anything from `lib/admin/` or `components/admin/`.


## Navigation (19 Oct 2026)

Seven destinations (Enquiries added Dec 2026) — **Today** (`/admin`), **Calendar**, **Reservations**, **Enquiries**, **Cleaning**, **Money**
(`/admin/finance`), **Apartments** (`/admin/properties`, with a **Performance** tab) — plus the
**Needs you** signal (`/admin/operations`, with its count) and **Search** (⌘K / Ctrl K) above them.
**Behind the scenes** (folded): Direct bookings, Payments, Automations, System. Money groups its 18
sections into six: Overview (Overview, To do), Income (Revenue, Booking.com payouts, Invoices, Minibar),
Costs (Expenses, Receipts & documents), Tax (VAT return, Company taxes, For the accountant), Reports
(Profit & loss, Cash flow, By apartment, All entries), Setup (Uploads, Bank matching, Settings). Routes
are unchanged; every existing link works. Channel reservations live only in Reservations; the System
health list lives only on System.

## Calendar (19 Oct 2026)

`/admin/calendar` opens on the window's month title with Today / ← → and the window range, the views
(2 weeks · Month · 2 months) and the apartment filter, then the window in five numbers (occupancy, nights
booked and free, arrivals, departures, in house tonight). Every bar — and every line of the phone agenda —
is a button that opens the **stay sheet** (`components/admin/calendar/stay-sheet.tsx`): moment (in house,
arrives in n days…), check-in → nights → check-out, then Stay (apartment, party, bedrooms, the stays before
and after with same-day changeovers), Guest (name, country, email/phone when the channel passed them),
Money (finance roles only: guest paid, VAT, commission, what stays — the stay-tax engine) and Booking
(channel, numbers with copy, booked, last update). Full data comes from the server action
`lib/admin/stay-sheet.ts` (operator session required; read-only). ← / → walk the stays, Esc closes, and
`?stay=` makes an open stay a link. The legend lists only the kinds on screen.

---

## Operations screens and their data (Dec 2026)

Read functions live in `lib/admin/ops-data.ts` (server-only), pure mapping in `lib/admin/{load-state,
enquiries,communications,inbound,atelier-orders,automation-center,needs-person}.ts` (unit tests:
`tests/admin-ops-model.test.ts`), demo rows in `lib/admin/dev/ops-fixtures.ts`, server actions in
`lib/admin/ops-actions.ts`. Every screen reads through an explicit load state:

| Mode | What the screens show |
|---|---|
| `fixture` / `preview` (and `ATELIER_PREVIEW` for Atelier screens) | Synthetic rows, `example.invalid` addresses, fictional names, labelled "Preview · demo data / Vorschau · Beispieldaten". Every action is refused: "Preview — read-only. Nothing was changed." |
| `supabase` | Server-side service-role reads. A missing table, column or function (`PGRST205`, `PGRST202`, `PGRST204`, `42P01`, `42703`, `42883`) shows **awaiting infrastructure** with what is missing — never an error page, never an empty list that reads as healthy. |
| `unconfigured` | **Unknown**. |

The overview's **Needs a person now** (open incidents P0/P1 first, enquiries past follow-up, Atelier orders
in review, partly refunded orders with a remainder, outbox dead letters) is all-clear only when every count
was measured and is zero (O-01); the "Needs you" nav count shows "Not fully measured" instead of a number
when a source could not be read.

Known gaps: live payment fees read "not verified" until Stripe's balance transaction was stored
(`atelier.payment_fees`, after the webhook or by the cron retry); Atelier private enquiries stay in the Atelier tab, not in
the enquiries inbox; the follow-up update is last-write-wins; `SCHEDULER_TRIGGER_ENABLED` in
`lib/admin/automation-center.ts` is pinned to `wrangler.jsonc` by a test and must change with it.

## Automation acknowledgement and recovery (WP-G, Dec 2026)

**Automation Center → Mail, fees and pages.** Three cards, each with its own load state (demo data in
`fixture` / `preview`, unknown when unconfigured, awaiting infrastructure when the #17 objects are
missing — never green when unknown):

| Card | Shows | Source |
|---|---|---|
| Enquiry mail (application sender) | who mails the team (`BOLAGIO_ENQUIRY_NOTIFY_VIA`), whether the core sender can send (reason by variable name), queued / retrying / dead, accepted in 24 h | `bolagio_message_deliveries` (`enquiry_ack`, `enquiry_notify`), `lib/email/enquiry-sender.ts` |
| Stripe fees (Residences) | verified (stored), pending, gave up, last stored | `bolagio_payment_fees`, `bolagio_payment_fee_requests` (`lib/reconciliation/fee-store.ts`) |
| Incident pages (n8n W3) | last page delivered; open P0/P1 and how many had a page delivered | `bolagio_incidents.last_paged_at` (`POST /api/internal/ops/ack`) |

The Health page's **Email** card now reads the core sender: not configured → unknown; nothing sent in
24 h → unknown; otherwise the failure rate.

**Run now** (`lib/admin/run-now.ts`, `lib/admin/automation-actions.ts`): `mail.outbox`, `recon.recent`,
`ops.incidents`, `beds24.inventory`, `booking.holds`, `booking.reconcile` (also needs `run_reconciliation_pass`) and
`payments.fees`. Each is exactly the scheduler's job (`runScheduledJob`, inside `beat()`, so the
heartbeat records the run; a job whose prerequisites are missing is skipped and writes no heartbeat).
Refused in the preview demo and on demonstration data ("Preview — read-only"); at most once a minute per
job (per isolate and, across isolates, by the heartbeat's `last_started_at`); audited as
`automation.run_now`, plus an ops event `cron.job.run_now`. Starting a job by hand never makes the
scheduler "enabled": while the cron trigger is off, no job is reported late and no stale-heartbeat
incident is raised (`heartbeatConditions` in `lib/ops/incidents.ts` only runs with the trigger on).

**Dead letters.** One delivery: *Requeue delivery* (existing). Every dead enquiry delivery of one kind
(at most 50 per click): *Requeue dead acknowledgements / team notifications* — the same
`bolagio_requeue_message_delivery` per row (now also resetting `delivery_state` to `queued`), one audit
entry `delivery.requeue_bulk` with the counts. Guest booking messages are requeued one by one. Atelier
email-outbox dead letters are counted but **cannot be requeued from Control yet** (open item).

**Incident pages.** n8n W3 reports a page delivered through `POST /api/internal/ops/ack` (HMAC v2;
`docs/n8n-booking-contract.md` §4b). It records delivery only; acknowledging and resolving stay here.
The watchdog heartbeat `n8n.watchdog` is recorded by the signed health poll (`/api/internal/health`).

**MFA enrolment QR.** The enrolment step shows the `otpauth://` link as an inline SVG QR code, computed
on the server from the existing `qrcode` dependency (`lib/qr/svg.ts`; no new library, no image request,
no `innerHTML`), next to the typed key and the device link. Nothing about verification changed.

### Cloudflare rate-limiting rule for `/admin/login` (owner, dashboard only)

The in-isolate sign-in limit (8/min) is not global. Add one rate-limiting rule on the zone that serves
Control (Security → WAF → Rate limiting rules → *Create rule*), available on the Free plan (one rule,
10-second period):

| Field | Value |
|---|---|
| Rule name | `control-login` |
| If incoming requests match | `(http.request.uri.path eq "/admin/login" and http.request.method eq "POST")` |
| Characteristics | IP (the Free plan's only option) |
| Requests / period | 5 requests per 10 seconds |
| Action | Block, duration 10 seconds (Free plan maximum) |

Server actions post to the page's own path, so the rule covers the password step and the MFA step.
On a paid plan, prefer a longer period (e.g. 20 requests per 10 minutes, block 10 minutes) and add
the same rule for `/admin/login` on the `bolagio-preview` / staging hostname. This is a dashboard
change, not code; nothing in the repository enables it.
