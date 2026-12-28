-- ════════════════════════════════════════════════════════════════════════════
-- #18 — GUEST MAIL OWNERSHIP AND PAYMENT RECOVERY
--
-- Additive. Changes no booking, sends nothing, enables nothing. Apply after
-- #17 (20261217120000_operations_platform).
--
--   1  the scheduler heartbeat admits `hold_sweep`
--   2  the mail ledger admits the lifecycle kinds; a trigger queues their
--      `guest.*` events in the transaction that made them true; the sender can
--      defer an event without spending an attempt; a requeued booking message
--      is really sent again
--   3  money that arrives after a booking ended is recorded, not only reported
--   4  refunds made in a provider dashboard, refunds a provider takes back,
--      and disputes move the payment facts they are about, once each
--   5  an incident page is counted atomically
--   6  the PayPal fee is stored from the verified webhook that reported it
--
-- Idempotent: every statement can run again.
-- Rollback: supabase/ops/rollback_20261228.sql (behaviour goes, records stay).
-- ════════════════════════════════════════════════════════════════════════════

-- ── 1. The hold sweep's heartbeat ─────────────────────────────────────────
alter table bolagio_scheduler_runs drop constraint if exists bolagio_scheduler_runs_job_check;
alter table bolagio_scheduler_runs add constraint bolagio_scheduler_runs_job_check
  -- `channel_messages` belongs to 20261216120000 (branch claude/airbnb-channel-messages,
  -- not in this chain). Listed so that #18 on a database that has it does not
  -- forbid that job. The other way round is not covered: docs/release/branch-integration.md.
  check (job in ('reconcile','hold_sweep','inventory_sync','operations','reservation_sync','channel_messages'));

-- ── 2a. The ledger's lifecycle kinds ──────────────────────────────────────
alter table bolagio_message_deliveries drop constraint if exists bolagio_message_deliveries_kind_check;
alter table bolagio_message_deliveries add constraint bolagio_message_deliveries_kind_check
  check (kind in ('booking_confirmation','prearrival','checkin','checkout','review_request',
                  'enquiry_ack','enquiry_notify',
                  'payment_received','payment_failed','hold_expired','cancellation_confirmed','refund_completed'));

-- ── 2b. The events behind them ────────────────────────────────────────────
--
-- Emitted by a trigger, so whichever path makes the change (sweep,
-- reconciliation, webhook, operator) the message is queued with it or not at
-- all. Their own `guest.` types: `booking.expired`, `payment.failed`,
-- `payment.refunded` and `booking.cancelled` are staff events n8n claims.
--
-- Who is written to, and who is not:
--   guest.payment_failed          the hold ended on a DECLINED payment
--   guest.hold_expired            the guest had APPROVED a payment that was
--                                 never captured, and may believe they booked
--   (nothing)                     a checkout merely opened and left. Writing
--                                 to them would be an abandoned-checkout mail.
--   guest.payment_received        paid; ten minutes later, and suppressed at
--                                 send time if the confirmation has gone
--   guest.cancellation_confirmed  a booking that had been paid or confirmed
--   guest.refund_completed        the decided refund, on the provider's evidence
--
-- Whether a message still applies is decided again when it is sent
-- (lib/messaging/guest-sender.ts). With no sender configured the events wait;
-- they carry no name, address or message.
create or replace function bolagio_queue_guest_mail_event() returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_type text;
  v_delay interval := interval '0';
  v_payload jsonb := jsonb_build_object('reference', new.reference);
begin
  if new.status is distinct from old.status then
    if new.status = 'expired' then
      if new.payment_status = 'denied' then
        v_type := 'guest.payment_failed';
      elsif new.payment_status = 'cancelled' and exists (
        select 1 from bolagio_booking_intent_events e where e.intent_id = new.id and e.reason = 'approval_lapsed') then
        v_type := 'guest.hold_expired';
      end if;
    elsif new.status = 'paid' and old.paid_at is null then
      v_type := 'guest.payment_received';
      v_delay := interval '10 minutes';
    elsif new.status = 'cancelled' and (new.paid_at is not null or new.confirmed_at is not null) then
      v_type := 'guest.cancellation_confirmed';
    end if;
    if v_type is not null and not exists (
      select 1 from bolagio_outbox_events o where o.aggregate_id = new.id and o.event_type = v_type) then
      insert into bolagio_outbox_events (event_type, aggregate_id, reference, payload, available_at)
      values (v_type, new.id, new.reference, v_payload, now() + v_delay);
    end if;
  end if;

  if new.refund_state = 'completed' and old.refund_state is distinct from 'completed' then
    -- One message per refund made: a refund that failed after it was reported
    -- and is made again is a second message, not a repeat of the first.
    insert into bolagio_outbox_events (event_type, aggregate_id, reference, payload)
    values ('guest.refund_completed', new.id, new.reference,
            v_payload || jsonb_build_object(
              'amountCents', new.refunded_amount_cents - old.refunded_amount_cents,
              'currency', coalesce(new.paid_currency, new.currency),
              'sequence', 1 + (select count(*) from bolagio_outbox_events o
                                where o.aggregate_id = new.id and o.event_type = 'guest.refund_completed')));
  end if;
  return null;
end $$;

drop trigger if exists bolagio_booking_intents_guest_mail on bolagio_booking_intents;
create trigger bolagio_booking_intents_guest_mail
  after update of status, refund_state on bolagio_booking_intents
  for each row execute function bolagio_queue_guest_mail_event();

