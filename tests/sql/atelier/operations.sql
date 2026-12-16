-- ════════════════════════════════════════════════════════════════════════════
-- Atelier operations (20261217120000) — real-Postgres assertions.
-- Run by scripts/atelier-db-test.sh after core.sql and admin.sql, on the same
-- database. Every block raises on failure.
--
--   O1  A-01  a payment for a cancelled edition: requires_review, ZERO tickets,
--             no confirmation email, the team's review email queued
--   O2        a normal payment still issues (lock order edition → order)
--   O3  A-10  the remainder of a partially refunded order can be refunded
--   O4  A-11  refund state is monotonic; failure after success → ops event
--   O5  A-12  notify_waitlist_batch: on-sale only, oldest first, once each
--   O6  A-15  reminders include partially refunded orders with valid tickets
--   O7  A-16  record_private_enquiry: atomic and idempotent
--   O8        outbox delivery columns, kinds and status `dead`
--   O9        grants: anon/authenticated reach nothing new; ops events append-only
--
-- VAT values (1900 bp) are TEST FIXTURES, not a tax decision.
-- ════════════════════════════════════════════════════════════════════════════
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- Fixtures (as the migration owner). Starts are relative to now(); E5 starts in
-- 24 h so it falls in the reminder window.
insert into atelier.editions (id, slug, format_code, title_de, title_en, doors_at, starts_at, ends_at,
                              capacity, price_cents, vat_rate_bp, max_per_order, status)
values
  ('e1e1e1e1-0000-4000-8000-000000000001', 'ops-cancelled', 'session', 'O1', 'O1',
   now() + interval '30 days', now() + interval '30 days 30 minutes', now() + interval '30 days 3 hours', 10, 5900, 1900, 6, 'published'),
  ('e1e1e1e1-0000-4000-8000-000000000002', 'ops-normal', 'session', 'O2', 'O2',
   now() + interval '31 days', now() + interval '31 days 30 minutes', now() + interval '31 days 3 hours', 20, 5900, 1900, 6, 'published'),
  ('e1e1e1e1-0000-4000-8000-000000000003', 'ops-waitlist', 'session', 'O3', 'O3',
   now() + interval '32 days', now() + interval '32 days 30 minutes', now() + interval '32 days 3 hours', 2, 5900, 1900, 6, 'published'),
  ('e1e1e1e1-0000-4000-8000-000000000004', 'ops-sold-out', 'session', 'O4', 'O4',
   now() + interval '33 days', now() + interval '33 days 30 minutes', now() + interval '33 days 3 hours', 1, 5900, 1900, 6, 'published'),
  ('e1e1e1e1-0000-4000-8000-000000000005', 'ops-tomorrow', 'session', 'O5', 'O5',
   now() + interval '23 hours 30 minutes', now() + interval '24 hours', now() + interval '27 hours', 20, 5900, 1900, 6, 'published'),
  ('e1e1e1e1-0000-4000-8000-000000000006', 'ops-draft', 'session', 'O6', 'O6',
   now() + interval '34 days', now() + interval '34 days 30 minutes', now() + interval '34 days 3 hours', 20, 5900, 1900, 6, 'draft');

-- An order with a bound Checkout Session (pending, hold running).
create function pg_temp.t_order(p_edition uuid, p_qty integer, p_email text, p_session text)
returns uuid language plpgsql as $$
declare o atelier.orders;
begin
  o := atelier.create_order_with_hold(p_edition, p_qty, 'Test', 'Guest', p_email, 'de', false, 'terms-test', false);
  perform atelier.attach_checkout_session(o.id, p_session);
  return o.id;
end $$;
-- …and paid.
create function pg_temp.t_paid(p_edition uuid, p_qty integer, p_email text, p_session text, p_pi text)
returns uuid language plpgsql as $$
declare v_id uuid; r jsonb;
begin
  v_id := pg_temp.t_order(p_edition, p_qty, p_email, p_session);
  r := atelier.confirm_order_paid(p_session, 5900 * p_qty, 'eur', p_pi, false);
  if r->>'outcome' <> 'issued' then raise exception 'fixture: payment not issued: %', r; end if;
  return v_id;
