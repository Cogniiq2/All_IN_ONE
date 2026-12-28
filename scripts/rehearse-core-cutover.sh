#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════════
# Rehearse the move from the shared project to a dedicated one, on a throwaway
# Postgres cluster with synthetic rows. Contacts no real project and accepts no
# connection string: docs/release/dedicated-project.md holds the real procedure.
#
#   ./scripts/rehearse-core-cutover.sh
#
#   1  OLD: the Cogniiq fixture + BoLaGio #1–#15 (the shared project's state) + rows
#   2  NEW: an empty Supabase-shaped database + BoLaGio #1–#15
#   3  copy only bolagio_* data, with triggers off
#   4  every table identical, no Cogniiq object or row copied
#   5  #16, #17, #18 on top; verify.sql passes
#   6  a copy taken while the old side still works is refused
#   7  quarantine: nothing old can be claimed or sent; history unchanged; closed
#   8  a dump of NEW restores into a third database, identical
# ════════════════════════════════════════════════════════════════════════════
set -euo pipefail
cd "$(dirname "$0")/.."
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
[ -x "$PGBIN/initdb" ] || { echo "No PostgreSQL binaries found. Set PGBIN." >&2; exit 1; }
DIR="$(mktemp -d)"; SOCK="$DIR/sock"; mkdir -p "$SOCK" "$DIR/data"; chmod 755 "$DIR"
PORT=$(( 55000 + RANDOM % 9000 ))
RUNAS=""; if [ "$(id -u)" = "0" ]; then RUNAS="postgres"; chown -R postgres "$DIR"; fi
run() { if [ -n "$RUNAS" ]; then su "$RUNAS" -c "$1"; else bash -c "$1"; fi; }
run "$PGBIN/initdb -D $DIR/data -U postgres --auth=trust" >/dev/null
run "$PGBIN/pg_ctl -D $DIR/data -o '-p $PORT -k $SOCK' -l $DIR/log start" >/dev/null
W="$(mktemp -d)"
trap 'run "$PGBIN/pg_ctl -D $DIR/data stop -m immediate" >/dev/null 2>&1 || true; rm -rf "$DIR" "$W"' EXIT
url() { echo "postgres://postgres@/$1?host=$SOCK&port=$PORT"; }
OLD="$(url old)"; NEW="$(url new)"; THIRD="$(url third)"
FAILED=0
pass() { echo "ok — $1"; }
fail() { echo "FAILED — $1"; FAILED=1; }
q() { psql "$1" -Atq -v ON_ERROR_STOP=1 -c "$2"; }
apply() { psql "$1" -1 -q -v ON_ERROR_STOP=1 -f "$2" >/dev/null 2>"$W/err" || { fail "$2 did not apply"; grep ERROR "$W/err"; exit 1; }; }
supabase_shape() {
  psql "$(url postgres)" -q -c "create database $1"
  psql "$(url "$1")" -q -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin create role anon nologin;                   exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin;          exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
SQL
}
CHAIN=(); for f in supabase/migrations/2026*.sql; do [[ "$(basename "$f")" > "20260916" ]] && CHAIN+=("$f"); done
BEFORE_16=(); FROM_16=()
for f in "${CHAIN[@]}"; do if [[ "$(basename "$f")" < "20261215" ]]; then BEFORE_16+=("$f"); else FROM_16+=("$f"); fi; done
[ "${#BEFORE_16[@]}" = 15 ] && [ "${#FROM_16[@]}" -ge 3 ] || { echo "unexpected chain: ${#BEFORE_16[@]} + ${#FROM_16[@]}" >&2; exit 1; }

# One line per bolagio_ table: rows and a hash of them. $2 = "all", or a file of "table<TAB>columns".
tables() { q "$1" "select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relname like 'bolagio\_%' order by 1"; }
columns() { for t in $(tables "$1"); do printf '%s\t%s\n' "$t" "$(q "$1" "select string_agg(quote_ident(attname), ',' order by attname) from pg_attribute where attrelid='public.$t'::regclass and attnum>0 and not attisdropped")"; done; }
snapshot() { while IFS=$'\t' read -r t cols; do echo "$t $(q "$1" "select count(*)||' '||coalesce(md5(string_agg(md5(row($cols)::text), '' order by md5(row($cols)::text))),'-') from public.$t")"; done < "$2"; }