-- ── 2c. Waiting is not failing ────────────────────────────────────────────
-- A message in backoff, or leased by another run, is not due yet. The event
-- goes back with the time it is due, and the claim that found out does not
-- count towards the eight that exhaust it.
create or replace function bolagio_defer_outbox_event(p_id uuid, p_worker text, p_until timestamptz, p_reason text default null)
returns boolean
language plpgsql
set search_path = public, pg_temp
as $$
begin
  update bolagio_outbox_events set
    status = 'pending', claim_expires_at = null, claimed_by = null,
    attempts = greatest(0, attempts - 1),
    last_error = left(p_reason, 500),
    available_at = least(greatest(coalesce(p_until, now()), now() + interval '15 seconds'), now() + interval '6 hours')
  where id = p_id and status = 'claimed' and claimed_by = left(coalesce(p_worker, 'unknown'), 100);
  return found;
end $$;

-- ── 2d. A send whose outcome was never recorded ───────────────────────────
-- A lapsed lease is normally claimed again: the provider's idempotency key is
-- the row id, so a second request cannot send a second mail. The provider
-- forgets that key after 24 hours. Past 20 the row is given up as
-- `unconfirmed` for a person to check, rather than risking a duplicate.
create or replace function bolagio_settle_unconfirmed_deliveries() returns integer
language plpgsql
set search_path = public, pg_temp
as $$
declare v_count integer;
begin
  update bolagio_message_deliveries set
    status = 'failed', retryable = false, delivery_state = 'unconfirmed', claim_expires_at = null, failed_at = now(),
    last_error = 'the send was started and its outcome never recorded; check the provider before requeueing'
  where intent_id is not null and status = 'sending' and claim_expires_at < now() - interval '20 hours';
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- ── 2e. Requeue: the event behind the delivery goes again too ─────────────
create or replace function bolagio_requeue_message_delivery(p_id uuid, p_actor text) returns boolean
language plpgsql
set search_path = public, pg_temp
as $$
declare v_row bolagio_message_deliveries;
begin
  select * into v_row from bolagio_message_deliveries where id = p_id for update;
  if not found or v_row.status <> 'failed' then return false; end if;
  update bolagio_message_deliveries set
    status = 'pending', retryable = true, next_attempt_at = null, claim_expires_at = null,
    max_attempts = greatest(max_attempts, attempts + 3),
    requeued_at = now(), requeued_by = left(p_actor, 200),
    delivery_state = case when v_row.delivery_state is null then null else 'queued' end
  where id = p_id;
  -- A booking message is sent because its outbox event is claimed. That event
  -- was acknowledged when the delivery was given up, so without this the row
  -- would say `queued` for ever. (An enquiry row has no event: its sender
  -- claims the row itself.)
  if v_row.outbox_event_id is not null then
    update bolagio_outbox_events set
      status = 'pending', attempts = 0, available_at = now(), processed_at = null,
      claimed_at = null, claimed_by = null, claim_expires_at = null, last_error = null
    where id = v_row.outbox_event_id;
  end if;
  return true;
end $$;

-- ── 3. A capture that lands after the booking ended ───────────────────────
-- Unchanged except for its last branch.
create or replace function bolagio_record_payment_capture(
  p_reference    text,
  p_provider     bolagio_payment_provider,
  p_order_id     text,
  p_capture_id   text,
  p_amount_cents integer,
  p_currency     char(3),
  p_correlation_id text default null
) returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_row bolagio_booking_intents;
  v_next bolagio_booking_intents;
  v_mismatch text;
begin
  select * into v_row from bolagio_booking_intents where reference = p_reference for update;
  if not found then
    return jsonb_build_object('outcome','unknown_reference');
  end if;

  -- Already applied. The second delivery of a capture is a quiet success —
  -- that is what makes PayPal's nine retries harmless.
  if v_row.payment_capture_id is not null and v_row.payment_capture_id = p_capture_id
     and v_row.payment_status in ('paid','refunded','partially_refunded','disputed') then
    return jsonb_build_object('outcome','duplicate','status', v_row.status,
                              'payment_status', v_row.payment_status);
  end if;

  -- A DIFFERENT capture against a booking that already has one. Not a
  -- duplicate — two real payments. Always a human.
  if v_row.payment_capture_id is not null and v_row.payment_capture_id <> p_capture_id then
    v_mismatch := 'PAYMENT_DUPLICATE_CAPTURE';
  elsif v_row.payment_order_id is not null and v_row.payment_order_id <> p_order_id then
    v_mismatch := 'PAYMENT_ORDER_MISMATCH';
  elsif v_row.payment_provider is not null and v_row.payment_provider <> p_provider then
    v_mismatch := 'PAYMENT_PROVIDER_MISMATCH';
  elsif v_row.quoted_total_cents is null or v_row.quoted_total_cents <> p_amount_cents then
    v_mismatch := 'PAYMENT_AMOUNT_MISMATCH';
  elsif upper(coalesce(p_currency,'')) <> upper(v_row.currency) then
    v_mismatch := 'PAYMENT_CURRENCY_MISMATCH';
  end if;

  if v_mismatch is not null then
    v_next := bolagio_booking_transition(
      v_row.id, v_row.status, 'manual_review'::bolagio_booking_status, v_mismatch,
      jsonb_build_object(
        'last_failure_code', v_mismatch,
        'last_failure_reason', 'payment capture did not match the authoritative quote',
        'reconciliation_state', 'manual',
        'paid_amount_cents', p_amount_cents,
        'paid_currency', p_currency,
        'payment_status', 'unknown'),
      p_correlation_id,
      'booking.manual_review_required',
      jsonb_build_object('code', v_mismatch, 'reference', p_reference));
    perform bolagio_queue_reconciliation(v_row.id, v_mismatch, 1,
      jsonb_build_object('order_id', p_order_id, 'capture_id', p_capture_id,
                         'amount_cents', p_amount_cents, 'currency', p_currency));
    return jsonb_build_object('outcome','mismatch','code', v_mismatch);
  end if;

  v_next := bolagio_booking_transition(
    v_row.id, v_row.status, 'paid'::bolagio_booking_status, 'payment_captured',
    jsonb_build_object(
      'payment_status', 'paid',
      'payment_provider', p_provider::text,
      'payment_order_id', p_order_id,
      'payment_capture_id', p_capture_id,
      'paid_amount_cents', p_amount_cents,
      'paid_currency', p_currency,
      'reconciliation_state', 'pending'),
    p_correlation_id,
    'payment.completed',
    jsonb_build_object('reference', p_reference, 'amountCents', p_amount_cents,
                       'currency', p_currency));

  if v_next is null then
    -- `paid` is not reachable from where the booking is: already cancelled, or
    -- with a person. The reservation does not follow the money, but the money
    -- is a fact and is RECORDED: without the capture id and the amount nobody
    -- could see it in finance, or give it back.
    perform bolagio_booking_transition(
      v_row.id, v_row.status, v_row.status, 'payment_captured_after_terminal_state',
      jsonb_build_object(
        'payment_status', 'paid',
        'payment_provider', p_provider::text,
        'payment_order_id', p_order_id,
        'payment_capture_id', p_capture_id,
        'paid_amount_cents', p_amount_cents,
        'paid_currency', p_currency,
        'reconciliation_state', 'manual'),
      p_correlation_id,
      'booking.manual_review_required',
      jsonb_build_object('code', 'PAYMENT_AFTER_TERMINAL_STATE', 'reference', p_reference));
    update bolagio_booking_intents set paid_at = coalesce(paid_at, now()) where id = v_row.id;
    perform bolagio_queue_reconciliation(v_row.id, 'PAYMENT_AFTER_TERMINAL_STATE', 1,
      jsonb_build_object('status', v_row.status, 'capture_id', p_capture_id, 'amount_cents', p_amount_cents));
    return jsonb_build_object('outcome','not_applicable','status', v_row.status);
  end if;

  return jsonb_build_object('outcome','applied','status', v_next.status,
                            'payment_status', v_next.payment_status);
