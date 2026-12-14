-- ════════════════════════════════════════════════════════════════════════════
-- REAL Postgres tests for 20261215120000_payment_provider_neutrality.sql.
--
-- Runs after tests/sql/concurrency.sql on the same throwaway database (the
-- helpers `t_intent` and `t_assert` are defined there). Every assertion
-- raises on failure. Cleans up after itself: the race scripts that follow
-- delete every intent, and attempts reference intents.
--
-- What is proven here:
--   • at most ONE open attempt per booking — by the function AND by the index
--   • re-opening the same provider + quote returns the same attempt
--   • amount and currency come from the intent; an unquoted intent is refused
--   • a bound object id is never re-pointed; facts are immutable; no deletes
--   • a closed attempt never re-opens — except to record money that arrived
--   • a capture recorded on the intent closes its attempt in the same
--     transaction; a capture of a SUPERSEDED order goes to manual review and
--     closes nothing
--   • the finance checks accept `stripe`; the refund view reads Stripe refunds
--     only once they have succeeded, and disputes as reversals
--   • the browser roles cannot read the table or call the functions
-- ════════════════════════════════════════════════════════════════════════════

\set ON_ERROR_STOP on
set client_min_messages = notice;

create or replace function t_attempts_reset() returns void language plpgsql as $$
begin
  alter table bolagio_payment_attempts disable trigger bolagio_payment_attempt_guard;
  delete from bolagio_payment_attempts;
  alter table bolagio_payment_attempts enable trigger bolagio_payment_attempt_guard;
  delete from bolagio_payment_events where provider_event_id like 'evt_attempts_%';
  delete from bolagio_booking_intents where reference like 'BLG-PA%';
end $$;

select t_attempts_reset();

do $$
declare
  i uuid; a1 bolagio_payment_attempts; a2 bolagio_payment_attempts; a3 bolagio_payment_attempts; r jsonb;
