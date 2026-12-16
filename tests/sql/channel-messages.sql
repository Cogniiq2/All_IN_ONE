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

-- A planner pass as production runs it: messaging enabled since 1 Jan 2027,
-- and every reservation first seen by this pass counts as booked an hour ago
-- (what a fresh Beds24 import looks like).
create or replace function t_plan(p_now timestamptz) returns jsonb
language plpgsql as $$
begin
  update bolagio_reservations set provider_created_at = p_now - interval '1 hour' where provider_created_at is null;
  return bolagio_plan_channel_messages(array['airbnb'], p_now, '2027-01-01T00:00:00Z');
end $$;

create or replace function t_tok(p_id uuid) returns uuid
language sql as $$ select claim_token from bolagio_channel_message_deliveries where id = p_id $$;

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
  r := t_plan('2027-05-01T10:00:00Z');
  perform t_assert((r->>'planned')::int = 1, 'one message planned: the welcome of the active Airbnb stay only');
  perform t_assert(not exists (select 1 from bolagio_channel_message_deliveries where external_booking_id in ('cm-b','cm-c','cm-d','cm-e')),
                   'nothing for Booking.com, a request, a cancellation or a direct-linked stay');
  d := t_cm('cm-a', 'welcome');
  perform t_assert(d.status = 'pending' and d.dedupe_key = 'beds24:cm-a:welcome:2027-05-10', 'welcome: pending, keyed on the stay');
  r := t_plan('2027-05-01T10:00:00Z');
  perform t_assert((r->>'planned')::int = 0, 'replanning the same day adds nothing');

  -- Claim, then a second claim finds nothing (lease held).
  r := bolagio_claim_channel_messages(10, 300, '2027-05-01T10:00:00Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 1 and r->'claimed'->0->>'kind' = 'welcome', 'the welcome is claimed');
  perform t_assert(r->'claimed'->0->>'checkInTime' = '14:00' and r->'claimed'->0->>'unitSlug' = 'schulstrasse-i', 'the claim carries the unit facts to render with');
  r := bolagio_claim_channel_messages(10, 300, '2027-05-01T10:01:00Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 0, 'a leased row is not claimed twice');
  perform t_assert(bolagio_complete_channel_message(d.id, t_tok(d.id), 'sent', 'channel.welcome', '1', 'm-1', null, true, '2027-05-01T10:02:00Z'), 'completed as sent');
  perform t_assert(not bolagio_complete_channel_message(d.id, t_tok(d.id), 'failed', null, null, null, 'late', true, '2027-05-01T10:03:00Z'), 'a late completion of a settled row is ignored');
  perform t_assert((t_cm('cm-a','welcome')).status = 'sent', 'still sent');
  r := t_plan('2027-05-02T10:00:00Z');
  perform t_assert((r->>'planned')::int = 0, 'no second welcome on a later day');

  -- Pre-arrival: 7 May (check-in − 3). Planned once across the window.
  r := t_plan('2027-05-07T10:00:00Z');
  perform t_assert((r->>'planned')::int = 1 and (t_cm('cm-a','prearrival')).due_on = date '2027-05-07', 'prearrival planned on check-in − 3');
  r := t_plan('2027-05-08T10:00:00Z');
  perform t_assert((r->>'planned')::int = 0, 'prearrival is not planned again the next day');

  -- Night: 7 May 22:30 Berlin → nothing claimed, still pending.
  r := bolagio_claim_channel_messages(10, 300, '2027-05-07T20:30:00Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 0 and (t_cm('cm-a','prearrival')).status = 'pending', 'no message at night; it waits');
  -- Next morning, 10:00 Berlin: one day late is still allowed.
  r := bolagio_claim_channel_messages(10, 300, '2027-05-08T08:00:00Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 1, 'claimed the next morning');
  d := t_cm('cm-a','prearrival');
  -- Retryable failure → back-off, not claimable at once, claimable later.
  perform bolagio_complete_channel_message(d.id, t_tok(d.id), 'failed', 'channel.prearrival', '1', null, 'beds24 unavailable', true, '2027-05-08T08:00:10Z');
  r := bolagio_claim_channel_messages(10, 300, '2027-05-08T08:00:20Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 0, 'a retryable failure backs off');
  r := bolagio_claim_channel_messages(10, 300, '2027-05-08T09:00:00Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 1 and (r->'claimed'->0->>'attempt')::int = 2, 'retried after the back-off, attempt 2');
  perform bolagio_complete_channel_message(d.id, t_tok(d.id), 'sent', 'channel.prearrival', '1', 'm-2', null, true, '2027-05-08T09:00:05Z');

  -- Check-in day.
  r := t_plan('2027-05-10T07:00:00Z');
  perform t_assert((t_cm('cm-a','checkin')).due_on = date '2027-05-10', 'checkin planned on the arrival day');
  -- The check-in message has its own window: from 07:00 local (04:30Z = 06:30 CEST is too early).
  r := bolagio_claim_channel_messages(10, 300, '2027-05-10T04:30:00Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 0, 'check-in: not before 07:00 local');
  -- Missed the whole arrival day → stale, suppressed, never sent.
  r := bolagio_claim_channel_messages(10, 300, '2027-05-11T08:00:00Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 0 and (t_cm('cm-a','checkin')).status = 'suppressed'
                   and (t_cm('cm-a','checkin')).last_error = 'stale', 'a check-in message is never sent after the arrival day');

  -- Checkout notice: 13 May (check-out 14 − 1).
  r := t_plan('2027-05-13T10:00:00Z');
  perform t_assert((t_cm('cm-a','checkout')).due_on = date '2027-05-13', 'checkout planned the day before departure');
  -- Post-stay: 15 May.
  r := t_plan('2027-05-15T10:00:00Z');
  perform t_assert((t_cm('cm-a','post_stay')).due_on = date '2027-05-15', 'post-stay planned the day after departure');
  perform t_assert((select count(*) from bolagio_channel_message_deliveries where external_booking_id = 'cm-a') = 5, 'five messages for one stay, no more');

  -- A 1-night stay: no separate checkout message.
  perform t_res('cm-f', 'schulstrasse-ii', date '2027-07-01', date '2027-07-02', 'active', 'airbnb');
  r := t_plan('2027-07-01T10:00:00Z');
  perform t_assert((t_cm('cm-f','checkout')).id is null, '1-night stay: no checkout message');
  perform t_assert((t_cm('cm-f','checkin')).id is not null, '1-night stay: checkin message planned');

  -- Short notice: booked 2 days before arrival → prearrival only, no welcome.
  perform t_res('cm-g', 'schulstrasse-ii', date '2027-07-12', date '2027-07-15', 'active', 'airbnb');
  r := t_plan('2027-07-10T10:00:00Z');
  perform t_assert((t_cm('cm-g','welcome')).id is null and (t_cm('cm-g','prearrival')).id is not null, 'short notice: one message (prearrival), not two');

  -- Cancellation: unsent messages are suppressed, at planning…
  perform t_res('cm-h', 'schulstrasse-ii', date '2027-08-10', date '2027-08-14', 'active', 'airbnb');
  r := t_plan('2027-07-20T10:00:00Z');
  perform t_assert((t_cm('cm-h','welcome')).status = 'pending', 'cm-h welcome pending');
  update bolagio_reservations set status_class = 'cancelled', provider_status = 'cancelled' where external_booking_id = 'cm-h';
  r := t_plan('2027-07-20T10:05:00Z');
  perform t_assert((t_cm('cm-h','welcome')).status = 'suppressed' and (t_cm('cm-h','welcome')).last_error = 'stay is cancelled', 'a cancellation suppresses the unsent welcome');
  -- …and at claim time, if the planner has not run since.
  perform t_res('cm-i', 'schulstrasse-ii', date '2027-09-10', date '2027-09-14', 'active', 'airbnb');
  r := t_plan('2027-08-20T10:00:00Z');
  update bolagio_reservations set status_class = 'cancelled', provider_status = 'cancelled' where external_booking_id = 'cm-i';
  r := bolagio_claim_channel_messages(10, 300, '2027-08-20T10:01:00Z');
  perform t_assert(not exists (select 1 from jsonb_array_elements(r->'claimed') e where e->>'externalBookingId' = 'cm-i')
                   and (t_cm('cm-i','welcome')).status = 'suppressed', 'the claim re-reads the stay and suppresses a cancelled one');

  -- A stay that moves: old prearrival suppressed, new one planned for the new date.
  perform t_res('cm-j', 'schulstrasse-ii', date '2027-10-05', date '2027-10-08', 'active', 'airbnb');
  r := t_plan('2027-10-02T10:00:00Z');
  perform t_assert((t_cm('cm-j','prearrival')).status = 'pending', 'cm-j prearrival pending');
  update bolagio_reservations set check_in = date '2027-10-04', check_out = date '2027-10-08' where external_booking_id = 'cm-j';
  r := t_plan('2027-10-02T10:05:00Z');
  perform t_assert((select status from bolagio_channel_message_deliveries where dedupe_key = 'beds24:cm-j:prearrival:2027-10-05') = 'suppressed',
                   'the prearrival for the old arrival date is suppressed');
  perform t_assert((select status from bolagio_channel_message_deliveries where dedupe_key = 'beds24:cm-j:prearrival:2027-10-04') = 'pending',
                   'a prearrival for the new arrival date is planned');

  -- Non-retryable failure: never claimed again until an operator requeues it.
  r := bolagio_claim_channel_messages(10, 300, '2027-10-02T10:06:00Z');
  d := t_cm('cm-j','prearrival');
  perform bolagio_complete_channel_message(d.id, t_tok(d.id), 'failed', null, null, null, 'access instructions not configured', false, '2027-10-02T10:06:10Z');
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

-- ════════════════════════════════════════════════════════════════════════════
-- HARDENING (send state, reconciliation, late check-in, DST, backlog, attention)
-- ════════════════════════════════════════════════════════════════════════════
do $$
declare r jsonb; d bolagio_channel_message_deliveries; v_tok uuid; v_tok2 uuid; v_id uuid; v_res uuid; x text;
        h1 text := repeat('a', 64);
begin
  delete from bolagio_channel_message_deliveries; delete from bolagio_turnover_events; delete from bolagio_turnovers;
  delete from bolagio_reservations;
  insert into bolagio_unit_integrations (unit_id, provider, external_property_id, external_room_id, enabled)
  select id, 'beds24', case slug when 'schulstrasse-i' then '354659' else '354658' end,
         case slug when 'schulstrasse-i' then '731147' else '731146' end, true
  from bolagio_units where slug in ('schulstrasse-i','schulstrasse-ii')
  on conflict do nothing;

  -- ── Apartment identity travels with the claim ──────────────────────────
  v_res := t_res('hx-a', 'schulstrasse-ii', date '2027-06-10', date '2027-06-12', 'active', 'airbnb');
  update bolagio_reservations set external_property_id = '354658', external_room_id = '731146' where id = v_res;
  r := t_plan('2027-06-10T08:00:00Z');
  r := bolagio_claim_channel_messages(10, 300, '2027-06-10T08:00:00Z');
  perform t_assert(r->'claimed'->0->>'kind' = 'checkin'
                   and r->'claimed'->0->>'reservationRoomId' = '731146' and r->'claimed'->0->>'unitRoomId' = '731146'
                   and r->'claimed'->0->>'unitPropertyId' = '354658', 'the claim carries both sides of the apartment identity (Apartment II: 731146)');
  v_id := (r->'claimed'->0->>'id')::uuid; v_tok := (r->'claimed'->0->>'claimToken')::uuid;

  -- ── The point of no return needs the live lease ────────────────────────
  perform t_assert(not bolagio_mark_channel_message_posting(v_id, gen_random_uuid(), h1, '2027-06-10T08:00:05Z'), 'a foreign token cannot mark the send');
  perform t_assert(not bolagio_mark_channel_message_posting(v_id, v_tok, 'not-a-hash', '2027-06-10T08:00:05Z'), 'a malformed hash is refused');
  perform t_assert(bolagio_mark_channel_message_posting(v_id, v_tok, h1, '2027-06-10T08:00:05Z'), 'the holder marks the send as started');
  perform t_assert(not bolagio_mark_channel_message_posting(v_id, v_tok, h1, '2027-06-10T08:00:06Z'), 'a send is marked started only once');
  perform t_assert(not bolagio_complete_channel_message(v_id, gen_random_uuid(), 'sent', null, null, null, null, true, '2027-06-10T08:00:07Z'), 'a foreign token cannot settle');

  -- ── Worker dies after the POST started: lease lapses → uncertain, never resent ──
  r := bolagio_claim_channel_messages(10, 300, '2027-06-10T08:06:00Z');
  d := t_cm('hx-a','checkin');
  perform t_assert(jsonb_array_length(r->'claimed') = 0 and (r->>'uncertain')::int = 1 and d.status = 'uncertain' and not d.retryable,
                   'a lapsed lease after the send started becomes uncertain and is NOT claimed for sending');
  perform t_assert(d.text_sha256 = h1 and d.post_started_at = '2027-06-10T08:00:05Z', 'the hash and start time are kept for reconciliation');
  perform t_assert(not bolagio_complete_channel_message(v_id, v_tok, 'sent', null, null, 'late', null, true, '2027-06-10T08:06:10Z'), 'the dead worker''s late completion is ignored');
  r := bolagio_claim_channel_messages(10, 300, '2027-06-10T12:00:00Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 0, 'an uncertain row is never claimed for sending, however long it waits');

  -- ── Reconciliation ─────────────────────────────────────────────────────
  r := bolagio_claim_channel_reconciliations(10, 120, '2027-06-10T08:06:00Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 1 and r->'claimed'->0->>'textSha256' = h1, 'the uncertain row is offered for reconciliation, with its hash');
  v_tok2 := (r->'claimed'->0->>'claimToken')::uuid;
  r := bolagio_claim_channel_reconciliations(10, 120, '2027-06-10T08:06:01Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 0, 'a reconciliation is leased: never two readers at once');
  perform t_assert(bolagio_settle_channel_reconciliation(v_id, gen_random_uuid(), true, true, null, '2027-06-10T08:06:02Z') = 'ignored', 'a foreign token cannot settle a reconciliation');
  perform t_assert(bolagio_settle_channel_reconciliation(v_id, v_tok2, true, false, null, '2027-06-10T08:06:02Z') = 'waiting', 'not found yet, still young → waiting');
  perform t_assert((t_cm('hx-a','checkin')).status = 'uncertain', 'still uncertain');
  r := bolagio_claim_channel_reconciliations(10, 120, '2027-06-10T08:08:00Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 0, 'the next look waits five minutes');
  r := bolagio_claim_channel_reconciliations(10, 120, '2027-06-10T08:12:00Z');
  v_tok2 := (r->'claimed'->0->>'claimToken')::uuid;
  perform t_assert(bolagio_settle_channel_reconciliation(v_id, v_tok2, false, false, null, '2027-06-10T08:12:01Z') = 'waiting', 'an unreadable thread is never "not there"');
  r := bolagio_claim_channel_reconciliations(10, 120, '2027-06-10T08:18:00Z');
  v_tok2 := (r->'claimed'->0->>'claimToken')::uuid;
  perform t_assert(bolagio_settle_channel_reconciliation(v_id, v_tok2, true, true, 'm-77', '2027-06-10T08:18:01Z') = 'sent', 'found in the thread → sent');
  d := t_cm('hx-a','checkin');
  perform t_assert(d.status = 'sent' and d.sent_at = '2027-06-10T08:00:05Z' and d.provider_message_id = 'm-77', 'sent, dated when the POST started');

  -- ── Not found after the window → failed for a person; requeue is the only resend ──
  v_res := t_res('hx-b', 'schulstrasse-i', date '2027-06-20', date '2027-06-23', 'active', 'airbnb');
  update bolagio_reservations set external_property_id = '354659', external_room_id = '731147' where id = v_res;
  r := t_plan('2027-06-20T08:00:00Z');
  r := bolagio_claim_channel_messages(10, 300, '2027-06-20T08:00:00Z');
  v_id := (r->'claimed'->0->>'id')::uuid; v_tok := (r->'claimed'->0->>'claimToken')::uuid;
  perform t_assert(r->'claimed'->0->>'unitRoomId' = '731147', 'Apartment I maps to 731147');
  perform bolagio_mark_channel_message_posting(v_id, v_tok, h1, '2027-06-20T08:00:01Z');
  perform t_assert(bolagio_complete_channel_message(v_id, v_tok, 'uncertain', 'channel.checkin', '1', null, 'timeout', true, '2027-06-20T08:00:31Z'), 'a timed-out POST is settled as uncertain');
  perform t_assert((t_cm('hx-b','checkin')).status = 'uncertain' and not (t_cm('hx-b','checkin')).retryable, 'uncertain, not retryable');
  r := bolagio_claim_channel_reconciliations(10, 120, '2027-06-20T08:40:00Z');
  v_tok2 := (r->'claimed'->0->>'claimToken')::uuid;
  perform t_assert(bolagio_settle_channel_reconciliation(v_id, v_tok2, true, false, null, '2027-06-20T08:40:01Z') = 'failed', 'not found after 30 minutes → failed for a person');
  d := t_cm('hx-b','checkin');
  perform t_assert(d.status = 'failed' and not d.retryable, 'failed, never retried by itself');
  r := bolagio_channel_message_attention(array['airbnb'], '2027-06-20T08:41:00Z');
  perform t_assert(exists (select 1 from jsonb_array_elements(r) e where e->>'externalBookingId' = 'hx-b' and (e->>'urgent')::boolean),
                   'an unconfirmed check-in message on the arrival day is URGENT attention');
  perform t_assert(bolagio_requeue_channel_message(v_id, 'operator@example.com'), 'an operator can requeue it');
  d := t_cm('hx-b','checkin');
  perform t_assert(d.status = 'pending' and d.post_started_at is null and d.text_sha256 is null, 'requeue clears the send mark');

  -- A "failed" outcome (nothing sent: 429) clears the mark; the retry is a fresh send.
  r := bolagio_claim_channel_messages(10, 300, '2027-06-20T09:00:00Z');
  v_tok := (r->'claimed'->0->>'claimToken')::uuid;
  perform bolagio_mark_channel_message_posting(v_id, v_tok, h1, '2027-06-20T09:00:01Z');
  perform bolagio_complete_channel_message(v_id, v_tok, 'failed', null, null, null, 'rate limited', true, '2027-06-20T09:00:02Z');
  d := t_cm('hx-b','checkin');
  perform t_assert(d.status = 'failed' and d.retryable and d.post_started_at is null, 'a proven non-send is retryable, its mark cleared');
  perform t_assert(not bolagio_complete_channel_message(v_id, v_tok, 'uncertain', null, null, null, 'x', true, '2027-06-20T09:00:03Z'), 'uncertain is refused when the row is no longer held');

  -- ── Lease lapses BEFORE the POST: reclaimed; the stale worker cannot mark ──
  delete from bolagio_channel_message_deliveries; delete from bolagio_reservations;
  v_res := t_res('hx-c', 'schulstrasse-i', date '2027-07-05', date '2027-07-08', 'active', 'airbnb');
  r := t_plan('2027-07-05T08:00:00Z');
  r := bolagio_claim_channel_messages(10, 60, '2027-07-05T08:00:00Z');
  v_id := (r->'claimed'->0->>'id')::uuid; v_tok := (r->'claimed'->0->>'claimToken')::uuid;
  r := bolagio_claim_channel_messages(10, 60, '2027-07-05T08:02:00Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 1 and (r->'claimed'->0->>'attempt')::int = 2, 'a lapsed lease with nothing posted is claimed again');
  v_tok2 := (r->'claimed'->0->>'claimToken')::uuid;
  perform t_assert(not bolagio_mark_channel_message_posting(v_id, v_tok, h1, '2027-07-05T08:02:01Z'), 'the slow first worker can no longer start a send');
  perform t_assert(bolagio_mark_channel_message_posting(v_id, v_tok2, h1, '2027-07-05T08:02:01Z'), 'only the current holder can');
  perform t_assert(not bolagio_mark_channel_message_posting(v_id, v_tok2, h1, '2027-07-05T08:04:00Z'), 'nor once its own lease has lapsed');

  -- ── Late-evening and same-day bookings: check-in instructions until midnight ──
  delete from bolagio_channel_message_deliveries; delete from bolagio_reservations;
  -- 3 Nov 2027 (CET, after the October change), booked 22:40 local for tonight.
  perform t_res('hx-late', 'schulstrasse-ii', date '2027-11-03', date '2027-11-05', 'active', 'airbnb');
  perform t_res('hx-day', 'schulstrasse-ii', date '2027-11-05', date '2027-11-07', 'active', 'airbnb');
  r := t_plan('2027-11-03T21:45:00Z');
  perform t_assert((t_cm('hx-late','checkin')).id is not null and (t_cm('hx-late','welcome')).id is null, 'a same-day booking gets its check-in message (and no welcome)');
  r := bolagio_claim_channel_messages(10, 300, '2027-11-03T21:45:00Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 1 and r->'claimed'->0->>'externalBookingId' = 'hx-late',
                   'at 22:45 local the check-in message goes; the ordinary pre-arrival for another stay waits for daytime');
  perform t_assert((t_cm('hx-day','prearrival')).status = 'pending', 'the prearrival is still pending at night');
  r := bolagio_claim_channel_messages(10, 300, '2027-11-04T08:00:00Z');
  perform t_assert(exists (select 1 from jsonb_array_elements(r->'claimed') e where e->>'externalBookingId' = 'hx-day'), '…and goes at 09:00 the next morning');

  -- ── Berlin DST, spring forward (28 Mar 2027: 02:00 CET → 03:00 CEST) ───
  delete from bolagio_channel_message_deliveries; delete from bolagio_reservations;
  perform t_res('hx-dst', 'schulstrasse-i', date '2027-03-28', date '2027-03-30', 'active', 'airbnb');
  r := t_plan('2027-03-27T22:30:00Z');  -- 23:30 CET on the 27th: not yet the arrival day
  perform t_assert((t_cm('hx-dst','checkin')).id is null, '23:30 CET the evening before: no check-in message yet');
  r := t_plan('2027-03-28T04:59:00Z');  -- 06:59 CEST on the 28th
  perform t_assert((t_cm('hx-dst','checkin')).due_on = date '2027-03-28', 'planned on the arrival day across the clock change');
  r := bolagio_claim_channel_messages(10, 300, '2027-03-28T04:59:00Z');
  perform t_assert(jsonb_array_length(r->'claimed') = 0, '06:59 CEST is before 07:00 local (the offset is CEST, not CET)');
  r := bolagio_claim_channel_messages(10, 300, '2027-03-28T21:59:00Z');  -- 23:59 CEST
  perform t_assert(jsonb_array_length(r->'claimed') = 1, '23:59 CEST on the arrival day: still sent');
  perform bolagio_complete_channel_message((r->'claimed'->0->>'id')::uuid, (r->'claimed'->0->>'claimToken')::uuid, 'failed', null, null, null, 'rate limited', true, '2027-03-28T21:59:10Z');
  r := bolagio_claim_channel_messages(10, 300, '2027-03-28T22:01:00Z');  -- 00:01 CEST on the 29th
  perform t_assert(jsonb_array_length(r->'claimed') = 0 and (t_cm('hx-dst','checkin')).last_error = 'stale', 'one minute past midnight local: never sent');
  -- …and autumn back (31 Oct 2027: 03:00 CEST → 02:00 CET).
  perform t_res('hx-dst2', 'schulstrasse-i', date '2027-10-31', date '2027-11-02', 'active', 'airbnb');
  r := t_plan('2027-10-31T06:00:00Z');  -- 07:00 CET
  r := bolagio_claim_channel_messages(10, 300, '2027-10-31T05:30:00Z');  -- 06:30 CET
  perform t_assert(jsonb_array_length(r->'claimed') = 0, '06:30 CET after the autumn change: too early');
  r := bolagio_claim_channel_messages(10, 300, '2027-10-31T06:00:00Z');  -- 07:00 CET
  perform t_assert(jsonb_array_length(r->'claimed') = 1, '07:00 CET: sent');

  -- ── No backlog when messaging is first switched on ─────────────────────
  delete from bolagio_channel_message_deliveries; delete from bolagio_reservations;
  perform t_res('hx-old', 'schulstrasse-i', date '2027-02-01', date '2027-02-04', 'active', 'airbnb');
  perform t_res('hx-new', 'schulstrasse-ii', date '2027-02-01', date '2027-02-04', 'active', 'airbnb');
  perform t_res('hx-past', 'schulstrasse-ii', date '2027-01-05', date '2027-01-09', 'active', 'airbnb');
  perform t_res('hx-soon', 'schulstrasse-ii', date '2027-01-12', date '2027-01-14', 'active', 'airbnb');
  update bolagio_reservations set provider_created_at = '2026-12-01T10:00:00Z' where external_booking_id in ('hx-old','hx-past','hx-soon');
  update bolagio_reservations set provider_created_at = '2027-01-10T09:00:00Z' where external_booking_id = 'hx-new';
  r := bolagio_plan_channel_messages(array['airbnb'], '2027-01-10T10:00:00Z', '2027-01-10T08:00:00Z');
  perform t_assert((t_cm('hx-old','welcome')).id is null, 'a booking made before messaging was enabled gets no welcome');
  perform t_assert((t_cm('hx-new','welcome')).id is not null, 'a booking made after it does');
  perform t_assert((t_cm('hx-past','post_stay')).id is null, 'a stay that ended before enabling gets no thank-you');
  perform t_assert((t_cm('hx-soon','prearrival')).id is not null, 'an existing stay still gets its timely pre-arrival message');
  r := bolagio_plan_channel_messages(array['airbnb'], '2027-01-10T10:00:00Z', null);
  perform t_assert((select count(*) from bolagio_channel_message_deliveries where kind = 'welcome') = 1, 'no enablement moment given: still no retrospective welcome');

  -- ── Attention: arriving today, nothing sent by midday ──────────────────
  delete from bolagio_channel_message_deliveries; delete from bolagio_reservations;
  perform t_res('hx-att', 'schulstrasse-i', date '2027-08-01', date '2027-08-03', 'active', 'airbnb');
  perform t_res('hx-bcom', 'schulstrasse-ii', date '2027-08-01', date '2027-08-03', 'active', 'booking_com');
  r := bolagio_channel_message_attention(array['airbnb'], '2027-08-01T08:00:00Z');  -- 10:00 local
  perform t_assert(jsonb_array_length(r) = 0, 'before midday nothing is raised');
  r := bolagio_channel_message_attention(array['airbnb'], '2027-08-01T10:30:00Z');  -- 12:30 local, never planned
  perform t_assert(jsonb_array_length(r) = 1 and r->0->>'externalBookingId' = 'hx-att' and r->0->>'reason' = 'checkin_not_sent'
                   and (r->0->>'urgent')::boolean, 'an Airbnb arrival today without a check-in message is urgent; the Booking.com one is not ours');
  r := t_plan('2027-08-01T10:30:00Z');
  r := bolagio_claim_channel_messages(10, 300, '2027-08-01T10:30:00Z');
  perform bolagio_complete_channel_message((r->'claimed'->0->>'id')::uuid, (r->'claimed'->0->>'claimToken')::uuid, 'failed', 'channel.checkin', null, null,
                                           'not rendered: access_instructions', false, '2027-08-01T10:30:05Z');
  r := bolagio_channel_message_attention(array['airbnb'], '2027-08-01T10:31:00Z');
  perform t_assert(exists (select 1 from jsonb_array_elements(r) e where e->>'reason' = 'access_instructions_missing' and (e->>'urgent')::boolean),
                   'missing access configuration is named and urgent');
  perform t_assert(not exists (select 1 from jsonb_array_elements(r) e where e::text ~* 'code|schl'), 'attention carries ids and reasons only');

  delete from bolagio_channel_message_deliveries; delete from bolagio_reservations where external_booking_id like 'hx-%';
end $$;

-- The browser roles see nothing and can call nothing.
do $$ begin
  perform t_assert(not has_table_privilege('anon', 'public.bolagio_channel_message_deliveries', 'select'), 'anon cannot read the channel message ledger');
  perform t_assert(not has_table_privilege('authenticated', 'public.bolagio_channel_message_deliveries', 'select'), 'authenticated cannot read the channel message ledger');
  perform t_assert(not has_function_privilege('anon', 'bolagio_claim_channel_messages(integer,integer,timestamptz,time,time,time)', 'execute'), 'anon cannot claim');
  perform t_assert(not has_function_privilege('authenticated', 'bolagio_claim_channel_messages(integer,integer,timestamptz,time,time,time)', 'execute'), 'authenticated cannot claim');
  perform t_assert(not has_function_privilege('anon', 'bolagio_plan_channel_messages(text[],timestamptz,timestamptz)', 'execute'), 'anon cannot plan');
  perform t_assert(not has_function_privilege('anon', 'bolagio_mark_channel_message_posting(uuid,uuid,text,timestamptz)', 'execute')
               and not has_function_privilege('authenticated', 'bolagio_mark_channel_message_posting(uuid,uuid,text,timestamptz)', 'execute'), 'browser roles cannot mark a send');
  perform t_assert(not has_function_privilege('authenticated', 'bolagio_settle_channel_reconciliation(uuid,uuid,boolean,boolean,text,timestamptz,integer)', 'execute')
               and not has_function_privilege('authenticated', 'bolagio_claim_channel_reconciliations(integer,integer,timestamptz)', 'execute'), 'browser roles cannot reconcile');
  perform t_assert(not has_function_privilege('authenticated', 'bolagio_channel_message_attention(text[],timestamptz,time)', 'execute')
               and not has_function_privilege('anon', 'bolagio_requeue_channel_message(uuid,text)', 'execute'), 'browser roles cannot read attention or requeue');
  perform t_assert(has_function_privilege('service_role', 'bolagio_complete_channel_message(uuid,uuid,text,text,text,text,text,boolean,timestamptz)', 'execute'), 'service_role can complete');
end $$;

drop function t_res(text, text, date, date, text, text);
drop function t_cm(text, text);
drop function t_plan(timestamptz);
drop function t_tok(uuid);

\echo '════════ channel message tests passed ════════'
