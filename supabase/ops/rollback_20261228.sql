-- ════════════════════════════════════════════════════════════════════════════
-- ROLLBACK of 20261228120000_guest_mail_and_payment_recovery.sql (#18).
--
--   psql "$DATABASE_URL" -1 -v ON_ERROR_STOP=1 -f supabase/ops/rollback_20261228.sql
--
-- BEHAVIOUR goes, RECORDS stay.
--
--   removed   the guest-mail trigger and the functions #18 introduced
--   restored  the predecessors of the six objects #18 replaced, verbatim
--             (the refund view keeps its appended column, always false:
--             PostgreSQL cannot drop a view column that others depend on)
--   kept      external_refunded_cents and every figure in it; every delivery
--             row, whatever its kind; every recorded scheduler run. Both
--             checks therefore stay as wide as #18 made them.
--
-- `guest.*` lifecycle events nobody has sent yet are settled, so that applying
-- #18 again later cannot send mail about something long past. The time-driven
-- guest events of #6 are not touched.
--
-- Deploy the previous application version FIRST: the current one calls these
-- functions. Before rolling back, look at open refunds and disputes: with the
-- old functions a dashboard refund no longer reduces what can be refunded.
-- ════════════════════════════════════════════════════════════════════════════

drop trigger if exists bolagio_booking_intents_guest_mail on bolagio_booking_intents;
drop function if exists bolagio_queue_guest_mail_event();
drop function if exists bolagio_defer_outbox_event(uuid, text, timestamptz, text);
drop function if exists bolagio_settle_unconfirmed_deliveries();
drop function if exists bolagio_record_external_refund(uuid, text, integer, text, text);
drop function if exists bolagio_record_dispute(uuid, text, text, text, integer, text, text);
drop function if exists bolagio_record_incident_page(uuid, timestamptz);
drop function if exists bolagio_store_paypal_fees(integer);

update bolagio_outbox_events set
  status = 'succeeded', processed_at = now(), claim_expires_at = null, claimed_by = null,
  last_error = 'settled unsent by rollback_20261228'
where processed_at is null
  and event_type in ('guest.payment_received','guest.payment_failed','guest.hold_expired',
                     'guest.cancellation_confirmed','guest.refund_completed');

-- ── predecessors, verbatim ────────────────────────────────────────────────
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
  return true;
end $$;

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
    -- The booking was somewhere `paid` is not reachable from — `confirmed`
    -- already, or `cancelled`. Money has moved and the reservation state does
    -- not follow. A human decides, and the payment fact is still recorded.
    perform bolagio_queue_reconciliation(v_row.id, 'PAYMENT_AFTER_TERMINAL_STATE', 1,
      jsonb_build_object('status', v_row.status, 'capture_id', p_capture_id));
    return jsonb_build_object('outcome','not_applicable','status', v_row.status);
  end if;

  return jsonb_build_object('outcome','applied','status', v_next.status,
                            'payment_status', v_next.payment_status);
end $$;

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
    if p_refund_cents < 0 or (v_row.paid_amount_cents is not null and p_refund_cents > v_row.paid_amount_cents - v_row.refunded_amount_cents) then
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
    v_payment := case when v_row.paid_amount_cents is not null and v_total >= v_row.paid_amount_cents then 'refunded' else 'partially_refunded' end;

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
    perform set_config('bolagio.refund_ok', 'yes', true);
    update bolagio_booking_intents set refund_state = 'failed', refund_last_error = left(p_error, 400) where id = p_intent_id;
    perform set_config('bolagio.refund_ok', 'no', true);
    perform bolagio_queue_reconciliation(p_intent_id, 'PAYMENT_REFUND_FAILED', 2,
      jsonb_build_object('capture_id', v_row.payment_capture_id, 'error', left(p_error, 200)));
    return jsonb_build_object('ok', true, 'refund_state', 'failed');
  end if;

  return jsonb_build_object('ok', false, 'code', 'INVALID_OUTCOME');
end $$;

create or replace view bolagio_finance_refund_events with (security_invoker = true) as
select e.id                                   as event_id,
       e.event_type,
       e.received_at,
       coalesce(e.event_time, e.received_at)  as occurred_at,
       case when e.event_type in ('PAYMENT.CAPTURE.REVERSED', 'charge.dispute.funds_withdrawn')
            then 'reversal:' || e.capture_id else e.capture_id end
                                              as provider_reference,
       e.amount_cents,
       e.currency,
       (select i.id from bolagio_booking_intents i
         where (e.reference is not null and i.reference = e.reference)
            or (e.order_id is not null and i.payment_order_id = e.order_id)
            or (e.event_type in ('PAYMENT.CAPTURE.REVERSED', 'charge.dispute.funds_withdrawn')
                and i.payment_capture_id = e.capture_id)
         order by (i.reference = e.reference) desc nulls last
         limit 1)                             as intent_id,
       e.provider::text                       as provider,
       (e.event_type in ('PAYMENT.CAPTURE.REVERSED', 'charge.dispute.funds_withdrawn'))
                                              as is_reversal,
       false                                  as is_reinstatement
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
               or e.event_type = 'charge.dispute.funds_withdrawn'))
      );

do $$
declare fn text;
begin
  foreach fn in array array[
    'bolagio_requeue_message_delivery(uuid,text)',
    'bolagio_record_payment_capture(text,bolagio_payment_provider,text,text,integer,character,text)',
    'bolagio_request_cancellation(uuid,text,text,boolean,integer,text)',
    'bolagio_begin_refund(uuid,text)',
    'bolagio_record_refund_outcome(uuid,text,text,integer,text,text,text)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end $$;