begin
  i := t_intent('BLG-PA0001', 'schulstrasse-i', '2027-05-01', '2027-05-03');

  -- Open: amount and currency are the intent's.
  a1 := bolagio_open_payment_attempt(i, 'stripe', 'hash-1');
  perform t_assert(a1.state = 'open' and a1.amount_cents = 42500 and a1.currency = 'EUR' and a1.provider_object_id is null,
    'an attempt opens with the intent''s own amount and currency');

  -- Idempotent for the same provider and quote.
  a2 := bolagio_open_payment_attempt(i, 'stripe', 'hash-1');
  perform t_assert(a2.id = a1.id, 're-opening the same provider and quote returns the same attempt');

  -- A second, different attempt is refused while one is open.
  begin
    perform bolagio_open_payment_attempt(i, 'paypal', 'hash-1');
    raise exception 'FAILED: a second open attempt was created';
  exception when sqlstate 'BLG02' then null;
  end;
  begin
    perform bolagio_open_payment_attempt(i, 'stripe', 'hash-2');
    raise exception 'FAILED: an open attempt for another quote was created';
  exception when sqlstate 'BLG02' then null;
  end;
  -- …and the index holds even against a direct insert.
  begin
    insert into bolagio_payment_attempts (intent_id, provider, quote_hash, amount_cents, currency)
    values (i, 'paypal', 'hash-x', 42500, 'EUR');
    raise exception 'FAILED: the one-open index let a second open attempt in';
  exception when unique_violation then null;
  end;
  raise notice 'ok — a booking can never have two open attempts (function and index)';

  -- Bind, idempotently; never re-point.
  a1 := bolagio_bind_payment_attempt(a1.id, 'pi_attempts_1');
  a1 := bolagio_bind_payment_attempt(a1.id, 'pi_attempts_1');
  perform t_assert(a1.provider_object_id = 'pi_attempts_1', 'binding the same object id twice is harmless');
  begin
    perform bolagio_bind_payment_attempt(a1.id, 'pi_attempts_other');
    raise exception 'FAILED: a bound attempt was re-pointed';
  exception when sqlstate 'BLG03' then null;
  end;
  raise notice 'ok — a bound attempt is never re-pointed';

  -- Facts are immutable; nothing is deleted.
  begin
    update bolagio_payment_attempts set amount_cents = 1 where id = a1.id;
    raise exception 'FAILED: an attempt''s amount was changed';
  exception when sqlstate 'BLG03' then null;
  end;
  begin
    delete from bolagio_payment_attempts where id = a1.id;
    raise exception 'FAILED: an attempt was deleted';
  exception when sqlstate 'BLG03' then null;
  end;
  raise notice 'ok — an attempt''s booking, amount and quote are fixed and attempts are never deleted';

  -- Switch method: close, then the other provider may open.
  a1 := bolagio_close_payment_attempt(a1.id, 'superseded', 'guest switched to paypal');
  perform t_assert(a1.state = 'superseded' and a1.closed_at is not null, 'closing records the state and the time');
  a1 := bolagio_close_payment_attempt(a1.id, 'superseded', 'again');
  perform t_assert(a1.close_reason = 'guest switched to paypal', 'closing twice is idempotent and keeps the first reason');
  begin
    update bolagio_payment_attempts set state = 'open', closed_at = null where id = a1.id;
    raise exception 'FAILED: a closed attempt re-opened';
  exception when sqlstate 'BLG03' then null;
  end;
  raise notice 'ok — a closed attempt never re-opens';

  a3 := bolagio_open_payment_attempt(i, 'paypal', 'hash-1');
  perform t_assert(a3.id <> a1.id and a3.state = 'open', 'after closing, the other provider may open');
  a3 := bolagio_bind_payment_attempt(a3.id, 'ORDER-PA-1');

  -- The intent points at the open attempt's order (what createPaymentOrder does).
  perform bolagio_acquire_lock(i);
  perform bolagio_booking_transition(i, 'locking'::bolagio_booking_status, 'hold_created'::bolagio_booking_status,
    'fixture', jsonb_build_object('beds24_booking_id','99101','payment_order_id','ORDER-PA-1',
                                  'payment_provider','paypal','payment_status','order_created'));

  -- Money arriving on the SUPERSEDED Stripe intent is a mismatch: manual
  -- review, recorded nowhere as the booking's payment, and no attempt closes.
  r := bolagio_record_payment_capture('BLG-PA0001', 'stripe', 'pi_attempts_1', 'ch_attempts_1', 42500, 'EUR');
  perform t_assert(r->>'outcome' = 'mismatch', 'a capture of a superseded attempt is a mismatch, not a payment');
  perform t_assert((select status::text from bolagio_booking_intents where id = i) = 'manual_review',
    '…and the booking goes to manual review');
  perform t_assert((select state from bolagio_payment_attempts where id = a3.id) = 'open',
    '…and the open attempt is untouched');
end $$;

do $$
declare i uuid; a bolagio_payment_attempts; r jsonb;
begin
  -- The happy path: the capture closes its own attempt, in the same transaction.
  i := t_intent('BLG-PA0002', 'schulstrasse-i', '2027-05-10', '2027-05-12');
  a := bolagio_open_payment_attempt(i, 'stripe', 'hash-2');
  a := bolagio_bind_payment_attempt(a.id, 'pi_attempts_2');
  perform bolagio_acquire_lock(i);
  perform bolagio_booking_transition(i, 'locking'::bolagio_booking_status, 'hold_created'::bolagio_booking_status,
    'fixture', jsonb_build_object('beds24_booking_id','99102','payment_order_id','pi_attempts_2',
                                  'payment_provider','stripe','payment_status','order_created'));
  r := bolagio_record_payment_capture('BLG-PA0002', 'stripe', 'pi_attempts_2', 'ch_attempts_2', 42500, 'EUR');
  perform t_assert(r->>'outcome' = 'applied', 'a matching Stripe capture is applied by the unchanged capture function');
  perform t_assert((select state from bolagio_payment_attempts where id = a.id) = 'captured',
    'the capture closed its attempt as captured');
  perform t_assert(not exists (select 1 from bolagio_payment_attempts where intent_id = i and state = 'open'),
    'a paid booking has no open attempt left');

  -- An unquoted booking cannot open an attempt: no amount, no attempt.
  insert into bolagio_booking_intents (reference, unit_id, check_in, check_out, adults, idempotency_key, currency)
  select 'BLG-PA0003', id, '2027-06-01', '2027-06-03', 2, 'key-BLG-PA0003', 'EUR' from bolagio_units where slug = 'schulstrasse-i'
  returning id into i;
  begin
    perform bolagio_open_payment_attempt(i, 'stripe', 'hash-3');
    raise exception 'FAILED: an attempt opened without an authoritative total';
  exception when sqlstate 'BLG04' then null;
  end;
  raise notice 'ok — no authoritative total, no attempt';
