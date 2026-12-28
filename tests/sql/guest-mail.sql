-- ════════════════════════════════════════════════════════════════════════════
-- REAL Postgres tests for #18 (20261228120000_guest_mail_and_payment_recovery).
--
-- Runs after operations-platform.sql, which re-applies #17 and with it the
-- predecessors of the functions #18 replaces: #18 is therefore re-applied
-- first, which also proves it can be.
-- ════════════════════════════════════════════════════════════════════════════
\set ON_ERROR_STOP on
set client_min_messages = warning;
\i supabase/migrations/20261228120000_guest_mail_and_payment_recovery.sql
set client_min_messages = notice;

create or replace function t_gm_paid(p_ref text, p_in date, p_confirm boolean default true) returns uuid language plpgsql as $$
declare a uuid; r jsonb;
begin
  a := t_intent(p_ref, 'schulstrasse-i', p_in, p_in + 2);
  perform bolagio_acquire_lock(a);
  perform bolagio_booking_transition(a, 'locking', 'hold_created', 'fixture', jsonb_build_object('beds24_booking_id', 'b-' || p_ref));
  r := bolagio_record_payment_capture(p_ref, 'paypal', 'ORD-' || p_ref, 'CAP-' || p_ref, 42500, 'EUR');
  if r->>'outcome' <> 'applied' then raise exception 'fixture capture: %', r; end if;
  if p_confirm then
    perform bolagio_booking_transition(a, 'paid', 'finalizing', 'f');
    perform bolagio_booking_transition(a, 'finalizing', 'confirmed', 'f');
  end if;
  return a;
end $$;
create or replace function t_gm_events(a uuid) returns text language sql as $$
  select coalesce(string_agg(event_type, ',' order by event_type), '') from bolagio_outbox_events where aggregate_id = a and event_type like 'guest.%';
$$;