end $$;

-- ── 4a. Refunds made outside the refund saga ──────────────────────────────
-- `refunded_amount_cents` stays what OUR saga refunded. What somebody
-- refunded in a provider dashboard is counted here, so that neither a
-- cancellation nor the saga can offer the same money again.
alter table bolagio_booking_intents
  add column if not exists external_refunded_cents integer not null default 0;
do $$ begin
  alter table bolagio_booking_intents add constraint bolagio_booking_intents_external_refund_check check (external_refunded_cents >= 0);
exception when duplicate_object then null; end $$;
comment on column bolagio_booking_intents.external_refunded_cents is
  'Refunds reported by the provider that no cancellation here decided (dashboard refunds). Written only by bolagio_record_external_refund.';

create or replace function bolagio_record_external_refund(
  p_intent_id uuid,
  p_refund_id text,
  p_amount_cents integer,
  p_event_id text default null,
  p_correlation_id text default null
) returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_row bolagio_booking_intents;
  v_total integer;
  v_payment text;
begin
  select * into v_row from bolagio_booking_intents where id = p_intent_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND'); end if;
  if coalesce(p_refund_id, '') = '' or coalesce(p_amount_cents, 0) <= 0 then
    return jsonb_build_object('ok', false, 'code', 'EVIDENCE_REQUIRED');
  end if;
  if v_row.refund_id = p_refund_id or exists (
    select 1 from bolagio_booking_intent_events e
     where e.intent_id = p_intent_id and e.reason = 'external_refund' and e.detail->>'refund_id' = p_refund_id) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;

  v_total := v_row.refunded_amount_cents + v_row.external_refunded_cents + p_amount_cents;
  -- An open dispute stays the payment's headline; the amount is recorded either way.
  v_payment := case when v_row.payment_status = 'disputed' then 'disputed'
                    when v_row.paid_amount_cents is not null and v_total >= v_row.paid_amount_cents then 'refunded'
                    else 'partially_refunded' end;

  update bolagio_booking_intents set external_refunded_cents = external_refunded_cents + p_amount_cents where id = p_intent_id;
  insert into bolagio_booking_intent_events (intent_id, from_status, to_status, reason, correlation_id, detail)
  values (p_intent_id, v_row.status, v_row.status, 'external_refund', p_correlation_id,
          jsonb_build_object('refund_id', left(p_refund_id, 200), 'amount_cents', p_amount_cents));
  perform bolagio_booking_transition(
    p_intent_id, v_row.status, v_row.status, 'refund_recorded',
    jsonb_build_object('payment_status', v_payment, 'reconciliation_state', 'manual'),
    p_correlation_id,
    'payment.refunded',
    jsonb_build_object('reference', v_row.reference, 'amountCents', p_amount_cents,
                       'currency', coalesce(v_row.paid_currency, v_row.currency),
                       'partial', v_payment <> 'refunded', 'external', true));
  perform bolagio_queue_reconciliation(p_intent_id, 'PAYMENT_REFUNDED', 3, jsonb_build_object('eventId', left(p_event_id, 200)));

  -- More has left than came in, or will if the decided refund is made too.
  if v_row.paid_amount_cents is not null and
     (v_total + case when v_row.refund_state in ('required','pending','unknown','failed') then coalesce(v_row.refund_required_cents, 0) else 0 end)
       > v_row.paid_amount_cents then
    perform bolagio_queue_reconciliation(p_intent_id, 'REFUND_EXCEEDS_PAYMENT', 1,
      jsonb_build_object('paid_cents', v_row.paid_amount_cents, 'refunded_cents', v_total,
                         'still_decided_cents', v_row.refund_required_cents));
  end if;
  return jsonb_build_object('ok', true, 'payment_status', v_payment);
end $$;

