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
--   WP-G  the enquiry sender's lease (n8n/app routing, SKIP LOCKED, backoff,
--         dead, requeue → queued); provider fees append-only and idempotent,
--         from verified Stripe payments only, bounded retry; incident pages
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

-- ── WP-G: the application enquiry sender's lease ─────────────────────────
do $$
declare r1 record; r2 record; r3 record; v_ids uuid[]; v_ids2 uuid[]; v_row record; d uuid; v_failed boolean;
begin
  -- notify_via = 'n8n': both deliveries are recorded `skipped` at once (n8n mails the team).
  select * into r1 from bolagio_enquiry_record(jsonb_build_object('division','residences','kind','short-stay','name','N8','email','n8@example.invalid',
    'dedupe_key','sha256:wpg-n8n','details', jsonb_build_object('notify_via','n8n')));
  perform t_assert((select count(*) from bolagio_message_deliveries where reference = r1.reference and status = 'skipped' and delivery_state is null) = 2,
    'WP-G an n8n-routed enquiry records both deliveries as skipped');
  -- notify_via = 'app': queued.
  select * into r2 from bolagio_enquiry_record(jsonb_build_object('division','residences','kind','short-stay','name','App','email','app@example.invalid','locale','de',
    'dedupe_key','sha256:wpg-app-1','details', jsonb_build_object('notify_via','app','message','Hallo, wir kommen zu zweit.','test',true)));
  select * into r3 from bolagio_enquiry_record(jsonb_build_object('division','galerie','kind','artwork','name','Gal','email','gal@example.invalid',
    'artwork_slug','blue-hour','dedupe_key','sha256:wpg-app-2','details', jsonb_build_object('notify_via','app')));
  -- notify_via absent (sha256:ops-enquiry-0002, recorded above before the setting): pending until the sender settles it.
  perform t_assert((select d.status from bolagio_message_deliveries d join bolagio_enquiries e on e.reference = d.reference
                    where e.dedupe_key = 'sha256:ops-enquiry-0002' and d.kind = 'enquiry_notify') = 'pending',
    'WP-G fixture: an enquiry without notify_via starts pending');

  -- Two workers, disjoint sets (SKIP LOCKED is the mechanism; a second call sees the live leases).
  select array_agg(delivery_id) into v_ids from bolagio_claim_enquiry_deliveries('wpg-a', 2, 120);
  select array_agg(delivery_id) into v_ids2 from bolagio_claim_enquiry_deliveries('wpg-b', 10, 120);
  perform t_assert(cardinality(v_ids) = 2 and cardinality(v_ids2) = 2 and not (v_ids && v_ids2),
    'WP-G two senders lease disjoint sets: ' || coalesce(v_ids::text,'none') || ' / ' || coalesce(v_ids2::text,'none'));
  perform t_assert(not exists (select 1 from bolagio_claim_enquiry_deliveries('wpg-c', 10, 120)), 'WP-G a live lease is not handed out again');
  perform t_assert((select count(*) from bolagio_message_deliveries where reference in (r2.reference, r3.reference)
                     and status = 'sending' and delivery_state = 'processing' and attempts = 1 and claim_expires_at > now()) = 4,
    'WP-G leased rows are sending/processing with one attempt and a lease');
  perform t_assert(not exists (select 1 from bolagio_message_deliveries d join bolagio_enquiries e on e.reference = d.reference
                               where d.kind in ('enquiry_ack','enquiry_notify') and d.status = 'pending'
                                 and coalesce(e.details->>'notify_via','') <> 'app'),
    'WP-G pending deliveries of enquiries not routed to the application are settled');
  perform t_assert((select d.status from bolagio_message_deliveries d join bolagio_enquiries e on e.reference = d.reference
                    where e.dedupe_key = 'sha256:ops-enquiry-0002' and d.kind = 'enquiry_notify') = 'skipped',
    'WP-G an enquiry without notify_via is never sent by the application');

  -- What the sender gets: enough to render, never the free-text message.
  update bolagio_message_deliveries set status = 'failed', retryable = true, next_attempt_at = now() - interval '1 second', claim_expires_at = null
  where reference = r2.reference and kind = 'enquiry_ack';
  select * into v_row from bolagio_claim_enquiry_deliveries('wpg-a', 10, 120, array['enquiry_ack']);
  perform t_assert(v_row.reference = r2.reference and v_row.kind = 'enquiry_ack' and v_row.attempt = 2 and v_row.locale = 'de',
    'WP-G a retryable failure past its backoff is leased again, attempt 2');
  perform t_assert(v_row.enquiry->>'email' = 'app@example.invalid' and (v_row.enquiry->>'has_message')::boolean
                   and not (v_row.enquiry->'details' ? 'message') and (v_row.enquiry->'details'->>'test')::boolean,
    'WP-G the claim returns the address and details, and only whether a message exists');
  -- Kinds filter: only acknowledgements when the team address is not configured.
  update bolagio_message_deliveries set status = 'failed', retryable = true, next_attempt_at = now() + interval '1 hour', claim_expires_at = null
  where reference = r3.reference;
  perform t_assert(not exists (select 1 from bolagio_claim_enquiry_deliveries('wpg-a', 10, 120)), 'WP-G a retry inside its backoff is not leased');
  perform t_assert(not exists (select 1 from bolagio_claim_enquiry_deliveries('wpg-a', 10, 120, '{}')), 'WP-G an empty kind list leases nothing');
  perform t_assert(not exists (select 1 from bolagio_claim_enquiry_deliveries('wpg-a', 10, 120, array['booking_confirmation'])), 'WP-G other kinds are never leased');

  -- Completion: backoff, then dead after the last attempt.
  select id into d from bolagio_message_deliveries where reference = r2.reference and kind = 'enquiry_notify';
  update bolagio_message_deliveries set status = 'sending', claim_expires_at = now() + interval '1 minute', attempts = 1 where id = d;
  perform bolagio_complete_message_delivery(d, 'failed', 'resend', null, 'http_503', true);
  select * into v_row from bolagio_message_deliveries where id = d;
  perform t_assert(v_row.status = 'failed' and v_row.retryable and v_row.delivery_state = 'failed_retryable' and v_row.next_attempt_at > now(),
    'WP-G a retryable failure backs off as failed_retryable');
  update bolagio_message_deliveries set attempts = max_attempts, status = 'sending', claim_expires_at = now() + interval '1 minute' where id = d;
  perform bolagio_complete_message_delivery(d, 'failed', 'resend', null, 'http_503', true);
  perform t_assert((select delivery_state from bolagio_message_deliveries where id = d) = 'dead', 'WP-G the last attempt ends dead');
  perform t_assert(not exists (select 1 from bolagio_claim_enquiry_deliveries('wpg-a', 10, 120) where delivery_id = d), 'WP-G a dead delivery is not leased');
  -- Requeue puts it back to queued and the sender takes it.
  perform t_assert(bolagio_requeue_message_delivery(d, 'op@example.invalid'), 'WP-G a dead delivery can be requeued');
  perform t_assert((select status || '/' || delivery_state from bolagio_message_deliveries where id = d) = 'pending/queued', 'WP-G requeue → pending/queued');
  perform t_assert(exists (select 1 from bolagio_claim_enquiry_deliveries('wpg-a', 10, 120) where delivery_id = d), 'WP-G a requeued delivery is leased again');

  -- A lease that lapsed on the last attempt is dead (outcome unknown), not retried.
  update bolagio_message_deliveries set attempts = max_attempts, claim_expires_at = now() - interval '1 second' where id = d;
  perform bolagio_claim_enquiry_deliveries('wpg-a', 0, 120);
  perform t_assert((select status || '/' || delivery_state || '/' || retryable::text from bolagio_message_deliveries where id = d) = 'failed/dead/false',
    'WP-G a lapsed last attempt is dead');
  -- Skipped via the sender (recipient outside the allow-list): no delivery state.
  select id into d from bolagio_message_deliveries where reference = r2.reference and kind = 'enquiry_ack';
  perform bolagio_complete_message_delivery(d, 'skipped', 'resend', null, 'recipient_not_allowed', false);
  perform t_assert((select status from bolagio_message_deliveries where id = d) = 'skipped' and (select delivery_state from bolagio_message_deliveries where id = d) is null,
    'WP-G a skipped delivery carries no delivery state');