echo "── 1. the old project: shared, #1–#15, with rows ──"
supabase_shape old
psql "$OLD" -v ON_ERROR_STOP=1 -q -f supabase/ops/fixtures/cogniiq_shared_project_fixture.sql >/dev/null
for f in "${BEFORE_16[@]}"; do apply "$OLD" "$f"; done
psql "$OLD" -v ON_ERROR_STOP=1 -q -f supabase/seed/bolagio_booking_units.sql >/dev/null
psql "$OLD" -q -v ON_ERROR_STOP=1 <<'SQL'
insert into bolagio_reservations (unit_id, external_booking_id, source, channel_reference, provider_status, status_class, check_in, check_out)
select id, 'SYN-'||n, 'booking_com', 'SYN-REF-'||n, 'confirmed', 'active', current_date + 10*n, current_date + 10*n + 3
from bolagio_units, generate_series(1,40) n where slug = 'schulstrasse-ii';
set session_replication_role = replica;
insert into bolagio_booking_intents (reference, unit_id, check_in, check_out, adults, idempotency_key, currency, status, payment_status, quoted_total_cents, paid_amount_cents, payment_order_id, payment_capture_id, beds24_booking_id)
select 'BLG-CUT001', id, current_date - 30, current_date - 27, 2, 'cutover-1', 'EUR', 'confirmed', 'paid', 60000, 60000, 'SYN-ORDER', 'SYN-CAPTURE', '900100' from bolagio_units where slug = 'schulstrasse-i';
set session_replication_role = origin;
insert into bolagio_outbox_events (event_type, aggregate_id, reference) select 'booking.confirmed', id, reference from bolagio_booking_intents;
insert into bolagio_outbox_events (event_type, reference) values ('guest.checkin_ready', 'BLG-CUT001');
insert into bolagio_message_deliveries (intent_id, reference, kind, dedupe_key, status, sent_at) select id, reference, 'booking_confirmation', reference||':booking_confirmation:1', 'sent', now() - interval '30 days' from bolagio_booking_intents;
insert into bolagio_message_deliveries (intent_id, reference, kind, dedupe_key, status) select id, reference, 'checkin', reference||':checkin:1', 'failed' from bolagio_booking_intents;
insert into bolagio_finance_payments (direction, source, provider_reference, amount_cents, currency, occurred_at, kind, created_by)
values ('in', 'paypal', 'SYN-CAPTURE', 60000, 'EUR', now() - interval '30 days', 'receipt', 'rehearsal');
insert into bolagio_operators (email, display_name, role, auth_user_id) values ('owner@example.invalid', 'Rehearsal', 'admin', gen_random_uuid());
insert into bolagio_scheduler_runs (job, started_at, finished_at, ok) values ('reservation_sync', now() - interval '5 minutes', now() - interval '5 minutes', true);
update bolagio_units set is_bookable = true where slug = 'schulstrasse-i';
SQL
columns "$OLD" > "$W/columns15"
pass "$(q "$OLD" "select count(*) from bolagio_reservations") reservations, 1 paid stay, 1 finance payment, 2 waiting events, $(wc -l < "$W/columns15") tables"

echo "── 2. the new project: empty, #1–#15 ──"
supabase_shape new
core() { CONFIRM_PROJECT=host="$SOCK" DATABASE_URL="$2" ops/core/migrate.sh "$1" >"$W/core" 2>&1; }
core rest "$NEW" && fail "'rest' ran before 'base'" || pass "ops/core/migrate.sh refuses 'rest' on an empty project"
core base "$OLD" && fail "accepted the shared project" || { grep -q "not BoLaGio's" "$W/core" && pass "ops/core/migrate.sh refuses the shared project" || fail "wrong reason: $(cat "$W/core")"; }
core base "$NEW" && pass "ops/core/migrate.sh base: #1–#15" || { fail "base"; cat "$W/core"; exit 1; }
[ "$(q "$NEW" "select (select count(*) from bolagio_booking_intents)+(select count(*) from bolagio_reservations)")" = 0 ] && pass "no bookings and no reservations before the copy" || fail "the new project is not empty"

echo "── 3. copy bolagio_* data only ──"
copy_data() { # from, to
  "$PGBIN/pg_dump" "$1" --data-only --no-owner --no-privileges --table='public.bolagio_*' -f "$W/data.sql" 2>"$W/dump.err" || { cat "$W/dump.err"; return 1; }
  # Rows the migrations inserted themselves come back from the dump.
  local list; list="$(tables "$2" | sed 's/^/public./' | paste -sd,)"
  psql "$2" -q -v ON_ERROR_STOP=1 --single-transaction -c "truncate $list" -c "set session_replication_role = replica" -f "$W/data.sql" >/dev/null
}
snapshot "$OLD" "$W/columns15" > "$W/old.snap"
copy_data "$OLD" "$NEW" && pass "loaded in one transaction, triggers off" || fail "the load failed"