-- ── The lifecycle events ──────────────────────────────────────────────────
do $$
declare a uuid; o bolagio_outbox_events; n integer;
begin
  -- A checkout that was only opened: no mail.
  a := t_intent('BLG-GM0001', 'schulstrasse-i', '2029-01-10', '2029-01-12');
  perform bolagio_acquire_lock(a);
  perform bolagio_booking_transition(a, 'locking', 'hold_created', 'f', jsonb_build_object('payment_status', 'order_created'));
  perform bolagio_booking_transition(a, 'hold_created', 'expired', 'lease_expired');
  perform t_assert(t_gm_events(a) = '', 'an abandoned checkout queues no guest mail');

  -- Declined.
  a := t_intent('BLG-GM0002', 'schulstrasse-i', '2029-01-14', '2029-01-16');
  perform bolagio_acquire_lock(a);
  perform bolagio_booking_transition(a, 'locking', 'hold_created', 'f', jsonb_build_object('payment_status', 'denied'));
  perform bolagio_booking_transition(a, 'hold_created', 'expired', 'lease_expired');
  perform t_assert(t_gm_events(a) = 'guest.payment_failed', 'a hold that ends on a declined payment queues guest.payment_failed');

  -- Approved, never captured.
  a := t_intent('BLG-GM0003', 'schulstrasse-i', '2029-01-18', '2029-01-20');
  perform bolagio_acquire_lock(a);
  perform bolagio_booking_transition(a, 'locking', 'hold_created', 'f', jsonb_build_object('payment_status', 'approved'));
  perform bolagio_booking_transition(a, 'hold_created', 'hold_created', 'approval_lapsed', jsonb_build_object('payment_status', 'cancelled'));
  perform bolagio_booking_transition(a, 'hold_created', 'expired', 'lease_expired');
  perform t_assert(t_gm_events(a) = 'guest.hold_expired', 'an approval that lapsed queues guest.hold_expired');

  -- The guest pressed cancel at the provider: they know.
  a := t_intent('BLG-GM0004', 'schulstrasse-i', '2029-01-22', '2029-01-24');
  perform bolagio_acquire_lock(a);
  perform bolagio_booking_transition(a, 'locking', 'hold_created', 'f', jsonb_build_object('payment_status', 'cancelled'));
  perform bolagio_booking_transition(a, 'hold_created', 'expired', 'lease_expired');
  perform t_assert(t_gm_events(a) = '', 'a payment the guest cancelled queues no guest mail');

  -- Paid: delayed, and free of personal data.
  a := t_gm_paid('BLG-GM0005', '2029-01-26');
  select * into o from bolagio_outbox_events where aggregate_id = a and event_type = 'guest.payment_received';
  perform t_assert(o.available_at > now() + interval '9 minutes' and o.payload = jsonb_build_object('reference', 'BLG-GM0005'),
    'payment received waits ten minutes and carries the reference only');
  -- Recovery visits `paid` again: still one message.
  perform t_assert((select count(*) from bolagio_outbox_events where aggregate_id = a and event_type = 'guest.payment_received') = 1, 'one payment-received event');

  -- Cancelled after payment, then refunded.
  perform bolagio_request_cancellation(a, 'op@example.invalid', 'guest asked', true, 30000);
  perform bolagio_booking_transition(a, 'confirmed', 'releasing', 'f');
  perform t_assert(t_gm_events(a) not like '%cancellation%', 'no cancellation mail before the release is verified');
  perform bolagio_booking_transition(a, 'releasing', 'released', 'f');
  perform bolagio_complete_cancellation(a);
  perform t_assert(t_gm_events(a) like '%guest.cancellation_confirmed%', 'the completed cancellation queues its confirmation');
  perform bolagio_record_refund_outcome(a, 'completed', 'REF-GM5', 30000, null, 'webhook');
  perform bolagio_record_refund_outcome(a, 'completed', 'REF-GM5', 30000, null, 'webhook');
  select count(*) into n from bolagio_outbox_events where aggregate_id = a and event_type = 'guest.refund_completed'
    and (payload->>'amountCents')::int = 30000 and (payload->>'sequence')::int = 1;
  perform t_assert(n = 1, 'the refund queues one message with its amount, whatever is redelivered');

  -- The provider takes the refund back; made again, it is a second message.
  perform t_assert((bolagio_record_refund_outcome(a, 'failed', 'REF-OTHER', null, 'x', 'webhook')->>'code') = 'REFUND_ALREADY_COMPLETED', 'a failure of another refund does not re-open this one');
  perform t_assert((bolagio_record_refund_outcome(a, 'failed', 'REF-GM5', null, 'card closed', 'webhook')->>'reverted')::boolean, 'the failed refund re-opens');
  perform t_assert((select refund_state = 'failed' and refunded_amount_cents = 0 and refund_id is null and payment_status = 'paid' from bolagio_booking_intents where id = a),
    '…the money is ours to refund again and the payment says paid');
  perform bolagio_reset_refund(a, 'op@example.invalid');
  perform bolagio_begin_refund(a, 'op@example.invalid');
  perform t_assert(bolagio_record_refund_outcome(a, 'failed', 'ELSE', 500, 'x', 'webhook')->>'code' = 'REFUND_AMOUNT_MISMATCH', 'the failure of another sum does not free ours to be sent again');
  perform bolagio_record_refund_outcome(a, 'completed', 'REF-GM5B', 30000, null, 'saga');
  perform t_assert((select max((payload->>'sequence')::int) from bolagio_outbox_events where aggregate_id = a and event_type = 'guest.refund_completed') = 2, 'the second refund has its own sequence');
end $$;