-- ── 4b. The saga's own refund, with what the dashboard already gave back ──
create or replace function bolagio_request_cancellation(
  p_intent_id uuid,
  p_actor text,
  p_reason text default null,
  p_authorized boolean default false,
  p_refund_cents integer default null,
  p_correlation_id text default null
) returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_row bolagio_booking_intents;
  v_money boolean;
  v_paid_side boolean;
  v_next bolagio_booking_intents;
  v_refund_state text;
begin
  select * into v_row from bolagio_booking_intents where id = p_intent_id for update;
  if not found then
    return jsonb_build_object('outcome','refused','code','NOT_FOUND');
  end if;

  if v_row.status = 'cancelled' then
    return jsonb_build_object('outcome','already_cancelled','status', v_row.status, 'refund_state', v_row.refund_state);
  end if;
  if v_row.status in ('locking','releasing') then
    return jsonb_build_object('outcome','in_progress','status', v_row.status, 'refund_state', v_row.refund_state);
  end if;
  if v_row.status = 'manual_review' then
    return jsonb_build_object('outcome','refused','code','MANUAL_REVIEW','status', v_row.status);
  end if;

  v_paid_side := v_row.status in ('paid','finalizing','confirmed','paid_unfinalized','finalization_failed')
                 or v_row.payment_status in ('paid','partially_refunded','disputed','refunded');
  v_money := v_paid_side or v_row.payment_status not in ('not_created','order_created','cancelled','denied');

  if v_money and not p_authorized and v_row.cancellation_authorized_by is null then
    return jsonb_build_object('outcome','refused','code','AUTHORIZATION_REQUIRED','status', v_row.status,
                              'payment_status', v_row.payment_status);
  end if;

  v_refund_state := v_row.refund_state;
  if v_paid_side and v_row.refund_state = 'none' then
    if p_refund_cents is null then
      return jsonb_build_object('outcome','refused','code','REFUND_DECISION_REQUIRED','status', v_row.status,
                                'paid_amount_cents', v_row.paid_amount_cents);
    end if;
    if p_refund_cents < 0 or (v_row.paid_amount_cents is not null and p_refund_cents > v_row.paid_amount_cents - v_row.refunded_amount_cents - v_row.external_refunded_cents) then
      return jsonb_build_object('outcome','refused','code','INVALID_REFUND_AMOUNT','status', v_row.status,
                                'paid_amount_cents', v_row.paid_amount_cents);
    end if;
    v_refund_state := case when p_refund_cents = 0 then 'not_required' else 'required' end;
  end if;

  perform set_config('bolagio.cancel_ok', 'yes', true);
  perform set_config('bolagio.refund_ok', 'yes', true);
  update bolagio_booking_intents set
    cancellation_requested_at  = coalesce(cancellation_requested_at, now()),
    cancellation_requested_by  = coalesce(cancellation_requested_by, left(p_actor, 200)),
    cancellation_reason        = coalesce(cancellation_reason, left(p_reason, 400)),
    cancellation_authorized_by = case when p_authorized then coalesce(cancellation_authorized_by, left(p_actor, 200))
                                      else cancellation_authorized_by end,
    refund_state               = v_refund_state,
    refund_required_cents      = case when v_refund_state = 'required' and refund_required_cents is null
                                      then p_refund_cents else refund_required_cents end
  where id = p_intent_id
  returning * into v_row;
  perform set_config('bolagio.cancel_ok', 'no', true);
  perform set_config('bolagio.refund_ok', 'no', true);

  -- Guest messages that have not gone yet must not go now.
  perform bolagio_suppress_message_deliveries(p_intent_id, 'cancellation_requested');

  -- Nothing was ever acquired: the booking can end right here.
  if v_row.status in ('draft','quoted','quote_expired','unavailable','hold_failed','released') then
    v_next := bolagio_booking_transition(
      p_intent_id, v_row.status, 'cancelled'::bolagio_booking_status,
      'cancellation:' || coalesce(left(p_reason, 100), 'requested'),
      '{}'::jsonb, p_correlation_id,
      'booking.cancelled',
      jsonb_build_object('reference', v_row.reference, 'reason', coalesce(p_reason, 'cancellation_requested'),
                         'requestedBy', 'operator', 'refundState', v_row.refund_state));
    perform set_config('bolagio.cancel_ok', 'yes', true);
    update bolagio_booking_intents set cancellation_completed_at = now() where id = p_intent_id;
    perform set_config('bolagio.cancel_ok', 'no', true);
    return jsonb_build_object('outcome','cancelled','status','cancelled','refund_state', v_row.refund_state);
  end if;

  -- Inventory may be held at the channel manager. The saga releases it, verified.
  insert into bolagio_outbox_events (event_type, aggregate_id, reference, payload)
  select 'booking.cancellation_requested', p_intent_id, v_row.reference,
         jsonb_build_object('reference', v_row.reference, 'status', v_row.status::text,
                            'refundState', v_row.refund_state, 'authorized', v_row.cancellation_authorized_by is not null)
  where not exists (
    select 1 from bolagio_outbox_events
    where aggregate_id = p_intent_id and event_type = 'booking.cancellation_requested');

  return jsonb_build_object('outcome','release_required','status', v_row.status::text,
                            'refund_state', v_row.refund_state, 'authorized', v_row.cancellation_authorized_by is not null);
end $$;

