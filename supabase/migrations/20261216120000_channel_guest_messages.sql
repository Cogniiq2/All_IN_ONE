-- ════════════════════════════════════════════════════════════════════════════
-- BoLaGio — GUEST MESSAGES FOR CHANNEL RESERVATIONS (2026-12-16)
--
-- Until now every guest message came from a CONFIRMED DIRECT booking
-- (`bolagio_message_deliveries`, 20260921 §3) and went out by email. A guest
-- who booked on Airbnb or Booking.com received nothing from BoLaGio: the
-- channel hides the guest's address, and the only sanctioned way to reach
-- that guest is the channel's own message thread, which Beds24 exposes as
-- `POST /bookings/messages`.
--
-- This migration adds the ledger and the planning for those messages. It
-- sends nothing itself. `lib/messaging/channel/*` claims due rows, renders
-- the text at send time and posts it to Beds24; this file decides WHAT is
-- due, WHEN, and makes sure it goes at most once.
--
-- ── What is planned ──────────────────────────────────────────────────────
-- One row per (reservation, kind, due date), for ACTIVE imported reservations
-- whose `source` is in the caller's list (Airbnb only at launch) and which are
-- not BoLaGio's own direct bookings (those have their own email pipeline):
--
--   welcome     booking confirmed, more than `prearrival_days` before arrival
--   prearrival  `prearrival_days` .. 1 day before arrival (also the welcome
--               for a short-notice booking: never two messages that day)
--   checkin     the arrival day
--   checkout    `checkout_notice_days` before departure, never on/before arrival
--   post_stay   `review_delay_days` after departure, within `review_window_days`.
--               A thank-you only: the channel sends its own review request.
--
-- The stay date a message belongs to (check-in or check-out) is part of the
-- dedupe key, so a stay that MOVES gets a new row for the new date and the
-- old row is suppressed, never rewritten.
--
-- ── What can never happen ─────────────────────────────────────────────────
--   • A provisional (request/inquiry), cancelled, blocked or unknown stay is
--     never planned, and a planned row is suppressed the moment its stay
--     stops being active — at planning AND again at claim time.
--   • A message is never sent more than one day after its due date (a stale
--     "welcome" a week late is worse than none), and never outside the
--     unit's daytime window (default 09:00–21:00 local) — except the check-in
--     message, which may go until the end of the arrival day (check-in runs
--     until midnight) and on no other day.
--   • A message whose POST had started is never sent again automatically.
--     If its outcome is unknown it becomes `uncertain` and is reconciled by
--     reading the thread; only an operator's requeue can send it again.
--   • Switching messaging on sends no backlog (see p_enabled_since).
--   • No message body is stored. No access code is stored. Rendering happens
--     in the worker at send time; the ledger keeps the template id/version.
--
-- Safe to apply at any time: additive, no existing object changes except the
-- scheduler job check, which is WIDENED. Rollback: supabase/ops/rollback_20261216.sql.
-- ════════════════════════════════════════════════════════════════════════════

