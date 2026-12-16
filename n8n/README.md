# BoLaGio n8n package

Six workflows (W1–W6) that turn the BoLaGio backend's durable **operational**
events into cleaning work items and staff alerts, watch the backend's health
from outside the Worker, and send a daily/weekly digest. They run on the
**shared** Cogniiq/BoLaGio n8n instance (n8n 1.x, `executionOrder: v1`) and
are logically isolated from everything else on it.

**Guest e-mail is not n8n's job any more.** The application sends guest mail
itself (architecture C, `docs/platform-audit/04-target-architecture.md`
§4.4.2); the former *Guest Message* workflow is retired to `n8n/retired/`
and must not be imported.

The backend contract they implement is `docs/n8n-booking-contract.md`. If a
workflow and that document disagree, the workflow is wrong.

```
n8n/
  build.mjs                   generator — `node n8n/build.mjs` writes workflows/*.json
  build-staging.mjs           staging copies — writes workflows-staging/*.json
  workflows/*.json            the importable n8n exports (generated, committed)
  workflows-staging/*.json    the same, renamed for a staging instance
  retired/                    Guest Message (v1-signed) — kept for reference, DO NOT IMPORT
  website-enquiry/            the separate website-enquiry webhook workflow
  README.md                   this file
  credentials-matrix.md       every variable and credential, where it is set
  test-mode.md                running the package without sending anything
  runbooks/                   activation, rollback, staging setups
tests/n8n-workflows.test.ts   structure, byte-identical build, and the Code nodes EXECUTED
                              against a stand-in runtime; requests verified by lib/n8n/signing.ts
```

---

## 1. What n8n does here — and what it cannot

n8n **transports** operational facts to people. It claims events, shapes a
work item or an alert, sends it through a transport, and reports back. It
does not decide whether a booking is confirmed, has no endpoint through
which it could change a booking, never sees a guest's contact details, and
never acknowledges an incident — acknowledgement happens in Control, by a
signed-in operator.

### Request signing — HMAC v2

Every request to the backend is signed with `BOLAGIO_N8N_INTERNAL_SECRET`:

```
canonical = "v2:" + <unix seconds> + ":" + <nonce> + ":" + <METHOD> + ":" + <path?query> + ":" + hex(sha256(<raw body>))
headers   x-bolagio-timestamp: <unix seconds>
          x-bolagio-nonce:     <16–64 chars of A–Z a–z 0–9 _ ->   (18 random bytes, base64url)
          x-bolagio-signature: v2=<hex HMAC-SHA256(secret, canonical)>
```

A GET hashes the empty string. The body string is built once in a Code node
and handed to n8n's HTTP helper unchanged, so the signature is over the
bytes that leave the node. The application accepts a request within
**120 seconds** of its timestamp (either direction) and **once**: the nonce
is remembered, so a captured request cannot be replayed, and method, path
and query are bound, so it cannot be re-aimed at another endpoint. A 401
therefore means: wrong secret, a clock more than 120 s off, a path/body
mismatch, or a replay. v1 (`v1:<ts>:<body>`) is refused unless the
application has a dated transition (`N8N_SIGNATURE_V1_UNTIL`, at most 30
days ahead). Worked example: `docs/n8n-booking-contract.md` §2.

The client block (marked `═══ BoLaGio internal API client`) is copied
verbatim into every Code node that talks to the backend;
`tests/n8n-workflows.test.ts` asserts the copies are identical and runs one
against the application's own verifier.

### The origin is pinned

The client refuses to sign for any origin but its package's pin:
production `https://bolagio-residences.de` (= `SITE_URL` in
`lib/content/brand.ts`), staging the staging Worker's `PUBLIC_ORIGIN` in
`wrangler.jsonc`. `BOLAGIO_SITE_URL` must equal the pin (a trailing slash
is tolerated); anything else stops the workflow **before** a request is
signed. A test pins both values, so moving a domain is a deliberate change
to `build.mjs`/`build-staging.mjs`, not an n8n variable edit.

---

## 2. The workflows