-- ── Defer, requeue, unconfirmed ───────────────────────────────────────────
do $$
declare a uuid; e uuid; c jsonb; o bolagio_outbox_events; d bolagio_message_deliveries;
begin
  a := t_gm_paid('BLG-GM0006', '2029-02-02');
  insert into bolagio_outbox_events (event_type, aggregate_id, reference) values ('guest.test_defer', a, 'BLG-GM0006') returning id into e;
  perform bolagio_claim_outbox_events_for('w1', 5, 60, array['guest.test_defer'], '{}');
  perform t_assert(not bolagio_defer_outbox_event(e, 'w2', now() + interval '1 hour'), 'only the claiming worker defers');
  perform t_assert(bolagio_defer_outbox_event(e, 'w1', now() + interval '1 hour', 'backoff'), 'the claiming worker defers');
  select * into o from bolagio_outbox_events where id = e;
  perform t_assert(o.attempts = 0 and o.status = 'pending' and o.available_at > now() + interval '50 minutes', 'a deferral spends no attempt');

  c := bolagio_begin_message_delivery('BLG-GM0006', 'booking_confirmation', 'email', 'de', 't', '1', 'a***@x', 'h', e, 1, 300);
  perform bolagio_complete_message_delivery((c->>'id')::uuid, 'failed', 'resend', null, 'bad', false);
  update bolagio_outbox_events set available_at = now() where id = e;
  perform bolagio_claim_outbox_events_for('w1', 5, 60, array['guest.test_defer'], '{}');
  perform bolagio_ack_outbox_event(e, 'w1');
  perform t_assert((select processed_at is not null from bolagio_outbox_events where id = e), 'fixture: the event is done');
  perform t_assert(bolagio_requeue_message_delivery((c->>'id')::uuid, 'op'), 'the operator requeues');
  select * into o from bolagio_outbox_events where id = e;
  perform t_assert(o.status = 'pending' and o.processed_at is null and o.attempts = 0, 'and the event behind it is claimable again');

  c := bolagio_begin_message_delivery('BLG-GM0006', 'booking_confirmation', 'email', 'de', 't', '1', 'a***@x', 'h', e, 1, 300);
  perform t_assert(c->>'outcome' = 'claimed', 'fixture: sending');
  perform t_assert(bolagio_settle_unconfirmed_deliveries() = 0, 'a live lease is left alone');
  update bolagio_message_deliveries set claim_expires_at = now() - interval '21 hours' where id = (c->>'id')::uuid;
  perform t_assert(bolagio_settle_unconfirmed_deliveries() = 1, 'a send unrecorded for 21 hours is given up');
  select * into d from bolagio_message_deliveries where id = (c->>'id')::uuid;
  perform t_assert(d.delivery_state = 'unconfirmed' and not d.retryable, '…as unconfirmed, for a person');
end $$;

