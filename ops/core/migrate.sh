#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════════
# Apply the BoLaGio migrations to a DEDICATED Supabase project (never to the
# shared one). docs/release/dedicated-project.md §3–§4.
#
#   CONFIRM_PROJECT=<project ref> DATABASE_URL='postgres://…' ops/core/migrate.sh base   # #1–#15
#   CONFIRM_PROJECT=<project ref> DATABASE_URL='postgres://…' ops/core/migrate.sh rest   # #16 onward + verify
#   CONFIRM_PROJECT=<project ref> DATABASE_URL='postgres://…' ops/core/migrate.sh all    # an empty staging project
#
# `base` stops where the shared project stands, so its data fits exactly; load the
# data, then run `rest`. One file, one transaction: an error leaves the database as
# the previous file left it. Prints names, never the connection string.
#
# Refuses when: CONFIRM_PROJECT is not part of the connection string; the database
# holds anything that is not BoLaGio's; `base`/`all` finds BoLaGio objects already
# there; `rest` does not find #15, or finds #16.
# ════════════════════════════════════════════════════════════════════════════
set -euo pipefail
cd "$(dirname "$0")/../.."
MODE="${1:-}"
case "$MODE" in base|rest|all) ;; *) echo "usage: CONFIRM_PROJECT=… DATABASE_URL=… ops/core/migrate.sh base|rest|all" >&2; exit 2 ;; esac
: "${DATABASE_URL:?DATABASE_URL is required}"
: "${CONFIRM_PROJECT:?CONFIRM_PROJECT (the project ref) is required}"
stop() { echo "refused: $1" >&2; exit 1; }
case "$DATABASE_URL" in *"$CONFIRM_PROJECT"*) ;; *) stop "the connection string does not belong to project '$CONFIRM_PROJECT'" ;; esac
q() { psql "$DATABASE_URL" -Atq -v ON_ERROR_STOP=1 -c "$1"; }

FOREIGN="$(q "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname not in ('auth','cron','extensions','graphql','graphql_public','information_schema','net','pgbouncer','pgsodium','realtime','storage','supabase_functions','supabase_migrations','vault') and n.nspname not like 'pg\_%' and c.relkind in ('r','v','m','p') and c.relname not like 'bolagio\_%'")"
[ "$FOREIGN" = 0 ] || stop "$FOREIGN table(s) or view(s) that are not BoLaGio's. This is not a dedicated project."
HAS_1="$(q "select to_regclass('public.bolagio_booking_intents') is not null")"
HAS_15="$(q "select to_regclass('public.bolagio_commercial_policies') is not null")"
HAS_16="$(q "select to_regclass('public.bolagio_payment_attempts') is not null")"
if [ "$MODE" = rest ]; then
  [ "$HAS_15" = t ] || stop "#15 is not applied; run 'base' first"
  [ "$HAS_16" = f ] || stop "#16 is already applied"
else
  [ "$HAS_1" = f ] || stop "BoLaGio tables exist already"
fi

n=0
for f in supabase/migrations/2026*.sql; do
  name="$(basename "$f")"
  # Earlier files belong to the archived admin app, not to the website.
  [[ "$name" > "20260916" ]] || continue
  if [ "$MODE" = base ] && [[ "$name" > "20261215" ]]; then continue; fi
  if [ "$MODE" = rest ] && [[ "$name" < "20261215" ]]; then continue; fi
  if ! psql "$DATABASE_URL" -1 -q -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>/tmp/core-migrate.$$; then
    echo "STOP at $name; its transaction rolled back" >&2; grep ERROR /tmp/core-migrate.$$ | head -3 >&2; rm -f /tmp/core-migrate.$$; exit 1
  fi
  n=$((n + 1)); echo "   $name"
done
rm -f /tmp/core-migrate.$$
echo "applied: $n"
[ "$MODE" = base ] && { echo "next: load the data, then run 'rest'"; exit 0; }
if [ "$MODE" = all ]; then psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -f supabase/seed/bolagio_booking_units.sql >/dev/null; echo "units seeded, all closed"; fi
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f supabase/ops/verify.sql 2>&1 | grep -E "FAILED|ERROR|passed" | tail -3
[ "${PIPESTATUS[0]}" = 0 ] || { echo "verify FAILED" >&2; exit 1; }
MISSING="$(q "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relname like 'bolagio\_%' and not has_table_privilege('service_role', c.oid, 'select')")"
[ "$MISSING" = 0 ] || { echo "service_role cannot read $MISSING table(s): the project lacks Supabase's default privileges (docs/release/dedicated-project.md §3)" >&2; exit 1; }
echo "service_role reads every table; anon and authenticated are checked by verify.sql"
