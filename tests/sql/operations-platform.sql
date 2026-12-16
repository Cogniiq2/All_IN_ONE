-- ════════════════════════════════════════════════════════════════════════════
-- REAL Postgres tests for #17 (20261217120000_operations_platform).
--
-- Runs last in scripts/db-test.sh, on the same throwaway database (helpers
-- `t_intent` / `t_assert` come from tests/sql/concurrency.sql). Every
-- assertion raises on failure. References BLG-OPS… and dates in 2028 keep it
-- clear of every earlier file's fixtures.
--
--   R-01  refund evidence of a different amount never completes a decided refund
--   R-02  a stale `claimed` row is reclaimed; a fresh claim is not
--   R-13  a verified redelivery upgrades an unverified row, once
--   I-02  the eleven functions have a pinned search_path
--   C-06  service_role cannot update/delete the operator audit log, even after
--         a Supabase-style "grant all"
--   the enquiry ledger: atomic, idempotent, two deliveries, notes append-only
--   incidents: one open per key, priority only rises, resolved is final
--   grants: anon/authenticated reach none of the new tables or functions
-- ════════════════════════════════════════════════════════════════════════════

\set ON_ERROR_STOP on
set client_min_messages = notice;

-- ── R-01 ──────────────────────────────────────────────────────────────────
do $$
declare a uuid; r jsonb; v record;
begin
  a := t_intent('BLG-OPS001', 'schulstrasse-i', '2028-02-10', '2028-02-13');
  perform bolagio_acquire_lock(a);
  perform bolagio_booking_transition(a, 'locking', 'hold_created', 'fixture', jsonb_build_object('beds24_booking_id','b-ops1'));
  r := bolagio_record_payment_capture('BLG-OPS001', 'paypal', 'ORD-OPS1', 'CAP-OPS1', 42500, 'EUR');
  perform t_assert(r->>'outcome' = 'applied', 'R-01 fixture: capture applied');
  perform bolagio_booking_transition(a, 'paid', 'finalizing', 'f');
  perform bolagio_booking_transition(a, 'finalizing', 'confirmed', 'f');
  -- The owners decide a refund of 30 000 of the 42 500 paid.
  r := bolagio_request_cancellation(a, 'op@example.invalid', 'guest asked', true, 30000);
  perform t_assert(r->>'refund_state' = 'required', 'R-01 fixture: a refund of 30 000 is decided');

  -- A dispute withdrawal / dashboard refund of the WHOLE payment arrives as evidence.
  r := bolagio_record_refund_outcome(a, 'completed', 'reversal:CAP-OPS1', 42500, null, 'webhook');
  perform t_assert(not (r->>'ok')::boolean and r->>'code' = 'REFUND_AMOUNT_MISMATCH', 'R-01 evidence of 42 500 against a decided 30 000 is refused as REFUND_AMOUNT_MISMATCH');
  select * into v from bolagio_booking_intents where id = a;
  perform t_assert(v.refund_state = 'required' and v.refund_id is null and v.refunded_amount_cents = 0,
    'R-01 the decided refund is NOT marked completed');
  perform t_assert(exists (select 1 from bolagio_reconciliation_jobs where intent_id = a and reason = 'REFUND_AMOUNT_MISMATCH' and severity = 1 and status = 'pending'),
    'R-01 a severity-1 REFUND_AMOUNT_MISMATCH job is queued');
  perform t_assert(exists (select 1 from bolagio_outbox_events where reference = 'BLG-OPS001' and event_type = 'booking.manual_review_required' and payload->>'code' = 'REFUND_AMOUNT_MISMATCH'),
    'R-01 a manual-review event names the mismatch');
  perform t_assert(not exists (select 1 from bolagio_outbox_events where reference = 'BLG-OPS001' and event_type = 'payment.refunded'),
    'R-01 no payment.refunded was emitted');

  -- A smaller amount is refused as well.
  r := bolagio_record_refund_outcome(a, 'completed', 're_small', 100, null, 'webhook');
  perform t_assert(r->>'code' = 'REFUND_AMOUNT_MISMATCH' and (r->>'outstanding_cents')::int = 30000, 'R-01 a smaller amount is refused too, and the outstanding amount is reported');

  -- The decided amount completes it.
  r := bolagio_record_refund_outcome(a, 'completed', 're_exact', 30000, null, 'webhook');
  perform t_assert((r->>'ok')::boolean and r->>'payment_status' = 'partially_refunded', 'R-01 evidence of exactly the decided amount completes the refund');
  select * into v from bolagio_booking_intents where id = a;
  perform t_assert(v.refund_state = 'completed' and v.refund_id = 're_exact' and v.refunded_amount_cents = 30000, 'R-01 the refund carries the matching evidence');