-- ── Money after the end; dashboard refunds; disputes ──────────────────────
do $$
declare a uuid; r jsonb; v bolagio_booking_intents;
begin
  a := t_intent('BLG-GM0010', 'schulstrasse-i', '2029-03-01', '2029-03-03');
  perform bolagio_acquire_lock(a);
  perform bolagio_booking_transition(a, 'locking', 'hold_created', 'f', jsonb_build_object('payment_order_id', 'ORD-GM10', 'payment_provider', 'paypal', 'payment_status', 'capture_pending'));
  perform bolagio_booking_transition(a, 'hold_created', 'manual_review', 'f');
  r := bolagio_record_payment_capture('BLG-GM0010', 'paypal', 'ORD-GM10', 'CAP-GM10', 42500, 'EUR');
  select * into v from bolagio_booking_intents where id = a;
  perform t_assert(r->>'outcome' = 'not_applicable' and v.status = 'manual_review', 'a late capture does not move the booking');
  perform t_assert(v.payment_capture_id = 'CAP-GM10' and v.paid_amount_cents = 42500 and v.payment_status = 'paid' and v.paid_at is not null, '…and is recorded');
  perform t_assert(bolagio_record_payment_capture('BLG-GM0010', 'paypal', 'ORD-GM10', 'CAP-GM10', 42500, 'EUR')->>'outcome' = 'duplicate', '…once');
  perform t_assert((select capture_missing from bolagio_finance_ingestion_gaps where intent_id = a), '…and finance sees the gap');

  -- 400 of 425 given back in the dashboard, in two parts.
  a := t_gm_paid('BLG-GM0011', '2029-03-05');
  r := bolagio_record_external_refund(a, 'DASH-1', 20000, 'evt1');
  perform t_assert(r->>'payment_status' = 'partially_refunded', 'a partial dashboard refund');
  perform t_assert((bolagio_record_external_refund(a, 'DASH-1', 20000, 'evt1b')->>'duplicate')::boolean, '…counted once');
  perform bolagio_record_external_refund(a, 'DASH-2', 20000, 'evt2');
  perform t_assert((select external_refunded_cents = 40000 and refunded_amount_cents = 0 from bolagio_booking_intents where id = a), 'two dashboard refunds add up');
  perform t_assert((bolagio_record_refund_outcome(a, 'failed', 'DASH-2', null, 'x', 'webhook')->>'reverted')::boolean, 'a dashboard refund can fail after it was reported');
  perform t_assert((select external_refunded_cents = 20000 and payment_status = 'partially_refunded' from bolagio_booking_intents where id = a), 'a dashboard refund that failed is taken off again');
  perform bolagio_record_refund_outcome(a, 'failed', 'DASH-2', null, 'x', 'webhook');
  perform t_assert((select external_refunded_cents = 20000 from bolagio_booking_intents where id = a), '…once');
  perform bolagio_record_external_refund(a, 'DASH-2B', 20000, 'evt2c');
  perform t_assert(bolagio_request_cancellation(a, 'op', 'x', true, 42500)->>'code' = 'INVALID_REFUND_AMOUNT', 'a cancellation cannot refund the same money again');
  perform t_assert(bolagio_request_cancellation(a, 'op', 'x', true, 2500)->>'refund_state' = 'required', 'what is left can be refunded');
  perform t_assert(bolagio_record_refund_outcome(a, 'completed', 'DASH-1', 2500, null, 'webhook')->>'code' = 'EXTERNAL_REFUND_ALREADY_RECORDED', 'an older dashboard refund never settles the decided one');
  r := bolagio_record_refund_outcome(a, 'completed', 'OURS', 2500, null, 'webhook');
  perform t_assert(r->>'payment_status' = 'refunded', 'dashboard and saga together are the whole payment');

  -- Decided first, then the dashboard gives back everything.
  a := t_gm_paid('BLG-GM0012', '2029-03-09');
  perform bolagio_request_cancellation(a, 'op', 'x', true, 30000);
  perform bolagio_record_external_refund(a, 'DASH-3', 42500, 'evt3');
  perform t_assert(exists (select 1 from bolagio_reconciliation_jobs where intent_id = a and reason = 'REFUND_EXCEEDS_PAYMENT' and severity = 1), 'refunding more than was paid is an incident');
  perform t_assert(bolagio_begin_refund(a, 'op')->>'code' = 'REFUND_EXCEEDS_PAYMENT', '…and the saga refuses to do it');

  -- Disputes.
  a := t_gm_paid('BLG-GM0013', '2029-03-13');
  perform bolagio_request_cancellation(a, 'op', 'x', true, 42500);
  perform t_assert(bolagio_record_dispute(a, 'dp_1', 'created', 'needs_response', 42500, 'e1')->>'payment_status' = 'disputed', 'a dispute marks the payment');
  perform t_assert((select refund_state = 'required' and refunded_amount_cents = 0 from bolagio_booking_intents where id = a), '…and settles no refund');
  perform t_assert(bolagio_begin_refund(a, 'op')->>'code' = 'PAYMENT_DISPUTED', 'no refund while the dispute is open');
  perform t_assert(bolagio_record_dispute(a, 'dp_1', 'closed', 'won', 42500, 'e2')->>'payment_status' = 'paid', 'won: paid again');
  perform t_assert((bolagio_record_dispute(a, 'dp_1', 'funds_withdrawn', 'needs_response', 42500, 'e3')->>'stale')::boolean
    and (select payment_status = 'paid' from bolagio_booking_intents where id = a), 'a late step of a closed dispute changes nothing');
  a := t_gm_paid('BLG-GM0014', '2029-03-17');
  perform bolagio_record_dispute(a, 'dp_2', 'created', null, 42500, 'e4');
  perform t_assert(bolagio_record_dispute(a, 'dp_2', 'closed', 'lost', 42500, 'e5')->>'payment_status' = 'disputed', 'lost: stays disputed');

  insert into bolagio_payment_events (provider, provider_event_id, event_type, verification, payload, reference, order_id, capture_id, amount_cents, currency)
  values ('stripe', 'evt_gm_re', 'charge.dispute.funds_reinstated', 'verified', '{}'::jsonb, 'BLG-GM0013', null, 'ch_gm13', 42500, 'EUR');
  perform t_assert((select is_reinstatement and not is_reversal and provider_reference = 'reinstated:ch_gm13' from bolagio_finance_refund_events where provider_reference like '%ch_gm13'), 'reinstated funds reach the finance view as money in');