end $$;

set client_min_messages = notice;
set role service_role;

-- ── O1. A-01: payment arriving after the edition was cancelled ─────────────
do $$
declare v_order uuid; r jsonb;
begin
  v_order := pg_temp.t_order('e1e1e1e1-0000-4000-8000-000000000001', 2, 'late@example.invalid', 'cs_test_opsa01');
  r := atelier.cancel_edition('e1e1e1e1-0000-4000-8000-000000000001', 'ops@example.invalid', 'venue unavailable');
  assert r->>'outcome' = 'cancelled', r::text;
  assert (select status from atelier.orders where id = v_order) = 'cancelled', 'the open hold was released by the cancellation';

  -- The guest completed Checkout anyway; Stripe's verified event arrives.
  r := atelier.confirm_order_paid('cs_test_opsa01', 11800, 'eur', 'pi_ops_a01', false);
  assert r->>'outcome' = 'requires_review' and r->>'reason' = 'edition_not_published', r::text;
  assert (select count(*) from atelier.tickets where order_id = v_order) = 0, 'A-01 REGRESSION: tickets issued for a cancelled edition';
  assert (select status from atelier.orders where id = v_order) = 'requires_review';
  assert (select review_reason from atelier.orders where id = v_order) = 'edition_not_published';
  assert (select stripe_payment_intent from atelier.orders where id = v_order) = 'pi_ops_a01', 'the payment is recorded for the refund';
  assert not exists (select 1 from atelier.email_outbox where order_id = v_order and kind = 'order_confirmation'), 'no confirmation email';
  assert exists (select 1 from atelier.email_outbox where order_id = v_order and kind = 'order_review'), 'the team''s review email is queued';
  assert exists (select 1 from atelier.ops_events where event_type = 'order.requires_review' and error_code = 'EDITION_NOT_PUBLISHED'
                   and subject_ref = (select order_number from atelier.orders where id = v_order)), 'an ops event names the order';

  -- Replay of the same event: still nothing issued.
  r := atelier.confirm_order_paid('cs_test_opsa01', 11800, 'eur', 'pi_ops_a01', false);
  assert r->>'outcome' = 'requires_review';
  assert (select count(*) from atelier.tickets where order_id = v_order) = 0;

  -- The money can be returned: the review order is refundable in full.
  assert (atelier.request_refund(v_order, 'ops@example.invalid', 'edition cancelled')).amount_cents = 11800;
  raise notice 'O1 ok — A-01: a payment for a cancelled edition goes to review with zero tickets';
end $$;

-- ── O2. a normal payment still issues ──────────────────────────────────────
do $$
declare v_order uuid;
begin
  v_order := pg_temp.t_paid('e1e1e1e1-0000-4000-8000-000000000002', 2, 'normal@example.invalid', 'cs_test_opsn1', 'pi_ops_n1');
  assert (select count(*) from atelier.tickets where order_id = v_order and status = 'valid') = 2;
  assert (select status from atelier.orders where id = v_order) = 'paid';
  raise notice 'O2 ok — a published edition still issues tickets';
end $$;

