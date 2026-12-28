# Supabase migration runbook

**Nothing in this document has been run against production.** It is the exact
procedure, the SQL to run before and after, and what each answer means.

## 1. The migrations, in order

| # | File | Transaction note |
|---|---|---|
| 1 | `20260916120000_booking_foundation.sql` | creates `btree_gist`, the enums, the tables, RLS |
| 2 | `20260917100000_booking_core_states.sql` | **adds enum values only. Must COMMIT before #3** (a value added with `alter type … add value` cannot be used in the same transaction) |
| 3 | `20260917110000_booking_core_hardening.sql` | functions, trigger, outbox, inbox, operations, jobs, views, grants |
| 4 | `20260919120000_admin_operators.sql` | operators, audit log |
| 5 | `20260920120000_booking_production_hardening.sql` | payment edges, retry guard (replaces one function signature), heartbeat, unit clock, turnovers, guest events, views |
| 6 | `20260921120000_platform_completion.sql` | same-state transitions carry their patch; cancellation/refund state with invariants; message-delivery ledger; turnover status/events; unit timing columns, check-out and invoice events, injectable clock (**replaces `bolagio_sync_turnovers` and `bolagio_emit_guest_events` with a trailing `timestamptz` parameter**); integration health; gapless invoice sequences. Rollback: `supabase/ops/rollback_20260921.sql` |
| 7 | `20260922120000_finance_foundation.sql` | the finance subledger (`docs/finance/`). Rollback: `rollback_20260922.sql` |
| 8 | `20260923120000_reservation_import.sql` | `bolagio_reservations`. Rollback: `rollback_20260923.sql` |
| 9 | `20260924120000_guest_privileges.sql` | returning-guest identities and privileges |
| 10 | `20260925120000_legal_compliance.sql` | terms evidence on intents, double opt-in columns. Rollback: `rollback_20260925.sql` |
| 11 | `20260926120000_booking_com_finance_statement.sql` | Booking.com settlements and payouts. Rollback: `rollback_20260926.sql` |
| 12 | `20260927120000_finance_ingestion_pipeline.sql` | finance ingestion queue, two enqueue triggers, pipeline status view; queues the backfill as its last statement. Additive; writes no booking row. Rollback: `rollback_20260927.sql` (**first**, before any older rollback) — `docs/finance/live-data-pipeline.md` |

| 13 | `20261012120000_booking_bedroom_package.sql` | bedroom package and Beds24 offer id on intents and reservations. Rollback: `rollback_20261012.sql` |
| 14 | `20261014120000_channel_turnovers.sql` | turnovers derived from imported channel reservations. Rollback: `rollback_20261014.sql` |
| 15 | `20261214120000_commercial_policies.sql` | versioned direct / member advantage (`docs/booking-platform/adr-002-commercial-pricing.md`): one new table, a lifecycle guard trigger, an activation function. Touches no existing table. Rollback: `rollback_20261214.sql` |
| 16 | `20261215120000_payment_provider_neutrality.sql` | Stripe next to PayPal (`docs/booking-platform/adr-001-payments.md`): `stripe` added to `bolagio_external_provider`; `bolagio_payment_attempts` (at most ONE open attempt per booking, by partial unique index) with open/bind/close functions and a guard trigger; a trigger closing the attempt a capture lands on; finance accepts source/kind `stripe`; the refund-evidence view and its trigger learn Stripe refund and dispute events. Backfill INSERTS one attempt per existing order; no existing row is changed. Rollback: `rollback_20261215.sql` — refuses once any Stripe record exists, removes the attempt functions and capture trigger, and KEEPS `bolagio_payment_attempts` with every row, its guard, RLS and grants (PayPal attempt history is records). Re-applying #16 reconciles retained rows by closing, never re-opening or deleting. Not a substitute for a backup: see `docs/booking-platform/migration-16-readiness.md` |
| 17 | `20261217120000_operations_platform.sql` | enquiry ledger, incidents, heartbeats, mail events, provider fees. Rollback: `rollback_20261217.sql` (keeps its tables) |
| 18 | `20261228120000_guest_mail_and_payment_recovery.sql` | guest-mail lifecycle events, dashboard refunds, disputes, hold-sweep heartbeat, delivery requeue. The application of the same commit **requires** it: migrate first, deploy second. Rollback: `rollback_20261228.sql`, always before #17's |