| | File | Name | id | Trigger | Role |
|---|---|---|---|---|---|
| W1 | `bolagio-w1-ops-event-pump.json` | BoLaGio · Ops Event Pump | `UDkIEYZ6Dt1drlSW` | every 60 s | claim (`audience:'ops'`) → route → sub-workflow → ack/fail |
| W2 | `bolagio-w2-cleaning-routing.json` | BoLaGio · Cleaning Routing | `Ofnr3ItMsitTJQ6b` | called by W1 | idempotent turnover work item, no guest name |
| W3 | `bolagio-w3-alert-router.json` | BoLaGio · Alert Router | `JyvaFI6cjDDgMqSm` | called by W1 / W4 | incidents and staff alerts; P0 repeats until acknowledged in Control |
| W4 | `bolagio-w4-watchdog.json` | BoLaGio · Watchdog | `gNkDvTtBzChXtVsE` | every 5 min | signed GET health; two consecutive failures = down |
| W5 | `bolagio-w5-digest.json` | BoLaGio · Digest | `riAbmM5mEeJCWoZ2` | 07:30 Europe/Berlin | daily digest; on Mondays the weekly one too |
| W6 | `bolagio-w6-error-handler.json` | BoLaGio · Error Handler | `A2cTUS2WXAeObiEM` | Error Trigger | failed execution → alert transport |

Ids are derived from the names by `build.mjs` (SHA-256, 16 characters) and
are what the Execute Workflow nodes and `errorWorkflow` point at. W2 and W6
kept their names and ids; W1, W3 and W4 replaced *Outbox Event Pump*,
*Operational Alert* and *Health Poll* under new names, so they are **new
workflows** on the instance — see §4 for the switch-over.

Every workflow is exported **inactive**. Every outbound delivery node (HTTP
Request, Send Email) retries three times, two seconds apart, before its
error becomes an item.

### Execution data

| Setting | W1, W2, W3, W5, W6 | W4 |
|---|---|---|
| `saveDataErrorExecution` | `all` | `all` |
| `saveDataSuccessExecution` | `all` | `none` (a poll every 5 min would flood the log) |
| `saveManualExecutions` | `false` | `false` |
| `errorWorkflow` | W6 (W6 itself: none) | W6 |

How **long** executions are kept is an instance setting, not a workflow
one: set `EXECUTIONS_DATA_PRUNE=true` and `EXECUTIONS_DATA_MAX_AGE=720`
(hours; 30 days for failures). n8n cannot keep successes shorter than
failures per workflow; with W4's successes not saved, the 30-day horizon
holds little besides W1–W3 runs, which carry references and codes only.

### W1 · Ops Event Pump

```
Every 60 seconds
  → Claim ops events                Code: signed POST /api/internal/outbox
                                    {action:'claim', worker:'n8n-bolagio', limit:20, audience:'ops'}
                                    one item per event; no events → nothing else runs
  → Loop over events (batch 1)      Split In Batches v3
      ├─ done → Batch complete      No-Op
      └─ loop → Classify event      Code (per item): version===1 and an ops type → route
              → Route by type       Switch on $json.route, 4 rules + fallback
                  cleaning               → Cleaning Routing           Execute Workflow → W2
                  alert                  → Alert Router               Execute Workflow → W3
                  silent                 → Handled silently           Code: {ok:true}
                  unsupported / fallback → Reject unsupported event   Code: {ok:false, error:'unsupported type/version'}
              → Settle event (ack or fail)   Code: ok → ack, else → fail with the (redacted) error
              → back to Loop over events
```

`audience:'ops'` makes the backend serve only the types in
`lib/n8n/audience.ts`; the classifier embeds the same lists and refuses
anything else, so a guest-message event cannot be handled here even if the
API ever served one. A test keeps the two lists identical.

| Event type (version 1) | Route |
|---|---|
| `cleaning.required`, `cleaning.rescheduled`, `turnover.*` (not cancelled) | W2 `upsert` |
| `cleaning.cancelled`, `turnover.cancelled` | W2 `cancel` |
| `incident.opened`, `incident.repeat` (any `incident.*`) | W3 |
| `booking.paid_unfinalized`, `booking.manual_review_required`, `booking.release_failed`, `booking.cancellation_requested`, `payment.refunded`, `payment.failed`, `invoice.required`, `enquiry.sla_due` | W3 |
| `booking.held`, `payment.order_created`, `payment.completed`, `booking.cancelled`, `booking.expired` | acknowledged silently |
| anything else (`booking.confirmed`, `guest.*`, `review.requested` included), or `version !== 1` | **failed** with `unsupported type/version` — retried with backoff, dead-lettered after 8 attempts, visible in the ops queue |