end $$;

-- ── WP-G: provider fees, append-only, from verified payments only ────────
do $$
declare r record; v_n integer; v_failed boolean; v_state text; v_fee uuid;
begin
  insert into bolagio_payment_events (provider, provider_event_id, event_type, verification, payload, order_id, capture_id, reference, amount_cents, currency) values
    ('stripe', array_to_string(array['evt','wpg','1'],'_'), 'payment_intent.succeeded', 'verified',   '{}'::jsonb, array_to_string(array['pi','wpg','one'],'_'),   'ch_wpg_one', 'BLG-WPG001', 42500, 'EUR'),
    ('stripe', array_to_string(array['evt','wpg','2'],'_'), 'payment_intent.succeeded', 'unverified', '{}'::jsonb, array_to_string(array['pi','wpg','two'],'_'),   null, 'BLG-WPG002', 100, 'EUR'),
    ('stripe', array_to_string(array['evt','wpg','3'],'_'), 'charge.refunded',          'verified',   '{}'::jsonb, array_to_string(array['pi','wpg','three'],'_'), null, 'BLG-WPG003', 100, 'EUR');
  v_n := bolagio_enqueue_payment_fee_requests();
  perform t_assert(v_n = 1 and exists (select 1 from bolagio_payment_fee_requests where payment_ref = 'pi_wpg_one' and booking_reference = 'BLG-WPG001' and state = 'pending'),
    'WP-G only a verified payment_intent.succeeded gets a fee request (' || v_n || ')');
  perform t_assert(bolagio_enqueue_payment_fee_requests() = 0, 'WP-G enqueueing twice adds nothing');

  select * into r from bolagio_claim_payment_fee_requests('wpg-a', 10, 120);
  perform t_assert(r.payment_ref = 'pi_wpg_one' and r.state = 'fetching' and r.attempts = 1, 'WP-G a fee request is leased');
  perform t_assert(not exists (select 1 from bolagio_claim_payment_fee_requests('wpg-b', 10, 120)), 'WP-G a leased fee request is not handed out twice');
  v_state := bolagio_defer_payment_fee_request('pi_wpg_one', 'BALANCE_TRANSACTION_PENDING');
  perform t_assert(v_state = 'pending' and (select next_attempt_at > now() + interval '9 minutes' from bolagio_payment_fee_requests where payment_ref = 'pi_wpg_one'),
    'WP-G a fee not yet available backs off');
  update bolagio_payment_fee_requests set next_attempt_at = now() - interval '1 second' where payment_ref = 'pi_wpg_one';
  perform bolagio_claim_payment_fee_requests('wpg-a', 10, 120);

  select * into r from bolagio_record_payment_fee(jsonb_build_object('provider','stripe_residences','source_ref','txn_wpg_one','provider_ref','pi_wpg_one',
    'charge_ref','ch_wpg_one','booking_reference','BLG-WPG001','fee_cents',890,'gross_cents',42500,'net_cents',41610,'currency','eur','origin','payment_verified'));
  perform t_assert(r.recorded and r.fee_id is not null, 'WP-G a verified fee is stored');
  v_fee := r.fee_id;
  select * into r from bolagio_record_payment_fee(jsonb_build_object('provider','stripe_residences','source_ref','txn_wpg_one','provider_ref','pi_wpg_one',
    'fee_cents',999,'currency','EUR','origin','payment_verified'));
  perform t_assert(not r.recorded and r.fee_id = v_fee and (select fee_cents from bolagio_payment_fees where id = v_fee) = 890,
    'WP-G recording the same balance transaction again changes nothing');
  perform t_assert((select state from bolagio_payment_fee_requests where payment_ref = 'pi_wpg_one') = 'verified'
                   and (select fee_id from bolagio_payment_fee_requests where payment_ref = 'pi_wpg_one') = v_fee,
    'WP-G the request is settled as verified with its fee');
  perform t_assert((select idempotency_key || '/' || currency || '/' || basis from bolagio_payment_fees where id = v_fee) = 'fee:stripe_residences:txn_wpg_one/EUR/verified',
    'WP-G the key is fee:<provider>:<balance transaction>, currency upper-case, basis verified');
  perform t_assert(bolagio_defer_payment_fee_request('pi_wpg_one', 'X') = 'verified', 'WP-G a verified request is never deferred');

  -- PayPal (from the reconciliation fetch) has no request; it is stored the same way.
  select * into r from bolagio_record_payment_fee(jsonb_build_object('provider','paypal','source_ref','CAPWPG1','provider_ref','CAPWPG1',
    'fee_cents',150,'currency','EUR','origin','reconciliation'));
  perform t_assert(r.recorded, 'WP-G a PayPal capture fee is stored');

  -- Append-only and integer cents.
  v_failed := false;
  begin update bolagio_payment_fees set fee_cents = 1 where id = v_fee; exception when sqlstate 'BLG10' then v_failed := true; end;
  perform t_assert(v_failed, 'WP-G a stored fee cannot be edited');
  v_failed := false;
  begin delete from bolagio_payment_fees where id = v_fee; exception when sqlstate 'BLG10' then v_failed := true; end;
  perform t_assert(v_failed, 'WP-G a stored fee cannot be deleted');
  v_failed := false;
  begin
    perform bolagio_record_payment_fee(jsonb_build_object('provider','paypal','source_ref','CAPWPG2','provider_ref','CAPWPG2','fee_cents',1.5,'currency','EUR','origin','reconciliation'));
  exception when invalid_parameter_value then v_failed := true; end;
  perform t_assert(v_failed, 'WP-G a fractional fee is refused');
  v_failed := false;
  begin
    perform bolagio_record_payment_fee(jsonb_build_object('provider','paypal','source_ref','CAPWPG3','provider_ref','CAPWPG3','fee_cents',-1,'currency','EUR','origin','reconciliation'));
  exception when check_violation then v_failed := true; end;
  perform t_assert(v_failed, 'WP-G a negative fee is refused');
  v_failed := false;
  begin
    perform bolagio_record_payment_fee(jsonb_build_object('provider','estimate','source_ref','CAPWPG4','provider_ref','CAPWPG4','fee_cents',1,'currency','EUR','origin','reconciliation'));
  exception when check_violation then v_failed := true; end;
  perform t_assert(v_failed, 'WP-G an unknown provider is refused');

  -- Bounded retry: a non-retryable error, or the last attempt, gives up.
  insert into bolagio_payment_fee_requests (payment_ref, max_attempts) values ('pi_wpg_four', 2);
  perform bolagio_claim_payment_fee_requests('wpg-a', 10, 120);
  perform t_assert(bolagio_defer_payment_fee_request('pi_wpg_four', 'NETWORK') = 'pending', 'WP-G attempt 1 of 2 backs off');
  update bolagio_payment_fee_requests set next_attempt_at = now() - interval '1 second' where payment_ref = 'pi_wpg_four';
  perform bolagio_claim_payment_fee_requests('wpg-a', 10, 120);
  perform t_assert(bolagio_defer_payment_fee_request('pi_wpg_four', 'NETWORK') = 'gave_up', 'WP-G the last attempt gives up');
  perform t_assert(not exists (select 1 from bolagio_claim_payment_fee_requests('wpg-a', 10, 120)), 'WP-G a given-up request is not retried');
  insert into bolagio_payment_fee_requests (payment_ref) values ('pi_wpg_five');
  perform bolagio_claim_payment_fee_requests('wpg-a', 10, 120);
  v_state := bolagio_defer_payment_fee_request('pi_wpg_five', 'not a code', false);
  perform t_assert(v_state = 'gave_up'
                   and (select last_error_code from bolagio_payment_fee_requests where payment_ref = 'pi_wpg_five') = 'FEE_READ_FAILED',
    'WP-G a non-retryable error gives up at once, with a sanitised code');

  -- Nothing about the payment changed.
  perform t_assert((select count(*) from bolagio_payment_events where provider_event_id like 'evt_wpg_%' and status = 'pending') = 3,
    'WP-G the fee path never touches the payment-event inbox');