-- ── O3. A-10: refund of the remainder ──────────────────────────────────────
do $$
declare v_order uuid; r jsonb; rf atelier.refunds;
begin
  v_order := pg_temp.t_paid('e1e1e1e1-0000-4000-8000-000000000002', 2, 'partial@example.invalid', 'cs_test_opsp1', 'pi_ops_p1');
  -- A partial refund made in the Stripe dashboard.
  r := atelier.record_refund('pi_ops_p1', 're_ops_dash1', 5000, 'eur', 'succeeded');
  assert r->>'order_status' = 'partially_refunded' and (r->>'refunded_cents')::int = 5000, r::text;
  -- The partial refund is reported to the guest on its own, keyed by the refund row.
  assert (select count(*) from atelier.email_outbox o join atelier.refunds x on x.id = o.ref_id
           where o.order_id = v_order and o.kind = 'refund_confirmation' and x.stripe_refund_id = 're_ops_dash1') = 1,
         'a provider-confirmed partial refund queues its own confirmation';

  rf := atelier.request_refund(v_order, 'ops@example.invalid', 'rest of the evening');
  assert rf.amount_cents = 6800, 'the request covers exactly the remainder';
  assert (select status from atelier.orders where id = v_order) = 'refund_pending';
  perform atelier.attach_refund(rf.id, 're_ops_rest1', 'pending');
  r := atelier.record_refund('pi_ops_p1', 're_ops_rest1', 6800, 'eur', 'succeeded');
  assert r->>'order_status' = 'refunded' and (r->>'refunded_cents')::int = 11800, r::text;
  assert (select count(*) from atelier.tickets where order_id = v_order and status = 'void') = 2, 'fully refunded: tickets void';
  assert (select count(*) from atelier.email_outbox where order_id = v_order and kind = 'refund_confirmation') = 2,
         'one confirmation per provider-confirmed refund';
  -- A duplicate succeeded webhook queues nothing new.
  perform atelier.record_refund('pi_ops_p1', 're_ops_rest1', 6800, 'eur', 'succeeded');
  assert (select count(*) from atelier.email_outbox where order_id = v_order and kind = 'refund_confirmation') = 2;

  -- Nothing is left to refund.
  begin
    perform atelier.request_refund(v_order, 'ops@example.invalid', 'again');
    raise exception 'a fully refunded order accepted another refund';
  exception when others then
    assert sqlerrm = 'atelier:not_refundable', sqlerrm;
  end;
  raise notice 'O3 ok — A-10: the remainder of a partial refund is refundable, and only that';
end $$;

-- ── O4. A-11: monotonic refund state ───────────────────────────────────────
do $$
declare v_order uuid; r jsonb; rf atelier.refunds;
begin
  -- On the fully refunded order of O3: a late `pending`, then a `failed`.
  select id into v_order from atelier.orders where email = 'partial@example.invalid';
  r := atelier.record_refund('pi_ops_p1', 're_ops_rest1', 6800, 'eur', 'pending');
  assert r->>'outcome' = 'regression_refused', r::text;
  assert (select status from atelier.refunds where stripe_refund_id = 're_ops_rest1') = 'succeeded', 'succeeded never regresses to pending';
  r := atelier.record_refund('pi_ops_p1', 're_ops_rest1', 6800, 'eur', 'failed');
  assert r->>'outcome' = 'regression_refused', r::text;
  assert (select status from atelier.refunds where stripe_refund_id = 're_ops_rest1') = 'succeeded', 'succeeded never regresses to failed';
  assert (select status from atelier.orders where id = v_order) = 'refunded' and (select refunded_cents from atelier.orders where id = v_order) = 11800,
    'the order''s money state is unchanged';
  assert exists (select 1 from atelier.ops_events where event_type = 'refund.failed_after_success' and status = 'failed'
                   and error_code = 'REFUND_FAILED_AFTER_SUCCESS'), 'a failure after success raises an ops event';
  assert (select count(*) from atelier.audit_log where action = 'refund.regression_refused' and entity_id = v_order::text) = 2;

  -- A failed refund stays failed when a late `pending` arrives; the order is paid again.
  v_order := pg_temp.t_paid('e1e1e1e1-0000-4000-8000-000000000002', 1, 'failed@example.invalid', 'cs_test_opsf1', 'pi_ops_f1');
  rf := atelier.request_refund(v_order, 'ops@example.invalid', 'test');
  perform atelier.attach_refund(rf.id, 're_ops_fail1', 'pending');
  r := atelier.record_refund('pi_ops_f1', 're_ops_fail1', 5900, 'eur', 'failed');
  assert r->>'order_status' = 'paid', r::text;
  assert exists (select 1 from atelier.ops_events where event_type = 'refund.failed' and error_code = 'REFUND_FAILED'), 'a failed refund is an ops event';
  r := atelier.record_refund('pi_ops_f1', 're_ops_fail1', 5900, 'eur', 'pending');
  assert r->>'outcome' = 'already_final', r::text;
  assert (select status from atelier.refunds where id = rf.id) = 'failed';
  assert (select status from atelier.orders where id = v_order) = 'paid';
  assert (select count(*) from atelier.tickets where order_id = v_order and status = 'valid') = 1, 'tickets stay valid';
  raise notice 'O4 ok — A-11: refund state only moves forward; failure after success is raised';
