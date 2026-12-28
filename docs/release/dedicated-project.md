# A database of BoLaGio's own: plan, cutover, recovery

**Nothing here has been run against a real project.** The whole path is rehearsed on
throwaway databases by `./scripts/rehearse-core-cutover.sh` (synthetic rows, about 25
seconds, also in CI).

## 1. Recommendation

| Project | Organisation | Region | Holds |
|---|---|---|---|
| `bolagio-core` | BoLaGio GmbH, owned and paid by BoLaGio | `eu-central-1` (Frankfurt) | production |
| `bolagio-staging` | the same | the same | synthetic data and sandbox payments only |
| ALL IN ONE (today) | Cogniiq | `eu-central-1` | stays as it is; **no production, no #16–#18** |

Why not upgrade the shared project: one service-role key and one point-in-time restore
would cover live guests and Cogniiq's own business, and #16–#18 would need a full backup
and approval there (G6, `docs/booking-platform/migration-16-readiness.md`) for a system that
is about to be left. With two new projects G6 is needed only as a **read-only backup before
the copy**.

Costs and purchase order: `docs/release/owner-setup.md` §9.

## 2. Migration chain

From `supabase/migrations/`, by filename. "Shared" is the state recorded on 14 December
2026; confirm with the read-only preflight before relying on it.

| # | File | Needs | Shared |
|---|---|---|---|
| 1–12 | `20260916…` to `20260927…` | in order; #2 must commit before #3 | applied |
| 13–15 | `20261012…`, `20261014…`, `20261214…` | #1–#12 | applied |
| 16 | `20261215120000_payment_provider_neutrality` | #15 | no |
| 17 | `20261217120000_operations_platform` | #16 | no |
| 18 | `20261228120000_guest_mail_and_payment_recovery` | #17; **the application of this branch needs it** | no |
| – | `20261216120000_channel_guest_messages` | only on another branch, also calls itself #17: `docs/release/branch-integration.md` | no |

Files dated before `20260916` belong to the archived admin app and are never applied here.

## 3. Staging project first

1. Create the project (owner). *Authentication → Sign In / Providers*: **disable sign-ups**.
   An operator is matched by e-mail address at the first sign-in, so nobody may register
   freely.
2. From a clean checkout, connection string from *Connect → Session pooler*:

   ```bash
   read -rs DATABASE_URL && export DATABASE_URL
   ```
   ```bash
   CONFIRM_PROJECT=<staging ref> ops/core/migrate.sh all
   ```
   Expected: 18 file names, `applied: 18`, `units seeded, all closed`, a line with `passed`,
   `service_role reads every table`. **Stop** at any `refused`, `STOP` or `FAILED`.
3. *Authentication → Users → Invite*, then one row in `bolagio_operators` per person
   (`docs/admin-control.md`).
4. Set the staging Worker's `SUPABASE_URL` (reviewed commit) and the two keys
   (`docs/release/configuration-matrix.md`). Test bookings live here from now on.

Existing test data on the shared project is not copied to staging.

## 4. Production cutover, with the history

What moves, and why it is a copy and not a re-import:

| Data | Source of truth | How |
|---|---|---|
| Reservations from Booking.com, Airbnb, manual | Beds24 | copied, then refreshed by the hourly import; matched by Beds24 id, so nothing doubles |
| Finance: documents, transactions, payouts, tax periods | **only here** | copied row for row; ids unchanged, so links and references hold |
| Bookings, payments, terms evidence, references `BLG-…` | here and the provider | copied |
| Operators, audit log | here | copied; the login link is reset (see step 6) |
| Waiting events, unsent messages | the old system | copied as history, then **settled unsent** |
| Storage objects | Storage, not in any dump | `docs/booking-platform/migration-16-readiness.md` §4; first decide which bucket is BoLaGio's |

Before the day: `DIRECT_BOOKING_ENABLED=false` everywhere, no booking in flight
(`select status, count(*) from bolagio_booking_intents group by 1;`), a verified backup of the
shared project (`migration-16-readiness.md` §3, read-only), and the schedulers' owner known
(`docs/schedulers.md`).

