#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════════
# Prove the operations SQL on a throwaway cluster:
#   preflight (empty) → apply all → verify → rollback 20260920 → re-apply → verify
#
# Same cluster handling as scripts/db-test.sh. Nothing here touches a real
# project unless DATABASE_URL points at one — and even then it works in a
# database called bolagio_ops_check that it creates and drops.
# ════════════════════════════════════════════════════════════════════════════
set -euo pipefail
cd "$(dirname "$0")/.."

OWN_CLUSTER=0
if [ -z "${DATABASE_URL:-}" ]; then
  PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
  [ -x "$PGBIN/initdb" ] || { echo "No PostgreSQL binaries found. Set PGBIN or DATABASE_URL." >&2; exit 1; }
  DIR="$(mktemp -d)"; SOCK="$DIR/sock"; mkdir -p "$SOCK" "$DIR/data"; chmod 755 "$DIR"
  PORT="${PGTESTPORT:-$(( 55000 + RANDOM % 9000 ))}"
  RUNAS=""; if [ "$(id -u)" = "0" ]; then RUNAS="postgres"; chown -R postgres "$DIR"; fi
  run() { if [ -n "$RUNAS" ]; then su "$RUNAS" -c "$1"; else bash -c "$1"; fi; }
  run "$PGBIN/initdb -D $DIR/data -U postgres --auth=trust" >/dev/null
  run "$PGBIN/pg_ctl -D $DIR/data -o '-p $PORT -k $SOCK' -l $DIR/log start" >/dev/null
  trap 'run "$PGBIN/pg_ctl -D $DIR/data stop -m immediate" >/dev/null 2>&1 || true; rm -rf "$DIR"' EXIT
  DATABASE_URL="postgres://postgres@/postgres?host=$SOCK&port=$PORT"
  OWN_CLUSTER=1
fi

BASE="${DATABASE_URL%%\?*}"; QS="${DATABASE_URL#*\?}"; [ "$QS" = "$DATABASE_URL" ] && QS=""
psql "$DATABASE_URL" -q -c "drop database if exists bolagio_ops_check;" -c "create database bolagio_ops_check;"
TEST="${BASE%/*}/bolagio_ops_check${QS:+?$QS}"
for r in anon authenticated service_role; do
  psql "$TEST" -q -c "do \$\$ begin create role $r; exception when duplicate_object then null; end \$\$;"
done

MIGRATIONS=(
  supabase/migrations/20260916120000_booking_foundation.sql
  supabase/migrations/20260917100000_booking_core_states.sql
  supabase/migrations/20260917110000_booking_core_hardening.sql
  supabase/migrations/20260919120000_admin_operators.sql
  supabase/migrations/20260920120000_booking_production_hardening.sql
  supabase/migrations/20260921120000_platform_completion.sql
  supabase/migrations/20260922120000_finance_foundation.sql
  # verify.sql asserts the reservation table (20260923); without it the first verify fails.
  supabase/migrations/20260923120000_reservation_import.sql
)