Until the application's audience-filtered claim exists
(`bolagio_claim_outbox_events_for`, WP-A), the API answers an `audience`
claim with 503 and W1 claims nothing: guest events are never pulled into
n8n by the fallback.

Every Execute Workflow node has *On Error → continue (regular output)*, so a
crashed sub-workflow becomes an item with `error` and the event is
**failed** (retry with backoff) rather than left to a lapsed lease. If
*Settle* itself cannot reach the backend, the execution errors, W6 alerts,
and the five-minute lease lapses — the event is claimed again next time.

### W2 · Cleaning Routing (sub-workflow)

```
When called by the pump → Build work item → Cleaning transport (disabled | webhook, fallback → disabled)
                                                disabled → Skip (transport disabled)  {ok:true}
                                                webhook  → POST to cleaning webhook   HTTP Request v4.2 → BOLAGIO_CLEANING_WEBHOOK_URL
                                                         → Return result              2xx → {ok:true}; error → {ok:false, error}
```

Work item, posted as JSON — built from named fields only, so a guest name,
e-mail or phone in the event payload never reaches the cleaning tool:

```json
{ "action": "upsert" | "cancel", "key": "bolagio:turnover:BLG-XXXXXX", "reference": "BLG-XXXXXX",
  "unitSlug": "…", "departure": "…", "nextArrival": "…", "sameDay": false, "windowStart": "…", "windowEnd": "…",
  "previousDeparture": "…" }
```

`required` and `rescheduled` both **upsert** the same `key`; `cancelled`
**cancels** it.

### W3 · Alert Router (sub-workflow)

```
When called → Shape alert → Alert transport (disabled | webhook | email, fallback → disabled)
                              disabled → Skip (not paged)          {ok:true}
                              webhook  → POST to alert webhook     → BOLAGIO_ALERT_WEBHOOK_URL
                              email    → Send alert e-mail         "BoLaGio SMTP", to BOLAGIO_ALERT_EMAIL_TO
                           → Return result
```

*Shape alert* accepts a pre-shaped `{ alert: {priority, code, title, detail} }`
from W4, an `incident.opened`/`incident.repeat` event, or a staff-alert
event. Priority decides the page:

| Priority | Level | Paged? |
|---|---|---|
| P0 | CRITICAL | yes — and again every 15 min while open and unacknowledged |
| P1 | HIGH | yes — repeated after 4 h while unacknowledged |
| P2, P3 (and `enquiry.sla_due`) | MEDIUM / LOW | no — acknowledged as `digest_only`; they appear in W5 |

**Repeats are the application's decision**: `lib/ops/incidents.ts` emits
one `incident.repeat` per 15-minute slot while an incident is open and not
acknowledged; W3 delivers each slot once (dedupe key
`incident:<id>:<slot>` in static data, remembered only after a successful
delivery). Acknowledging in Control stops the repeats. An incident message
carries a **deep link into Control**
(`<BOLAGIO_SITE_URL>/admin/system?tab=incidents&incident=<id>`, "Acknowledge
in Control") — never a link that acknowledges anything by being opened.

The webhook payload is
`{level, code, title, detail, reference, environment, source, text, content}`:
`text` is read by Slack and Teams, `content` by Discord. Bodies carry a
booking reference and a code — never guest data.

### W4 · Watchdog

```
Every 5 minutes → Poll health (two failures = down) → Alert Router (Execute Workflow, once per alert)
```

Signed `GET /api/internal/health` with a 10 s timeout. The signed poll is
also the "n8n reachable" heartbeat the application records. State lives in
`$getWorkflowStaticData('global')`; alerts are produced **only on change**:

| Condition | Alert |
|---|---|
| 2 consecutive failed polls (unreachable, 401, 503 = a health card unavailable, or no verdict) | `APP_UNHEALTHY` P0, once |
| a 200 verdict after `APP_UNHEALTHY` | `APP_HEALTHY_AGAIN` P2 (digest) |
| the `scheduler` card unavailable | `SCHEDULER_SILENT` P0, once per outage |
| the `backups` card unavailable | `BACKUP_STALE` P0, once per outage |
| a new `CRITICAL` code in the alert list | `HEALTH_ALERTS` P0 |
| a new `HIGH` code (no new CRITICAL) | `HEALTH_ALERTS` P1 |
| no `CRITICAL`/`HIGH` left after an alert | `HEALTH_ALL_CLEAR` P2 (digest) |

Static data persists for **production** (activated) executions only.

### W5 · Digest

```
07:30 Europe/Berlin daily → Fetch and format digest → Digest transport (disabled | email | webhook)
                                                       → Record delivered windows
```

Signed `GET /api/internal/digest?period=day` (30 s timeout, three tries);
on Mondays (Berlin) also `period=week`. The text is aggregates only:
bookings created/confirmed/cancelled, Atelier editions in the next 30 days
(sold/capacity, gross in EUR from integer cents), incidents opened/resolved/
open by priority, guest e-mail delivery counts, overall health, and the
sections the application could not measure — named as "not measured (not
zero)". A window (`day:2026-12-15`, `week:2026-W51`) is sent once; a failed
delivery throws, W6 reports it, and the next run retries.