create table if not exists bolagio_channel_message_deliveries (
  id                  uuid primary key default gen_random_uuid(),
  reservation_id      uuid not null references bolagio_reservations(id) on delete cascade,
  unit_id             uuid not null references bolagio_units(id) on delete restrict,
  provider            bolagio_integration_provider not null default 'beds24',
  external_booking_id text not null,
  source              bolagio_reservation_source not null,
  kind                text not null check (kind in ('welcome','prearrival','checkin','checkout','post_stay')),
  due_on              date not null,
  -- The stay date the message belongs to: check-in for welcome / prearrival /
  -- checkin, check-out for checkout / post_stay. Part of the dedupe key, so a
  -- stay that moves gets a new row and the old one is suppressed.
  anchor_on           date not null,
  -- `<provider>:<external_booking_id>:<kind>:<anchor_on>` — deterministic, so a
  -- second planner pass, a duplicate webhook or a replayed schedule can only
  -- ever find the existing row.
  dedupe_key          text not null unique,
  template_id         text,
  template_version    text,
  status              text not null default 'pending'
    check (status in ('pending','sending','uncertain','sent','failed','skipped','suppressed')),
  retryable           boolean not null default true,
  attempts            smallint not null default 0,
  max_attempts        smallint not null default 5,
  claim_expires_at    timestamptz,
  -- Identifies the holder of the current lease. Every settle call must
  -- present it, so a worker whose lease lapsed can never settle (or mark as
  -- posted) a row another worker has since claimed.
  claim_token         uuid,
  next_attempt_at     timestamptz,
  -- Set immediately BEFORE the POST to Beds24. From then on the outcome of
  -- the row is unknown until it is settled: a lapsed lease with this set
  -- becomes `uncertain`, never a fresh send.
  post_started_at     timestamptz,
  -- sha256 (hex) of the whitespace-normalised text that was posted. The text
  -- itself is never stored (the check-in message holds the access code); the
  -- hash is what reconciliation looks for in the thread.
  text_sha256         text check (text_sha256 is null or text_sha256 ~ '^[0-9a-f]{64}$'),
  reconcile_after     timestamptz,
  reconcile_attempts  smallint not null default 0,
  provider_message_id text,
  last_error          text,
  sent_at             timestamptz,
  failed_at           timestamptz,
  suppressed_at       timestamptz,
  requeued_at         timestamptz,
  requeued_by         text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists bolagio_channel_message_deliveries_reservation_idx
  on bolagio_channel_message_deliveries (reservation_id, created_at desc);
create index if not exists bolagio_channel_message_deliveries_open_idx
  on bolagio_channel_message_deliveries (status, due_on)
  where status in ('pending','sending','uncertain','failed');

do $$ begin
  create trigger bolagio_channel_message_deliveries_touch before update on bolagio_channel_message_deliveries
    for each row execute function bolagio_touch_updated_at();
exception when duplicate_object then null; end $$;

comment on table bolagio_channel_message_deliveries is
  'Delivery ledger for guest messages to channel (Airbnb/Booking.com) reservations, sent through the Beds24 message thread. One row per reservation, kind and due date. No message body, no access code.';

alter table bolagio_channel_message_deliveries enable row level security;
revoke all on bolagio_channel_message_deliveries from anon, authenticated;

-- ── The due date of a kind for a stay, in the unit's calendar ──────────────
-- NULL means "this kind does not apply to this stay today".
create or replace function bolagio_channel_message_due(
  p_kind text,
  p_check_in date,
  p_check_out date,
  p_today date,
  p_prearrival_days integer,
  p_checkout_notice_days integer,
  p_review_delay_days integer,
  p_review_window_days integer
) returns date
language sql immutable
set search_path = public, pg_temp
as $$
  select case p_kind
    when 'welcome' then
      case when p_check_in - p_today > greatest(0, p_prearrival_days) then p_today end
    when 'prearrival' then
      case when p_check_in - p_today between 1 and greatest(1, p_prearrival_days)
           then greatest(p_check_in - greatest(1, p_prearrival_days), p_today) end
    when 'checkin' then
      case when p_today = p_check_in then p_check_in end
    when 'checkout' then
      case when p_check_out - greatest(0, p_checkout_notice_days) > p_check_in
            and p_today between p_check_out - greatest(0, p_checkout_notice_days) and p_check_out
           then p_check_out - greatest(0, p_checkout_notice_days) end
    when 'post_stay' then
      case when p_today between p_check_out + greatest(0, p_review_delay_days)
                            and p_check_out + greatest(greatest(0, p_review_delay_days), p_review_window_days)
           then p_check_out + greatest(0, p_review_delay_days) end
  end
$$;

-- ── Planning ───────────────────────────────────────────────────────────────
-- `p_enabled_since`: when messaging was switched on. It stops a first
-- enablement (or re-enablement) from sending a backlog: a welcome only goes to
-- a booking MADE after that moment and within the last two days, and a
-- post-stay thank-you only to a stay that ended after it. A NULL means "now":
-- nothing retrospective at all.
create or replace function bolagio_plan_channel_messages(
  p_sources text[] default array['airbnb'],
  p_now timestamptz default now(),
  p_enabled_since timestamptz default null
) returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_planned integer := 0;
  v_suppressed integer := 0;
  v_rows integer;
  r record;
  k text;
  v_due date;
  v_anchor date;
  v_since timestamptz := coalesce(p_enabled_since, p_now);
begin
  -- 1. Anything open whose stay is no longer active, or whose due date no
  --    longer matches the stay (dates moved), is suppressed — never sent.
  update bolagio_channel_message_deliveries d set
    status = 'suppressed', suppressed_at = p_now, claim_expires_at = null,
    last_error = case when s.status_class <> 'active' then 'stay is ' || s.status_class::text else 'stay dates changed' end
  from bolagio_reservations s
  where s.id = d.reservation_id
    and d.status in ('pending','failed')
    and (s.status_class <> 'active'
         or (d.kind in ('welcome','prearrival','checkin') and d.anchor_on <> s.check_in)
         or (d.kind in ('checkout','post_stay') and d.anchor_on <> s.check_out));
  get diagnostics v_rows = row_count;
  v_suppressed := v_suppressed + v_rows;

  -- 2. Plan what is due today for every eligible stay.
  for r in
    select s.id, s.unit_id, s.provider, s.external_booking_id, s.source, s.check_in, s.check_out,
           coalesce(s.provider_created_at, s.created_at) as booked_at,
           (p_now at time zone u.timezone)::date as today, u.timezone,
           u.prearrival_days, u.checkout_notice_days, u.review_delay_days, u.review_window_days
    from bolagio_reservations s
    join bolagio_units u on u.id = s.unit_id
    where s.status_class = 'active'
      and s.direct_intent_id is null
      and s.source::text = any (coalesce(p_sources, array[]::text[]))
      and s.check_out + greatest(0, u.review_window_days) >= (p_now at time zone u.timezone)::date
      and s.check_in <= (p_now at time zone u.timezone)::date + 400
  loop
    foreach k in array array['welcome','prearrival','checkin','checkout','post_stay'] loop
      v_due := bolagio_channel_message_due(k, r.check_in, r.check_out, r.today,
                 r.prearrival_days, r.checkout_notice_days, r.review_delay_days, r.review_window_days);
      continue when v_due is null;
      -- No backlog: a welcome is for a booking made since messaging was
      -- enabled and at most two days ago; a thank-you for a stay that ended
      -- since. (The pre-arrival, check-in and checkout messages are timely by
      -- construction and need no such guard.)
      continue when k = 'welcome' and (r.booked_at < v_since or r.booked_at < p_now - interval '2 days');
      continue when k = 'post_stay' and r.check_out < (v_since at time zone r.timezone)::date;
      -- A welcome is sent once per reservation, even if the stay later moves.
      continue when k = 'welcome' and exists (
        select 1 from bolagio_channel_message_deliveries x
        where x.reservation_id = r.id and x.kind = 'welcome' and x.status <> 'suppressed');
      -- A short-notice booking gets the prearrival as its welcome; a stay that
      -- already had a welcome today does not also get a prearrival today.
      continue when k = 'prearrival' and exists (
        select 1 from bolagio_channel_message_deliveries x
        where x.reservation_id = r.id and x.kind = 'welcome' and x.status <> 'suppressed' and x.due_on = r.today);
      v_anchor := case when k in ('checkout','post_stay') then r.check_out else r.check_in end;
      insert into bolagio_channel_message_deliveries
        (reservation_id, unit_id, provider, external_booking_id, source, kind, due_on, anchor_on, dedupe_key)
      values (r.id, r.unit_id, r.provider, r.external_booking_id, r.source, k, v_due, v_anchor,
              r.provider::text || ':' || r.external_booking_id || ':' || k || ':' || v_anchor::text)
      on conflict (dedupe_key) do nothing;
      get diagnostics v_rows = row_count;
      v_planned := v_planned + v_rows;
    end loop;
  end loop;

  return jsonb_build_object('planned', v_planned, 'suppressed', v_suppressed);
end $$;

-- ── Claiming ───────────────────────────────────────────────────────────────
-- Re-validates every candidate against the CURRENT reservation (never the
-- event that triggered the run), suppresses what is no longer valid, and
-- leases the rest. `for update skip locked`: two workers never hold one row.
--
-- ── When a message may go out ────────────────────────────────────────────
-- Ordinary messages: `p_send_from` .. `p_send_until` in the unit's clock.
-- The CHECK-IN message is different: check-in runs until midnight, so a
-- same-day or late-evening booking still needs its access instructions that
-- evening. It may go from `p_checkin_from` until the end of the arrival day,
-- and never on any other day.
--
-- ── A lapsed lease ───────────────────────────────────────────────────────
-- A `sending` row whose lease ran out is one of two things:
--   • the POST never started (post_started_at is null): nothing reached the
--     guest, the row is claimed again like any pending row;
--   • the POST had started: the guest may have the message. The row becomes
--     `uncertain` and is NEVER sent again automatically. Reconciliation reads
--     the thread (bolagio_claim_channel_reconciliations below).
create or replace function bolagio_claim_channel_messages(
  p_limit integer default 10,
  p_lease_seconds integer default 300,
  p_now timestamptz default now(),
  p_send_from time default '09:00',
  p_send_until time default '21:00',
  p_checkin_from time default '07:00'
) returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_claimed jsonb := '[]'::jsonb;
  v_suppressed integer := 0;
  v_uncertain integer := 0;
  v_token uuid;
  v_rows integer;
  r record;
  v_local timestamp;
begin
  -- Lapsed leases on rows whose POST had started: uncertain, not resendable.
  update bolagio_channel_message_deliveries set
    status = 'uncertain', claim_expires_at = null, claim_token = null,
    reconcile_after = p_now, retryable = false,
    last_error = 'lease lapsed after the send started; outcome unknown until the thread is read'
  where status = 'sending' and claim_expires_at <= p_now and post_started_at is not null;
  get diagnostics v_rows = row_count;
  v_uncertain := v_rows;

  for r in
    select d.id, d.kind, d.due_on, d.attempts, d.status as d_status,
           s.status_class, s.check_in, s.check_out, s.external_booking_id, s.source, s.adults, s.children,
           s.external_property_id as res_property_id, s.external_room_id as res_room_id,
           i.external_property_id as map_property_id, i.external_room_id as map_room_id,
           u.slug, u.timezone, u.check_in_time, u.check_out_time, u.review_delay_days, u.review_window_days
    from bolagio_channel_message_deliveries d
    join bolagio_reservations s on s.id = d.reservation_id
    join bolagio_units u on u.id = d.unit_id
    left join bolagio_unit_integrations i on i.unit_id = d.unit_id and i.provider = 'beds24' and i.enabled
    where (d.status = 'pending'
           or (d.status = 'failed' and d.retryable and (d.next_attempt_at is null or d.next_attempt_at <= p_now))
           or (d.status = 'sending' and d.claim_expires_at <= p_now and d.post_started_at is null))
      and d.due_on <= (p_now at time zone u.timezone)::date
    order by (d.kind = 'checkin') desc, d.due_on, d.created_at
    limit greatest(1, least(50, p_limit))
    for update of d skip locked
  loop
    v_local := p_now at time zone r.timezone;
    if r.status_class <> 'active' then
      update bolagio_channel_message_deliveries set status = 'suppressed', suppressed_at = p_now,
        claim_expires_at = null, claim_token = null, last_error = 'stay is ' || r.status_class::text where id = r.id;
      v_suppressed := v_suppressed + 1;
      continue;
    end if;
    -- More than a day late (post_stay: outside its window; checkin: not the arrival day) → never.
    if (r.kind <> 'post_stay' and v_local::date > r.due_on + 1)
       or (r.kind = 'checkin' and v_local::date <> r.check_in)
       or (r.kind = 'post_stay' and v_local::date
             > r.check_out + greatest(greatest(0, r.review_delay_days), r.review_window_days)) then
      update bolagio_channel_message_deliveries set status = 'suppressed', suppressed_at = p_now,
        claim_expires_at = null, claim_token = null, last_error = 'stale' where id = r.id;
      v_suppressed := v_suppressed + 1;
      continue;
    end if;
    -- The time window, in the unit's clock. Not suppressed: a later run sends it.
    if r.kind = 'checkin' then
      continue when v_local::time < p_checkin_from;
    else
      continue when v_local::time < p_send_from or v_local::time >= p_send_until;
    end if;

    v_token := gen_random_uuid();
    update bolagio_channel_message_deliveries set
      status = 'sending', attempts = attempts + 1, claim_token = v_token, post_started_at = null,
      claim_expires_at = p_now + make_interval(secs => greatest(30, least(3600, p_lease_seconds)))
    where id = r.id;

    v_claimed := v_claimed || jsonb_build_object(
      'id', r.id, 'claimToken', v_token, 'kind', r.kind, 'dueOn', r.due_on, 'attempt', r.attempts + 1,
      'externalBookingId', r.external_booking_id, 'source', r.source,
      -- Both sides of the apartment identity: what the reservation says it is
      -- booked into, and which Beds24 room this unit is mapped to. The worker
      -- requires them to agree (and re-reads Beds24) before it sends.
      'reservationPropertyId', r.res_property_id, 'reservationRoomId', r.res_room_id,
      'unitPropertyId', r.map_property_id, 'unitRoomId', r.map_room_id,
      'unitSlug', r.slug, 'checkIn', r.check_in, 'checkOut', r.check_out,
      'checkInTime', to_char(r.check_in_time, 'HH24:MI'), 'checkOutTime', to_char(r.check_out_time, 'HH24:MI'),
      'guests', coalesce(r.adults, 0) + coalesce(r.children, 0));
  end loop;

  return jsonb_build_object('claimed', v_claimed, 'suppressed', v_suppressed, 'uncertain', v_uncertain);
end $$;

-- ── The point of no return ─────────────────────────────────────────────────
-- Called immediately before the POST. Records that a send is starting and the
-- hash of what is about to be sent. Refuses (returns false) unless the caller
-- still holds a live lease — then the caller must NOT post.
create or replace function bolagio_mark_channel_message_posting(
  p_id uuid,
  p_claim_token uuid,
  p_text_sha256 text,
  p_now timestamptz default now()
) returns boolean
language plpgsql
set search_path = public, pg_temp
as $$
declare v_rows integer;
begin
  if p_text_sha256 is null or p_text_sha256 !~ '^[0-9a-f]{64}$' then return false; end if;
  update bolagio_channel_message_deliveries set post_started_at = p_now, text_sha256 = p_text_sha256
  where id = p_id and status = 'sending' and claim_token = p_claim_token
    and claim_expires_at > p_now and post_started_at is null;
  get diagnostics v_rows = row_count;
  return v_rows = 1;
end $$;

-- ── Completion ─────────────────────────────────────────────────────────────
-- Outcomes:
--   sent        Beds24 accepted the POST, or the text was found in the thread
--   failed      nothing was sent (render failure, refusal, rate limit, thread
--               unreadable before posting); `p_retryable` decides a retry
--   uncertain   the POST started and its outcome is unknown (timeout, 5xx,
--               dropped connection). Never retried; reconciled from the thread.
--   skipped / suppressed
create or replace function bolagio_complete_channel_message(
  p_id uuid,
  p_claim_token uuid,
  p_outcome text,
  p_template_id text default null,
  p_template_version text default null,
  p_provider_message_id text default null,
  p_error text default null,
  p_retryable boolean default true,
  p_now timestamptz default now()
) returns boolean
language plpgsql
set search_path = public, pg_temp
as $$
declare v_row bolagio_channel_message_deliveries;
begin
  select * into v_row from bolagio_channel_message_deliveries where id = p_id for update;
  if not found then return false; end if;
  -- Only the run holding the claim settles it; a late completion from a lapsed
  -- attempt never overwrites the record.
  if v_row.status <> 'sending' or v_row.claim_token is distinct from p_claim_token then return false; end if;

  if p_outcome = 'sent' then
    update bolagio_channel_message_deliveries set status = 'sent', sent_at = p_now, claim_expires_at = null, claim_token = null,
      template_id = left(p_template_id, 80), template_version = left(p_template_version, 20),
      provider_message_id = left(p_provider_message_id, 200), last_error = null, next_attempt_at = null
    where id = p_id;
  elsif p_outcome in ('skipped','suppressed') then
    update bolagio_channel_message_deliveries set status = p_outcome, claim_expires_at = null, claim_token = null,
      suppressed_at = case when p_outcome = 'suppressed' then p_now else suppressed_at end,
      template_id = coalesce(left(p_template_id, 80), template_id), last_error = left(p_error, 400)
    where id = p_id;
  elsif p_outcome = 'uncertain' then
    if v_row.post_started_at is null then return false; end if;  -- nothing was posted: not uncertain
    update bolagio_channel_message_deliveries set status = 'uncertain', claim_expires_at = null, claim_token = null,
      template_id = coalesce(left(p_template_id, 80), template_id),
      template_version = coalesce(left(p_template_version, 20), template_version),
      retryable = false, reconcile_after = p_now + interval '2 minutes',
      last_error = left(coalesce(p_error, 'send outcome unknown'), 400)
    where id = p_id;
  elsif p_outcome = 'failed' then
    -- A failure means nothing reached the guest, so the posting mark is
    -- cleared: the next attempt is a fresh send, not a reconciliation.
    update bolagio_channel_message_deliveries set status = 'failed', failed_at = p_now, claim_expires_at = null, claim_token = null,
      post_started_at = null, text_sha256 = null,
      template_id = coalesce(left(p_template_id, 80), template_id),
      last_error = left(coalesce(p_error, 'unspecified'), 400),
      retryable = p_retryable and v_row.attempts < v_row.max_attempts,
      next_attempt_at = p_now + make_interval(secs => least(3600, power(2, least(v_row.attempts, 8))::integer * 30))
    where id = p_id;
  else
    return false;
  end if;
  return true;
end $$;

-- ── Reconciliation of uncertain sends ──────────────────────────────────────
-- Leases `uncertain` rows whose wait is over. The worker reads the booking's
-- thread (all pages) and looks for a host message whose normalised text has
-- the recorded hash, then settles with bolagio_settle_channel_reconciliation.
create or replace function bolagio_claim_channel_reconciliations(
  p_limit integer default 10,
  p_lease_seconds integer default 120,
  p_now timestamptz default now()
) returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_claimed jsonb := '[]'::jsonb;
  v_token uuid;
  r record;
begin
  for r in
    select d.id, d.kind, d.external_booking_id, d.text_sha256, d.post_started_at
    from bolagio_channel_message_deliveries d
    where d.status = 'uncertain'
      and (d.reconcile_after is null or d.reconcile_after <= p_now)
      and (d.claim_expires_at is null or d.claim_expires_at <= p_now)
    order by (d.kind = 'checkin') desc, d.post_started_at
    limit greatest(1, least(50, p_limit))
    for update of d skip locked
  loop
    v_token := gen_random_uuid();
    update bolagio_channel_message_deliveries set claim_token = v_token,
      claim_expires_at = p_now + make_interval(secs => greatest(30, least(900, p_lease_seconds)))
    where id = r.id;
    v_claimed := v_claimed || jsonb_build_object('id', r.id, 'claimToken', v_token, 'kind', r.kind,
      'externalBookingId', r.external_booking_id, 'textSha256', r.text_sha256, 'postStartedAt', r.post_started_at);
  end loop;
  return jsonb_build_object('claimed', v_claimed);
end $$;

-- found      → sent. The guest has it.
-- not read   → stays uncertain, looked at again in 5 minutes.
-- not found, still young → stays uncertain (a thread can lag behind a POST).
-- not found after `p_give_up_after_seconds` → failed, NOT retryable. A person
--   decides: the message did not arrive (requeue sends it again) or it did
--   and the thread lags (mark it handled). Never an automatic second send.
create or replace function bolagio_settle_channel_reconciliation(
  p_id uuid,
  p_claim_token uuid,
  p_read_ok boolean,
  p_found boolean,
  p_provider_message_id text default null,
  p_now timestamptz default now(),
  p_give_up_after_seconds integer default 1800
) returns text
language plpgsql
set search_path = public, pg_temp
as $$
declare v_row bolagio_channel_message_deliveries;
begin
  select * into v_row from bolagio_channel_message_deliveries where id = p_id for update;
  if not found or v_row.status <> 'uncertain' or v_row.claim_token is distinct from p_claim_token then return 'ignored'; end if;

  if p_read_ok and p_found then
    update bolagio_channel_message_deliveries set status = 'sent', sent_at = coalesce(v_row.post_started_at, p_now),
      claim_expires_at = null, claim_token = null, reconcile_after = null,
      reconcile_attempts = reconcile_attempts + 1,
      provider_message_id = coalesce(left(p_provider_message_id, 200), 'found-in-thread'),
      last_error = null
    where id = p_id;
    return 'sent';
  end if;

  if p_read_ok and v_row.post_started_at is not null
     and p_now - v_row.post_started_at > make_interval(secs => greatest(300, p_give_up_after_seconds)) then
    update bolagio_channel_message_deliveries set status = 'failed', failed_at = p_now, retryable = false,
      claim_expires_at = null, claim_token = null, reconcile_after = null,
      reconcile_attempts = reconcile_attempts + 1,
      last_error = 'not found in the thread after the reconciliation window; check the thread, then requeue or leave'
    where id = p_id;
    return 'failed';
  end if;

  update bolagio_channel_message_deliveries set claim_expires_at = null, claim_token = null,
    reconcile_after = p_now + interval '5 minutes', reconcile_attempts = reconcile_attempts + 1,
    last_error = case when p_read_ok then 'not yet found in the thread' else 'thread could not be read' end
  where id = p_id;
  return 'waiting';
end $$;

-- An operator's explicit retry of a delivery that failed for good, or of an
-- uncertain one after they checked the thread themselves. The only path by
-- which a message whose send had started can ever be sent a second time.
create or replace function bolagio_requeue_channel_message(p_id uuid, p_actor text) returns boolean
language plpgsql
set search_path = public, pg_temp
as $$
declare v_row bolagio_channel_message_deliveries;
begin
  select * into v_row from bolagio_channel_message_deliveries where id = p_id for update;
  if not found or v_row.status not in ('failed','uncertain') then return false; end if;
  update bolagio_channel_message_deliveries set status = 'pending', retryable = true, next_attempt_at = null,
    claim_expires_at = null, claim_token = null, post_started_at = null, text_sha256 = null, reconcile_after = null,
    max_attempts = greatest(max_attempts, attempts + 3),
    requeued_at = now(), requeued_by = left(p_actor, 200)
  where id = p_id;
  return true;
end $$;

-- ── What a person must look at ─────────────────────────────────────────────
-- Read-only. One row per problem, worst first. `urgent` = an arriving guest
-- may be standing at the door without access instructions.
create or replace function bolagio_channel_message_attention(
  p_sources text[] default array['airbnb'],
  p_now timestamptz default now(),
  p_checkin_expected_by time default '12:00'
) returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with problems as (
    -- A delivery that will not go by itself.
    select d.id::text as delivery_id, d.external_booking_id, d.kind, d.status,
           case when d.status = 'uncertain' then 'send_outcome_unknown'
                when d.last_error like 'not rendered: access_instructions%' then 'access_instructions_missing'
                when d.last_error like 'not rendered:%' then 'not_rendered'
                when d.last_error like 'apartment mismatch%' then 'apartment_mismatch'
                else 'failed' end as reason,
           (d.kind = 'checkin' and (p_now at time zone u.timezone)::date = d.anchor_on) as urgent
    from bolagio_channel_message_deliveries d
    join bolagio_units u on u.id = d.unit_id
    where d.status = 'uncertain'
       or (d.status = 'failed' and (not d.retryable or d.attempts >= d.max_attempts))
       or (d.status = 'failed' and d.kind = 'checkin')
    union all
    -- An active channel stay arriving today with no check-in message sent
    -- by the expected time — including the case where none was ever planned.
    select null, s.external_booking_id, 'checkin', coalesce(d.status, 'missing'), 'checkin_not_sent', true
    from bolagio_reservations s
    join bolagio_units u on u.id = s.unit_id
    left join bolagio_channel_message_deliveries d
      on d.reservation_id = s.id and d.kind = 'checkin' and d.anchor_on = s.check_in and d.status <> 'suppressed'
    where s.status_class = 'active' and s.direct_intent_id is null
      and s.source::text = any (coalesce(p_sources, array[]::text[]))
      and s.check_in = (p_now at time zone u.timezone)::date
      and (p_now at time zone u.timezone)::time >= p_checkin_expected_by
      and coalesce(d.status, 'missing') not in ('sent','uncertain','failed')
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'deliveryId', delivery_id, 'externalBookingId', external_booking_id, 'kind', kind,
           'status', status, 'reason', reason, 'urgent', urgent)
         order by urgent desc, kind), '[]'::jsonb)
  from problems
