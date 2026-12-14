# Migration #16 — readiness, backup and rehearsal

`20261215120000_payment_provider_neutrality.sql` is **not authorised** for the shared
Supabase project "ALL IN ONE" (`lqgtmoulqzmrhglabrms`). This document lists what must be
true before approval is requested again, and the exact owner-side procedure to get there.

> **Lesson from #15.** #15 was applied while the project had no backup and no point-in-time
> recovery (free plan). The owner's approval said a backup was a precondition. That
> precondition was not met. #16 is not run against the shared project until a verified backup
> exists and the owner confirms it.

## 1. Gate — all items must be checked before approval is requested

| # | Condition | Who | How it is proven |
|---|---|---|---|
| G1 | Browser (e2e) suite green on the commit to be deployed after #16 | Claude | `npx playwright test` output; 41/41 on `d087e4c` |
| G2 | Full backup taken into an encrypted volume, outside Git | Owner | §3 steps 1–4 |
| G3 | Backup verified complete and readable | Owner | `scripts/verify-backup.sh` → "backup verified" |
| G4 | BoLaGio data proven recoverable, **and** #16 apply → rollback → re-apply rehearsed on that restored copy | Owner | `scripts/rehearse-migration-16.sh` → "all checks passed" |
| G5 | Storage objects exported (they are not in a database dump) | Owner | §4 |
| G6 | Dashboard-only configuration recorded (§5) | Owner | `recovery-config.md` in the encrypted volume (template: `recovery-config-template.md`) |
| G7 | Fresh read-only check immediately before applying: nothing in flight | Claude | §6 queries |
| G8 | Owner confirms G2–G6 in writing and approves #16 | Owner | — |

## 2. What #16 does to existing data (and what the rollback keeps)

* **Existing rows:** none are changed. #16 adds a table, functions and triggers, replaces two finance
  views (same rows, two appended columns), and re-creates two `CHECK` constraints with `stripe`
  added. Rehearsal step 4 proves it row by row (md5 fingerprint of every `bolagio_*` table) and
  proves the finance refund-evidence and ingestion-gap views return identical rows.
* **Backfill:** inserts one attempt row per intent that already carries a payment order. Live
  state on 2026-12-14 (§6): **0 intents**, so the backfill inserts **0 rows**.
* **Rollback** (`supabase/ops/rollback_20261215.sql`):
  * **refuses** if any Stripe record exists anywhere (intents, payment events, external
    operations, finance payments/accounts, attempts);
  * **keeps `bolagio_payment_attempts` and every row in it**, with its guard trigger (no delete,
    fixed facts), RLS and grants. PayPal attempt history is a record of orders that existed, so
    the rollback never deletes it. Only the open/bind/close functions and the capture trigger are
    removed;
  * restores the PayPal-only finance checks and views.

  Re-applying #16 reconciles retained rows: it closes stale open attempts (`superseded` /
  `expired`) and marks captures that landed in between. It never re-opens or deletes a row.
  `scripts/shared-project-migration-check.sh` §11 and the rehearsal prove this byte for byte.
* **A rollback is not a backup.** The rollback is lossless for the objects #16 creates. It cannot
  undo an operator mistake, a bad deploy or data written by later code. That protection comes
  from §3.

## 3. Backup procedure (owner's Mac)

The database password is required. If you do not know it, **do not reset it** before checking
which Cogniiq services connect to the database directly, because a reset breaks them. Never put it
on a command line, in a file in the repository, or in chat.

### Prerequisites (once)

```bash
brew install postgresql@17          # pg_dump must be ≥ the server (17.6)
export PATH="/opt/homebrew/opt/postgresql@17/bin:$PATH"
pg_dump --version                   # → pg_dump (PostgreSQL) 17.x
```

Copy the connection string from Supabase Dashboard → project **ALL IN ONE** → **Connect** →
**Session pooler**. Use the session pooler: the direct host `db.lqgtmoulqzmrhglabrms.supabase.co` is
IPv6-only on this plan, and the transaction pooler (port 6543) cannot run `pg_dump`. It has this
shape:

```
postgresql://postgres.lqgtmoulqzmrhglabrms@aws-<n>-eu-central-1.pooler.supabase.com:5432/postgres
```

### Step 1 — an encrypted volume, outside Git and cloud sync

```bash
mkdir -p ~/Backups
hdiutil create -size 4g -type SPARSEBUNDLE -fs APFS -encryption AES-256 \
  -volname bolagio-backup ~/Backups/bolagio-backup.sparsebundle      # asks for a new password
hdiutil attach ~/Backups/bolagio-backup.sparsebundle                 # mounts /Volumes/bolagio-backup
```

Store the volume password in your password manager. Keep `~/Backups` out of iCloud Drive,
Dropbox and the repository. The volume contains guest and financial data and Cogniiq data.

