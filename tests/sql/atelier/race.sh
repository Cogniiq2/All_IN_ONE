#!/usr/bin/env bash
# Oversell race: N concurrent buyers against one edition. The edition row lock
# in create_order_with_hold must serialise them so that exactly
# floor(capacity / quantity) succeed and the seats never exceed capacity.
set -euo pipefail
DB="${1:?usage: race.sh <database-url>}"
BUYERS="${BUYERS:-40}"
EDITION='55555555-5555-4555-8555-555555555555'

psql "$DB" -q -v ON_ERROR_STOP=1 <<SQL
insert into atelier.editions (id, slug, format_code, title_de, title_en, doors_at, starts_at, ends_at,
                              capacity, price_cents, vat_rate_bp, max_per_order, status, published_at)
values ('$EDITION', 'race-edition', 'session', 'Race', 'Race',
        now() + interval '5 days', now() + interval '5 days 30 minutes', now() + interval '5 days 3 hours',
        20, 5900, 1900, 6, 'published', now());
SQL

DIR="$(mktemp -d)"
for i in $(seq 1 "$BUYERS"); do
  (
    psql "$DB" -qtA -v ON_ERROR_STOP=1 -c "set role service_role; select (atelier.create_order_with_hold('$EDITION', 3, 'R', 'B$i', 'r$i@example.de', 'de', false, 'v', false)).order_number;" \
      > "$DIR/$i.out" 2> "$DIR/$i.err" && echo ok > "$DIR/$i.status" || echo fail > "$DIR/$i.status"
  ) &
done
wait

OK=$(grep -l '^ok$' "$DIR"/*.status | wc -l)
CAP=$(grep -l 'atelier:capacity' "$DIR"/*.err 2>/dev/null | wc -l)
OTHER=$(( BUYERS - OK - CAP ))
SEATS=$(psql "$DB" -qtA -c "select coalesce(sum(quantity),0) from atelier.orders where edition_id = '$EDITION' and status = 'pending'")
rm -rf "$DIR"
echo "race: $BUYERS buyers × 3 seats on capacity 20 → $OK orders, $CAP refused (capacity), $OTHER other errors, $SEATS seats held"
[ "$OK" -eq 6 ] && [ "$SEATS" -eq 18 ] && [ "$OTHER" -eq 0 ] || { echo "RACE FAILED" >&2; exit 1; }
echo "race: ok (no oversell)"