$$;

-- ── Scheduler heartbeat: WIDENED, never narrowed ───────────────────────────
do $$ begin
  alter table bolagio_scheduler_runs drop constraint if exists bolagio_scheduler_runs_job_check;
  alter table bolagio_scheduler_runs
    add constraint bolagio_scheduler_runs_job_check
    check (job in ('reconcile', 'inventory_sync', 'operations', 'reservation_sync', 'channel_messages'));
exception when undefined_table then null; end $$;

do $$
declare fn text;
begin
  foreach fn in array array[
    'bolagio_channel_message_due(text,date,date,date,integer,integer,integer,integer)',
    'bolagio_plan_channel_messages(text[],timestamptz,timestamptz)',
    'bolagio_claim_channel_messages(integer,integer,timestamptz,time,time,time)',
    'bolagio_mark_channel_message_posting(uuid,uuid,text,timestamptz)',
    'bolagio_complete_channel_message(uuid,uuid,text,text,text,text,text,boolean,timestamptz)',
    'bolagio_claim_channel_reconciliations(integer,integer,timestamptz)',
    'bolagio_settle_channel_reconciliation(uuid,uuid,boolean,boolean,text,timestamptz,integer)',
    'bolagio_requeue_channel_message(uuid,text)',
    'bolagio_channel_message_attention(text[],timestamptz,time)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
    if exists (select 1 from pg_roles where rolname = 'bolagio_app') then
      execute format('grant execute on function %s to bolagio_app', fn);
    end if;
  end loop;
end $$;