### Step 2 — dump (read-only on the server)

Run from the repository root (`cd` into your clone first):

```bash
export PATH="/opt/homebrew/opt/postgresql@17/bin:$PATH"
STAMP="$(date -u +%Y%m%dT%H%MZ)"; OUT="/Volumes/bolagio-backup/$STAMP"
mkdir -p "$OUT" && chmod 700 "$OUT"
DB='postgresql://postgres.lqgtmoulqzmrhglabrms@<pooler-host>:5432/postgres'   # paste from the dashboard
export PGSSLMODE=require
read -r -s -p "Database password: " PGPASSWORD; echo; export PGPASSWORD

psql "$DB" -X -At -c "select current_database(), version()"               # connectivity check

# 1. Everything, custom format: all schemas — public (BoLaGio + Cogniiq), auth, storage
#    metadata, vault (encrypted), cron jobs, vienna, … Restorable selectively.
pg_dump "$DB" -Fc -Z 6 --no-subscriptions -f "$OUT/full.dump" 2> "$OUT/full.dump.log"; echo "pg_dump exit $?"

# 2. Roles (Supabase does not expose role passwords; --no-role-passwords is required).
pg_dumpall -d "$DB" --roles-only --no-role-passwords -f "$OUT/roles.sql" 2> "$OUT/roles.log"

# 3. Plain schema, for review and diffing.
pg_dump "$DB" --schema-only -f "$OUT/schema.sql" 2> "$OUT/schema.log"

# 4. Manifests the verification compares against (read-only queries).
psql "$DB" -X -At -F, -f supabase/ops/bolagio_rowcounts.sql          > "$OUT/bolagio-rowcounts.csv"
psql "$DB" -X -At -F, -f supabase/ops/shared_project_tablecounts.sql > "$OUT/tablecounts.csv"
psql "$DB" -X -v ON_ERROR_STOP=1 -f supabase/ops/shared_project_inventory.sql > "$OUT/inventory.txt"

unset PGPASSWORD
(cd "$OUT" && shasum -a 256 full.dump roles.sql schema.sql bolagio-rowcounts.csv tablecounts.csv inventory.txt > SHA256SUMS)
ls -lh "$OUT"
```

If `pg_dump` reports `permission denied for schema <x>`: that is a Supabase-internal schema the
`postgres` role cannot read. Re-run step 1 with `--exclude-schema=<x>`, and record which schema
was excluded and why. Do not exclude `public`, `auth`, `storage`, `vault`, `cron` or `vienna`.

About 435 MB of the 485 MB database is `cron.job_run_details` (scheduler run logs). It is included
on purpose, for completeness. It compresses well.

### Step 3 — verify the backup (never connects to a database)

```bash
bash scripts/verify-backup.sh "$OUT"          # → ════ backup verified ════
```

The script checks the checksums and that `full.dump` is readable. It also checks that, per schema,
the archive holds data for every table the live project had, and that every `bolagio_*` table is
present.

### Step 4 — prove recoverability and rehearse #16 on the restored copy

```bash
bash scripts/rehearse-migration-16.sh "$OUT/full.dump"     # → all checks passed
```

The script starts its own PostgreSQL cluster on a Unix socket with no TCP port, inside the
encrypted volume, and deletes it at exit. It never connects to Supabase. It then:

* restores the BoLaGio objects and checks the row counts against `bolagio-rowcounts.csv`;
* runs preflight and verify;
* applies #16 and checks that no pre-existing row changed, the finance views are unchanged, the
  backfill matches its prediction, and RLS, grants and invariants hold;
* rolls back and checks that everything is identical to the backup and the attempt history is
  kept;
* re-applies #16 twice.

Paste its full output back for review.

**Scope, stated plainly:** step 4 proves the BoLaGio data restores and rehearses #16 on it. A full
restore of every schema, including Cogniiq data, `auth` and `vault`, needs a Supabase-compatible
server, for example `npx supabase start` with Docker. That is not part of the #16 gate, because #16
touches only `bolagio_*` objects and the BoLaGio schema has no dependency on `auth`, `storage`,
`vault` or `cron` objects. It is still recommended as a separate exercise for the Cogniiq data.

## 4. Storage objects — not in any database dump

Live on 2026-12-14: 8 private buckets. Four of them hold objects:

| Bucket | Objects | Size |
|---|---|---|
| `owner-finance-documents` | 18 | ≈ 0.6 MB |
| `owner-offer-signatures` | 12 | ≈ 0.5 MB |
| `customer-documents` | 1 | ≈ 0.03 MB |
| `vienna-memories` | 5 | ≈ 10.4 MB |

These are empty: `invoices`, `document`, `reports`, `vienna-day`.