On the shared project (2026-09-26, checked read-only) #1–#11 are applied; #12 is not.
Checked read-only again on 2026-12-14: #12, #13 and #14 are applied. **#15 was applied on 2026-12-14**
(owner-approved; preflight → the file from commit `43b5026` in one transaction → verify; before/after
inventory identical outside the new objects): `docs/booking-platform/change-2026-12-14-migration-15.md`.
#1–#15 are now applied on the shared project.
**#16, #17 and #18 are not applied anywhere yet** (#17: per the repository record; confirm with the preflight). They must be applied (same procedure, owner approval) BEFORE a build
containing the provider-neutral payment code is deployed to staging: that code opens a payment attempt
for every order and refuses to capture an order without an open attempt.

A dedicated BoLaGio project starts from the whole chain instead: `docs/release/dedicated-project.md`.

The BoLaGio migrations are **not** recorded in `supabase_migrations.schema_migrations` on the shared
project (that history belongs to Cogniiq's own migrations). Apply them as plain SQL — `psql -1 -f`, or the
SQL editor / an `execute_sql` call carrying the file verbatim — never with `supabase db push` or the
`apply_migration` tool, which would add one BoLaGio row to Cogniiq's history.

Not BoLaGio, do not run for the website: `20260612*` (archived admin app) and
`20260815120000_lockdown_revoke_anon_access.sql` (one-shot, precondition-guarded,
belongs to the shared-project clean-up — see §6).

The Supabase CLI runs each file in its own transaction, which satisfies the
note on #2. With `psql`, run each file separately, **not** with `-1` across
files.

Then the seed, by hand, once: `supabase/seed/bolagio_booking_units.sql`
(idempotent; leaves `is_bookable = false`).

## 2. Preflight (read-only)

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/ops/preflight.sql
```

| Section | Expected on a fresh production project | Stop if |
|---|---|---|
| 1 | Postgres 15/17, `btree_gist` absent or installed, `pg_cron` available | Postgres < 14 |
| 2 | `anon`, `authenticated`, `service_role` present | any missing (not a Supabase project) |
| 3 | every migration "not applied" | a later one applied without an earlier one |
| 5 | zero rows everywhere; zero `outcome_unknown`; zero in-flight | in-flight > 0 (wait a minute) or `outcome_unknown` > 0 (reconcile first) |
| 6 | old 5-arg function present only if #3 is applied | — |
| 7/8 | RLS true, 0 policies, 0 browser grants on every `bolagio_*` table | any browser grant |
| 9 | lists the unrelated tables in the shared project | **record it** — this is the blast-radius evidence for §6 |

## 3. Apply

Take a Supabase backup (Dashboard → Database → Backups, or `pg_dump`) first.

```bash
for f in supabase/migrations/20260916120000_booking_foundation.sql \
         supabase/migrations/20260917100000_booking_core_states.sql \
         supabase/migrations/20260917110000_booking_core_hardening.sql \
         supabase/migrations/20260919120000_admin_operators.sql \
         supabase/migrations/20260920120000_booking_production_hardening.sql \
         supabase/migrations/20260921120000_platform_completion.sql; do
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$f" || { echo "STOP at $f"; break; }
done
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/seed/bolagio_booking_units.sql
```

In the shared project (§6) run the same six files with `-1` each, between the
shared-project preflight and verify — the sequence is in §6.

Lock implications: #5 drops and recreates one function and one partial index;
#6 drops and recreates two functions (`bolagio_sync_turnovers`,
`bolagio_emit_guest_events`) and adds columns to `bolagio_booking_intents` and
`bolagio_units`. All sub-second on an empty or small table. Apply with direct
booking off (it is) so no request is mid-`trackedCall`.

**Failure half way:** each statement in these files is idempotent
(`if not exists`, `create or replace`, `do $$ … exception when duplicate_object`).
Re-run the same file; it continues. The one exception is #5's function drop +
create: if the process dies between them the 5-arg function is gone and the
6-arg one missing — re-running #5 fixes it, and the application fails closed
in the meantime (every external mutation refused, nothing half-done). #6 has
the same shape for its two functions; run each file with `-1` and the case
cannot arise.

## 4. Verify

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/ops/verify.sql
```

Every line must read `ok — …`; the script raises on the first failure and
ends with `verification passed`. It also prints the queue view, the
scheduler status (empty until the schedule runs) and the attention count.

Then, after the worker is deployed: the System page → Configuration shows no
contradictions; after the schedule is created (`docs/schedulers.md`) the
Schedulers section shows three jobs.

## 5. Rollback / recovery

* #6 only: `psql "$DATABASE_URL" -1 -v ON_ERROR_STOP=1 -f supabase/ops/rollback_20260921.sql`.
  One transaction. It **refuses** (nothing changed) while a refund is not
  settled, a cancellation is in progress, a message delivery is open or a
  turnover is in progress — let them finish or resolve them by hand. It
  restores the 2026-09-20 signatures of the two functions #6 replaced.
* #5 (after #6 is rolled back): `psql "$DATABASE_URL" -1 -v ON_ERROR_STOP=1 -f supabase/ops/rollback_20260920.sql`.
  Roll the **application** back first or at the same time; see
  `docs/cloudflare-deployment.md` §4. On staging, `ops/staging/rollback.sh`
  runs both in this order.
* Anything earlier: restore the backup. The earlier migrations were never
  designed to be reversed individually and the tables would carry data. In
  the shared project a restore also rolls back Cogniiq's data — both owners
  must agree first (`docs/supabase-shared-project.md` §1).
* Proven on a throwaway cluster by `scripts/db-ops-check.sh`
  (preflight → apply all six → verify → rollback #6 → re-apply → verify →
  rollback #6 and #5 → re-apply twice → verify).

## 6. The project: one, shared with Cogniiq

**Decision (2026-09-21): BoLaGio stays in the ONE existing Supabase project,
shared with the Cogniiq tables.** This replaces the earlier recommendation of
a dedicated project. The reasoning, the trade-offs (blast radius: one
service-role key reaches all data), the inventory's risk report, the optional
`bolagio_app` role and the service-role possession rules are in
**`docs/supabase-shared-project.md`**. What follows is the command sequence.

### 6a. ALL IN ONE today: apply #12 (20260927) — the only step left

State on 2026-09-27 (read-only catalog check): #1–#11 applied (exactly the 56
tables, 11 views, 10 enums and 63 functions they create — no drift), #12 not
applied, the Cogniiq hardening in place. Run from the repository root with
`psql` (not the Dashboard SQL editor: the scripts use psql meta-commands),
`DATABASE_URL` = the project's **direct** Postgres connection string
(Dashboard → Project Settings → Database → Connection string → URI, role
`postgres`). Take a backup first (Dashboard → Database → Backups).

```bash
# 1. shared-project preflight (read-only; exit ≠ 0 = stop and read the message)
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/ops/shared_project_preflight.sql

# 2. the Sep-27 migration, in ONE transaction (it also queues the finance backfill)
psql "$DATABASE_URL" -1 -v ON_ERROR_STOP=1 -f supabase/migrations/20260927120000_finance_ingestion_pipeline.sql

# 3. shared-project verify (raises on the first failure; requires #1–#12)
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/ops/shared_project_verify.sql
```

Expected: step 1 lists #1–#11 `applied` and #12 `NOT applied`, then
`ok — #1–#11 applied, #12 not applied`, `ok — no collision: 67 relation(s),
10 enum(s), 63 function(s)`, and ends `shared-project preflight passed`.
Step 2 prints one row (`bolagio_finance_enqueue_missing` = the number of
historical bookings queued; `0` today). Step 3 ends
`shared-project verification passed`. Optional blast-radius evidence: run
`supabase/ops/shared_project_inventory.sql` into a file before step 2 and
after step 3 and diff — every changed object line names a `bolagio_` object.

Rollback of #12 (drops only its own queue, triggers, views and functions;
posted finance rows stay): `psql "$DATABASE_URL" -1 -v ON_ERROR_STOP=1 -f
supabase/ops/rollback_20260927.sql`, after which the preflight passes again
and reports #12 not applied.