create or replace function bolagio_begin_refund(
  p_intent_id uuid,
  p_actor text
) returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare v_row bolagio_booking_intents;
begin
  select * into v_row from bolagio_booking_intents where id = p_intent_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND'); end if;
  if v_row.refund_state = 'completed' then return jsonb_build_object('ok', false, 'code', 'REFUND_ALREADY_COMPLETED'); end if;
  if v_row.refund_state in ('pending','unknown') then return jsonb_build_object('ok', false, 'code', 'REFUND_IN_PROGRESS', 'refund_state', v_row.refund_state); end if;
  if v_row.refund_state <> 'required' then return jsonb_build_object('ok', false, 'code', 'REFUND_NOT_REQUIRED', 'refund_state', v_row.refund_state); end if;
  if v_row.payment_capture_id is null then return jsonb_build_object('ok', false, 'code', 'NO_CAPTURE'); end if;
  if v_row.cancellation_authorized_by is null then return jsonb_build_object('ok', false, 'code', 'AUTHORIZATION_REQUIRED'); end if;
  -- While a dispute is open the provider may already have taken the money
  -- back: a refund on top would pay the guest twice.
  if v_row.payment_status = 'disputed' then return jsonb_build_object('ok', false, 'code', 'PAYMENT_DISPUTED'); end if;
  if v_row.paid_amount_cents is not null
     and v_row.refund_required_cents > v_row.paid_amount_cents - v_row.refunded_amount_cents - v_row.external_refunded_cents then
    return jsonb_build_object('ok', false, 'code', 'REFUND_EXCEEDS_PAYMENT');
  end if;

  perform set_config('bolagio.refund_ok', 'yes', true);
  update bolagio_booking_intents set
    refund_state = 'pending', refund_requested_at = coalesce(refund_requested_at, now()), refund_last_error = null
  where id = p_intent_id;
  perform set_config('bolagio.refund_ok', 'no', true);

  insert into bolagio_booking_intent_events (intent_id, from_status, to_status, reason, detail)
  values (p_intent_id, v_row.status, v_row.status, 'refund_started',
          jsonb_build_object('actor', left(p_actor, 200), 'refund_required_cents', v_row.refund_required_cents));

  return jsonb_build_object('ok', true, 'capture_id', v_row.payment_capture_id,
                            'amount_cents', v_row.refund_required_cents, 'currency', coalesce(v_row.paid_currency, v_row.currency));
end $$;

-- p_outcome 'failed' with a refund id re-opens a refund that had completed.
create or replace function bolagio_record_refund_outcome(
  p_intent_id uuid,
  p_outcome text,
  p_refund_id text default null,
  p_amount_cents integer default null,
  p_error text default null,
  p_source text default 'saga',
  p_correlation_id text default null
) returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_row bolagio_booking_intents;
  v_total integer;
  v_outstanding integer;
  v_payment text;
  v_next bolagio_booking_intents;