end $$;

-- ── O5. A-12: waitlist batch ───────────────────────────────────────────────
do $$
declare i integer; first_batch uuid[]; second_batch uuid[]; oldest uuid[]; n integer;
begin
  for i in 1..8 loop
    insert into atelier.waitlist (edition_id, name, email, quantity, locale, created_at)
      values ('e1e1e1e1-0000-4000-8000-000000000003', 'W' || i, 'wait' || i || '@example.invalid', 1, 'de',
              now() - make_interval(hours => 10 - i));
  end loop;
  perform pg_temp.t_paid('e1e1e1e1-0000-4000-8000-000000000003', 1, 'seat@example.invalid', 'cs_test_opsw1', 'pi_ops_w1');
  -- One free seat × 3 per seat = the three oldest.
  select array_agg(id order by created_at) into oldest from (
    select id, created_at from atelier.waitlist where edition_id = 'e1e1e1e1-0000-4000-8000-000000000003' order by created_at limit 3) x;
  select array_agg(b.waitlist_id order by b.waitlist_id) into first_batch
    from atelier.notify_waitlist_batch('e1e1e1e1-0000-4000-8000-000000000003', 3) b;
  assert array_length(first_batch, 1) = 3, 'three people per free seat';
  assert first_batch @> oldest and oldest @> first_batch, 'oldest first';
  assert (select count(*) from atelier.waitlist where id = any(first_batch) and notified_at is not null) = 3, 'notified_at set';
  assert (select count(*) from atelier.email_outbox where kind = 'waitlist_opening' and ref_id = any(first_batch)
            and dedupe_key like 'waitlist_opening:%:e1e1e1e1-0000-4000-8000-000000000003') = 3, 'one email each, same key as Control';
  select array_agg(b.waitlist_id) into second_batch
    from atelier.notify_waitlist_batch('e1e1e1e1-0000-4000-8000-000000000003', 3) b;
  assert array_length(second_batch, 1) = 3 and not (second_batch && first_batch), 'a second press notifies the next three, nobody twice';

  -- Sold out: nobody is notified.
  perform pg_temp.t_paid('e1e1e1e1-0000-4000-8000-000000000004', 1, 'full@example.invalid', 'cs_test_opsw2', 'pi_ops_w2');
  insert into atelier.waitlist (edition_id, name, email) values ('e1e1e1e1-0000-4000-8000-000000000004', 'X', 'soldout@example.invalid');
  select count(*) into n from atelier.notify_waitlist_batch('e1e1e1e1-0000-4000-8000-000000000004', 3);
  assert n = 0 and (select notified_at from atelier.waitlist where email = 'soldout@example.invalid') is null, 'sold out: nobody notified';

  -- Not on sale: cancelled and draft editions are refused.
  begin
    perform * from atelier.notify_waitlist_batch('e1e1e1e1-0000-4000-8000-000000000001', 3);
    raise exception 'a cancelled edition notified its waitlist';
  exception when others then assert sqlerrm = 'atelier:not_on_sale', sqlerrm; end;
  begin
    perform * from atelier.notify_waitlist_batch('e1e1e1e1-0000-4000-8000-000000000006', 3);
    raise exception 'a draft edition notified its waitlist';
  exception when others then assert sqlerrm = 'atelier:not_on_sale', sqlerrm; end;
  begin
    perform * from atelier.notify_waitlist_batch('e1e1e1e1-0000-4000-8000-000000000003', 0);
    raise exception 'per_seat 0 accepted';
  exception when others then assert sqlerrm = 'atelier:invalid_quantity', sqlerrm; end;
  raise notice 'O5 ok — A-12: waitlist batches are on-sale only, oldest first, once each';
end $$;

