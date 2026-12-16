# Encrypted backup of ALL IN ONE, verification, and the #17 rehearsal (owner's Mac)

Run these yourself. Nothing here sends a credential or guest data anywhere; the password is
typed at a hidden prompt and never stored. Read-only on the server.

## 1. Database: encrypted backup + verification

Follow `docs/booking-platform/migration-16-readiness.md` §3 exactly (prerequisites, Step 1
encrypted APFS sparsebundle, Step 2 `pg_dump` via the **session pooler**, Step 3
`bash scripts/verify-backup.sh "$OUT"` → `════ backup verified ════`). Short form, from your
repository clone, on branch `claude/airbnb-channel-messages` (it holds the #17 scripts):

```bash
git fetch origin && git checkout claude/airbnb-channel-messages && git pull --ff-only
export PATH="/opt/homebrew/opt/postgresql@17/bin:$PATH"
hdiutil attach ~/Backups/bolagio-backup.sparsebundle          # create it once: readiness doc §3 Step 1
STAMP="$(date -u +%Y%m%dT%H%MZ)"; OUT="/Volumes/bolagio-backup/$STAMP"; mkdir -p "$OUT" && chmod 700 "$OUT"
DB='postgresql://postgres.lqgtmoulqzmrhglabrms@<session-pooler-host>:5432/postgres'   # Dashboard → Connect → Session pooler
export PGSSLMODE=require; read -r -s -p "Database password: " PGPASSWORD; echo; export PGPASSWORD
pg_dump "$DB" -Fc -Z 6 --no-subscriptions -f "$OUT/full.dump" 2> "$OUT/full.dump.log"; echo "pg_dump exit $?"
pg_dumpall -d "$DB" --roles-only --no-role-passwords -f "$OUT/roles.sql" 2> "$OUT/roles.log"
pg_dump "$DB" --schema-only -f "$OUT/schema.sql" 2> "$OUT/schema.log"
psql "$DB" -X -At -F, -f supabase/ops/bolagio_rowcounts.sql          > "$OUT/bolagio-rowcounts.csv"
psql "$DB" -X -At -F, -f supabase/ops/shared_project_tablecounts.sql > "$OUT/tablecounts.csv"
psql "$DB" -X -v ON_ERROR_STOP=1 -f supabase/ops/shared_project_inventory.sql > "$OUT/inventory.txt"
unset PGPASSWORD
(cd "$OUT" && shasum -a 256 full.dump roles.sql schema.sql bolagio-rowcounts.csv tablecounts.csv inventory.txt > SHA256SUMS)
bash scripts/verify-backup.sh "$OUT"                         # → ════ backup verified ════
```

## 2. Restorability + #17 rehearsal (local throwaway cluster, never the live database)

```bash
bash scripts/rehearse-migration-17.sh "$OUT/full.dump"
# → ════ #17 rehearsal against the backup: all checks passed ════
hdiutil detach /Volumes/bolagio-backup
```

Send me only the last ~20 lines of both outputs (they contain counts and ok/FAILED lines, no
guest data). The rehearsal restores the BoLaGio objects from the dump, applies #17, proves no
existing row changed and that no message backlog would be planned, rolls back and re-applies.

## 3. What `pg_dump` does NOT cover — separate procedures

| Component | Covered by the dump? | What to do |
|---|---|---|
| Storage **files** (Cogniiq buckets: `owner-finance-documents` 18 files, `owner-offer-signatures` 12, `vienna-memories` 5, `customer-documents` 1; BoLaGio uses none) | Metadata only, not the files | `npx supabase login` → `npx supabase link --project-ref lqgtmoulqzmrhglabrms` → `npx supabase storage cp -r ss:///<bucket> "$OUT/storage/<bucket>" --experimental` per non-empty bucket, then add them to `SHA256SUMS` |
| Edge Functions (12, all Cogniiq) | No | Source lives in the Cogniiq repositories; `npx supabase functions download <slug>` for any that are not in Git |
| Vault secrets (incl. `bolagio_staging_url`, `bolagio_booking_sync_secret`) | Encrypted rows only; they cannot be decrypted in another project | Keep the plain values in your password manager so they can be re-entered |
| Project settings (Auth providers, SMTP, API keys, JWT secret, network restrictions) | No | Screenshot / note from the Dashboard; keys stay in the password manager |
| Role passwords | No (Supabase hides them; `--no-role-passwords`) | Not needed for a restore into the same project |
| Cloudflare Worker secrets (`bolagio-staging`, `bolagio`) | No | Kept in Cloudflare; their values belong in the password manager |
| Beds24 configuration | No | Beds24 is the source of truth; no database restore touches it |

The Supabase **free plan** has no automatic backups and no point-in-time recovery, so this
manual backup is the only restore point. Take it immediately before any migration.
