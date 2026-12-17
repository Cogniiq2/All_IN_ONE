#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════════
# Atelier database tests — real Postgres, Supabase-shaped roles.
#
#   ./scripts/atelier-db-test.sh
#
# The Atelier schema targets its OWN Supabase project (docs/atelier/README.md),
# so it is tested on its own database, never alongside the booking migrations:
#   1. apply supabase/atelier/migrations/* to an empty database
#   2. supabase/atelier/ops/verify.sql            (privilege model)
#   3. tests/sql/atelier/core.sql                 (security, payment, capacity,
#                                                  check-in, refund assertions)
#   4. tests/sql/atelier/race.sh                  (concurrent oversell race)
#   5. tests/sql/atelier/admin.sql, tests/sql/atelier/operations.sql (A-01,
#      A-10–A-16, outbox delivery, grants), tests/sql/atelier/economics.sql
#      (general waitlist, expired holds, edition costs, payment fees),
#      tests/sql/atelier/race-cancel.sh (a payment racing an edition cancellation)
#   6. lossless rollbacks of 20261216130000 and 20261217120000, re-applied
#   7. rollback refuses while orders exist; then rollback on an empty schema,
#      re-apply, verify again
# Set DATABASE_URL to use your own server; otherwise a throwaway cluster.
# ════════════════════════════════════════════════════════════════════════════
set -euo pipefail
cd "$(dirname "$0")/.."

ATELIER_MIGRATIONS=(
  supabase/atelier/migrations/20261216120000_atelier_core.sql
  supabase/atelier/migrations/20261216130000_atelier_admin.sql
  supabase/atelier/migrations/20261217120000_atelier_operations.sql
)

if [ -z "${DATABASE_URL:-}" ]; then
  PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
  [ -x "$PGBIN/initdb" ] || { echo "No PostgreSQL binaries found. Set PGBIN or DATABASE_URL." >&2; exit 1; }
  DIR="$(mktemp -d)"; SOCK="$DIR/sock"; mkdir -p "$SOCK" "$DIR/data"; chmod 755 "$DIR"
  PORT="${PGTESTPORT:-$(( 55000 + RANDOM % 9000 ))}"
  RUNAS=""
  if [ "$(id -u)" = "0" ]; then RUNAS="postgres"; chown -R postgres "$DIR"; fi
  run() { if [ -n "$RUNAS" ]; then su "$RUNAS" -c "$1"; else bash -c "$1"; fi; }
  run "$PGBIN/initdb -D $DIR/data -U postgres --auth=trust" >/dev/null
  run "$PGBIN/pg_ctl -D $DIR/data -o '-p $PORT -k $SOCK -c max_connections=100' -l $DIR/log start" >/dev/null
  trap 'run "$PGBIN/pg_ctl -D $DIR/data stop -m immediate" >/dev/null 2>&1 || true; rm -rf "$DIR"' EXIT
  DATABASE_URL="postgres://postgres@/postgres?host=$SOCK&port=$PORT"
fi

BASE="${DATABASE_URL%%\?*}"; QS="${DATABASE_URL#*\?}"
[ "$QS" = "$DATABASE_URL" ] && QS=""
psql "$DATABASE_URL" -q -c "drop database if exists atelier_test;" -c "create database atelier_test;"
DB="${BASE%/*}/atelier_test${QS:+?$QS}"

# Supabase's roles, and Supabase's habit of granting anon/authenticated on
# public: mirrored, so the tests prove the migration's revokes, not their absence.
psql "$DB" -q -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin create role anon nologin;                   exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin;          exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges grant execute on functions to anon, authenticated;
SQL

apply() { for f in "${ATELIER_MIGRATIONS[@]}"; do echo "   $f"; psql "$DB" -q -v ON_ERROR_STOP=1 -f "$f"; done; }

echo "── apply"; apply
echo "── verify"; psql "$DB" -q -v ON_ERROR_STOP=1 -f supabase/atelier/ops/verify.sql 2>&1 | grep -E "atelier verify|ERROR" 
echo "── core"; psql "$DB" -q -v ON_ERROR_STOP=1 -f tests/sql/atelier/core.sql 2>&1 | grep -vE "^$"
echo "── race"; tests/sql/atelier/race.sh "$DB"
echo "── admin"; psql "$DB" -q -v ON_ERROR_STOP=1 -f tests/sql/atelier/admin.sql 2>&1 | grep -vE "^$"
echo "── operations"; psql "$DB" -q -v ON_ERROR_STOP=1 -f tests/sql/atelier/operations.sql 2>&1 | sed -n 's/^.*NOTICE:  //p; s/^.*ERROR:/ERROR:/p'
echo "── economics"; psql "$DB" -q -v ON_ERROR_STOP=1 -f tests/sql/atelier/economics.sql 2>&1 | sed -n 's/^.*NOTICE:  //p; s/^.*ERROR:/ERROR:/p'
echo "── race: payment vs cancellation"; tests/sql/atelier/race-cancel.sh "$DB"