begin
  select * into v_row from bolagio_booking_intents where id = p_intent_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND'); end if;

  if p_outcome = 'completed' then
    if p_refund_id is null or p_refund_id = '' or p_amount_cents is null or p_amount_cents <= 0 then
      return jsonb_build_object('ok', false, 'code', 'EVIDENCE_REQUIRED');
    end if;
    if v_row.refund_state = 'completed' and v_row.refund_id = p_refund_id then
      return jsonb_build_object('ok', true, 'duplicate', true, 'refund_state', 'completed');
    end if;
    -- Already recorded as somebody's dashboard refund: a later event about the
    -- same refund never settles the refund we decided afterwards.
    if exists (select 1 from bolagio_booking_intent_events e
                where e.intent_id = p_intent_id and e.reason = 'external_refund' and e.detail->>'refund_id' = p_refund_id) then
      return jsonb_build_object('ok', false, 'code', 'EXTERNAL_REFUND_ALREADY_RECORDED');
    end if;
    if v_row.refund_state = 'completed' and v_row.refund_id <> p_refund_id then
      -- A second, different refund on the same capture. Money moved twice.
      perform bolagio_queue_reconciliation(p_intent_id, 'PAYMENT_REFUND_DUPLICATE', 1,
        jsonb_build_object('refund_id', p_refund_id, 'previous_refund_id', v_row.refund_id, 'amount_cents', p_amount_cents));
      return jsonb_build_object('ok', false, 'code', 'PAYMENT_REFUND_DUPLICATE');
    end if;
    if v_row.cancellation_authorized_by is null then
      -- Evidence of a refund nobody here authorised (a dashboard refund). It
      -- is recorded as a payment fact and escalated, never adopted as ours.
      return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED_REFUND_EVIDENCE');
    end if;

    -- R-01: the evidence settles the DECIDED refund only if it is exactly the
    -- amount still owed. A different amount (a dashboard refund of another
    -- sum, a partial chargeback) is real money and a real fact, but it is not
    -- the refund we decided: it never marks that refund completed.
    v_outstanding := coalesce(v_row.refund_required_cents, 0) - coalesce(v_row.refunded_amount_cents, 0);
    if p_amount_cents <> v_outstanding then
      perform bolagio_queue_reconciliation(p_intent_id, 'REFUND_AMOUNT_MISMATCH', 1,
        jsonb_build_object('refund_id', p_refund_id, 'amount_cents', p_amount_cents,
                           'outstanding_cents', v_outstanding, 'source', left(p_source, 40)));
      insert into bolagio_outbox_events (event_type, aggregate_id, reference, payload)
      values ('booking.manual_review_required', p_intent_id, v_row.reference,
              jsonb_build_object('code', 'REFUND_AMOUNT_MISMATCH', 'reference', v_row.reference));
      insert into bolagio_booking_intent_events (intent_id, from_status, to_status, reason, detail)
      values (p_intent_id, v_row.status, v_row.status, 'refund_amount_mismatch',
              jsonb_build_object('refund_id', left(p_refund_id, 200), 'amount_cents', p_amount_cents,
                                 'outstanding_cents', v_outstanding, 'source', left(p_source, 40)));
      return jsonb_build_object('ok', false, 'code', 'REFUND_AMOUNT_MISMATCH',
                                'amount_cents', p_amount_cents, 'outstanding_cents', v_outstanding);
    end if;

    v_total := v_row.refunded_amount_cents + p_amount_cents;
    v_payment := case when v_row.paid_amount_cents is not null and v_total + v_row.external_refunded_cents >= v_row.paid_amount_cents then 'refunded' else 'partially_refunded' end;

    perform set_config('bolagio.refund_ok', 'yes', true);
    update bolagio_booking_intents set
      refund_state = 'completed', refund_id = p_refund_id, refund_completed_at = now(),
      refunded_amount_cents = v_total, refund_last_error = null
    where id = p_intent_id;
    perform set_config('bolagio.refund_ok', 'no', true);

    v_next := bolagio_booking_transition(
      p_intent_id, v_row.status, v_row.status, 'refund_completed:' || p_source,
      jsonb_build_object('payment_status', v_payment),
      p_correlation_id,
      'payment.refunded',
      jsonb_build_object('reference', v_row.reference, 'amountCents', p_amount_cents,
                         'currency', coalesce(v_row.paid_currency, v_row.currency),
                         'partial', v_payment = 'partially_refunded', 'refundId', p_refund_id));
    -- The refund was ours; the reconciliation job for its uncertainty, if any, is done.
    update bolagio_reconciliation_jobs set status = 'resolved', resolved_at = now(), resolution = 'refund evidence recorded'
    where intent_id = p_intent_id and reason = 'PAYMENT_REFUND_UNCERTAIN' and status in ('pending','claimed','failed');
    return jsonb_build_object('ok', true, 'refund_state', 'completed', 'payment_status', v_payment,
                              'refunded_amount_cents', v_total);
  end if;

  if p_outcome = 'unknown' then
    perform set_config('bolagio.refund_ok', 'yes', true);
    update bolagio_booking_intents set refund_state = 'unknown', refund_last_error = left(p_error, 400) where id = p_intent_id;
    perform set_config('bolagio.refund_ok', 'no', true);
    perform bolagio_queue_reconciliation(p_intent_id, 'PAYMENT_REFUND_UNCERTAIN', 1,
      jsonb_build_object('capture_id', v_row.payment_capture_id, 'amount_cents', v_row.refund_required_cents));
    insert into bolagio_outbox_events (event_type, aggregate_id, reference, payload)
    values ('booking.manual_review_required', p_intent_id, v_row.reference,
            jsonb_build_object('code', 'PAYMENT_REFUND_UNCERTAIN', 'reference', v_row.reference));
    return jsonb_build_object('ok', true, 'refund_state', 'unknown');
  end if;

  if p_outcome = 'failed' then
    -- A dashboard refund that failed: the figure it added is taken off again.
    if p_refund_id is not null and exists (
      select 1 from bolagio_booking_intent_events e
       where e.intent_id = p_intent_id and e.reason = 'external_refund' and e.detail->>'refund_id' = p_refund_id) then
      if exists (select 1 from bolagio_booking_intent_events e
                  where e.intent_id = p_intent_id and e.reason = 'external_refund_reverted' and e.detail->>'refund_id' = p_refund_id) then
        return jsonb_build_object('ok', true, 'duplicate', true);
      end if;
      update bolagio_booking_intents set external_refunded_cents = greatest(0, external_refunded_cents - (
        select (e.detail->>'amount_cents')::integer from bolagio_booking_intent_events e
         where e.intent_id = p_intent_id and e.reason = 'external_refund' and e.detail->>'refund_id' = p_refund_id limit 1))
      where id = p_intent_id returning * into v_row;
      insert into bolagio_booking_intent_events (intent_id, from_status, to_status, reason, correlation_id, detail)
      values (p_intent_id, v_row.status, v_row.status, 'external_refund_reverted', p_correlation_id, jsonb_build_object('refund_id', left(p_refund_id, 200)));
      if v_row.payment_status <> 'disputed' then
        perform bolagio_booking_transition(p_intent_id, v_row.status, v_row.status, 'refund_reverted',
          jsonb_build_object('payment_status', 'unknown'), p_correlation_id);
        perform bolagio_booking_transition(p_intent_id, v_row.status, v_row.status, 'refund_reverted',
          jsonb_build_object('payment_status', case when v_row.refunded_amount_cents + v_row.external_refunded_cents > 0 then 'partially_refunded' else 'paid' end),
          p_correlation_id);
      end if;
      perform bolagio_queue_reconciliation(p_intent_id, 'PAYMENT_REFUND_FAILED', 1,
        jsonb_build_object('refund_id', left(p_refund_id, 200), 'reverted', true, 'external', true));
      return jsonb_build_object('ok', true, 'reverted', true);
    end if;
    -- A provider can report a refund as made and take that back later (the
    -- card is closed; the money returns to our balance). Named by its id, it
    -- re-opens exactly the refund it is about, and nothing else.
    if v_row.refund_state = 'completed' then
      if p_refund_id is null or v_row.refund_id is distinct from p_refund_id then
        return jsonb_build_object('ok', false, 'code', 'REFUND_ALREADY_COMPLETED');
      end if;
      perform set_config('bolagio.refund_ok', 'yes', true);
      update bolagio_booking_intents set
        refund_state = 'failed', refund_last_error = left(p_error, 400), refund_id = null, refund_completed_at = null,
        refunded_amount_cents = greatest(0, refunded_amount_cents - coalesce(refund_required_cents, 0))
      where id = p_intent_id;
      perform set_config('bolagio.refund_ok', 'no', true);
      if v_row.payment_status <> 'disputed' then
      -- `unknown` is the only payment state a refunded row may leave to; the
      -- capture itself still stands, so the row says paid (or partly refunded).
      perform bolagio_booking_transition(p_intent_id, v_row.status, v_row.status, 'refund_reverted',
        jsonb_build_object('payment_status', 'unknown'), p_correlation_id);
      perform bolagio_booking_transition(p_intent_id, v_row.status, v_row.status, 'refund_reverted',
        jsonb_build_object('payment_status', case when v_row.external_refunded_cents > 0 then 'partially_refunded' else 'paid' end),
        p_correlation_id);
      end if;
      perform bolagio_queue_reconciliation(p_intent_id, 'PAYMENT_REFUND_FAILED', 1,
        jsonb_build_object('refund_id', left(p_refund_id, 200), 'reverted', true, 'error', left(p_error, 200)));
      return jsonb_build_object('ok', true, 'refund_state', 'failed', 'reverted', true);
    end if;
    -- Evidence about a refund of another sum says nothing about ours. Reading
    -- it as our failure would let the same money be refunded twice.
    if p_amount_cents is not null and p_amount_cents is distinct from v_row.refund_required_cents then
      return jsonb_build_object('ok', false, 'code', 'REFUND_AMOUNT_MISMATCH', 'outstanding_cents', v_row.refund_required_cents);
    end if;
    if v_row.refund_state not in ('pending','unknown','failed') then
      return jsonb_build_object('ok', false, 'code', 'REFUND_NOT_IN_PROGRESS', 'refund_state', v_row.refund_state);
    end if;
    perform set_config('bolagio.refund_ok', 'yes', true);
    update bolagio_booking_intents set refund_state = 'failed', refund_last_error = left(p_error, 400) where id = p_intent_id;
    perform set_config('bolagio.refund_ok', 'no', true);
    perform bolagio_queue_reconciliation(p_intent_id, 'PAYMENT_REFUND_FAILED', 2,
      jsonb_build_object('capture_id', v_row.payment_capture_id, 'error', left(p_error, 200)));
    return jsonb_build_object('ok', true, 'refund_state', 'failed');
  end if;

  return jsonb_build_object('ok', false, 'code', 'INVALID_OUTCOME');