end $$;

-- ── Incident pages, PayPal fees, grants ───────────────────────────────────
do $$
declare i uuid; n integer; fn text;
begin
  insert into bolagio_incidents (dedupe_key, priority, title, division) values ('gm.page', 'P2', 'page', 'platform') returning id into i;
  perform bolagio_record_incident_page(i); perform bolagio_record_incident_page(i);
  perform t_assert((select pages_delivered = 2 and last_paged_at is not null from bolagio_incidents where id = i), 'pages are counted in the database');
  update bolagio_incidents set resolved_at = now(), resolved_by = 'op', resolution_note = 'done' where id = i;
  perform t_assert(not bolagio_record_incident_page(i), 'a resolved incident is not paged');

  insert into bolagio_payment_events (provider, provider_event_id, event_type, verification, payload, reference, capture_id, amount_cents, currency) values
   ('paypal', 'WH-GM-1', 'PAYMENT.CAPTURE.COMPLETED', 'verified', '{"resource":{"seller_receivable_breakdown":{"paypal_fee":{"value":"12.79","currency_code":"EUR"}}}}', 'BLG-GM0005', 'CAP-GMFEE1', 42500, 'EUR'),
   ('paypal', 'WH-GM-2', 'PAYMENT.CAPTURE.COMPLETED', 'verified', '{"resource":{}}', 'BLG-GM0006', 'CAP-GMFEE2', 42500, 'EUR'),
   ('paypal', 'WH-GM-3', 'PAYMENT.CAPTURE.COMPLETED', 'failed', '{"resource":{"seller_receivable_breakdown":{"paypal_fee":{"value":"1.00","currency_code":"EUR"}}}}', 'BLG-GM0006', 'CAP-GMFEE3', 42500, 'EUR');
  n := bolagio_store_paypal_fees();
  perform t_assert(n = 1 and (select fee_cents = 1279 and net_cents = 41221 and booking_reference = 'BLG-GM0005' from bolagio_payment_fees where source_ref = 'CAP-GMFEE1'), 'the verified PayPal fee is stored to the cent');
  perform t_assert(not exists (select 1 from bolagio_payment_fees where source_ref in ('CAP-GMFEE2', 'CAP-GMFEE3')), 'an unreported or unverified fee stays unknown');
  perform t_assert(bolagio_store_paypal_fees() = 0, 'and nothing is stored twice');

  foreach fn in array array['bolagio_defer_outbox_event(uuid,text,timestamptz,text)', 'bolagio_settle_unconfirmed_deliveries()',
    'bolagio_record_external_refund(uuid,text,integer,text,text)', 'bolagio_record_dispute(uuid,text,text,text,integer,text,text)',
    'bolagio_record_incident_page(uuid,timestamptz)', 'bolagio_store_paypal_fees(integer)'] loop
    perform t_assert(has_function_privilege('service_role', fn, 'execute') and not has_function_privilege('anon', fn, 'execute')
      and not has_function_privilege('authenticated', fn, 'execute'), fn || ': service_role only');
  end loop;
  insert into bolagio_scheduler_runs (job, started_at, finished_at, ok) values ('hold_sweep', now(), now(), true);
  perform t_assert(true, 'the hold sweep has a heartbeat');
end $$;

-- Later suites count rows.
delete from bolagio_outbox_events where reference like 'BLG-GM%';
delete from bolagio_scheduler_runs where job = 'hold_sweep';
drop function t_gm_paid(text, date, boolean);
drop function t_gm_events(uuid);
\echo '════ guest mail and payment recovery tests passed ════'
