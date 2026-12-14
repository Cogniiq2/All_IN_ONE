# Change record — migration #15 on the shared staging project (2026-12-14)

| | |
|---|---|
| Change | Apply `supabase/migrations/20261214120000_commercial_policies.sql` (#15) and nothing else |
| Approved by | Owner (Lazar), in writing, 2026-12-14 |
| Target | Supabase project **ALL IN ONE**, ref `lqgtmoulqzmrhglabrms`, eu-central-1, Postgres 17.6, status ACTIVE_HEALTHY — the project BoLaGio staging shares with Cogniiq |
| Source | the file exactly as in commit `43b5026fe58b2ac412e9449b49680f2b6141c74f` (sha256 `96e70841ffb5b49c87ddb2e2fa5a1fc4c021b83b33a2ee3286a9475db7922f38`, 9 819 bytes; identical to the working tree) |
| Applied | ≈ 12:35 UTC, one call carrying the file verbatim = one implicit transaction (the file has no transaction control of its own). Supabase API logs: the staging worker's reads of the table answered **404 until 12:32 UTC** and **200 from 12:37 UTC** |
| Not touched | production (it has no database), Beds24, Booking.com, Airbnb, reservations, every Cogniiq object, `supabase_migrations.schema_migrations` |

## Before

1. **Target verified.** Project ref, name, region, engine and health were read from the Management API. The organisation is on the free plan.
2. **Chain #1–#14 applied, #15 absent.** This was checked with the per-migration markers of `supabase/ops/shared_project_preflight.sql` §3. There are no gaps and no out-of-order application.
3. **Preflight passed.** Every fail-closed `DO` block of `shared_project_preflight.sql` ran with its psql meta-commands removed, and an exception would have stopped the run. The blocks cover:
   - server version and roles;
   - the #15 / #14 / #13 / #12 name and prerequisite checks;
   - the §7 name-collision scan: 57 tables and 70 functions named `bolagio_*`, every one created by the chain;
   - RLS and browser-grant posture.

   `bolagio_external_operations` with `outcome_unknown`: 0.
4. **Recovery point.** No platform backup could be verified: the free plan offers no point-in-time recovery, and the API exposes no backup listing. The recovery point for this change is therefore logical:
   - #15 only creates new objects. It alters, reads and writes no existing table.
   - `supabase/ops/rollback_20261214.sql` drops exactly those objects.
   - CI proves on every push, on a real Postgres, that apply → rollback → re-apply leaves every object outside `bolagio_*` unchanged (`scripts/shared-project-migration-check.sh` §10).
   - The before inventory below is the reference for any rollback.

   **Recommendation (open):** before the first migration that touches existing BoLaGio data, move the shared project to a plan with daily backups or PITR, or take a `pg_dump` from the owner's Mac.
5. **Inventory captured.** It is catalog metadata only, split into `bolagio_*` objects and everything else, as a count plus an md5 for each category. It also holds the exact row count of every table in `public`, `auth` and `storage`.
6. **Baseline quotes.** Six read-only `POST /api/booking/quote` calls were made on `bolagio-staging`.

## After

**Shared-project verification passed.** All assertions of `supabase/ops/shared_project_verify.sql` passed (#1–#15 and §A–§E):
- 58 `bolagio_*` tables, every one with RLS on, no browser privilege and no policy;
- every data-touching function is `service_role` only;
- nothing named `bolagio_*` exists outside `public`.

**New objects (and nothing else).**

| Category | Added |
|---|---|
| table | `bolagio_commercial_policies` (20 columns, 12 constraints, RLS on; ACL: postgres and service_role only) and its composite row type |
| indexes | `…_pkey`, `…_policy_key_version_key`, partial unique `bolagio_commercial_policies_one_active` |
| trigger | `bolagio_commercial_policy_guard` (BEFORE UPDATE OR DELETE) |
| functions | `bolagio_commercial_policy_guard()` and `bolagio_activate_commercial_policy(uuid,text)`; EXECUTE held by `postgres` and `service_role` only (PUBLIC, anon and authenticated revoked) |

**Lifecycle protections, exercised live and rolled back.** Twelve cases ran in one transaction that ended in a deliberate exception, so nothing persisted. The table holds 0 rows afterwards.

| # | Case | Result |
|---|---|---|
| 1 | wrong `schemaVersion` | refused |
| 2 | window end before start | refused |
| 3 | draft → active | refused |
| 4 | approve without approver | refused |
| 5 | document edited after approval | refused |
| 6 | version number changed | refused |
| 7 | approved version deleted | refused |
| 8 | activating a second version | retires the first; exactly one active |
| 9 | retired → active by update | refused |
| 10 | suspend without a reason | refused |
| 11 | activate with a blank actor | refused |
| 12 | re-activating a retired version | refused |

**Inventory comparison.**

| Category | Before | After |
|---|---|---|
| everything outside `bolagio_*`: relations, columns, constraints, indexes, policies, functions, triggers, types, schemas, default ACLs, extensions, roles | 12 fingerprints | **byte-identical** (same count, same md5) |
| `bolagio_*` columns | 1060 | 1080 (+20) |
| `bolagio_*` constraints | 347 | 359 (+12) |
| `bolagio_*` indexes | 187 | 190 (+3) |
| `bolagio_*` relations | 258 | 262 (+4: table + 3 indexes) |
| `bolagio_*` triggers | 46 | 47 (+1) |
| `bolagio_*` functions | 70 | 72 (+2) |
| `bolagio_*` types | 81 | 82 (+1 row type) |
| row counts (every table in public, auth and storage) | — | **identical**; the new table holds 0 rows |

**No commercial policy is active.** The table holds 0 rows, so no version exists, let alone an active one.

**Beds24 quotes are unchanged.** All six staging quotes are identical before and after, in total, components and pricing. Every one is `tier public`, `adjustmentCents 0`, `policy null`.

| Stay | Total |
|---|---|
| Schulstraße I, 8–11 Feb 2027, 2 bedrooms | 1 419,00 € |
| Schulstraße I, 8–10 Feb, 1 bedroom | 788,00 € |
| Schulstraße II, 8–15 Feb, 2 bedrooms | 2 961,00 € |
| Schulstraße II, 10–13 May, 1 bedroom | 972,00 € |
| Schulstraße I, February 2027, 28 nights | 13 244,00 € |
| Schulstraße I, 30 Dec – 2 Jan | 2 541,00 € |

## Direct rates dashboard — authenticated QA

On staging itself only the unauthenticated posture was checked: `/admin/commercial` redirects to the login page, with `noindex`. An authenticated session on staging needs a real operator sign-in to Supabase Auth on the shared project. Creating a QA account there would write to the shared `auth` schema, which this change did not cover.

The authenticated screen is instead covered by a committed Playwright suite, `e2e/admin/commercial.spec.ts` (C01–C04). It runs against the real migrations, a real PostgREST and the Beds24 simulator, with forged operator sessions (the e2e standard), and it runs in CI on every push.

| Test | What it proves |
|---|---|
| C01 | A viewer reads the posture and the history and is offered no write. |
| C02 | Draft editor and version history end-to-end:<br>• an operator creates a draft from the proposal and edits it (6 %, note); the database row matches and the draft prices nothing;<br>• the operator is offered no approval;<br>• an admin approves it (typed version) and puts it in force; the next guest quote carries `commercial:direct` −21,60 € on 360 €;<br>• Suspend restores the plain offer at once, without a deploy;<br>• all five steps are in `bolagio_admin_audit_log` under the right person. |
| C03 | A wrong typed confirmation changes nothing. |
| C04 | The live preview prices one read-only offer with a draft (360 € → 342 € public, 331,20 € member) and writes nothing. The simulator shows the three channels. |

Desktop (1366 px) and mobile (390 px) were screenshotted, with a horizontal overflow of 0 px. The full e2e suite (41 tests) passes with `COMMERCIAL_POLICY_ENABLED=true`.

**Owner check on staging** (two minutes, as an `admin`):
1. Open *Behind the scenes → Direct rates*. It should read "Every quote is exactly the Beds24 offer", with "No version yet".
2. Open **New draft** and create v1.
3. Run **Live preview** for a February stay. The public price should be 5 % below the offer.
4. Leave v1 a draft, or delete it.

Approving or putting a version in force on staging is the owner's decision.

## Rollback (if ever needed)

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f supabase/ops/rollback_20261214.sql
```

This is safe while no quote has been priced with a version. After that, the version line in `quote_components` still names a version that no longer exists, which is harmless but loses its history. Retire versions instead of rolling back.