echo "── preflight on an empty database (must not error) ──"
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/ops/preflight.sql >/dev/null
echo "── applying all migrations ──"
for f in "${MIGRATIONS[@]}"; do psql "$TEST" -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null; echo "   $f"; done
echo "── preflight on a migrated database ──"
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/ops/preflight.sql | grep -E "booking_production_hardening|applied" | head -5
echo "── seed ──"
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/seed/bolagio_booking_units.sql
echo "── verify ──"
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/ops/verify.sql 2>&1 | grep -E "ok —|FAILED|passed" | tail -3
echo "── apply 20260926 (Booking.com statement); roll it back and re-apply it twice ──"
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20260926120000_booking_com_finance_statement.sql
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/ops/verify.sql 2>&1 | grep -E "20260926|FAILED|passed" | tail -2
psql "$TEST" -1 -v ON_ERROR_STOP=1 -q -f supabase/ops/rollback_20260926.sql
psql "$TEST" -Atc "select case when to_regclass('public.bolagio_finance_ota_settlements') is null and to_regclass('public.bolagio_finance_import_rows') is not null and to_regclass('public.bolagio_reservations') is not null then 'ok — 20260926 rolled back, finance and reservations intact' else 'ERROR: 20260926 rollback incomplete' end;"
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20260926120000_booking_com_finance_statement.sql
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20260926120000_booking_com_finance_statement.sql
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/ops/verify.sql 2>&1 | grep -E "FAILED|passed" | tail -1
echo "── apply 20260927 (finance ingestion pipeline); roll it back and re-apply it twice ──"
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20260927120000_finance_ingestion_pipeline.sql >/dev/null
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/ops/verify.sql 2>&1 | grep -E "20260927|FAILED|passed" | tail -2
psql "$TEST" -1 -v ON_ERROR_STOP=1 -q -f supabase/ops/rollback_20260927.sql
psql "$TEST" -Atc "select case when to_regclass('public.bolagio_finance_ingestion_queue') is null and not exists (select 1 from pg_trigger where tgname = 'bolagio_booking_intents_finance_enqueue') and to_regclass('public.bolagio_finance_ota_settlements') is not null then 'ok — 20260927 rolled back, finance and booking core intact' else 'ERROR: 20260927 rollback incomplete' end;"
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20260927120000_finance_ingestion_pipeline.sql >/dev/null
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20260927120000_finance_ingestion_pipeline.sql >/dev/null
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/ops/verify.sql 2>&1 | grep -E "FAILED|passed" | tail -1
echo "── apply 20261012 (bedroom package); roll it back and re-apply it twice ──"
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20261012120000_booking_bedroom_package.sql >/dev/null
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/ops/verify.sql 2>&1 | grep -E "20261012|FAILED|passed" | tail -2
psql "$TEST" -1 -v ON_ERROR_STOP=1 -q -f supabase/ops/rollback_20261012.sql
psql "$TEST" -Atc "select case when not exists (select 1 from information_schema.columns where column_name in ('bedroom_package','beds24_offer_id','external_offer_id') and table_name in ('bolagio_booking_intents','bolagio_reservations')) and to_regclass('public.bolagio_reservations') is not null then 'ok — 20261012 rolled back, booking core and reservations intact' else 'ERROR: 20261012 rollback incomplete' end;"
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20261012120000_booking_bedroom_package.sql >/dev/null
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20261012120000_booking_bedroom_package.sql >/dev/null 2>&1
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/ops/verify.sql 2>&1 | grep -E "FAILED|passed" | tail -1
echo "── apply 20261014 (channel turnovers); roll it back and re-apply it twice ──"
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20261014120000_channel_turnovers.sql >/dev/null
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/ops/verify.sql 2>&1 | grep -E "20261014|FAILED|passed" | tail -2
psql "$TEST" -1 -v ON_ERROR_STOP=1 -q -f supabase/ops/rollback_20261014.sql
psql "$TEST" -Atc "select case when not exists (select 1 from information_schema.columns where column_name = 'reservation_id' and table_name = 'bolagio_turnovers') and to_regprocedure('bolagio_sync_channel_turnovers(integer,timestamptz)') is null and to_regclass('public.bolagio_turnovers') is not null then 'ok — 20261014 rolled back, turnovers intact' else 'ERROR: 20261014 rollback incomplete' end;"
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20261014120000_channel_turnovers.sql >/dev/null
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20261014120000_channel_turnovers.sql >/dev/null 2>&1
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/ops/verify.sql 2>&1 | grep -E "FAILED|passed" | tail -1
# 20261014 references bolagio_reservations and bolagio_turnovers: roll it back before the older sections.
psql "$TEST" -1 -v ON_ERROR_STOP=1 -q -f supabase/ops/rollback_20261014.sql
# 20261012 adds a column to the intents table: roll it back before the older sections.
psql "$TEST" -1 -v ON_ERROR_STOP=1 -q -f supabase/ops/rollback_20261012.sql
# 20260927's views read the tables below: roll it back before any older section.
psql "$TEST" -1 -v ON_ERROR_STOP=1 -q -f supabase/ops/rollback_20260927.sql
# 20260926 references the finance tables of 20260922: roll it back before the older sections below.
psql "$TEST" -1 -v ON_ERROR_STOP=1 -q -f supabase/ops/rollback_20260926.sql
echo "── rollback 20260922 (finance) in one transaction, then re-apply it twice (idempotent) ──"
psql "$TEST" -1 -v ON_ERROR_STOP=1 -q -f supabase/ops/rollback_20260922.sql
psql "$TEST" -Atc "select case when to_regclass('public.bolagio_finance_transactions') is null and to_regclass('public.bolagio_booking_intents') is not null then 'ok — 20260922 rolled back, booking core intact' else 'ERROR: finance rollback incomplete' end;"
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20260922120000_finance_foundation.sql
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20260922120000_finance_foundation.sql
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/ops/verify.sql 2>&1 | grep -E "FAILED|passed" | tail -1
psql "$TEST" -1 -v ON_ERROR_STOP=1 -q -f supabase/ops/rollback_20260922.sql
echo "── rollback 20260921 (single transaction), then re-apply 20260920 to restore its functions ──"
psql "$TEST" -1 -v ON_ERROR_STOP=1 -q -f supabase/ops/rollback_20260921.sql
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20260920120000_booking_production_hardening.sql
psql "$TEST" -Atc "select case when to_regclass('public.bolagio_message_deliveries') is null and to_regprocedure('bolagio_sync_turnovers(integer)') is not null then 'ok — 20260921 rolled back' else 'ERROR: 20260921 still present' end;"
echo "── re-apply 20260921 (idempotent) ──"
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20260921120000_platform_completion.sql
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20260921120000_platform_completion.sql
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/ops/verify.sql 2>&1 | grep -E "FAILED|passed" | tail -1
echo "── rollback 20260921 again, then 20260920 (single transaction) ──"
psql "$TEST" -1 -v ON_ERROR_STOP=1 -q -f supabase/ops/rollback_20260921.sql
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20260920120000_booking_production_hardening.sql
psql "$TEST" -1 -v ON_ERROR_STOP=1 -q -f supabase/ops/rollback_20260920.sql
psql "$TEST" -Atc "select case when to_regclass('public.bolagio_turnovers') is null then 'ok — rolled back' else 'ERROR: still present' end;"
echo "── re-apply 20260920, 20260921 and 20260922 (idempotent) ──"
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20260920120000_booking_production_hardening.sql
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20260920120000_booking_production_hardening.sql
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20260921120000_platform_completion.sql
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20260922120000_finance_foundation.sql
# Rolling back 20260920 dropped the scheduler table 20260923 widens; re-apply the later ones (idempotent).
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20260923120000_reservation_import.sql
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20260926120000_booking_com_finance_statement.sql
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20260927120000_finance_ingestion_pipeline.sql >/dev/null
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20261012120000_booking_bedroom_package.sql >/dev/null
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/migrations/20261014120000_channel_turnovers.sql >/dev/null
echo "── verify again ──"
psql "$TEST" -v ON_ERROR_STOP=1 -q -f supabase/ops/verify.sql 2>&1 | grep -E "FAILED|passed" | tail -1
psql "$DATABASE_URL" -q -c "drop database if exists bolagio_ops_check;"
# An `[ … ] && echo` as the last line would make a fully green run against an
# existing cluster (DATABASE_URL set) exit 1.
if [ "$OWN_CLUSTER" = "1" ]; then echo "(throwaway cluster removed)"; fi