### W6 · Error Handler

```
On workflow error → Shape error alert → Alert transport (disabled | webhook | email, fallback → disabled)
```

Referenced by `settings.errorWorkflow` of W1–W5 and of the website-enquiry
workflow. It has **no** `errorWorkflow` of its own, calls **no** other
workflow, returns nothing when the failing workflow is itself, and ignores
any workflow whose name does not start with `BoLaGio ·`. The alert detail is
workflow name, node, execution id and URL, and the error message with
e-mail addresses masked.

---

## 3. Isolation on the shared instance

| Concern | Rule in this package |
|---|---|
| Names | every workflow name starts with `BoLaGio · ` |
| Tags | every workflow carries exactly the tag `bolagio` |
| Environment | every variable read is `BOLAGIO_*` (`$env.BOLAGIO_…`); the test fails on anything else |
| Credentials | only `BoLaGio SMTP` is referenced; no Cogniiq credential can be selected without editing a node |
| Webhooks | none. No workflow exposes an HTTP endpoint; all traffic is outbound. (A future webhook would use the `/bolagio/` path prefix.) |
| Errors | `settings.errorWorkflow` points at `BoLaGio · Error Handler`, which ignores non-BoLaGio workflows |
| Data | the backend is reached only through signed internal routes (`outbox`, `health`, `digest`); nothing reads a database |

Two things the instance itself must provide:

* **`$env` in Code nodes and expressions.** n8n blocks `$env` when
  `N8N_BLOCK_ENV_ACCESS_IN_NODE=true`. This package needs it **`false`**
  (the n8n default). Trade-off, considered: a "BoLaGio Config" Set node
  would avoid that requirement, but it would put the HMAC secret into
  workflow JSON, execution data and every export — the exact thing the
  signed contract exists to avoid. `$env` keeps secrets in the process
  environment where n8n's own encryption key lives, at the cost of one
  instance-level setting that Cogniiq's workflows share. If Cogniiq needs
  `$env` blocked, the alternative is a second n8n instance, not a Set node.
* **`require('crypto')` in Code nodes.** Set `NODE_FUNCTION_ALLOW_BUILTIN`
  to include `crypto` (e.g. `NODE_FUNCTION_ALLOW_BUILTIN=crypto`). Without
  it *Claim ops events* fails with a module error on the first run.

---

## 4. Importing

The Execute Workflow nodes reference sub-workflows **by id**. Whether those
ids survive the import decides whether anything needs re-wiring.

### 4a. CLI import — ids preserved (recommended)

On the n8n host (or in the container), from a checkout of this repository:

```bash
n8n import:workflow --separate --input=n8n/workflows
```

`--separate` imports every file in the directory as one workflow and keeps
the `id` of each. The Execute Workflow references therefore resolve as
committed and the `errorWorkflow` setting resolves too. Re-running the
command **updates** the existing workflows in place (same ids), which is how
a new version of the package is rolled out. Workflows are imported
**inactive**.

The importer creates or matches the tag `bolagio` by name and resolves the
`BoLaGio SMTP` credential by **name and type** (the id in the JSON is a
placeholder). Create the credential before importing.

Optionally import for a specific user/project: `--userId=<id>` or
`--projectId=<id>` (n8n ≥ 1.4x), so the workflows land in the BoLaGio
project on an instance that uses projects.