echo "── 4. identical, and nothing else came along ──"
snapshot "$NEW" "$W/columns15" > "$W/new.snap"
diff "$W/old.snap" "$W/new.snap" > "$W/diff" && pass "every table: same rows, same content" || { fail "tables differ"; cat "$W/diff"; }
[ "$(q "$NEW" "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','v') and c.relname not like 'bolagio\_%'")" = 0 ] && pass "no Cogniiq table or view on the new project" || fail "a foreign object was copied"
SEQ=$(q "$NEW" "select count(*) from pg_sequences where schemaname='public' and sequencename like 'bolagio\_%'")
diff <(q "$OLD" "select sequencename, last_value from pg_sequences where schemaname='public' and sequencename like 'bolagio\_%' order by 1") <(q "$NEW" "select sequencename, last_value from pg_sequences where schemaname='public' and sequencename like 'bolagio\_%' order by 1") >/dev/null && pass "sequences agree ($SEQ in use)" || fail "a sequence would restart"

echo "── 5. #16 onward on the copied data ──"
core rest "$NEW" && pass "ops/core/migrate.sh rest: ${#FROM_16[@]} files, verify.sql passes, service_role can read" || { fail "rest"; cat "$W/core"; exit 1; }

echo "── 6. refusals ──"
Q=supabase/ops/cutover_quarantine.sql
psql "$NEW" -1 -v ON_ERROR_STOP=1 -q -f "$Q" >"$W/o" 2>&1 && fail "ran without confirmation" || pass "refused without -v confirm=quarantine"
if psql "$NEW" -1 -v ON_ERROR_STOP=1 -v confirm=quarantine -q -f "$Q" >"$W/o" 2>&1; then fail "accepted a copy of a running system"; else grep -q "scheduler run" "$W/o" && pass "refused: the old schedulers ran minutes ago" || fail "wrong reason: $(cat "$W/o")"; fi
q "$NEW" "update bolagio_scheduler_runs set started_at = started_at - interval '1 hour', finished_at = finished_at - interval '1 hour'" >/dev/null

echo "── 7. quarantine ──"
snapshot "$NEW" "$W/columns15" | grep -vE '^bolagio_(outbox_events|message_deliveries|units|operators) ' > "$W/before_q"
psql "$NEW" -1 -v ON_ERROR_STOP=1 -v confirm=quarantine -q -f "$Q" > "$W/o" 2>&1 && pass "$(sed -n 's/.*NOTICE:  //p' "$W/o")" || { fail "quarantine"; cat "$W/o"; }
snapshot "$NEW" "$W/columns15" | grep -vE '^bolagio_(outbox_events|message_deliveries|units|operators) ' > "$W/after_q"
diff "$W/before_q" "$W/after_q" >/dev/null && pass "bookings, reservations, money and finance unchanged" || fail "quarantine changed history"
[ "$(q "$NEW" "select count(*) from bolagio_claim_outbox_events('rehearsal', 50)")" = 0 ] && pass "no old event can be claimed" || fail "an old event is claimable"
[ "$(q "$NEW" "select count(*) from bolagio_message_deliveries where status='sent'")" = 1 ] && pass "what was sent stays recorded as sent" || fail "a sent record changed"
[ "$(q "$NEW" "select bolagio_begin_message_delivery('BLG-CUT001','booking_confirmation')->>'outcome'" 2>/dev/null)" = "already_sent" ] && pass "the old confirmation cannot be sent again" || fail "the old confirmation could be repeated"
[ "$(q "$NEW" "select count(*)||'/'||count(auth_user_id) from bolagio_operators where role='admin' and active")" = "1/0" ] && pass "operators keep their role and can link a new login" || fail "operators"
[ "$(q "$NEW" "select count(*) from bolagio_units where is_bookable")" = 0 ] && pass "every apartment closed" || fail "an apartment is open"
S1="$(snapshot "$NEW" "$W/columns15" | md5sum)"; psql "$NEW" -1 -v ON_ERROR_STOP=1 -v confirm=quarantine -q -f "$Q" >/dev/null 2>&1; S2="$(snapshot "$NEW" "$W/columns15" | md5sum)"
[ "$S1" = "$S2" ] && pass "a second run changes nothing" || fail "a second run changed rows"

echo "── 8. restore ──"
columns "$NEW" > "$W/columns18"
"$PGBIN/pg_dump" "$NEW" -Fc -f "$W/new.dump"
psql "$(url postgres)" -q -c "create database third"
"$PGBIN/pg_restore" --no-owner -d "$THIRD" "$W/new.dump" 2>"$W/restore" || true
grep -vE 'schema "public" already exists|CREATE SCHEMA public|errors ignored|while PROCESSING TOC|from TOC entry' "$W/restore" | grep -q "error" && { fail "restore reported errors"; head -5 "$W/restore"; }
diff <(snapshot "$NEW" "$W/columns18") <(snapshot "$THIRD" "$W/columns18") >/dev/null && pass "the restored copy is identical ($(wc -l < "$W/columns18") tables)" || fail "the restored copy differs"
psql "$THIRD" -v ON_ERROR_STOP=1 -q -f supabase/ops/verify.sql > "$W/verify" 2>&1 && pass "verify.sql passes on the restored copy" || { fail "verify.sql on the restored copy"; grep -E "ERROR|FAILED" "$W/verify" | head -3; }

echo
[ "$FAILED" = 0 ] && echo "core cutover rehearsal: all checks passed" || { echo "core cutover rehearsal: FAILED"; exit 1; }
