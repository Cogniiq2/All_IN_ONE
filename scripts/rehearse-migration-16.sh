#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════
# Rehearse migration #16 (20261215 payment provider neutrality) against a
# REAL BACKUP of the shared project, in a throwaway local PostgreSQL cluster.
#
#   bash scripts/rehearse-migration-16.sh /Volumes/bolagio-backup/<stamp>/full.dump
#
# It never connects to Supabase: it starts its own cluster on a Unix socket
# (no TCP port), restores ONLY the BoLaGio objects (every one is named
# bolagio_*) from the custom-format dump, and runs, with fingerprints of
# every BoLaGio table's rows taken between each step:
#
#   restore → row counts vs the backup's manifest → preflight + verify
#   → apply #16 (one transaction) → verify → nothing pre-existing changed,
#     finance views unchanged, backfill as predicted
#   → rollback (one transaction) → nothing pre-existing changed, attempt
#     history kept byte-for-byte, finance views as before
#   → re-apply twice → verify → attempt facts kept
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
[ -f "$DUMP" ] || { echo "usage: bash scripts/rehearse-migration-16.sh <full.dump>" >&2; exit 2; }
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

# Row fingerprint of every pre-#16 BoLaGio table, and of the finance views
# whose definitions #16 replaces (compared on their pre-#16 columns).
fingerprint() {
  q "select string_agg(tablename || '=' || (xpath('/row/m/text()', query_to_xml(format(
       'select md5(coalesce(string_agg(t::text, %L order by t::text), %L)) as m from public.%I t', ',', '', tablename),
       false, true, '')))[1]::text, E'\n' order by tablename)
     from pg_tables where schemaname = 'public' and tablename like 'bolagio\_%' and tablename <> 'bolagio_payment_attempts'"
}
views() {
  q "select 'refund_events=' || md5(coalesce(string_agg(r::text, ',' order by r::text), '')) from
       (select event_id, event_type, received_at, occurred_at, provider_reference, amount_cents, currency, intent_id from bolagio_finance_refund_events) r"
  q "select 'ingestion_gaps=' || md5(coalesce(string_agg(g::text, ',' order by g::text), '')) from bolagio_finance_ingestion_gaps g"
}
ATTEMPTS="select md5(coalesce(string_agg(t::text, ',' order by t.id), '')) from bolagio_payment_attempts t"
VERIFY() { "$PSQL" "$T" -X -q -v ON_ERROR_STOP=1 -f "$REPO/supabase/ops/verify.sql" > "$DIR/verify.txt" 2>&1; }

echo "── 3. before #16 ──"
if "$PSQL" "$T" -X -q -v ON_ERROR_STOP=1 -f "$REPO/supabase/ops/preflight.sql" > "$DIR/pre.txt" 2>&1; then pass "preflight passes"; else fail "preflight failed"; tail -20 "$DIR/pre.txt"; fi
if VERIFY; then pass "verify passes on the restored #1–#15 state"; else fail "verify failed before #16"; grep -E "FAIL|ERROR" "$DIR/verify.txt" | head; fi
fingerprint > "$DIR/fp0"; views > "$DIR/v0"
PREDICTED="$(q "select count(*) from bolagio_booking_intents where payment_order_id is not null and payment_provider is not null and coalesce(quoted_total_cents,0) > 0 and currency ~* '^[a-z]{3}\$'")"
echo "   intents carrying a payment order (the backfill will describe them): $PREDICTED"
echo "   in flight: $(q "select count(*) from bolagio_booking_intents where status::text in ('payment_session_created','awaiting_payment','payment_pending','paid_unfinalized','finalizing')") payable/finalising intents, $(q "select count(*) from bolagio_external_operations where outcome::text in ('in_progress','outcome_unknown')") unresolved external operations"