end $$;

-- ── R-02 ──────────────────────────────────────────────────────────────────
do $$
declare a uuid; j_stale uuid; j_fresh uuid; e_stale uuid; e_fresh uuid; n int;
begin
  a := t_intent('BLG-OPS002', 'schulstrasse-i', '2028-03-10', '2028-03-12');
  -- Two jobs on the same intent, different reasons (one open job per reason).
  insert into bolagio_reconciliation_jobs (intent_id, reference, reason, severity, status, claimed_at, claimed_by, attempts)
  values (a, 'BLG-OPS002', 'PAID_BOOKING_UNFINALIZED', 1, 'claimed', now() - interval '11 minutes', 'dead-worker', 1)
  returning id into j_stale;
  insert into bolagio_reconciliation_jobs (intent_id, reference, reason, severity, status, claimed_at, claimed_by, attempts)
  values (a, 'BLG-OPS002', 'BOOKING_HOLD_STALE', 3, 'claimed', now() - interval '1 minute', 'live-worker', 1)
  returning id into j_fresh;
  -- Leave only these two claimable candidates in play for the assertion.
  update bolagio_reconciliation_jobs set status = 'resolved', resolved_at = now()
   where id not in (j_stale, j_fresh) and status in ('pending','failed','claimed');

  select count(*) into n from bolagio_claim_reconciliation_jobs('sweeper', 10) c where c.id = j_stale;
  perform t_assert(n = 1, 'R-02 a reconciliation job claimed 11 minutes ago is reclaimed');
  perform t_assert((select claimed_by from bolagio_reconciliation_jobs where id = j_stale) = 'sweeper'
                   and (select attempts from bolagio_reconciliation_jobs where id = j_stale) = 2,
    'R-02 the reclaim records the new worker and counts the attempt');
  perform t_assert((select claimed_by from bolagio_reconciliation_jobs where id = j_fresh) = 'live-worker',
    'R-02 a job claimed 1 minute ago is NOT taken from its live worker');

  insert into bolagio_payment_events (provider, provider_event_id, event_type, verification, payload, status, claimed_at, claimed_by, attempts)
  values ('paypal', 'WH-OPS-STALE', 'PAYMENT.CAPTURE.COMPLETED', 'verified', '{}'::jsonb, 'claimed', now() - interval '11 minutes', 'dead-worker', 1)
  returning id into e_stale;
  insert into bolagio_payment_events (provider, provider_event_id, event_type, verification, payload, status, claimed_at, claimed_by, attempts)
  values ('paypal', 'WH-OPS-FRESH', 'PAYMENT.CAPTURE.COMPLETED', 'verified', '{}'::jsonb, 'claimed', now() - interval '1 minute', 'live-worker', 1)
  returning id into e_fresh;
  select count(*) into n from bolagio_claim_payment_events('inbox', 100) c where c.id = e_stale;
  perform t_assert(n = 1, 'R-02 a payment event claimed 11 minutes ago is reclaimed');
  perform t_assert((select claimed_by from bolagio_payment_events where id = e_fresh) = 'live-worker',
    'R-02 a payment event claimed 1 minute ago is NOT reclaimed');
  -- An unverified row is never claimable, stale or not.
  insert into bolagio_payment_events (provider, provider_event_id, event_type, verification, payload, status, claimed_at)
  values ('paypal', 'WH-OPS-UNVERIFIED', 'PAYMENT.CAPTURE.COMPLETED', 'failed', '{}'::jsonb, 'claimed', now() - interval '1 hour');
  perform t_assert(not exists (select 1 from bolagio_claim_payment_events('inbox2', 100) c where c.provider_event_id = 'WH-OPS-UNVERIFIED'),
    'R-02 an unverified row is never claimed');
end $$;