### 4b. Switching over from the previous package

The previous package had *Outbox Event Pump*, *Guest Message*, *Operational
Alert* and *Health Poll*. Their ids differ from W1, W3 and W4, so importing
does **not** replace them:

1. Deactivate the old *Outbox Event Pump* and *Health Poll* **before**
   activating W1/W4 — two pumps on one worker name would both claim.
2. Import this package (4a), activate in the runbook order.
3. Delete the old *Outbox Event Pump*, *Guest Message*, *Operational Alert*
   and *Health Poll*. Guest Message signs v1, which the application refuses.

### 4c. UI import — ids regenerated

*Workflow → ⋯ → Import from file* works but n8n assigns a **new id** to the
imported workflow. After importing all six this way:

1. Open **W1 · Ops Event Pump**: re-select the target of *Cleaning Routing*
   and *Alert Router*.
2. Open **W4 · Watchdog**: re-select *Alert Router*.
3. In every workflow but W6, *Settings → Error workflow* → **BoLaGio · Error
   Handler** (and in the website-enquiry workflow).
4. Add the tag `bolagio` if the import did not.
5. In the Send Email nodes (W3, W5, W6) select the credential **BoLaGio SMTP**.

Because of steps 1–3, prefer the CLI. Never fix a broken reference by
editing the JSON by hand: regenerate with `build.mjs` and re-import.

### 4d. Verify on import

Things worth a glance in the UI after either route, because they depend on
the exact n8n version:

* the Switch nodes show four (W1) / two–three (transports) named outputs
  plus a *Fallback* output;
* the Execute Workflow nodes show the target workflow's name (the id
  resolved);
* the Code nodes open without a "$env is not available" banner;
* the Send Email nodes show the credential as selected.

---

## 5. Configuration

See `credentials-matrix.md` for every variable, where it is set and what it
must never contain. Summary:

| Variable | Purpose | Default |
|---|---|---|
| `BOLAGIO_SITE_URL` | backend base URL; must equal the package's pinned origin (§1) | required |
| `BOLAGIO_N8N_INTERNAL_SECRET` | HMAC secret, identical to `N8N_INTERNAL_SECRET` on the worker | required |
| `BOLAGIO_ENVIRONMENT` | `staging` / `production` label in alerts and the digest | `unknown` |
| `BOLAGIO_MAIL_FROM` | sender for alert and digest mail | required for `email` |
| `BOLAGIO_ALERT_TRANSPORT` | `disabled` / `webhook` / `email` | `disabled` |
| `BOLAGIO_ALERT_WEBHOOK_URL` | incoming-webhook URL | required for `webhook` |
| `BOLAGIO_ALERT_EMAIL_TO` | alert recipient | required for `email` |
| `BOLAGIO_CLEANING_TRANSPORT` | `disabled` / `webhook` | `disabled` |
| `BOLAGIO_CLEANING_WEBHOOK_URL` | where turnover work items go | required for `webhook` |
| `BOLAGIO_DIGEST_TRANSPORT` | `disabled` / `email` / `webhook` | `disabled` |
| `BOLAGIO_DIGEST_EMAIL_TO` | digest recipient | required for `email` |
| `BOLAGIO_DIGEST_WEBHOOK_URL` | digest incoming webhook | required for `webhook` |

`BOLAGIO_MESSAGING_TRANSPORT` belonged to the retired Guest Message
workflow and is no longer read. The staging package reads the same names
with `BOLAGIO_STAGING_` in place of `BOLAGIO_`.

Every transport defaults to `disabled`; a transport set to a value outside
its list makes the workflow fail loudly rather than skip silently.
Changing a variable requires an n8n restart — `$env` is read from the
process environment.

---

## 6. Test mode

`test-mode.md` describes running the whole package against staging with
every transport `disabled` or `test`, so nothing is ever sent, and what to
assert in the backend afterwards. `runbooks/` has the ordered activation
steps for staging and production, including rollback.

---

## 7. Regenerating

Edit `build.mjs`, then:

```bash
node n8n/build.mjs
npx vitest run tests/n8n-workflows.test.ts
```

The test regenerates into a temporary directory and compares byte for byte,
so a committed JSON that was edited by hand fails CI. Ids are derived from
names: renaming a workflow changes its id, which is a new workflow on the
instance — rename deliberately and re-import with the CLI.