echo "── operations rollback (behaviour goes, records stay), then re-apply twice"
counts="select (select count(*) from atelier.ops_events) || '/' || (select count(*) from atelier.private_enquiries) || '/' || (select count(*) from atelier.email_outbox) || '/' || (select count(*) from atelier.edition_costs) || '/' || (select count(*) from atelier.edition_costs where voided_at is not null) || '/' || (select count(*) from atelier.payment_fees) || '/' || (select count(*) from atelier.waitlist where notified_edition_id is not null) || '/' || (select count(*) from atelier.orders)"
before="$(psql "$DB" -qtA -c "$counts")"
psql "$DB" -1 -q -v ON_ERROR_STOP=1 -f supabase/atelier/ops/rollback_20261217120000.sql
[ "$(psql "$DB" -qtA -c "$counts")" = "$before" ] || { echo "OPERATIONS ROLLBACK LOST ROWS" >&2; exit 1; }
[ "$(psql "$DB" -qtA -c "select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'atelier' and p.proname in ('notify_waitlist_batch','queue_reminders','record_private_enquiry','record_ops_event','expire_stale_holds_by_edition','add_edition_cost','void_edition_cost','correct_edition_cost','guard_edition_cost','record_payment_fee','orders_awaiting_fee')")" = "0" ] || { echo "OPERATIONS ROLLBACK INCOMPLETE" >&2; exit 1; }
[ "$(psql "$DB" -qtA -c "select pg_get_functiondef('atelier.confirm_order_paid(text,integer,text,text,boolean)'::regprocedure) not like '%edition_not_published%'")" = "t" ] || { echo "OPERATIONS ROLLBACK DID NOT RESTORE confirm_order_paid" >&2; exit 1; }
psql "$DB" -q -v ON_ERROR_STOP=1 -f supabase/atelier/ops/verify.sql 2>&1 | grep -E "atelier verify|ERROR"
psql "$DB" -q -v ON_ERROR_STOP=1 -c "set client_min_messages = warning" -f supabase/atelier/migrations/20261217120000_atelier_operations.sql
psql "$DB" -q -v ON_ERROR_STOP=1 -c "set client_min_messages = warning" -f supabase/atelier/migrations/20261217120000_atelier_operations.sql
[ "$(psql "$DB" -qtA -c "$counts")" = "$before" ] || { echo "OPERATIONS RE-APPLY CHANGED ROWS" >&2; exit 1; }
[ "$(psql "$DB" -qtA -c "set role service_role; select created from atelier.record_private_enquiry('{\"kind\":\"corporate_atelier\",\"group_size\":14,\"name\":\"Team Lead\",\"email\":\"team@example.invalid\",\"dedupe_key\":\"sha256:ops-private-0001\"}'::jsonb)")" = "f" ] || { echo "OPERATIONS RE-APPLY LOST THE ENQUIRY LEDGER" >&2; exit 1; }
psql "$DB" -q -v ON_ERROR_STOP=1 -f supabase/atelier/ops/verify.sql 2>&1 | grep -E "atelier verify|ERROR"
echo "operations rollback: lossless, re-applied"

echo "── admin rollback (keeps every row), then re-apply"
before="$(psql "$DB" -qtA -c "select count(*) from atelier.orders")"
psql "$DB" -q -v ON_ERROR_STOP=1 -f supabase/atelier/ops/rollback_20261216130000.sql
[ "$(psql "$DB" -qtA -c "select count(*) from atelier.orders")" = "$before" ] || { echo "ADMIN ROLLBACK LOST ROWS" >&2; exit 1; }
[ "$(psql "$DB" -qtA -c "select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'atelier' and p.proname in ('cancel_edition','duplicate_edition','edition_figures','guard_edition','withdraw_refund_request')")" = "0" ] || { echo "ADMIN ROLLBACK INCOMPLETE" >&2; exit 1; }
psql "$DB" -q -v ON_ERROR_STOP=1 -f supabase/atelier/migrations/20261216130000_atelier_admin.sql
psql "$DB" -q -v ON_ERROR_STOP=1 -f supabase/atelier/ops/verify.sql 2>&1 | grep -E "atelier verify|ERROR"

echo "── rollback with orders present (must refuse)"
if psql "$DB" -q -v ON_ERROR_STOP=1 -f supabase/atelier/ops/rollback_20261216120000.sql 2>/dev/null; then
  echo "ROLLBACK DID NOT REFUSE" >&2; exit 1
fi
psql "$DB" -qtA -c "select 'orders kept: ' || count(*) from atelier.orders"

echo "── rollback on an empty schema, re-apply, verify"
psql "$DB" -q -v ON_ERROR_STOP=1 -c "truncate atelier.tickets, atelier.refunds, atelier.email_outbox, atelier.checkins, atelier.orders cascade;"
psql "$DB" -1 -q -v ON_ERROR_STOP=1 -f supabase/atelier/ops/rollback_20261217120000.sql
psql "$DB" -q -v ON_ERROR_STOP=1 -f supabase/atelier/ops/rollback_20261216130000.sql
psql "$DB" -q -v ON_ERROR_STOP=1 -f supabase/atelier/ops/rollback_20261216120000.sql
apply
psql "$DB" -q -v ON_ERROR_STOP=1 -f supabase/atelier/ops/verify.sql 2>&1 | grep -E "atelier verify|ERROR"
echo "atelier db tests: all passed"