-- ── R-13 ──────────────────────────────────────────────────────────────────
do $$
declare r jsonb; v record;
begin
  r := bolagio_record_payment_event('paypal', 'WH-OPS-R13', 'PAYMENT.CAPTURE.COMPLETED', 'failed', '{"forged":true}'::jsonb);
  perform t_assert(not (r->>'duplicate')::boolean, 'R-13 the unverified first delivery is stored');
  perform t_assert((select status from bolagio_payment_events where provider_event_id = 'WH-OPS-R13') = 'failed', 'R-13 …and not queued');
  r := bolagio_record_payment_event('paypal', 'WH-OPS-R13', 'PAYMENT.CAPTURE.COMPLETED', 'verified', '{"genuine":true}'::jsonb,
                                    null, null, null, 'ORD-R13', 'CAP-R13', 'BLG-OPS013', 1000, 'EUR');
  perform t_assert(not (r->>'duplicate')::boolean and (r->>'upgraded')::boolean, 'R-13 the verified redelivery upgrades the row');
  select * into v from bolagio_payment_events where provider_event_id = 'WH-OPS-R13';
  perform t_assert(v.verification = 'verified' and v.status = 'pending' and v.payload = '{"genuine":true}'::jsonb
                   and v.capture_id = 'CAP-R13' and v.amount_cents = 1000, 'R-13 the upgraded row carries the verified facts and is queued');
  r := bolagio_record_payment_event('paypal', 'WH-OPS-R13', 'PAYMENT.CAPTURE.COMPLETED', 'verified', '{"again":true}'::jsonb);
  perform t_assert((r->>'duplicate')::boolean, 'R-13 a second verified delivery is an ordinary duplicate');
  perform t_assert((select payload from bolagio_payment_events where provider_event_id = 'WH-OPS-R13') = '{"genuine":true}'::jsonb,
    'R-13 a verified row is never overwritten');
  r := bolagio_record_payment_event('paypal', 'WH-OPS-R13', 'PAYMENT.CAPTURE.COMPLETED', 'failed', '{"late-forgery":true}'::jsonb);
  perform t_assert((r->>'duplicate')::boolean and (select verification from bolagio_payment_events where provider_event_id = 'WH-OPS-R13') = 'verified',
    'R-13 an unverified delivery never downgrades a verified row');
end $$;

-- ── I-02 ──────────────────────────────────────────────────────────────────
do $$
declare fn text;
begin
  foreach fn in array array[
    'bolagio_touch_updated_at()', 'bolagio_finance_append_only()', 'bolagio_finance_tax_adjustment_guard()',
    'bolagio_finance_document_guard()', 'bolagio_finance_payment_guard()', 'bolagio_status_reserves(bolagio_booking_status)',
    'bolagio_transition_allowed(bolagio_booking_status,bolagio_booking_status)',
    'bolagio_payment_transition_allowed(bolagio_payment_status,bolagio_payment_status)',
    'bolagio_booking_status_guard()', 'bolagio_finance_period_key(date)', 'bolagio_finance_invoice_guard()'] loop
    perform t_assert((select proconfig from pg_proc where oid = to_regprocedure(fn)::oid) @> array['search_path=public, pg_temp'],
      'I-02 ' || fn || ' has a pinned search_path');
  end loop;
  -- Still usable as before.
  perform t_assert(bolagio_status_reserves('confirmed') and not bolagio_status_reserves('cancelled'), 'I-02 bolagio_status_reserves still answers');
  perform t_assert(bolagio_finance_period_key('2028-02-29') = '2028-02', 'I-02 bolagio_finance_period_key still answers');
end $$;