-- ── O6. A-15: reminders ────────────────────────────────────────────────────
do $$
declare a uuid; b uuid; c uuid; n integer; rf atelier.refunds;
begin
  a := pg_temp.t_paid('e1e1e1e1-0000-4000-8000-000000000005', 1, 'rem-paid@example.invalid', 'cs_test_opsr1', 'pi_ops_r1');
  b := pg_temp.t_paid('e1e1e1e1-0000-4000-8000-000000000005', 2, 'rem-partial@example.invalid', 'cs_test_opsr2', 'pi_ops_r2');
  perform atelier.record_refund('pi_ops_r2', 're_ops_r2', 2000, 'eur', 'succeeded');
  assert (select status from atelier.orders where id = b) = 'partially_refunded';
  c := pg_temp.t_paid('e1e1e1e1-0000-4000-8000-000000000005', 1, 'rem-refunded@example.invalid', 'cs_test_opsr3', 'pi_ops_r3');
  perform atelier.record_refund('pi_ops_r3', 're_ops_r3', 5900, 'eur', 'succeeded');
  assert (select status from atelier.orders where id = c) = 'refunded';

  n := atelier.queue_reminders(now() + interval '20 hours', now() + interval '28 hours');
  assert n = 2, format('expected 2 reminders (paid + partially refunded), got %s', n);
  assert (select count(*) from atelier.email_outbox where kind = 'reminder' and order_id in (a, b)) = 2;
  assert not exists (select 1 from atelier.email_outbox where kind = 'reminder' and order_id = c), 'no reminder for a refunded order';
  assert (select count(*) from atelier.orders where id in (a, b) and reminder_sent_at is not null) = 2, 'stamped together with the email';
  assert (select reminder_sent_at from atelier.orders where id = c) is null;
  assert atelier.queue_reminders(now() + interval '20 hours', now() + interval '28 hours') = 0, 'idempotent';
  begin
    perform atelier.queue_reminders(now() + interval '28 hours', now() + interval '20 hours');
    raise exception 'an inverted window was accepted';
  exception when others then assert sqlerrm = 'atelier:invalid_input', sqlerrm; end;
  raise notice 'O6 ok — A-15: reminders include partially refunded orders with valid tickets, once';
end $$;

-- ── O7. A-16: private enquiries ────────────────────────────────────────────
do $$
declare r1 record; r2 record; p jsonb; failed boolean := false;
begin
  p := jsonb_build_object('kind','corporate_atelier','group_size',14,'preferred_date','2027-03-12','name','Team Lead',
                          'email','Team@Example.invalid','phone','+49 921 000000','company','Example GmbH',
                          'message','Team evening','locale','en','dedupe_key','sha256:ops-private-0001');
  select * into r1 from atelier.record_private_enquiry(p);
  assert r1.created, 'created';
  select * into r2 from atelier.record_private_enquiry(p);
  assert not r2.created and r2.enquiry_id = r1.enquiry_id, 'the same submission returns the first enquiry';
  assert (select count(*) from atelier.private_enquiries where dedupe_key = 'sha256:ops-private-0001') = 1;
  assert (select email from atelier.private_enquiries where id = r1.enquiry_id) = 'team@example.invalid';
  assert (select count(*) from atelier.email_outbox where ref_id = r1.enquiry_id) = 2, 'receipt + notification, once';
  assert exists (select 1 from atelier.email_outbox where dedupe_key = 'enquiry_receipt:' || r1.enquiry_id and kind = 'enquiry_receipt');
  assert exists (select 1 from atelier.email_outbox where dedupe_key = 'enquiry_notification:' || r1.enquiry_id and kind = 'enquiry_notification');

  -- Atomic: a refused enquiry leaves no row and no email.
  begin
    perform * from atelier.record_private_enquiry(jsonb_build_object('kind','wedding','group_size',3,'name','N','email','n@example.invalid',
                                                                     'dedupe_key','sha256:ops-private-bad'));
  exception when check_violation then failed := true; end;
  assert failed and not exists (select 1 from atelier.private_enquiries where dedupe_key = 'sha256:ops-private-bad'), 'unknown kind refused, nothing left';
  begin
    perform * from atelier.record_private_enquiry(jsonb_build_object('kind','other','group_size',3,'name','N','email','n@example.invalid'));
    raise exception 'an enquiry without a dedupe key was accepted';
  exception when others then assert sqlerrm = 'atelier:invalid_input', sqlerrm; end;
  raise notice 'O7 ok — A-16: an enquiry and its two emails are one transaction, idempotent';
