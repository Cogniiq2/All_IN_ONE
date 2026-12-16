#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════
# Rehearse migration #17 (20261216 channel guest messages) against a REAL
# BACKUP of the shared project, WITHOUT #16 (the live state), in a throwaway
# local PostgreSQL cluster.
#
#   bash scripts/rehearse-migration-17.sh /Volumes/bolagio-backup/<stamp>/full.dump
#
# It never connects to Supabase: it starts its own cluster on a Unix socket
# (no TCP port), restores ONLY the BoLaGio objects (every one is named
# bolagio_*) from the custom-format dump, and runs, with fingerprints of
# every BoLaGio table's rows taken between each step:
#
#   restore → row counts vs the backup's manifest → preflight + verify
#   → apply #17 (one transaction) → verify → no pre-existing row changed,
#     the deployed code's four scheduler jobs still accepted, the planner
#     with messaging "enabled now" plans NO backlog for the restored stays
#   → rollback (one transaction) → nothing pre-existing changed
#   → re-apply twice → verify
#
# The restored copy holds guest and financial data. The cluster is created
# NEXT TO THE DUMP (keep that inside the encrypted backup volume) and is
# deleted at exit; KEEP=1 keeps it for inspection. REHEARSAL_DIR overrides
# the location (it must be readable by the user running PostgreSQL).
#
# Needs PostgreSQL 17 client+server binaries (macOS: brew install
# postgresql@17). PGBIN overrides the search.
# ══════════════════════════════════════════════════════════════════════════
set -euo pipefail

DUMP="${1:-}"
[ -f "$DUMP" ] || { echo "usage: bash scripts/rehearse-migration-17.sh <full.dump>" >&2; exit 2; }
DUMP="$(cd "$(dirname "$DUMP")" && pwd)/$(basename "$DUMP")"
cd "$(dirname "$0")/.."
REPO="$(pwd)"
case "${DATABASE_URL:-}" in *supabase*|*pooler*) echo "Refusing: DATABASE_URL points at Supabase. This script only uses its own local cluster." >&2; exit 2;; esac
unset DATABASE_URL PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSERVICE

find_pgbin() {
  for d in "${PGBIN:-}" /opt/homebrew/opt/postgresql@17/bin /usr/local/opt/postgresql@17/bin \
           /Applications/Postgres.app/Contents/Versions/17/bin $(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V -r); do
    [ -n "$d" ] && [ -x "$d/initdb" ] && [ -x "$d/pg_restore" ] && { echo "$d"; return; }
  done
}
PGBIN="$(find_pgbin)"
[ -n "$PGBIN" ] || { echo "PostgreSQL binaries not found (brew install postgresql@17, or set PGBIN)." >&2; exit 1; }
DUMP_VER="$("$PGBIN/pg_restore" -l "$DUMP" | sed -n 's/^;[[:space:]]*Dumped from database version: \([0-9]*\).*/\1/p' | head -1)"
BIN_VER="$("$PGBIN/postgres" --version | sed 's/[^0-9]*\([0-9]*\).*/\1/')"
echo "── PostgreSQL $BIN_VER binaries ($PGBIN); dump from server $DUMP_VER ──"
[ -z "$DUMP_VER" ] || [ "$BIN_VER" -ge "$DUMP_VER" ] || { echo "The binaries are older than the dumped server; use PostgreSQL $DUMP_VER." >&2; exit 1; }

PSQL="$PGBIN/psql"
DIR="$(mktemp -d "${REHEARSAL_DIR:-$(dirname "$DUMP")}/rehearsal.XXXXXX")"
SOCK="$DIR/s"; mkdir -p "$SOCK" "$DIR/data"; chmod 700 "$DIR"
RUNAS=""; if [ "$(id -u)" = "0" ]; then RUNAS=postgres; chown -R postgres "$DIR"; fi
run() { if [ -n "$RUNAS" ]; then su "$RUNAS" -c "$1"; else bash -c "$1"; fi; }
PORT=$(( 56000 + RANDOM % 8000 ))
run "'$PGBIN/initdb' -D '$DIR/data' -U postgres --auth=trust" >/dev/null
run "'$PGBIN/pg_ctl' -D '$DIR/data' -o \"-p $PORT -k $SOCK -c listen_addresses=''\" -l '$DIR/log' start" >/dev/null
cleanup() {
  run "'$PGBIN/pg_ctl' -D '$DIR/data' stop -m fast" >/dev/null 2>&1 || true
  if [ "${KEEP:-0}" = "1" ]; then echo "(kept: $DIR)"; else rm -rf "$DIR"; echo "(rehearsal cluster deleted)"; fi
}
trap cleanup EXIT