-- ── C-06 (as Supabase has it: service_role first holds ALL, then #17 runs) ──
grant all on bolagio_admin_audit_log, bolagio_ops_events, bolagio_enquiry_notes to service_role;
set client_min_messages = warning;
\i supabase/migrations/20261217120000_operations_platform.sql
set client_min_messages = notice;
do $$
declare t text;
begin
  foreach t in array array['bolagio_admin_audit_log', 'bolagio_ops_events', 'bolagio_enquiry_notes'] loop
    perform t_assert(not has_table_privilege('service_role', 'public.' || t, 'UPDATE')
                     and not has_table_privilege('service_role', 'public.' || t, 'DELETE')
                     and not has_table_privilege('service_role', 'public.' || t, 'TRUNCATE'),
      'C-06 service_role cannot update, delete or truncate ' || t);
    perform t_assert(has_table_privilege('service_role', 'public.' || t, 'INSERT') and has_table_privilege('service_role', 'public.' || t, 'SELECT'),
      'C-06 service_role can still append to and read ' || t);
  end loop;
end $$;
do $$
declare v_failed boolean := false;
begin
  insert into bolagio_admin_audit_log (operator_email, action, outcome) values ('op@example.invalid', 'ops.test', 'ok');
  set local role service_role;
  begin
    update bolagio_admin_audit_log set outcome = 'tampered' where action = 'ops.test';
  exception when insufficient_privilege then v_failed := true; end;
  reset role;
  perform t_assert(v_failed, 'C-06 an UPDATE of the audit log as service_role is refused');
  perform t_assert((select outcome from bolagio_admin_audit_log where action = 'ops.test') = 'ok', 'C-06 the audit row is unchanged');
end $$;

-- ── The enquiry ledger ────────────────────────────────────────────────────
do $$
declare r1 record; r2 record; n int; v_failed boolean; p jsonb;
begin
  p := jsonb_build_object('division','residences','kind','stay-enquiry','name','Ada Example','email','Ada@Example.invalid',
                          'locale','en','phone','+49 921 000000','summary', E'2 guests\n3 nights',
                          'details', jsonb_build_object('arrival','2028-05-01','departure','2028-05-04','guests',2),
                          'dedupe_key','sha256:ops-enquiry-0001');
  select * into r1 from bolagio_enquiry_record(p);
  perform t_assert(r1.created and r1.reference ~ '^ENQ-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$', 'enquiry recorded with an ENQ- Crockford reference');
  select * into r2 from bolagio_enquiry_record(p);
  perform t_assert(not r2.created and r2.enquiry_id = r1.enquiry_id and r2.reference = r1.reference, 'the same dedupe key returns the same enquiry (idempotent)');
  perform t_assert((select count(*) from bolagio_enquiries where dedupe_key = 'sha256:ops-enquiry-0001') = 1, 'one row per dedupe key');
  select count(*) into n from bolagio_message_deliveries where reference = r1.reference;
  perform t_assert(n = 2, 'exactly two deliveries queued (acknowledgement + internal notification), also after a retry');
  perform t_assert(exists (select 1 from bolagio_message_deliveries where reference = r1.reference and kind = 'enquiry_ack' and status = 'pending'
                             and delivery_state = 'queued' and locale = 'en' and destination_masked = 'a***@example.invalid'
                             and division = 'residences' and subject_type = 'enquiry' and intent_id is null),
    'the guest acknowledgement is queued in the guest''s language with a masked address');
  perform t_assert(exists (select 1 from bolagio_message_deliveries where reference = r1.reference and kind = 'enquiry_notify' and status = 'pending'),
    'the internal notification is queued');
  perform t_assert((select email from bolagio_enquiries where id = r1.enquiry_id) = 'ada@example.invalid'
                   and (select summary from bolagio_enquiries where id = r1.enquiry_id) = '2 guests 3 nights',
    'email lower-cased, summary kept to one line');

  -- The sender claims an enquiry delivery by its ENQ- reference.
  perform t_assert((bolagio_begin_message_delivery(r1.reference, 'enquiry_ack', 'email', 'en'))->>'outcome' = 'claimed',
    'an enquiry acknowledgement can be claimed by reference');
  perform t_assert((select delivery_state from bolagio_message_deliveries where reference = r1.reference and kind = 'enquiry_ack') = 'processing',
    'claiming moves the delivery to processing');
  perform t_assert((bolagio_begin_message_delivery('ENQ-0000-0000', 'enquiry_ack'))->>'outcome' = 'unknown_reference',
    'an unknown ENQ- reference is refused');

  -- Atomic: a refused enquiry queues nothing.
  v_failed := false;
  begin
    perform * from bolagio_enquiry_record(jsonb_build_object('division','cafe','kind','x-y','name','N','email','n@example.invalid','dedupe_key','sha256:ops-enquiry-bad'));
  exception when check_violation then v_failed := true; end;
  perform t_assert(v_failed and not exists (select 1 from bolagio_enquiries where dedupe_key = 'sha256:ops-enquiry-bad'),
    'an enquiry for an unknown division is refused and leaves nothing behind');
  v_failed := false;
  begin
    perform * from bolagio_enquiry_record(jsonb_build_object('division','galerie','kind','artwork','name','N','email','n@example.invalid'));
  exception when invalid_parameter_value then v_failed := true; end;
  perform t_assert(v_failed, 'an enquiry without a dedupe key is refused');

  -- A gallery enquiry names its artwork.
  select * into r1 from bolagio_enquiry_record(jsonb_build_object('division','galerie','kind','artwork','name','G','email','g@example.invalid',
                                                                  'artwork_slug','blue-hour','dedupe_key','sha256:ops-enquiry-0002'));
  perform t_assert((select artwork_slug from bolagio_enquiries where id = r1.enquiry_id) = 'blue-hour'
                   and (select division from bolagio_message_deliveries where reference = r1.reference and kind = 'enquiry_ack') = 'galerie',
    'a Galerie 26 enquiry carries its artwork and its division');

  -- lost_reason only with status lost.
  v_failed := false;
  begin
    update bolagio_enquiries set lost_reason = 'price' where id = r1.enquiry_id;
  exception when check_violation then v_failed := true; end;
  perform t_assert(v_failed, 'a lost reason needs status lost');
  update bolagio_enquiries set status = 'lost', lost_reason = 'price' where id = r1.enquiry_id;

  -- Notes are append-only, even for the owner.
  insert into bolagio_enquiry_notes (enquiry_id, author, body) values (r1.enquiry_id, 'op@example.invalid', 'Called back.');
  v_failed := false;
  begin
    update bolagio_enquiry_notes set body = 'rewritten' where enquiry_id = r1.enquiry_id;
  exception when sqlstate 'BLG10' then v_failed := true; end;
  perform t_assert(v_failed, 'enquiry notes cannot be edited');
  v_failed := false;
  begin
    delete from bolagio_enquiry_notes where enquiry_id = r1.enquiry_id;
  exception when sqlstate 'BLG10' then v_failed := true; end;
  perform t_assert(v_failed, 'enquiry notes cannot be deleted');
end $$;

-- ── Completion sets the delivery state ────────────────────────────────────
do $$
declare d uuid;
begin
  select id into d from bolagio_message_deliveries where kind = 'enquiry_ack' and delivery_state = 'processing' limit 1;
  perform t_assert(bolagio_complete_message_delivery(d, 'sent', 'resend', 'msg_ops_1'), 'a claimed enquiry delivery completes');
  perform t_assert((select delivery_state from bolagio_message_deliveries where id = d) = 'accepted', 'sent → delivery_state accepted (delivered only from the provider webhook)');
end $$;

-- ── Incidents ─────────────────────────────────────────────────────────────
do $$
declare r record; first_id uuid; v_failed boolean;
begin
  select * into r from bolagio_observe_incident('ops.test.mismatch', 'P2', 'Mismatch', 'residences', 'BLG-OPS001');
  perform t_assert(r.opened and r.occurrences = 1, 'an incident opens');
  first_id := r.incident_id;
  select * into r from bolagio_observe_incident('ops.test.mismatch', 'P0', 'Mismatch, worse', 'residences', 'BLG-OPS001');
  perform t_assert(not r.opened and r.incident_id = first_id and r.occurrences = 2, 'the same condition bumps the open incident');
  select * into r from bolagio_observe_incident('ops.test.mismatch', 'P3', 'Mismatch', 'residences', 'BLG-OPS001');
  perform t_assert((select priority from bolagio_incidents where id = first_id) = 'P0', 'priority only rises');
  perform t_assert((select count(*) from bolagio_incidents where dedupe_key = 'ops.test.mismatch' and resolved_at is null) = 1, 'one open incident per key');

  v_failed := false;
  begin
    update bolagio_incidents set resolved_by = 'op@example.invalid', resolved_at = now() where id = first_id;
  exception when check_violation then v_failed := true; end;
  perform t_assert(v_failed, 'an incident is not resolved without a note or a verification');
  update bolagio_incidents set resolved_by = 'op@example.invalid', resolved_at = now(), resolution_note = 'refunded by hand, checked' where id = first_id;
  v_failed := false;
  begin
    update bolagio_incidents set title = 'rewritten' where id = first_id;
  exception when sqlstate 'BLG03' then v_failed := true; end;
  perform t_assert(v_failed, 'a resolved incident is final');
  select * into r from bolagio_observe_incident('ops.test.mismatch', 'P2', 'Mismatch again', 'residences', 'BLG-OPS001');
  perform t_assert(r.opened and r.incident_id <> first_id, 'a recurrence after resolution opens a new incident');
end $$;

-- ── Ops events, heartbeats, mail events: shape ────────────────────────────
do $$
declare v_failed boolean := false;
begin
  insert into bolagio_ops_events (event_type, division, environment, occurred_at, correlation_id, subject_type, subject_ref, origin, component, status, error_code)
  values ('payment.verified', 'residences', 'staging', now(), gen_random_uuid(), 'booking', 'BLG-OPS001', 'stripe', 'webhook.stripe', 'ok', null);
  begin
    insert into bolagio_ops_events (event_type, division, environment, occurred_at, correlation_id, subject_type, origin, component, status, error_detail)
    values ('mail.failed', 'residences', 'staging', now(), gen_random_uuid(), 'system', 'resend', 'mail.sender', 'failed', repeat('x', 501));
  exception when check_violation then v_failed := true; end;
  perform t_assert(v_failed, 'ops event error_detail is capped at 500 characters');
  insert into bolagio_heartbeats (key, expected_every_seconds, last_started_at, last_ok_at) values ('cron.outbox', 300, now(), now())
  on conflict (key) do update set last_ok_at = excluded.last_ok_at;
  insert into bolagio_mail_events (id, provider, type, provider_message_id, occurred_at)
  values ('evt_ops_1', 'resend', 'email.delivered', 'msg_ops_1', now()) on conflict (id) do nothing;
  perform t_assert(exists (select 1 from bolagio_heartbeats where key = 'cron.outbox'), 'a heartbeat is recorded');
end $$;

-- ── The n8n audience claim: only ops events, never guest messages ───────
do $$
declare v_ids uuid[]; v_types text[];
begin
  delete from bolagio_outbox_events where reference = 'AUD-TEST';
  insert into bolagio_outbox_events (event_type, aggregate_type, reference) values
    ('booking.confirmed', 'booking_intent', 'AUD-TEST'),
    ('guest.pre_arrival', 'booking_intent', 'AUD-TEST'),
    ('incident.opened',   'incident',       'AUD-TEST'),
    ('cleaning.required', 'booking_intent', 'AUD-TEST');
  select array_agg(id), array_agg(event_type order by event_type) into v_ids, v_types
    from bolagio_claim_outbox_events_for('n8n-test', 200, 300, array['cleaning.required'], array['incident'])
    where reference = 'AUD-TEST';
  perform t_assert(v_types = array['cleaning.required','incident.opened'], 'the audience claim returns only ops events: ' || coalesce(v_types::text, 'none'));
  perform t_assert((select count(*) from bolagio_outbox_events where reference = 'AUD-TEST' and status = 'pending'
                     and event_type in ('booking.confirmed','guest.pre_arrival')) = 2, 'guest-message events stay unleased');
  perform t_assert(not exists (select 1 from bolagio_claim_outbox_events_for('n8n-test', 200, 300, '{}', '{}')), 'an empty filter claims nothing');
  perform t_assert(not exists (select 1 from bolagio_claim_outbox_events_for('n8n-test', 200, 300, null, null)), 'a null filter claims nothing');
  perform t_assert(not exists (select 1 from bolagio_claim_outbox_events_for('n8n-test-2', 200, 300, array['cleaning.required'], array['incident'])
                               where reference = 'AUD-TEST'), 'a live lease is not handed to a second worker');
  delete from bolagio_outbox_events where reference = 'AUD-TEST';
end $$;

-- ── Grants: nothing new is reachable by a browser role ───────────────────
do $$
declare t text; fn text; ro text;
begin
  foreach ro in array array['anon','authenticated'] loop
    foreach t in array array['bolagio_enquiries','bolagio_enquiry_notes','bolagio_mail_events','bolagio_ops_events','bolagio_incidents','bolagio_heartbeats'] loop
      perform t_assert(not has_table_privilege(ro, 'public.' || t, 'SELECT') and not has_table_privilege(ro, 'public.' || t, 'INSERT')
                       and not has_table_privilege(ro, 'public.' || t, 'UPDATE') and not has_table_privilege(ro, 'public.' || t, 'DELETE'),
        format('%s reaches nothing in %s', ro, t));
      perform t_assert((select relrowsecurity from pg_class where oid = ('public.' || t)::regclass), format('RLS on %s', t));
    end loop;
    foreach fn in array array['bolagio_enquiry_record(jsonb)', 'bolagio_observe_incident(text,text,text,text,text)', 'bolagio_crockford_code(integer)', 'bolagio_claim_outbox_events_for(text,integer,integer,text[],text[])'] loop
      perform t_assert(not has_function_privilege(ro, fn, 'execute') and has_function_privilege('service_role', fn, 'execute'),
        format('%s cannot execute %s; service_role can', ro, fn));
    end loop;
  end loop;
  -- …and as the role itself, not only by catalog.
  begin
    set local role anon;
    perform * from bolagio_enquiry_record('{}'::jsonb);
    raise exception 'LEAK: anon can record an enquiry';
  exception when insufficient_privilege then reset role; end;
  perform t_assert(true, 'anon is refused at execution time');
end $$;

\echo '════ operations platform (#17): all assertions passed ════'