end $$;

-- ── WP-G: incident pages are recorded, never acknowledged ─────────────────
do $$
declare r record;
begin
  select * into r from bolagio_observe_incident('ops.test.page', 'P1', 'Page test', 'platform', null);
  update bolagio_incidents set last_paged_at = now(), pages_delivered = pages_delivered + 1 where id = r.incident_id and resolved_at is null;
  perform t_assert((select pages_delivered = 1 and last_paged_at is not null and acknowledged_at is null and resolved_at is null
                    from bolagio_incidents where id = r.incident_id), 'WP-G a delivered page is recorded and acknowledges nothing');
end $$;

-- ── Grants: nothing new is reachable by a browser role ───────────────────
do $$
declare t text; fn text; ro text;
begin
  foreach ro in array array['anon','authenticated'] loop
    foreach t in array array['bolagio_enquiries','bolagio_enquiry_notes','bolagio_mail_events','bolagio_ops_events','bolagio_incidents','bolagio_heartbeats',
                             'bolagio_payment_fees','bolagio_payment_fee_requests'] loop
      perform t_assert(not has_table_privilege(ro, 'public.' || t, 'SELECT') and not has_table_privilege(ro, 'public.' || t, 'INSERT')
                       and not has_table_privilege(ro, 'public.' || t, 'UPDATE') and not has_table_privilege(ro, 'public.' || t, 'DELETE'),
        format('%s reaches nothing in %s', ro, t));
      perform t_assert((select relrowsecurity from pg_class where oid = ('public.' || t)::regclass), format('RLS on %s', t));
    end loop;
    foreach fn in array array['bolagio_enquiry_record(jsonb)', 'bolagio_observe_incident(text,text,text,text,text)', 'bolagio_crockford_code(integer)', 'bolagio_claim_outbox_events_for(text,integer,integer,text[],text[])',
                              'bolagio_claim_enquiry_deliveries(text,integer,integer,text[])', 'bolagio_requeue_message_delivery(uuid,text)',
                              'bolagio_enqueue_payment_fee_requests(integer)', 'bolagio_claim_payment_fee_requests(text,integer,integer)',
                              'bolagio_record_payment_fee(jsonb)', 'bolagio_defer_payment_fee_request(text,text,boolean)'] loop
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