ADMIN="postgres://postgres@/postgres?host=$SOCK&port=$PORT"
"$PSQL" "$ADMIN" -q -c "create database rehearsal"
T="postgres://postgres@/rehearsal?host=$SOCK&port=$PORT"
q() { "$PSQL" "$T" -X -Atq -v ON_ERROR_STOP=1 -c "$1"; }

FAILED=0
pass() { echo "ok — $*"; }
fail() { echo "FAILED — $*"; FAILED=1; }

echo "── 1. a Supabase-shaped empty database ──"
for r in anon authenticated service_role authenticator; do
  q "do \$\$ begin create role $r nologin; exception when duplicate_object then null; end \$\$" ; done
q "create schema if not exists extensions"
q "create extension if not exists pgcrypto with schema extensions"
q 'create extension if not exists "uuid-ossp" with schema extensions'
q "create extension if not exists btree_gist with schema public"
q "alter database rehearsal set search_path = \"\$user\", public, extensions"

echo "── 2. restore the BoLaGio objects only ──"
"$PGBIN/pg_restore" -l "$DUMP" | grep -E '^[0-9]+;.* public (TABLE |[A-Z ]+ )?bolagio_' > "$DIR/toc.list" || true
echo "   $(wc -l < "$DIR/toc.list" | tr -d ' ') TOC entries selected"
set +e
"$PGBIN/pg_restore" --no-owner -d "$T" -L "$DIR/toc.list" "$DUMP" > "$DIR/restore.log" 2>&1
set -e
ERRS="$(grep -c 'ERROR' "$DIR/restore.log" || true)"
if [ "$ERRS" = "0" ]; then pass "restore without errors"; else
  echo "   restore reported $ERRS error(s):"; grep 'ERROR' "$DIR/restore.log" | sort | uniq -c | head -20
  fail "restore errors — inspect before trusting this rehearsal"; fi
TABLES="$(q "select count(*) from pg_tables where schemaname='public' and tablename like 'bolagio\_%'")"
echo "   $TABLES bolagio_ tables restored"

MANIFEST="$(dirname "$DUMP")/bolagio-rowcounts.csv"
if [ -f "$MANIFEST" ]; then
  q "create temp table x(t text, n bigint)" >/dev/null 2>&1 || true
  MISMATCH=0
  while IFS=, read -r t n; do
    [ -z "$t" ] && continue
    got="$(q "select count(*) from public.\"$t\"" 2>/dev/null || echo missing)"
    [ "$got" = "$n" ] || { echo "   $t: backup $n, restored $got"; MISMATCH=1; }
  done < "$MANIFEST"
  [ "$MISMATCH" = "0" ] && pass "every bolagio_ table's row count equals the backup manifest" || fail "restored row counts differ from the manifest"
else
  echo "   (no bolagio-rowcounts.csv next to the dump — row counts not compared)"
fi

# Row fingerprint of every BoLaGio table that existed before #17.
fingerprint() {
  q "select string_agg(tablename || '=' || (xpath('/row/m/text()', query_to_xml(format(
       'select md5(coalesce(string_agg(t::text, %L order by t::text), %L)) as m from public.%I t', ',', '', tablename),
       false, true, '')))[1]::text, E'\n' order by tablename)
     from pg_tables where schemaname = 'public' and tablename like 'bolagio\_%'
       and tablename not in ('bolagio_channel_message_deliveries', 'bolagio_scheduler_runs')"
}
VERIFY() { "$PSQL" "$T" -X -q -v ON_ERROR_STOP=1 -f "$REPO/supabase/ops/verify.sql" > "$DIR/verify.txt" 2>&1; }
SEP17="$REPO/supabase/migrations/20261216120000_channel_guest_messages.sql"

echo "── 3. before #17 ──"
[ "$(q "select to_regclass('public.bolagio_payment_attempts') is null")" = "t" ] && echo "   #16 not applied in the backup (expected: the live state)" || echo "   #16 IS applied in the backup"
if VERIFY; then pass "verify passes on the restored state"; else fail "verify failed before #17"; grep -E "FAIL|ERROR" "$DIR/verify.txt" | head; fi
fingerprint > "$DIR/fp0"
RUNS0="$(q "select count(*) from bolagio_scheduler_runs")"