echo "── 4. apply #16 ──"
SEP16="$REPO/supabase/migrations/20261215120000_payment_provider_neutrality.sql"
if "$PSQL" "$T" -X -q -1 -v ON_ERROR_STOP=1 -f "$SEP16" > "$DIR/apply.txt" 2>&1; then pass "#16 applied in one transaction"; else fail "#16 did not apply"; cat "$DIR/apply.txt"; exit 1; fi
if VERIFY; then pass "verify passes after #16 (RLS, grants, function privileges, one-open-attempt invariant)"; else fail "verify failed after #16"; grep -E "FAIL|ERROR" "$DIR/verify.txt" | head; fi
grep -q "20261215 one open payment attempt per booking" "$DIR/verify.txt" && pass "the #16 assertions ran" || fail "the #16 assertions did not run"
fingerprint > "$DIR/fp1"; views > "$DIR/v1"
diff -q "$DIR/fp0" "$DIR/fp1" >/dev/null && pass "#16 changed no row of any pre-existing BoLaGio table (PayPal records included)" || { fail "#16 changed existing rows"; diff "$DIR/fp0" "$DIR/fp1" | head; }
diff -q "$DIR/v0" "$DIR/v1" >/dev/null && pass "finance refund-evidence and ingestion-gap views return the same rows" || { fail "finance views changed"; diff "$DIR/v0" "$DIR/v1"; }
GOT="$(q "select count(*) from bolagio_payment_attempts")"
[ "$GOT" = "$PREDICTED" ] && pass "backfill created exactly $GOT attempt row(s), as predicted" || fail "backfill created $GOT rows, predicted $PREDICTED"
[ "$(q "select count(*) from (select intent_id from bolagio_payment_attempts where state='open' group by 1 having count(*)>1) x")" = "0" ] && pass "no booking has two open attempts" || fail "two open attempts on one booking"
A1="$(q "$ATTEMPTS")"

echo "── 5. roll back ──"
if "$PSQL" "$T" -X -q -1 -v ON_ERROR_STOP=1 -f "$REPO/supabase/ops/rollback_20261215.sql" > "$DIR/rb.txt" 2>&1; then pass "rollback ran in one transaction"; else fail "rollback failed"; cat "$DIR/rb.txt"; fi
fingerprint > "$DIR/fp2"; views > "$DIR/v2"
diff -q "$DIR/fp0" "$DIR/fp2" >/dev/null && pass "after rollback every pre-existing BoLaGio table is row-identical to the backup" || { fail "rollback changed existing rows"; diff "$DIR/fp0" "$DIR/fp2" | head; }
diff -q "$DIR/v0" "$DIR/v2" >/dev/null && pass "finance views return the same rows as before #16" || fail "finance views differ after rollback"
[ "$(q "$ATTEMPTS")" = "$A1" ] && pass "payment attempt history kept byte-for-byte" || fail "rollback changed or lost attempt history"
if VERIFY; then pass "verify passes in the rolled-back state"; else fail "verify failed after rollback"; fi

echo "── 6. re-apply twice ──"
for i in 1 2; do
  "$PSQL" "$T" -X -q -1 -v ON_ERROR_STOP=1 -f "$SEP16" > "$DIR/apply.txt" 2>&1 && pass "re-apply $i" || { fail "re-apply $i failed"; cat "$DIR/apply.txt"; }
done
if VERIFY; then pass "verify passes after rollback and two re-applies"; else fail "verify failed after re-apply"; fi
fingerprint > "$DIR/fp3"
diff -q "$DIR/fp0" "$DIR/fp3" >/dev/null && pass "pre-existing BoLaGio rows still identical to the backup" || fail "re-apply changed existing rows"
[ "$(q "select count(*) from bolagio_payment_attempts")" -ge "$GOT" ] && pass "no attempt row lost across the cycle" || fail "attempt rows lost"

echo
if [ "$FAILED" = "0" ]; then echo "════ #16 rehearsal against the backup: all checks passed ════"; else echo "════ #16 rehearsal: FAILURES ABOVE ════"; exit 1; fi