None of them is BoLaGio's, and #16 does not touch Storage. They are still part of the project and
contain personal and financial documents. Export them into the same encrypted volume. Run this in
an **empty temporary directory**, not the repository, because `supabase link` writes files where it
runs:

```bash
TMPW="$(mktemp -d)"; cd "$TMPW"
npx supabase@2 login
npx supabase@2 link --project-ref lqgtmoulqzmrhglabrms
for b in owner-finance-documents owner-offer-signatures customer-documents vienna-memories; do
  npx supabase@2 storage cp -r "ss:///$b" "$OUT/storage/$b" --experimental
done
cd ~ && rm -rf "$TMPW"
find "$OUT/storage" -type f | wc -l          # expect 36
```

## 5. Configuration that a dump does not contain

**Status 2026-12-14 (owner):** G2–G5 done — backup `/Volumes/bolagio-backup/20261214T143228Z`,
integrity verified, all 58 BoLaGio tables restored, #16 apply → rollback → re-apply ×2 passed with
records and finance views unchanged, storage export 36 files. **G6 open.**

The read-only inventory of what a dump does not carry is in `recovery-config-template.md`
(names only). Owner procedure, about 20 minutes:

```bash
V=/Volumes/bolagio-backup/20261214T143228Z
cp docs/booking-platform/recovery-config-template.md "$V/recovery-config.md"

# Edge Function secret NAMES (the CLI prints names and SHA-256 digests, never values)
npx supabase@2 secrets list --project-ref lqgtmoulqzmrhglabrms > "$V/edge-function-secret-names.txt"

# Edge Function source — 9 of the 12 were deployed outside Git
mkdir -p "$V/edge-functions" && cd "$V/edge-functions"
for f in admin-provision-client client-onboarding-invite customer-document-download \
         customer-document-upload swift-function send-offer-document-email vienna-media \
         process-accepted-offer storage-purge-worker receptionist-tools receptionist-postcall \
         receptionist-admin; do
  npx supabase@2 functions download "$f" --project-ref lqgtmoulqzmrhglabrms
done
cd ~
```

Then fill every `☐` in `$V/recovery-config.md` from the dashboard pages it names (§A–§E), and
confirm "G6 done". Values go to the password manager; the record holds entry names only.

Why each part matters:

* **Vault (7).** The dump holds ciphertext decryptable only inside this project. A restore elsewhere
  needs every value re-entered — the record says where each one comes from. One secret
  (64-hex name) is referenced by nothing; identify it, do not delete it now.
* **pg_cron (6)** is in the dump; four jobs call live Workers. Unschedule before any restore into
  another project.
* **Auth and API keys** are dashboard settings. The 5 user rows are in the dump.
* **Edge Functions (12, none BoLaGio's)** and their secrets are not in the dump; 9 have no Git source.
* **Cloudflare Worker secrets** (`bolagio-staging`, `bolagio`) live in Cloudflare, not here.
* **Upgrade recommendation.** A paid plan with daily backups and PITR replaces most of this for
  future migrations.

## 6. Live state — read-only audit, 2026-12-14 ≈ 13:40 UTC

| Fact | Value | Consequence for #16 |
|---|---|---|
| Server | PostgreSQL 17.6, 485 MB, region eu-central-1 | pg_dump 17 required |
| BoLaGio tables | 58 (#1–#15) | rehearsal compares all 58 |
| Booking intents | **0** (none has a payment order) | backfill inserts 0 rows; no PayPal record exists to be affected |
| External operations / payment events / reconciliation jobs | 0 / 0 / 0 | nothing in flight |
| Finance ingestion queue / payments / accounts / transactions | 0 / 0 / 0 / 0 | finance ingestion idle; the views #16 replaces return no rows today |
| Reservations | 35 (Beds24/OTA import) | untouched by #16 |
| Integration health for PayPal / Stripe | no signal ever recorded | no real PayPal call has ever been made from staging |
| Cron | `bolagio-reconcile` every 3 min, `bolagio-inventory-sync` every 30 min, `bolagio-reservation-sync` at :07 | apply between runs; the one-transaction apply takes milliseconds |
| Extensions | btree_gist and pg_net in `public`; pgcrypto and uuid-ossp in `extensions`; pg_cron; vault | the rehearsal reproduces the layout |

G7 repeats the intent, operation, event and queue counts immediately before applying. Any
non-zero in-flight count stops the apply until it is resolved.

## 7. Applying (only after G8)

Use the same procedure as #15 (`docs/booking-platform/change-2026-12-14-migration-15.md`):
shared preflight → inventory → apply #16 in one transaction, using the exact reviewed file →
shared verify → inventory diff → the read-only checks in §6 → deploy the M3.1 code to staging.
The code that staging runs today is compatible with #16 applied, so the deploy may follow
separately.