```bash
# 1  schema up to where the shared project stands
CONFIRM_PROJECT=<core ref> DATABASE_URL="$NEW" ops/core/migrate.sh base
```
2. **Freeze the old side.** Unschedule the `bolagio-*` cron jobs on the shared project (record
   them first, `select jobname, schedule from cron.job`), and stop using Control. The Beds24
   webhook may keep running: step 8 catches up.
```bash
# 3  copy, read-only on the old side, BoLaGio's tables only; keep the file on an encrypted volume
pg_dump "$OLD" --data-only --no-owner --no-privileges --table='public.bolagio_*' -f /Volumes/bolagio-backup/core-data.sql
```
```bash
# 4  load in one transaction with triggers off, so nothing is re-derived or announced
TABLES=$(psql "$NEW" -Atc "select string_agg('public.'||relname, ',') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and relkind='r' and relname like 'bolagio\_%'")
psql "$NEW" -v ON_ERROR_STOP=1 --single-transaction -c "truncate $TABLES" -c "set session_replication_role = replica" -f /Volumes/bolagio-backup/core-data.sql
```
```bash
# 5  #16, #17, #18 and verify
CONFIRM_PROJECT=<core ref> DATABASE_URL="$NEW" ops/core/migrate.sh rest
```
```bash
# 6  settle what belongs to the old system; refuses while anything is in flight or was running in the last 30 minutes
psql "$NEW" -1 -v ON_ERROR_STOP=1 -v confirm=quarantine -f supabase/ops/cutover_quarantine.sql
```
7. **Compare.** Row counts of every `bolagio_*` table old against new (equal except tables
   added by #16–#18), the sum of `bolagio_finance_payments.amount_cents` by direction, and the
   newest reservation. Any difference: stop, drop the new schema, repeat from 1.
8. Set the production Worker's `SUPABASE_URL` and keys, deploy, turn on **one** scheduler, run
   the reservation import once, and only then move the single Beds24 webhook
   (`owner-setup.md` §1). Reservations that changed in between arrive through the import.

`BOLAGIO_GUEST_MAIL` stays empty until the first day is reviewed. Even with it on, nothing old
can leave: events are settled, sent messages are recorded, and late events expire.

**Rollback before step 8:** nothing to undo; reschedule the old jobs. **After step 8:** set
`DIRECT_BOOKING_ENABLED=false`, point the Worker and the webhook back, reschedule the old jobs.
Rows written to the new project since then must be carried back by hand, so do this only within
the first hours and never after the first paid booking. From then on: fix forward.

If `session_replication_role` is refused on the hosted project, stop. Loading with triggers on
would queue finance work and events again. Supabase's own migration guide uses this setting;
it is **not yet confirmed on a BoLaGio project**: try step 4 first on staging with synthetic rows.

## 5. Backup, restore, monitoring

| What | How | Proof |
|---|---|---|
| Daily backup | included in Supabase Pro, 7 days (confirm in the dashboard) | *Database → Backups* shows one from today |
| Point in time | paid add-on; decide after the first months | – |
| Off-site copy, weekly | `pg_dump -Fc` to an encrypted volume outside Supabase and Cloudflare; Storage objects separately; keep 8 weekly, 12 monthly (retention: DS/StB) | `scripts/verify-backup.sh` |
| Restore rehearsal, before launch and each quarter | restore the newest off-site dump into a scratch project with cron **unscheduled** and no Worker attached; run `supabase/ops/verify.sql`; compare counts; delete the scratch project | dated note with counts and duration |
| Configuration not in a dump | `docs/booking-platform/recovery-config-template.md`, filled in outside Git | reviewed each quarter |
| Health | Control → System and `GET /api/internal/health`; `SCHEDULER_LATE`, `MESSAGE_DELIVERY_FAILED`, severity 1 incidents reach a person | a deliberately missed heartbeat produced an alert |

Rolling back a **migration** is not a recovery: `rollback_20261228.sql` first, then #17's; both
keep their records and remove behaviour only. Re-applying #17 needs #18 re-applied after it.
Lost data comes back only from a backup.