end $$;

do $$
declare i uuid;
begin
  -- Finance accepts Stripe.
  perform t_assert(pg_get_constraintdef((select oid from pg_constraint where conname = 'bolagio_finance_payments_source_check')) like '%''stripe''%',
    'finance payments accept source stripe');
  perform t_assert(pg_get_constraintdef((select oid from pg_constraint where conname = 'bolagio_finance_accounts_kind_check')) like '%''stripe''%',
    'finance accounts accept kind stripe');

  -- Refund evidence: a pending Stripe refund is not money that left; a
  -- succeeded one is; a dispute's withdrawn funds are a reversal.
  select id into i from bolagio_booking_intents where reference = 'BLG-PA0002';
  insert into bolagio_payment_events (provider, provider_event_id, event_type, verification, payload, order_id, capture_id, reference, amount_cents, currency)
  values
    ('stripe', 'evt_attempts_1', 'refund.created', 'verified',
     '{"data":{"object":{"object":"refund","status":"pending"}}}', 'pi_attempts_2', 're_attempts_1', 'BLG-PA0002', 10000, 'EUR'),
    ('stripe', 'evt_attempts_2', 'refund.updated', 'verified',
     '{"data":{"object":{"object":"refund","status":"succeeded"}}}', 'pi_attempts_2', 're_attempts_1', 'BLG-PA0002', 10000, 'EUR'),
    ('stripe', 'evt_attempts_3', 'charge.dispute.funds_withdrawn', 'verified',
     '{"data":{"object":{"object":"dispute","status":"needs_response"}}}', 'pi_attempts_2', 'ch_attempts_2', 'BLG-PA0002', 42500, 'EUR'),
    ('stripe', 'evt_attempts_4', 'refund.updated', 'failed',
     '{"data":{"object":{"object":"refund","status":"succeeded"}}}', 'pi_attempts_2', 're_attempts_9', 'BLG-PA0002', 500, 'EUR');
  perform t_assert((select count(*) from bolagio_finance_refund_events where event_id in
      (select id from bolagio_payment_events where provider_event_id = 'evt_attempts_1')) = 0,
    'a pending Stripe refund is not refund evidence');
  perform t_assert((select count(*) from bolagio_finance_refund_events r
                     where r.provider = 'stripe' and r.provider_reference = 're_attempts_1' and r.intent_id = i and not r.is_reversal) = 1,
    'a succeeded Stripe refund is refund evidence, attributed to its booking');
  perform t_assert((select count(*) from bolagio_finance_refund_events r
                     where r.provider_reference = 'reversal:ch_attempts_2' and r.is_reversal and r.intent_id = i) = 1,
    'a Stripe dispute''s withdrawn funds are a reversal of the charge');
  perform t_assert(not exists (select 1 from bolagio_finance_refund_events where provider_reference = 're_attempts_9'),
    'an unverified event is never refund evidence');
  perform t_assert(exists (select 1 from bolagio_finance_ingestion_queue where intent_id = i),
    'Stripe refund evidence queues the booking for finance ingestion');
end $$;

do $$ begin
  perform t_assert(not has_table_privilege('anon', 'public.bolagio_payment_attempts', 'select')
               and not has_table_privilege('authenticated', 'public.bolagio_payment_attempts', 'select'),
    'the browser roles cannot read payment attempts');
  perform t_assert(not has_function_privilege('anon', 'bolagio_open_payment_attempt(uuid,bolagio_payment_provider,text)', 'execute')
               and not has_function_privilege('authenticated', 'bolagio_close_payment_attempt(uuid,text,text)', 'execute'),
    'the browser roles cannot open or close attempts');
end $$;

select t_attempts_reset();
drop function t_attempts_reset();
\echo '════ payment attempt tests passed ════'
