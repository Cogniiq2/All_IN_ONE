#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════════
# EIGHT WORKERS, ONE QUEUE. Eight concurrent passes claim from the same set of
# due channel messages in overlapping transactions. Every row must be claimed
# by exactly one worker, with one attempt, and only the token that claimed a
# row may mark it as being sent. Proven under genuine concurrency.
# ════════════════════════════════════════════════════════════════════════════
set -uo pipefail
TEST="${1:?usage: race-channel-messages.sh <database-url>}"
WORK="$(mktemp -d)"

psql "$TEST" -q -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
delete from bolagio_channel_message_deliveries;
delete from bolagio_reservations where external_booking_id like 'race-cm-%';
insert into bolagio_reservations (unit_id, provider, external_booking_id, provider_status, status_class, check_in, check_out, source, provider_created_at)
select u.id, 'beds24', 'race-cm-' || g, 'confirmed', 'active', date '2027-09-20', date '2027-09-22', 'airbnb', '2027-09-20T05:00:00Z'
from bolagio_units u, generate_series(1, 12) g where u.slug = case when g % 2 = 0 then 'schulstrasse-i' else 'schulstrasse-ii' end;
select bolagio_plan_channel_messages(array['airbnb'], '2027-09-20T08:00:00Z', '2027-09-01T00:00:00Z');
SQL

claim() {
  psql "$TEST" -q -At -v ON_ERROR_STOP=1 <<'SQL' 2>/dev/null
begin;
select pg_sleep(0.1);
select e->>'id' || ' ' || (e->>'claimToken') from jsonb_array_elements(bolagio_claim_channel_messages(4, 300, '2027-09-20T08:00:00Z')->'claimed') e;
select pg_sleep(0.3);
commit;
SQL
}

for i in 1 2 3 4 5 6 7 8; do claim > "$WORK/w$i.txt" & done
wait

CLAIMED=$(cat "$WORK"/w*.txt | grep -c . || true)
DISTINCT=$(cat "$WORK"/w*.txt | awk '{print $1}' | sort -u | grep -c . || true)
ROWS=$(psql "$TEST" -Atc "select count(*) from bolagio_channel_message_deliveries where external_booking_id like 'race-cm-%'")
MULTI=$(psql "$TEST" -Atc "select count(*) from bolagio_channel_message_deliveries where external_booking_id like 'race-cm-%' and attempts <> 1")
# A foreign token (another worker's) must never mark a row: pair every
# claimed row with the token of a DIFFERENT row and try.
cat "$WORK"/w*.txt | grep . > "$WORK/all.txt"
FOREIGN=$(psql "$TEST" -q -At -v ON_ERROR_STOP=1 <<SQL | tail -1
set client_min_messages = warning;
create temp table claims (id uuid, tok uuid);
\copy claims from '$WORK/all.txt' with (format text, delimiter ' ')
select count(*) filter (where bolagio_mark_channel_message_posting(a.id, b.tok, repeat('b', 64), '2027-09-20T08:00:30Z'))
from claims a join claims b on b.id <> a.id;
SQL
)
rm -rf "$WORK"
psql "$TEST" -q -c "delete from bolagio_channel_message_deliveries; delete from bolagio_reservations where external_booking_id like 'race-cm-%'" >/dev/null

if [ "$CLAIMED" = "$ROWS" ] && [ "$DISTINCT" = "$ROWS" ] && [ "$MULTI" = "0" ] && [ "$FOREIGN" = "0" ]; then
  echo "ok — 8 concurrent workers claimed $ROWS channel messages exactly once each, one attempt each; no worker could mark another's row"
  exit 0
fi
echo "ERROR: claimed=$CLAIMED distinct=$DISTINCT rows=$ROWS multi-attempt=$MULTI foreign-marks=$FOREIGN"
exit 1