Proven on a throwaway cluster shaped like this project (Cogniiq fixture +
hardening + Supabase default privileges + #1–#11) by
`scripts/shared-project-migration-check.sh`: preflight passes on #1–#11 and
refuses a foreign `bolagio_` object, a squatted #12 name, a missing #12
prerequisite and a gapped chain; #12 applies; verify passes; every
non-`bolagio_` relation, column, policy, grant, function, trigger, type,
default privilege, role and row count is unchanged; rollback and double
re-apply keep all of that true.

### 6b. A fresh shared project: the whole chain

The full sequence, for a shared project with no BoLaGio objects yet (what
`ops/staging/migrate.sh` ran for #1–#6; on production, by hand, in this
order). The shared-project preflight REQUIRES #1–#11 (it is written for the
next step, #12), so on a fresh project run the plain `preflight.sql` (§2)
before the chain, and the shared-project pair around #12:

```bash
# 1. inventory before (read-only; keep the file)
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v format=unaligned \
     -f supabase/ops/shared_project_inventory.sql > inventory-before.txt

# 2. plain preflight (read-only)
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/ops/preflight.sql

# 3. #1–#11, ONE transaction EACH (never -1 across files: #2 must commit before #3)
for f in supabase/migrations/20260916120000_booking_foundation.sql \
         supabase/migrations/20260917100000_booking_core_states.sql \
         supabase/migrations/20260917110000_booking_core_hardening.sql \
         supabase/migrations/20260919120000_admin_operators.sql \
         supabase/migrations/20260920120000_booking_production_hardening.sql \
         supabase/migrations/20260921120000_platform_completion.sql \
         supabase/migrations/20260922120000_finance_foundation.sql \
         supabase/migrations/20260923120000_reservation_import.sql \
         supabase/migrations/20260924120000_guest_privileges.sql \
         supabase/migrations/20260925120000_legal_compliance.sql \
         supabase/migrations/20260926120000_booking_com_finance_statement.sql; do
  psql "$DATABASE_URL" -1 -v ON_ERROR_STOP=1 -f "$f" || { echo "STOP at $f"; break; }
done

# 4. seed (idempotent; every unit stays is_bookable = false)
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/seed/bolagio_booking_units.sql

# 5. then §6a: shared-project preflight → #12 → shared-project verify

# 6. inventory after, and the diff — every changed line must name a bolagio_* object (or btree_gist)
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v format=unaligned \
     -f supabase/ops/shared_project_inventory.sql > inventory-after.txt
diff -u inventory-before.txt inventory-after.txt
```

`shared_project_preflight.sql` knows the whole chain (#1–#12): it requires
#1–#11, validates #12's prerequisites, checks that every `bolagio_*` object is
one the chain creates (exact names and function signatures), and prints the
blast-radius record. `shared_project_verify.sql` contains every assertion of
`verify.sql` (§4), explicit assertions for #7–#12, and the shared-project
invariants. In the shared project use the `shared_project_*` pair; the plain
pair remains for the local throwaway clusters (`scripts/db-ops-check.sh`).

The CRITICAL/HIGH rows the inventory prints for **unrelated** tables are
Cogniiq's; hand them to that table owner with
`supabase/ops/shared_project_hardening.sql`, and it is now a **prerequisite**: the
live inventory of 2026-09-20 found 16 CRITICAL and 9 HIGH exposures on non-BoLaGio
tables, and they are closed *before* the BoLaGio chain is applied. Follow
`docs/security/2026-09-20-shared-project-hardening.md` first, then return here.
`20260815120000_lockdown_revoke_anon_access.sql` remains the older one-shot
for the same clean-up and is likewise not part of the BoLaGio sequence.
