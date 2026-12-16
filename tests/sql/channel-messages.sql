-- ════════════════════════════════════════════════════════════════════════════
-- REAL Postgres tests for 20261216120000_channel_guest_messages.sql.
--
-- Runs after tests/sql/concurrency.sql (helpers `t_intent`, `t_assert`).
-- Defaults of the units are used: prearrival 3 days, checkout notice 1 day,
-- post-stay 1 day after departure within 14 days. Berlin time throughout.
--
-- What is proven here:
--   • only ACTIVE reservations from the listed sources are planned; Booking.com,
--     requests/inquiries (provisional), cancelled and direct-linked stays are not
--   • one row per (stay, kind, stay date): replanning never duplicates
--   • welcome once; short-notice bookings get one message that day, not two
--   • daytime window: nothing is claimed at night, the row waits
--   • a claimed row is not claimed twice; a late completion is ignored
--   • a cancellation suppresses everything unsent, at planning and at claim
--   • a stay that moves: the old message is suppressed, a new one is planned
--   • a message more than a day late is suppressed as stale, never sent
--   • a 1-night stay gets no separate checkout message
--   • retryable failure backs off; non-retryable stays put until requeued
--   • the browser roles can neither read the ledger nor call the functions
-- ════════════════════════════════════════════════════════════════════════════

\set ON_ERROR_STOP on
set client_min_messages = notice;

insert into bolagio_units (slug, display_name, max_guests, currency, is_bookable)
values ('schulstrasse-i', 'Schulstraße I', 4, 'EUR', false),
       ('schulstrasse-ii', 'Schulstraße II', 4, 'EUR', false)
on conflict (slug) do nothing;

create or replace function t_res(p_ext text, p_slug text, p_in date, p_out date, p_class text, p_source text)
returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into bolagio_reservations (unit_id, provider, external_booking_id, provider_status, status_class, check_in, check_out, source)
  select id, 'beds24', p_ext, case p_class when 'active' then 'confirmed' when 'provisional' then 'request' else p_class end,
         p_class::bolagio_reservation_class, p_in, p_out, p_source::bolagio_reservation_source
  from bolagio_units where slug = p_slug returning id into v;
  return v;
end $$;

create or replace function t_cm(p_ext text, p_kind text) returns bolagio_channel_message_deliveries
language sql as $$
  select d.* from bolagio_channel_message_deliveries d
  where d.external_booking_id = p_ext and d.kind = p_kind
  order by (d.status = 'suppressed'), d.anchor_on desc, d.created_at desc limit 1
$$;

