# Migration #17 (channel guest messages) — read-only preflight and deployment plan

Prepared 16 Dec 2026. **Nothing here has been executed against ALL IN ONE.** Every finding
below came from read-only queries (Supabase MCP `execute_sql`, SELECT only), the repository,
and CI. No guest data was read or recorded.

## 1. Findings

| Question | Finding |
|---|---|
| What is ALL IN ONE (`lqgtmoulqzmrhglabrms`)? | The Cogniiq platform database (client platform, AI receptionist, owner finance, documents): 121 non-BoLaGio tables, 12 Edge Functions, 52 Supabase-tracked Cogniiq migrations. BoLaGio lives beside it: 58 `bolagio_*` tables, applied by `psql`, so **not** in Supabase's migration list. Free plan (`get_organization` → `free`): **no automatic backups, no point-in-time recovery.** |
| Who uses it? | Cogniiq apps and Edge Functions; the BoLaGio Worker `bolagio-staging` (its `SUPABASE_URL` in `wrangler.jsonc`); pg_cron jobs `bolagio-reconcile` (*/3), `bolagio-inventory-sync` (*/30), `bolagio-reservation-sync` (:07), all posting to the vault secret `bolagio_staging_url`. |
| Do staging and production share it? | The **operational** BoLaGio backend is `bolagio-staging` + ALL IN ONE: it imports the real Beds24 reservations (35 rows: 28 active + 3 cancelled Booking.com, 4 cancelled direct), derives cleaning turnovers and runs the schedulers (last runs today, all ok). The production Worker `bolagio` serves the public site and, per `docs/release/2026-12-12-production-launch.md`, carries **no** Supabase or Beds24 secret and keeps `/admin` closed. So the database labelled "staging" holds production data. Treat it as production. |
| Deployed Worker versions | Not readable from here (no Cloudflare access). Cloudflare → Workers & Pages → `bolagio-staging` / `bolagio` → Deployments shows the version and its upload time. The database state (#15 applied, #16 not) matches the commits after `4ac40b3` ("record migration #15 on the shared project"). |
| Migration history (BoLaGio) | #1–#15 applied (verified by object probes: #12 ingestion queue, #13 bedroom package, #14 channel turnovers, #15 commercial policies). #16 and #17 not applied. Scheduler job check: 4 jobs. |
| Why is #16 outstanding? | Deliberately: `docs/booking-platform/migration-16-readiness.md` blocks it until a verified backup, a rehearsal on that backup and owner approval exist (lesson from #15, which ran without a backup). |
| Does #17 need #16? | **No.** #17 references `bolagio_reservations` (#10), `bolagio_units` / `bolagio_unit_integrations` (#1) and `bolagio_scheduler_runs` (#6). Nothing #16 creates. The shared preflight now treats #17 as outside the #16 chain (`#17 without #15` is still refused). |
| Independent deployment proven? | Yes, on an isolated ALL-IN-ONE-shaped database (`scripts/shared-project-migration-check.sh` §13): #17 on #1–#15 without #16 applies in one transaction, preflight and verify pass, **no reservation, turnover or booking row changes**, the deployed code's four scheduler jobs are still accepted, nothing outside `bolagio_*` changes (full fingerprint), rollback and re-apply work, and #16 still applies afterwards. Also rehearsed on a synthetic `pg_dump` with `scripts/rehearse-migration-17.sh`. |

## 2. What #17 does (SQL review)

| Kind | Object | Effect on existing data |
|---|---|---|
| New table | `bolagio_channel_message_deliveries` (+2 indexes, touch trigger, RLS on, anon/authenticated revoked) | none |
| New functions | 9 `bolagio_*channel*` functions, `service_role` only (+ `bolagio_app` if present; it does not exist here) | none |
| Changed constraint | `bolagio_scheduler_runs_job_check` dropped and re-added **wider** (adds `channel_messages`) | Re-validates the 7,533 existing rows; all satisfy it. Holds an ACCESS EXCLUSIVE lock on `bolagio_scheduler_runs` (4.5 MB) for well under a second. |
| Destructive statements | none (`drop constraint if exists` only, re-added in the same statement block) | — |
| Data transformation / backfill | none | — |
| Reservations, payments, refunds, finance, housekeeping, Cogniiq | not touched (no trigger or change on any of their tables) | — |
| Compatibility with the deployed code | The deployed code never calls the new objects; its job names stay valid. Fully compatible. | — |
| Rollback limits | `rollback_20261216.sql` drops the functions and **keeps the table** (evidence of what guests were sent) and the wider check. A later re-apply of `20260923` would narrow the check again and fail if `channel_messages` heartbeats exist; never re-apply old migrations after #17 without reading them. | — |

## 3. Recommendation

Deploy #17 **independently of #16**, but only after the backup exists. It is low risk (additive,
no data change) and **not needed for the Airbnb launch**: messaging stays off, and the
deployed backend already imports Airbnb reservations. Keep #16 on its own gate.

## 4. Exact procedure (after your written approval)

0. **Backup (owner, Mac).** `docs/booking-platform/migration-16-readiness.md` §3: `pg_dump` into
   the encrypted volume, `bash scripts/verify-backup.sh …` → "backup verified".
1. **Rehearse on that backup (owner, Mac).**
   `bash scripts/rehearse-migration-17.sh /Volumes/bolagio-backup/<stamp>/full.dump`
   → "#17 rehearsal against the backup: all checks passed".
2. **Fresh read-only check (Claude):** nothing in flight, scheduler runs ok, #16/#17 absent.
3. **Preflight:** `psql "$ALL_IN_ONE" -X -v ON_ERROR_STOP=1 -f supabase/ops/shared_project_preflight.sql`
   → passes, reports #16 not applied, #17 not applied.
4. **Apply in one transaction:**
   `psql "$ALL_IN_ONE" -X -1 -v ON_ERROR_STOP=1 -f supabase/migrations/20261216120000_channel_guest_messages.sql`
5. **Verify:** `shared_project_preflight.sql` (reports #17 applied), `shared_project_verify.sql`,
   `verify.sql` — all pass; `select count(*) from bolagio_channel_message_deliveries` = 0.
6. **Post-deployment checks (next 30 min):** the three cron jobs keep succeeding
   (`bolagio_scheduler_status`), reservation count unchanged, BoLaGio Control loads, no
   Cogniiq Edge Function errors (Supabase → Logs).
7. **Do not** deploy the Worker code or set `CHANNEL_MESSAGING_ENABLED` as part of this step.

**Rollback** (if any check fails):
`psql "$ALL_IN_ONE" -X -1 -v ON_ERROR_STOP=1 -f supabase/ops/rollback_20261216.sql`, then
`shared_project_verify.sql`. The empty ledger table stays; it is inert. If anything outside
BoLaGio is affected (not expected; proven not to happen), restore from the step-0 backup.