echo "── 4. apply #17 ──"
if "$PSQL" "$T" -X -q -1 -v ON_ERROR_STOP=1 -f "$SEP17" > "$DIR/apply.txt" 2>&1; then pass "#17 applied in one transaction"; else fail "#17 did not apply"; cat "$DIR/apply.txt"; exit 1; fi
if VERIFY; then pass "verify passes after #17"; else fail "verify failed after #17"; grep -E "FAIL|ERROR" "$DIR/verify.txt" | head; fi
grep -q "20261216 an uncertain send is never automatically retryable" "$DIR/verify.txt" && pass "the #17 assertions ran" || fail "the #17 assertions did not run"
fingerprint > "$DIR/fp1"
diff -q "$DIR/fp0" "$DIR/fp1" >/dev/null && pass "#17 changed no row of any pre-existing BoLaGio table" || { fail "#17 changed existing rows"; diff "$DIR/fp0" "$DIR/fp1" | head; }
[ "$(q "select count(*) from bolagio_scheduler_runs")" = "$RUNS0" ] && pass "scheduler history untouched ($RUNS0 runs revalidated by the widened check)" || fail "scheduler history changed"
"$PSQL" "$T" -X -q -v ON_ERROR_STOP=1 -c "begin; insert into bolagio_scheduler_runs (job, started_at, finished_at, ok) select j, now(), now(), true from unnest(array['reconcile','inventory_sync','operations','reservation_sync']) j; rollback;" >/dev/null 2>&1 \
  && pass "the deployed code's four scheduler jobs are still accepted" || fail "a deployed scheduler job is rejected after #17"
# Messaging switched on "now": only messages that are genuinely due may appear.
"$PSQL" "$T" -X -q -v ON_ERROR_STOP=1 -c "begin; select bolagio_plan_channel_messages(array['airbnb','booking_com'], now(), now());
  select 'planned ' || count(*) || ' (welcome ' || count(*) filter (where kind='welcome') || ', post_stay ' || count(*) filter (where kind='post_stay') || ')' from bolagio_channel_message_deliveries; rollback;" > "$DIR/plan.txt" 2>&1
echo "   dry-run plan with messaging enabled now (rolled back): $(grep planned "$DIR/plan.txt" || cat "$DIR/plan.txt")"
grep -q "welcome 0, post_stay 0" "$DIR/plan.txt" && pass "no backlog: no welcome and no thank-you for existing stays" || fail "the dry-run plan contains a backlog"

echo "── 5. roll back ──"
if "$PSQL" "$T" -X -q -1 -v ON_ERROR_STOP=1 -f "$REPO/supabase/ops/rollback_20261216.sql" > "$DIR/rb.txt" 2>&1; then pass "rollback ran in one transaction"; else fail "rollback failed"; cat "$DIR/rb.txt"; fi
fingerprint > "$DIR/fp2"
diff -q "$DIR/fp0" "$DIR/fp2" >/dev/null && pass "after rollback every pre-existing BoLaGio table is row-identical to the backup" || { fail "rollback changed existing rows"; diff "$DIR/fp0" "$DIR/fp2" | head; }
if VERIFY; then pass "verify passes in the rolled-back state"; else fail "verify failed after rollback"; fi

echo "── 6. re-apply twice ──"
for i in 1 2; do
  "$PSQL" "$T" -X -q -1 -v ON_ERROR_STOP=1 -f "$SEP17" > "$DIR/apply.txt" 2>&1 && pass "re-apply $i" || { fail "re-apply $i failed"; cat "$DIR/apply.txt"; }
done
if VERIFY; then pass "verify passes after rollback and two re-applies"; else fail "verify failed after re-apply"; fi
fingerprint > "$DIR/fp3"
diff -q "$DIR/fp0" "$DIR/fp3" >/dev/null && pass "pre-existing BoLaGio rows still identical to the backup" || fail "re-apply changed existing rows"

echo
if [ "$FAILED" = "0" ]; then echo "════ #17 rehearsal against the backup: all checks passed ════"; else echo "════ #17 rehearsal: FAILURES ABOVE ════"; exit 1; fi