end $$;

-- ── 4c. Disputes ──────────────────────────────────────────────────────────
-- A dispute is not a refund and never settles one. It marks the payment
-- `disputed`, which stops the refund saga and the confirmation mail and shows
-- in Control, and every step goes to a person. Closed in our favour, the
-- payment goes back to what the refunds say it is. A late step of a dispute
-- that has already closed changes nothing.
create or replace function bolagio_record_dispute(
  p_intent_id uuid,
  p_dispute_id text,
  p_phase text,
  p_status text default null,
  p_amount_cents integer default null,
  p_event_id text default null,
  p_correlation_id text default null
) returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_row bolagio_booking_intents;
  v_won boolean;
  v_payment text;
  v_known boolean;
begin
  select * into v_row from bolagio_booking_intents where id = p_intent_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND'); end if;

  v_won := p_phase = 'closed' and coalesce(p_status, '') in ('won', 'warning_closed');
  if p_phase <> 'closed' and p_dispute_id is not null and exists (
    select 1 from bolagio_booking_intent_events e
     where e.intent_id = p_intent_id and e.reason = 'dispute:closed' and e.detail->>'dispute_id' = p_dispute_id) then
    return jsonb_build_object('ok', true, 'stale', true, 'payment_status', v_row.payment_status);
  end if;
  v_known := exists (
    select 1 from bolagio_booking_intent_events e
     where e.intent_id = p_intent_id and e.reason = 'dispute:' || p_phase and e.detail->>'event_id' = p_event_id);
  if v_known then return jsonb_build_object('ok', true, 'duplicate', true, 'payment_status', v_row.payment_status); end if;

  v_payment := v_row.payment_status::text;
  if v_won then
    if v_row.payment_status = 'disputed' then
      v_payment := case
        when v_row.refunded_amount_cents + v_row.external_refunded_cents = 0 then 'paid'
        when v_row.paid_amount_cents is not null and v_row.refunded_amount_cents + v_row.external_refunded_cents >= v_row.paid_amount_cents then 'refunded'
        else 'partially_refunded' end;
    end if;
  elsif v_row.payment_status in ('paid', 'refunded', 'partially_refunded') then
    v_payment := 'disputed';
  end if;

  insert into bolagio_booking_intent_events (intent_id, from_status, to_status, reason, correlation_id, detail)
  values (p_intent_id, v_row.status, v_row.status, 'dispute:' || left(p_phase, 40), p_correlation_id,
          jsonb_build_object('dispute_id', left(p_dispute_id, 200), 'status', left(p_status, 60),
                             'amount_cents', p_amount_cents, 'event_id', left(p_event_id, 200)));
  if v_payment <> v_row.payment_status::text then
    perform bolagio_booking_transition(p_intent_id, v_row.status, v_row.status, 'dispute_payment_state',
      jsonb_build_object('payment_status', v_payment, 'reconciliation_state', 'manual'), p_correlation_id);
  end if;
  perform bolagio_queue_reconciliation(p_intent_id, 'PAYMENT_DISPUTED', 1,
    jsonb_build_object('eventId', left(p_event_id, 200), 'disputeId', left(p_dispute_id, 200),
                       'disputePhase', left(p_phase, 40), 'disputeStatus', left(p_status, 60)));
  return jsonb_build_object('ok', true, 'payment_status', v_payment);
end $$;

