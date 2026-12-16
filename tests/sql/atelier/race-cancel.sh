#!/usr/bin/env bash
# A-01 race: Stripe confirms N payments for one evening while an operator
# cancels it. confirm_order_paid and cancel_edition both lock the edition row
# first, so every payment is decided either wholly before the cancellation
# (tickets issued, and the cancellation then queues that guest's
# event_cancelled email) or wholly after it (requires_review with reason
# edition_not_published and zero tickets). Never a ticket for a cancelled
# evening without its cancellation email; never a deadlock.
set -euo pipefail
DB="${1:?usage: race-cancel.sh <database-url>}"
N="${PAYERS:-20}"
EDITION='66666666-6666-4666-8666-666666666666'

psql "$DB" -q -v ON_ERROR_STOP=1 <<SQL
insert into atelier.editions (id, slug, format_code, title_de, title_en, doors_at, starts_at, ends_at,
                              capacity, price_cents, vat_rate_bp, max_per_order, status)
values ('$EDITION', 'race-cancel-edition', 'session', 'Race', 'Race',
        now() + interval '6 days', now() + interval '6 days 30 minutes', now() + interval '6 days 3 hours',
        40, 5900, 1900, 6, 'published');
set role service_role;
do \$\$
declare o atelier.orders;
begin
  for i in 1..$N loop
    o := atelier.create_order_with_hold('$EDITION', 1, 'R', 'C' || i, 'rc' || i || '@example.invalid', 'de', false, 'v', false);
    perform atelier.attach_checkout_session(o.id, 'cs_test_racecancel' || i);
  end loop;
end \$\$;
SQL

DIR="$(mktemp -d)"
for i in $(seq 1 "$N"); do
  (
    psql "$DB" -qtA -v ON_ERROR_STOP=1 -c "set role service_role; select atelier.confirm_order_paid('cs_test_racecancel$i', 5900, 'eur', 'pi_race_cancel_$i', false)->>'outcome';" \
      > "$DIR/$i.out" 2> "$DIR/$i.err" && echo ok > "$DIR/$i.status" || echo fail > "$DIR/$i.status"
  ) &
  if [ "$i" = "$(( N / 2 ))" ]; then
    ( psql "$DB" -qtA -v ON_ERROR_STOP=1 -c "set role service_role; select atelier.cancel_edition('$EDITION', 'ops@example.invalid', 'race')->>'outcome';" \
        > "$DIR/cancel.out" 2> "$DIR/cancel.err" && echo ok > "$DIR/cancel.status" || echo fail > "$DIR/cancel.status" ) &
  fi
done
wait

FAILED_CALLS=$( (grep -l '^fail$' "$DIR"/*.status 2>/dev/null || true) | wc -l)
[ "$FAILED_CALLS" -eq 0 ] || { echo "RACE-CANCEL: $FAILED_CALLS calls failed:" >&2; cat "$DIR"/*.err >&2; rm -rf "$DIR"; exit 1; }
rm -rf "$DIR"

R=$(psql "$DB" -qtA -F' ' -c "
select
  (select status from atelier.editions where id = '$EDITION'),
  count(*) filter (where o.status = 'paid'),
  count(*) filter (where o.status = 'requires_review' and o.review_reason = 'edition_not_published'),
  count(*) filter (where o.status = 'paid' and (select count(*) from atelier.tickets t where t.order_id = o.id) = 1
                     and exists (select 1 from atelier.email_outbox x where x.order_id = o.id and x.kind = 'event_cancelled')),
  count(*) filter (where o.status = 'requires_review' and not exists (select 1 from atelier.tickets t where t.order_id = o.id)),
  count(*)
from atelier.orders o where o.edition_id = '$EDITION'")
read -r ED PAID REVIEW PAID_OK REVIEW_OK TOTAL <<< "$R"
echo "race-cancel: $N payments racing a cancellation → $PAID issued before it (all with the cancellation email), $REVIEW sent to review after it (no tickets)"
[ "$ED" = "cancelled" ] && [ "$TOTAL" -eq "$N" ] && [ $(( PAID + REVIEW )) -eq "$N" ] \
  && [ "$PAID_OK" -eq "$PAID" ] && [ "$REVIEW_OK" -eq "$REVIEW" ] || { echo "RACE-CANCEL FAILED: $R" >&2; exit 1; }
echo "race-cancel: ok (no ticket for a cancelled evening without its cancellation email, no deadlock)"