end $$;

-- ── O8. outbox delivery tracking ───────────────────────────────────────────
do $$
declare v_id uuid; failed boolean := false;
begin
  insert into atelier.email_outbox (dedupe_key, kind, note) values ('internal_alert:ops-test', 'internal_alert', 'test')
    returning id into v_id;
  assert (select delivery_state from atelier.email_outbox where id = v_id) = 'queued', 'new rows start queued';
  update atelier.email_outbox set status = 'dead', delivery_state = 'dead', next_attempt_at = null where id = v_id;
  insert into atelier.email_outbox (dedupe_key, kind, note, resend_of) values ('internal_alert:ops-test:resend:1', 'internal_alert', 'test', v_id);
  begin
    update atelier.email_outbox set delivery_state = 'opened' where id = v_id;
  exception when check_violation then failed := true; end;
  assert failed, 'delivery_state has a closed vocabulary';
  assert not exists (select 1 from atelier.email_outbox where delivery_state is null), 'every outbox row has a delivery state';
  insert into atelier.email_events (id, type, provider_message_id, occurred_at, outbox_id) values ('evt_ops_1', 'email.delivered', 'msg_ops_1', now(), v_id);
  insert into atelier.edition_costs (edition_id, category, kind, amount_cents, entered_by)
    values ('e1e1e1e1-0000-4000-8000-000000000002', 'materials', 'budget', 12000, 'ops@example.invalid');
  failed := false;
  begin
    insert into atelier.edition_costs (edition_id, category, kind, amount_cents, entered_by)
      values ('e1e1e1e1-0000-4000-8000-000000000002', 'champagne', 'actual', 1, 'ops@example.invalid');
  exception when check_violation then failed := true; end;
  assert failed, 'cost categories are closed';
  raise notice 'O8 ok — outbox delivery tracking, email events, edition costs';
end $$;

-- ── O9. grants ─────────────────────────────────────────────────────────────
reset role;
do $$
declare ro text; t text; fn text;
begin
  foreach ro in array array['anon','authenticated'] loop
    foreach t in array array['email_events','edition_costs','ops_events','heartbeats'] loop
      assert not has_table_privilege(ro, 'atelier.' || t, 'SELECT') and not has_table_privilege(ro, 'atelier.' || t, 'INSERT'),
        format('%s reaches atelier.%s', ro, t);
    end loop;
    foreach fn in array array['atelier.notify_waitlist_batch(uuid,integer)', 'atelier.queue_reminders(timestamptz,timestamptz)',
                              'atelier.record_private_enquiry(jsonb)', 'atelier.record_ops_event(text,text,text,text,text,text,text,text)'] loop
      assert not has_function_privilege(ro, fn, 'EXECUTE') and has_function_privilege('service_role', fn, 'EXECUTE'),
        format('%s can execute %s', ro, fn);
    end loop;
    begin
      execute format('set local role %I', ro);
      perform * from atelier.record_private_enquiry('{}'::jsonb);
      raise exception 'LEAK: % can record an enquiry', ro;
    exception when insufficient_privilege then null;
    end;
    reset role;
  end loop;
  assert not has_table_privilege('service_role', 'atelier.ops_events', 'UPDATE')
     and not has_table_privilege('service_role', 'atelier.ops_events', 'DELETE')
     and not has_table_privilege('service_role', 'atelier.ops_events', 'TRUNCATE'), 'ops events are append-only for service_role';
  assert not has_table_privilege('service_role', 'atelier.audit_log', 'UPDATE'), 'the audit log stays append-only';
  begin
    set local role service_role;
    delete from atelier.ops_events;
    raise exception 'LEAK: service_role deleted ops events';
  exception when insufficient_privilege then null;
  end;
  reset role;
  raise notice 'O9 ok — nothing new for anon/authenticated; ops events append-only';
end $$;

set client_min_messages = notice;
do $$ begin raise notice 'atelier operations: all assertions passed'; end $$;