do $$
declare r jsonb; d bolagio_channel_message_deliveries; a uuid; v_intent uuid; v_id uuid;
begin
  delete from bolagio_channel_message_deliveries; delete from bolagio_turnover_events; delete from bolagio_turnovers;
  delete from bolagio_reservations;

  a := t_res('cm-a', 'schulstrasse-i',  date '2027-05-10', date '2027-05-14', 'active', 'airbnb');
  perform t_res('cm-b', 'schulstrasse-ii', date '2027-05-10', date '2027-05-14', 'active', 'booking_com');
  perform t_res('cm-c', 'schulstrasse-ii', date '2027-05-20', date '2027-05-22', 'provisional', 'airbnb');
  perform t_res('cm-d', 'schulstrasse-ii', date '2027-05-24', date '2027-05-26', 'cancelled', 'airbnb');
  v_intent := t_intent('BLG-CM0001', 'schulstrasse-ii', date '2027-06-01', date '2027-06-03');
  v_id := t_res('cm-e', 'schulstrasse-ii', date '2027-06-01', date '2027-06-03', 'active', 'airbnb');
  update bolagio_reservations set direct_intent_id = v_intent where id = v_id;

  -- 1 May, 12:00 Berlin
  r := bolagio_plan_channel_messages(array['airbnb'], '2027-05-01T10:00:00Z');
  perform t_assert((r->>'planned')::int = 1, 'one message planned: the welcome of the active Airbnb stay only');
  perform t_assert(not exists (select 1 from bolagio_channel_message_deliveries where external_booking_id in ('cm-b','cm-c','cm-d','cm-e')),
                   'nothing for Booking.com, a request, a cancellation or a direct-linked stay');
  d := t_cm('cm-a', 'welcome');
  perform t_assert(d.status = 'pending' and d.dedupe_key = 'beds24:cm-a:welcome:2027-05-10', 'welcome: pending, keyed on the stay');
  r := bolagio_plan_channel_messages(array['airbnb'], '2027-05-01T10:00:00Z');
  perform t_assert((r->>'planned')::int = 0, 'replanning the same day adds nothing');

  -- Claim, then a second claim finds nothing (lease held).
  r := bolagio_claim_channel_messages(10, 300, '2027-05-01T10:00:00Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 1 and r->'claimed'->0->>'kind' = 'welcome', 'the welcome is claimed');
  perform t_assert(r->'claimed'->0->>'checkInTime' = '14:00' and r->'claimed'->0->>'unitSlug' = 'schulstrasse-i', 'the claim carries the unit facts to render with');
  r := bolagio_claim_channel_messages(10, 300, '2027-05-01T10:01:00Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 0, 'a leased row is not claimed twice');
  perform t_assert(bolagio_complete_channel_message(d.id, 'sent', 'channel.welcome', '1', 'm-1', null, true, '2027-05-01T10:02:00Z'), 'completed as sent');
  perform t_assert(not bolagio_complete_channel_message(d.id, 'failed', null, null, null, 'late', true, '2027-05-01T10:03:00Z'), 'a late completion of a settled row is ignored');
  perform t_assert((t_cm('cm-a','welcome')).status = 'sent', 'still sent');
  r := bolagio_plan_channel_messages(array['airbnb'], '2027-05-02T10:00:00Z');
  perform t_assert((r->>'planned')::int = 0, 'no second welcome on a later day');

  -- Pre-arrival: 7 May (check-in − 3). Planned once across the window.
  r := bolagio_plan_channel_messages(array['airbnb'], '2027-05-07T10:00:00Z');
  perform t_assert((r->>'planned')::int = 1 and (t_cm('cm-a','prearrival')).due_on = date '2027-05-07', 'prearrival planned on check-in − 3');
  r := bolagio_plan_channel_messages(array['airbnb'], '2027-05-08T10:00:00Z');
  perform t_assert((r->>'planned')::int = 0, 'prearrival is not planned again the next day');

  -- Night: 7 May 22:30 Berlin → nothing claimed, still pending.
  r := bolagio_claim_channel_messages(10, 300, '2027-05-07T20:30:00Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 0 and (t_cm('cm-a','prearrival')).status = 'pending', 'no message at night; it waits');
  -- Next morning, 10:00 Berlin: one day late is still allowed.
  r := bolagio_claim_channel_messages(10, 300, '2027-05-08T08:00:00Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 1, 'claimed the next morning');
  d := t_cm('cm-a','prearrival');
  -- Retryable failure → back-off, not claimable at once, claimable later.
  perform bolagio_complete_channel_message(d.id, 'failed', 'channel.prearrival', '1', null, 'beds24 unavailable', true, '2027-05-08T08:00:10Z');
  r := bolagio_claim_channel_messages(10, 300, '2027-05-08T08:00:20Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 0, 'a retryable failure backs off');
  r := bolagio_claim_channel_messages(10, 300, '2027-05-08T09:00:00Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 1 and (r->'claimed'->0->>'attempt')::int = 2, 'retried after the back-off, attempt 2');
  perform bolagio_complete_channel_message(d.id, 'sent', 'channel.prearrival', '1', 'm-2', null, true, '2027-05-08T09:00:05Z');

  -- Check-in day.
  r := bolagio_plan_channel_messages(array['airbnb'], '2027-05-10T07:00:00Z');
  perform t_assert((t_cm('cm-a','checkin')).due_on = date '2027-05-10', 'checkin planned on the arrival day');
  -- Not claimed before 09:00 Berlin (07:00Z = 09:00 CEST → allowed; 06:30Z is not).
  r := bolagio_claim_channel_messages(10, 300, '2027-05-10T06:30:00Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 0, 'not before 09:00 local');
  -- Missed the whole arrival day → stale, suppressed, never sent.
  r := bolagio_claim_channel_messages(10, 300, '2027-05-11T08:00:00Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 0 and (t_cm('cm-a','checkin')).status = 'suppressed'
                   and (t_cm('cm-a','checkin')).last_error = 'stale', 'a check-in message is never sent after the arrival day');

  -- Checkout notice: 13 May (check-out 14 − 1).
  r := bolagio_plan_channel_messages(array['airbnb'], '2027-05-13T10:00:00Z');
  perform t_assert((t_cm('cm-a','checkout')).due_on = date '2027-05-13', 'checkout planned the day before departure');
  -- Post-stay: 15 May.
  r := bolagio_plan_channel_messages(array['airbnb'], '2027-05-15T10:00:00Z');
  perform t_assert((t_cm('cm-a','post_stay')).due_on = date '2027-05-15', 'post-stay planned the day after departure');
  perform t_assert((select count(*) from bolagio_channel_message_deliveries where external_booking_id = 'cm-a') = 5, 'five messages for one stay, no more');

  -- A 1-night stay: no separate checkout message.
  perform t_res('cm-f', 'schulstrasse-ii', date '2027-07-01', date '2027-07-02', 'active', 'airbnb');
  r := bolagio_plan_channel_messages(array['airbnb'], '2027-07-01T10:00:00Z');
  perform t_assert((t_cm('cm-f','checkout')).id is null, '1-night stay: no checkout message');
  perform t_assert((t_cm('cm-f','checkin')).id is not null, '1-night stay: checkin message planned');

  -- Short notice: booked 2 days before arrival → prearrival only, no welcome.
  perform t_res('cm-g', 'schulstrasse-ii', date '2027-07-12', date '2027-07-15', 'active', 'airbnb');
  r := bolagio_plan_channel_messages(array['airbnb'], '2027-07-10T10:00:00Z');
  perform t_assert((t_cm('cm-g','welcome')).id is null and (t_cm('cm-g','prearrival')).id is not null, 'short notice: one message (prearrival), not two');

  -- Cancellation: unsent messages are suppressed, at planning…
  perform t_res('cm-h', 'schulstrasse-ii', date '2027-08-10', date '2027-08-14', 'active', 'airbnb');
  r := bolagio_plan_channel_messages(array['airbnb'], '2027-07-20T10:00:00Z');
  perform t_assert((t_cm('cm-h','welcome')).status = 'pending', 'cm-h welcome pending');
  update bolagio_reservations set status_class = 'cancelled', provider_status = 'cancelled' where external_booking_id = 'cm-h';
  r := bolagio_plan_channel_messages(array['airbnb'], '2027-07-20T10:05:00Z');
  perform t_assert((t_cm('cm-h','welcome')).status = 'suppressed' and (t_cm('cm-h','welcome')).last_error = 'stay is cancelled', 'a cancellation suppresses the unsent welcome');
  -- …and at claim time, if the planner has not run since.
  perform t_res('cm-i', 'schulstrasse-ii', date '2027-09-10', date '2027-09-14', 'active', 'airbnb');
  r := bolagio_plan_channel_messages(array['airbnb'], '2027-08-20T10:00:00Z');
  update bolagio_reservations set status_class = 'cancelled', provider_status = 'cancelled' where external_booking_id = 'cm-i';
  r := bolagio_claim_channel_messages(10, 300, '2027-08-20T10:01:00Z');
  perform t_assert(not exists (select 1 from jsonb_array_elements(r->'claimed') e where e->>'externalBookingId' = 'cm-i')
                   and (t_cm('cm-i','welcome')).status = 'suppressed', 'the claim re-reads the stay and suppresses a cancelled one');

  -- A stay that moves: old prearrival suppressed, new one planned for the new date.
  perform t_res('cm-j', 'schulstrasse-ii', date '2027-10-05', date '2027-10-08', 'active', 'airbnb');
  r := bolagio_plan_channel_messages(array['airbnb'], '2027-10-02T10:00:00Z');
  perform t_assert((t_cm('cm-j','prearrival')).status = 'pending', 'cm-j prearrival pending');
  update bolagio_reservations set check_in = date '2027-10-04', check_out = date '2027-10-08' where external_booking_id = 'cm-j';
  r := bolagio_plan_channel_messages(array['airbnb'], '2027-10-02T10:05:00Z');
  perform t_assert((select status from bolagio_channel_message_deliveries where dedupe_key = 'beds24:cm-j:prearrival:2027-10-05') = 'suppressed',
                   'the prearrival for the old arrival date is suppressed');
  perform t_assert((select status from bolagio_channel_message_deliveries where dedupe_key = 'beds24:cm-j:prearrival:2027-10-04') = 'pending',
                   'a prearrival for the new arrival date is planned');

  -- Non-retryable failure: never claimed again until an operator requeues it.
  r := bolagio_claim_channel_messages(10, 300, '2027-10-02T10:06:00Z');
  d := t_cm('cm-j','prearrival');
  perform bolagio_complete_channel_message(d.id, 'failed', null, null, null, 'access instructions not configured', false, '2027-10-02T10:06:10Z');
  r := bolagio_claim_channel_messages(10, 300, '2027-10-02T13:00:00Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 0, 'a non-retryable failure is not retried by itself');
  perform t_assert(bolagio_requeue_channel_message(d.id, 'operator@example.com'), 'an operator can requeue it');
  r := bolagio_claim_channel_messages(10, 300, '2027-10-02T13:01:00Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 1, 'requeued → claimable');

  -- The scheduler heartbeat accepts the new job name.
  insert into bolagio_scheduler_runs (job, started_at, finished_at, ok) values ('channel_messages', now(), now(), true);
  perform t_assert(true, 'scheduler accepts the channel_messages job');

  delete from bolagio_scheduler_runs where job = 'channel_messages';
  delete from bolagio_channel_message_deliveries; delete from bolagio_reservations where external_booking_id like 'cm-%';
  delete from bolagio_booking_intents where id = v_intent;
end $$;

-- The browser roles see nothing and can call nothing.
do $$ begin
  perform t_assert(not has_table_privilege('anon', 'public.bolagio_channel_message_deliveries', 'select'), 'anon cannot read the channel message ledger');
  perform t_assert(not has_table_privilege('authenticated', 'public.bolagio_channel_message_deliveries', 'select'), 'authenticated cannot read the channel message ledger');
  perform t_assert(not has_function_privilege('anon', 'bolagio_claim_channel_messages(integer,integer,timestamptz,time,time)', 'execute'), 'anon cannot claim');
  perform t_assert(not has_function_privilege('anon', 'bolagio_plan_channel_messages(text[],timestamptz)', 'execute'), 'anon cannot plan');
  perform t_assert(has_function_privilege('service_role', 'bolagio_complete_channel_message(uuid,text,text,text,text,text,boolean,timestamptz)', 'execute'), 'service_role can complete');
end $$;

drop function t_res(text, text, date, date, text, text);
drop function t_cm(text, text);

\echo '════════ channel message tests passed ════════'