-- ── 4d. Finance: a won dispute brings the money back ──────────────────────
-- `funds_withdrawn` was a cash-out; `funds_reinstated` had no counterpart, so
-- a dispute decided in our favour stayed a loss. One column is appended.
create or replace view bolagio_finance_refund_events with (security_invoker = true) as
select e.id                                   as event_id,
       e.event_type,
       e.received_at,
       coalesce(e.event_time, e.received_at)  as occurred_at,
       case when e.event_type in ('PAYMENT.CAPTURE.REVERSED', 'charge.dispute.funds_withdrawn')
            then 'reversal:' || e.capture_id
            when e.event_type = 'charge.dispute.funds_reinstated'
            then 'reinstated:' || e.capture_id else e.capture_id end
                                              as provider_reference,
       e.amount_cents,
       e.currency,
       (select i.id from bolagio_booking_intents i
         where (e.reference is not null and i.reference = e.reference)
            or (e.order_id is not null and i.payment_order_id = e.order_id)
            or (e.event_type in ('PAYMENT.CAPTURE.REVERSED', 'charge.dispute.funds_withdrawn', 'charge.dispute.funds_reinstated')
                and i.payment_capture_id = e.capture_id)
         order by (i.reference = e.reference) desc nulls last
         limit 1)                             as intent_id,
       e.provider::text                       as provider,
       (e.event_type in ('PAYMENT.CAPTURE.REVERSED', 'charge.dispute.funds_withdrawn'))
                                              as is_reversal,
       (e.event_type = 'charge.dispute.funds_reinstated')
                                              as is_reinstatement
from bolagio_payment_events e
where e.verification = 'verified'
  and e.capture_id is not null
  and coalesce(e.amount_cents, 0) > 0
  and (
        (e.provider::text = 'paypal'
          and e.event_type in ('PAYMENT.CAPTURE.REFUNDED', 'PAYMENT.CAPTURE.REVERSED'))
     or (e.provider::text = 'stripe'
          and ((e.event_type in ('refund.created', 'refund.updated')
                and e.payload #>> '{data,object,status}' = 'succeeded')
               or e.event_type in ('charge.dispute.funds_withdrawn', 'charge.dispute.funds_reinstated')))
      );

-- ── 5. An incident page, counted atomically ───────────────────────────────
-- Two channels reporting at once used to read the same number and write the
-- same number plus one.
create or replace function bolagio_record_incident_page(p_incident_id uuid, p_now timestamptz default now()) returns boolean
language plpgsql
set search_path = public, pg_temp
as $$
begin
  update bolagio_incidents set
    last_paged_at = greatest(coalesce(last_paged_at, p_now), p_now),
    pages_delivered = pages_delivered + 1
  where id = p_incident_id and resolved_at is null;
  return found;
end $$;

-- ── 6. PayPal fees, from the inbox ────────────────────────────────────────
-- PayPal reports its fee inside the capture's own webhook. The figure is
-- copied from verified rows only, once per capture. A row stored before the
-- sanitiser kept the breakdown has none and stays without a fee: unknown, not
-- zero. Never touches the inbox, a booking or a payment state.
create or replace function bolagio_store_paypal_fees(p_limit integer default 200) returns integer
language plpgsql
set search_path = public, pg_temp
as $$
declare v_count integer := 0; r record; v_new boolean;
begin
  for r in
    select * from (
      select distinct on (e.capture_id)
        e.capture_id, e.amount_cents, coalesce(e.event_time, e.received_at) as at,
        case when e.reference ~ '^[A-Z]{3}-[0-9A-Z-]{4,32}$' then e.reference end as reference,
        e.payload #>> '{resource,seller_receivable_breakdown,paypal_fee,value}' as fee,
        upper(e.payload #>> '{resource,seller_receivable_breakdown,paypal_fee,currency_code}') as currency,
        upper(e.currency) as gross_currency
      from bolagio_payment_events e
      where e.provider::text = 'paypal' and e.verification = 'verified' and e.event_type = 'PAYMENT.CAPTURE.COMPLETED'
        and e.capture_id is not null
        and e.payload #>> '{resource,seller_receivable_breakdown,paypal_fee,value}' ~ '^\d{1,7}(\.\d{1,2})?$'
        and not exists (select 1 from bolagio_payment_fees f where f.idempotency_key = 'fee:paypal:' || e.capture_id)
      order by e.capture_id, e.received_at
    ) x
    where x.currency ~ '^[A-Z]{3}$'
    limit greatest(1, least(1000, coalesce(p_limit, 200)))
  loop
    select recorded into v_new from bolagio_record_payment_fee(jsonb_build_object(
      'provider', 'paypal', 'source_ref', r.capture_id, 'provider_ref', r.capture_id, 'charge_ref', r.capture_id,
      'booking_reference', r.reference, 'fee_cents', round(r.fee::numeric * 100)::integer, 'currency', r.currency,
      'gross_cents', case when r.gross_currency = r.currency then r.amount_cents end,
      'net_cents', case when r.gross_currency = r.currency then r.amount_cents - round(r.fee::numeric * 100)::integer end,
      'origin', 'payment_verified', 'occurred_at', r.at));
    if v_new then v_count := v_count + 1; end if;
  end loop;
  return v_count;
end $$;

-- ── Privileges ────────────────────────────────────────────────────────────
do $$
declare fn text;
begin
  foreach fn in array array[
    'bolagio_queue_guest_mail_event()',
    'bolagio_defer_outbox_event(uuid,text,timestamptz,text)',
    'bolagio_settle_unconfirmed_deliveries()',
    'bolagio_requeue_message_delivery(uuid,text)',
    'bolagio_record_payment_capture(text,bolagio_payment_provider,text,text,integer,character,text)',
    'bolagio_record_external_refund(uuid,text,integer,text,text)',
    'bolagio_request_cancellation(uuid,text,text,boolean,integer,text)',
    'bolagio_begin_refund(uuid,text)',
    'bolagio_record_refund_outcome(uuid,text,text,integer,text,text,text)',
    'bolagio_record_dispute(uuid,text,text,text,integer,text,text)',
    'bolagio_record_incident_page(uuid,timestamptz)',
    'bolagio_store_paypal_fees(integer)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end $$;
revoke all on bolagio_finance_refund_events from anon, authenticated;
grant select on bolagio_finance_refund_events to service_role;
