-- ════════════════════════════════════════════════════════════════════════════
-- Atelier waitlists, edition costs and payment fees (20261217120000) —
-- real-Postgres assertions. Run by scripts/atelier-db-test.sh after
-- operations.sql, on the same database. Every block raises on failure.
--
--   G1  D-7   general ("next evening") waitlist: after the evening's own list,
--             in the same k-per-seat batch, oldest first, ONCE per entry, the
--             email points at the evening; a re-armed entry is told again
--   G2  D-7   expired holds report their evenings, whose waitlist is then told
--   C1  §4.8  edition costs: add, void, correct — audited; never edited or deleted
--   F1  M-01  payment fees: Stripe's own figures for a verified payment only;
--             idempotent per balance transaction; append-only; the retry list
--   P1        grants: nothing for anon/authenticated; EXECUTE for service_role
--
-- VAT values (1900 bp) on editions are TEST FIXTURES, not a tax decision.
-- ════════════════════════════════════════════════════════════════════════════
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into atelier.editions (id, slug, format_code, title_de, title_en, doors_at, starts_at, ends_at,
                              capacity, price_cents, vat_rate_bp, max_per_order, status)
values
  ('e2e2e2e2-0000-4000-8000-000000000001', 'eco-general', 'session', 'G1', 'G1',
   now() + interval '40 days', now() + interval '40 days 30 minutes', now() + interval '40 days 3 hours', 2, 5900, 1900, 6, 'published'),
  ('e2e2e2e2-0000-4000-8000-000000000002', 'eco-next', 'session', 'G2', 'G2',
   now() + interval '47 days', now() + interval '47 days 30 minutes', now() + interval '47 days 3 hours', 20, 5900, 1900, 6, 'published'),
  ('e2e2e2e2-0000-4000-8000-000000000003', 'eco-draft', 'session', 'G3', 'G3',
   now() + interval '48 days', now() + interval '48 days 30 minutes', now() + interval '48 days 3 hours', 20, 5900, 1900, 6, 'draft'),
  ('e2e2e2e2-0000-4000-8000-000000000004', 'eco-expiry', 'session', 'G4', 'G4',
   now() + interval '49 days', now() + interval '49 days 30 minutes', now() + interval '49 days 3 hours', 1, 5900, 1900, 6, 'published'),
  ('e2e2e2e2-0000-4000-8000-000000000005', 'eco-costs', 'session', 'C1', 'C1',
   now() + interval '50 days', now() + interval '50 days 30 minutes', now() + interval '50 days 3 hours', 20, 5900, 1900, 6, 'published');

-- Anyone still waiting on the general list from earlier test files is set
-- aside, so the batches below are exact.
update atelier.waitlist set notified_at = now() where edition_id is null and notified_at is null;

create function pg_temp.t_paid(p_edition uuid, p_qty integer, p_email text, p_session text, p_pi text)
returns uuid language plpgsql as $$
declare o atelier.orders; r jsonb;
begin
  o := atelier.create_order_with_hold(p_edition, p_qty, 'Test', 'Guest', p_email, 'de', false, 'terms-test', false);
  perform atelier.attach_checkout_session(o.id, p_session);
  r := atelier.confirm_order_paid(p_session, 5900 * p_qty, 'eur', p_pi, false);
  if r->>'outcome' <> 'issued' then raise exception 'fixture: payment not issued: %', r; end if;
  return o.id;
end $$;

set client_min_messages = notice;
set role service_role;

-- ── G1. the general ("next evening") waitlist ──────────────────────────────
do $$
declare
  i integer; b record; own integer := 0; general integer := 0;
  oldest_general uuid[]; told uuid[]; second uuid[]; n integer; rearmed uuid; failed boolean := false;
begin
  for i in 1..2 loop
    insert into atelier.waitlist (edition_id, name, email, created_at)
      values ('e2e2e2e2-0000-4000-8000-000000000001', 'Own ' || i, 'own' || i || '@example.invalid', now() - make_interval(hours => 1));
  end loop;
  for i in 1..7 loop
    insert into atelier.waitlist (edition_id, name, email, locale, created_at)
      values (null, 'General ' || i, 'general' || i || '@example.invalid', case when i % 2 = 0 then 'en' else 'de' end,
              now() - make_interval(hours => 20 - i));
  end loop;
  select array_agg(id order by created_at) into oldest_general from (
    select id, created_at from atelier.waitlist where edition_id is null and notified_at is null order by created_at limit 4) x;

  -- Two free seats × 3 = six: the evening's own two first, then the four oldest general entries.
  for b in select * from atelier.notify_waitlist_batch('e2e2e2e2-0000-4000-8000-000000000001', 3) loop
    if b.scope = 'edition' then own := own + 1; else general := general + 1; told := array_append(told, b.waitlist_id); end if;
    assert b.remaining = 2, 'the batch reports the free seats';
  end loop;
  assert own = 2 and general = 4, format('own list first, then the general list: %s + %s', own, general);
  assert told @> oldest_general and oldest_general @> told, 'general list: oldest first';
  assert (select count(*) from atelier.waitlist where id = any(told) and notified_at is not null
            and notified_edition_id = 'e2e2e2e2-0000-4000-8000-000000000001') = 4, 'the evening each entry was told about is recorded';
  assert (select count(*) from atelier.email_outbox where kind = 'waitlist_next_evening' and ref_id = any(told)
            and dedupe_key like 'waitlist_next_evening:%:e2e2e2e2-0000-4000-8000-000000000001:%' and note = '2') = 4,
         'one next-evening email each, pointing at the evening, with the free seats';
  assert (select count(*) from atelier.email_outbox where kind = 'waitlist_opening'
            and ref_id in (select id from atelier.waitlist where edition_id = 'e2e2e2e2-0000-4000-8000-000000000001')) = 2,
         'the evening''s own list gets the seats-available email';
  assert exists (select 1 from atelier.audit_log where action = 'waitlist.batch' and entity_id = 'e2e2e2e2-0000-4000-8000-000000000001'
                   and (detail->>'general_list')::int = 4 and (detail->>'edition_list')::int = 2), 'the batch is audited with both counts';

  -- A second press: the rest of the general list (three), nobody twice.
  select array_agg(b2.waitlist_id) into second from atelier.notify_waitlist_batch('e2e2e2e2-0000-4000-8000-000000000001', 3) b2;
  assert array_length(second, 1) = 3 and not (second && told), 'a second batch tells the next entries, nobody twice';

  -- The next evening: everyone on the general list has been told once — nobody is told again.
  select count(*) into n from atelier.notify_waitlist_batch('e2e2e2e2-0000-4000-8000-000000000002', 3) b3 where b3.scope = 'general';
  assert n = 0, 'a general entry is told once in all, not about every later evening';

  -- Joining again re-arms the entry (lib/atelier/repository.ts does exactly this update).
  rearmed := told[1];
  update atelier.waitlist set notified_at = null, notified_edition_id = null, created_at = now() + interval '1 second'
   where id = rearmed;
  select count(*) into n from atelier.notify_waitlist_batch('e2e2e2e2-0000-4000-8000-000000000002', 3) b4 where b4.waitlist_id = rearmed;
  assert n = 1, 'a re-armed entry is told again';
  assert (select notified_edition_id from atelier.waitlist where id = rearmed) = 'e2e2e2e2-0000-4000-8000-000000000002';
  assert (select count(distinct dedupe_key) from atelier.email_outbox where kind = 'waitlist_next_evening' and ref_id = rearmed) = 2,
         'each joining gets its own email';

  -- Not on sale: refused, and the general list is untouched.
  insert into atelier.waitlist (edition_id, name, email) values (null, 'Late', 'late-general@example.invalid');
  begin
    perform * from atelier.notify_waitlist_batch('e2e2e2e2-0000-4000-8000-000000000003', 3);
    raise exception 'a draft evening notified the general list';
  exception when others then assert sqlerrm = 'atelier:not_on_sale', sqlerrm; end;
  assert (select notified_at from atelier.waitlist where email = 'late-general@example.invalid') is null, 'nobody marked for a draft';

  -- An evening entry can never carry a general notice.
  begin
    update atelier.waitlist set notified_edition_id = 'e2e2e2e2-0000-4000-8000-000000000002'
     where edition_id = 'e2e2e2e2-0000-4000-8000-000000000001' and email = 'own1@example.invalid';
  exception when check_violation then failed := true; end;
  assert failed, 'notified_edition_id is for general entries only';
  raise notice 'G1 ok — D-7: general list after the evening''s own, oldest first, once per entry, re-armed on joining again';
end $$;

-- ── G2. expired holds tell the waitlist ────────────────────────────────────
reset role;
do $$
declare o atelier.orders; r record; n integer;
begin
  -- The one seat is held by a checkout that was abandoned 20 minutes past its hold.
  o := atelier.create_order_with_hold('e2e2e2e2-0000-4000-8000-000000000004', 1, 'Test', 'Guest', 'abandoned@example.invalid', 'de', false, 'terms-test', false);
  update atelier.orders set hold_expires_at = now() - interval '20 minutes' where id = o.id;
  insert into atelier.waitlist (edition_id, name, email) values ('e2e2e2e2-0000-4000-8000-000000000004', 'Waiting', 'waiting-expiry@example.invalid');
end $$;
set role service_role;
do $$
declare r record; n integer := 0; told integer;
begin
  for r in select * from atelier.expire_stale_holds_by_edition() loop
    if r.edition_id = 'e2e2e2e2-0000-4000-8000-000000000004' then
      n := n + 1;
      assert r.released_seats = 1 and r.orders = 1, format('released %s seat(s) in %s order(s)', r.released_seats, r.orders);
    end if;
  end loop;
  assert n = 1, 'the evening whose hold expired is reported';
  assert (select status from atelier.orders where email = 'abandoned@example.invalid') = 'expired';
  select count(*) into told from atelier.notify_waitlist_batch('e2e2e2e2-0000-4000-8000-000000000004', 3) b where b.scope = 'edition';
  assert told = 1, 'the freed seat reaches the evening''s waitlist';
  select count(*) into n from atelier.expire_stale_holds_by_edition() x where x.edition_id = 'e2e2e2e2-0000-4000-8000-000000000004';
  assert n = 0, 'an expiry is reported once';
  raise notice 'G2 ok — D-7: expired holds report their evenings, whose waitlist is told';
end $$;

-- ── C1. edition costs: an accountable record ───────────────────────────────
do $$
declare b atelier.edition_costs; a atelier.edition_costs; c atelier.edition_costs; failed boolean; live integer;
begin
  b := atelier.add_edition_cost('e2e2e2e2-0000-4000-8000-000000000005', 'artist', 'budget', 25000, null, 'Demo Studio', null, null, 'ops@example.invalid');
  a := atelier.add_edition_cost('e2e2e2e2-0000-4000-8000-000000000005', 'materials', 'actual', 10850, null, '  ', 'RE-2027-001', 'canvas', 'ops@example.invalid');
  assert b.vat_rate_bp is null and a.vat_rate_bp is null, 'VAT is never defaulted';
  assert a.supplier is null and a.document_ref = 'RE-2027-001', 'blank supplier stored as null';
  assert (select count(*) from atelier.audit_log where action = 'cost.added' and entity_id = 'e2e2e2e2-0000-4000-8000-000000000005') = 2, 'every entry audited';

  -- Never edited.
  failed := false;
  begin update atelier.edition_costs set amount_cents = 1 where id = a.id; exception when others then failed := sqlerrm = 'atelier:cost_immutable'; end;
  assert failed, 'an entry cannot be edited';
  failed := false;
  begin update atelier.edition_costs set voided_at = now(), voided_by = 'x@example.invalid', void_reason = 'sneaky', amount_cents = 1 where id = a.id;
  exception when others then failed := sqlerrm = 'atelier:cost_immutable'; end;
  assert failed, 'a void cannot change the amount';
  -- Never deleted: service_role has no DELETE.
  failed := false;
  begin delete from atelier.edition_costs where id = a.id; exception when insufficient_privilege then failed := true; end;
  assert failed, 'service_role cannot delete a cost';

  -- Void: reason and operator required, once.
  failed := false;
  begin perform atelier.void_edition_cost(b.id, 'x', 'ops@example.invalid'); exception when others then failed := sqlerrm = 'atelier:reason_required'; end;
  assert failed, 'a void needs a reason';
  failed := false;
  begin perform atelier.void_edition_cost(b.id, 'entered twice', ' '); exception when others then failed := sqlerrm = 'atelier:operator_required'; end;
  assert failed, 'a void needs an operator';
  c := atelier.void_edition_cost(b.id, 'entered twice', 'ops@example.invalid');
  assert c.voided_at is not null and c.voided_by = 'ops@example.invalid' and c.void_reason = 'entered twice' and c.amount_cents = 25000,
    'the voided entry keeps its amount';
  failed := false;
  begin perform atelier.void_edition_cost(b.id, 'again please', 'ops@example.invalid'); exception when others then failed := sqlerrm = 'atelier:cost_already_voided'; end;
  assert failed, 'voided once';

  -- Correct: the old entry is voided, the replacement names it.
  c := atelier.correct_edition_cost(a.id, 'invoice says 108,50 net + delivery', 'ops2@example.invalid', 'materials', 'actual', 11900, 1900, 'Demo Supplies', 'RE-2027-001', null);
  assert c.corrects_id = a.id and c.amount_cents = 11900 and c.vat_rate_bp = 1900 and c.entered_by = 'ops2@example.invalid';
  assert (select void_reason from atelier.edition_costs where id = a.id) = 'corrected: invoice says 108,50 net + delivery';
  assert exists (select 1 from atelier.audit_log where action = 'cost.corrected' and (detail->>'corrects')::uuid = a.id
                   and (detail->>'amount_before')::int = 10850 and (detail->>'amount')::int = 11900), 'the correction is audited';
  failed := false;
  begin perform atelier.correct_edition_cost(a.id, 'second try', 'ops@example.invalid', 'materials', 'actual', 1, null, null, null, null);
  exception when others then failed := sqlerrm = 'atelier:cost_already_voided'; end;
  assert failed, 'a voided entry cannot be corrected again';

  -- Closed vocabularies and ranges.
  failed := false;
  begin perform atelier.add_edition_cost('e2e2e2e2-0000-4000-8000-000000000005', 'champagne', 'actual', 1, null, null, null, null, 'ops@example.invalid');
  exception when check_violation then failed := true; end;
  assert failed, 'categories are closed';
  failed := false;
  begin perform atelier.add_edition_cost('e2e2e2e2-0000-4000-8000-000000000005', 'other', 'actual', -1, null, null, null, null, 'ops@example.invalid');
  exception when check_violation then failed := true; end;
  assert failed, 'no negative amounts';
  failed := false;
  begin perform atelier.add_edition_cost('00000000-0000-4000-8000-0000000000ff', 'other', 'actual', 1, null, null, null, null, 'ops@example.invalid');
  exception when others then failed := sqlerrm = 'atelier:edition_not_found'; end;
  assert failed, 'unknown evening';

  select coalesce(sum(amount_cents), 0) into live from atelier.edition_costs
   where edition_id = 'e2e2e2e2-0000-4000-8000-000000000005' and kind = 'actual' and voided_at is null;
  assert live = 11900, format('only live actual costs count: %s', live);
  raise notice 'C1 ok — §4.8: costs are added, voided and corrected with reason and operator; never edited or deleted';
end $$;

reset role;
do $$
declare failed boolean := false;
begin
  -- Even the owner cannot delete a cost (the guard trigger).
  begin delete from atelier.edition_costs where edition_id = 'e2e2e2e2-0000-4000-8000-000000000005';
  exception when others then failed := sqlerrm = 'atelier:cost_immutable'; end;
  assert failed, 'the guard refuses a delete';
end $$;
set role service_role;

-- ── F1. payment fees ───────────────────────────────────────────────────────
do $$
declare v_order uuid; r jsonb; failed boolean; n integer;
begin
  v_order := pg_temp.t_paid('e2e2e2e2-0000-4000-8000-000000000005', 2, 'fee@example.invalid', 'cs_test_fee1', 'pi_fee_1');
  assert exists (select 1 from atelier.orders_awaiting_fee(25) x where x.order_id = v_order), 'a verified payment without a fee awaits it';

  r := atelier.record_payment_fee('pi_fee_1', 'txn_fee_1', 11800, 380, 11420, 'eur', 'webhook');
  assert r->>'outcome' = 'recorded' and (r->>'fee_cents')::int = 380, r::text;
  assert (select currency || ':' || basis || ':' || source from atelier.payment_fees where order_id = v_order) = 'EUR:verified:webhook';
  assert not exists (select 1 from atelier.orders_awaiting_fee(25) x where x.order_id = v_order), 'stored: no longer awaited';
  assert (select status from atelier.orders where id = v_order) = 'paid', 'a fee changes no order state';
  assert (select count(*) from atelier.tickets where order_id = v_order and status = 'valid') = 2, 'a fee changes no ticket';

  r := atelier.record_payment_fee('pi_fee_1', 'txn_fee_1', 11800, 380, 11420, 'eur', 'retry');
  assert r->>'outcome' = 'duplicate', 'idempotent per balance transaction';
  assert (select count(*) from atelier.payment_fees where order_id = v_order) = 1;

  r := atelier.record_payment_fee('pi_fee_1', 'txn_fee_other', 11800, 999, 10801, 'eur', 'retry');
  assert r->>'outcome' = 'conflict', r::text;
  assert exists (select 1 from atelier.ops_events where event_type = 'payment.fee_conflict' and error_code = 'FEE_CONFLICT'), 'a conflicting fee is raised';

  r := atelier.record_payment_fee('pi_nobody', 'txn_fee_2', 100, 1, 99, 'eur', 'webhook');
  assert r->>'outcome' = 'unknown_order', r::text;

  failed := false;
  begin perform atelier.record_payment_fee('pi_fee_1', 'txn_fee_3', 11800, 380, 11000, 'eur', 'webhook');
  exception when others then failed := sqlerrm = 'atelier:invalid_input'; end;
  assert failed, 'net must be amount − fee (Stripe''s own figures)';
  failed := false;
  begin perform atelier.record_payment_fee('pi_fee_1', 'bt_fee_3', 11800, 380, 11420, 'eur', 'webhook');
  exception when others then failed := sqlerrm = 'atelier:invalid_input'; end;
  assert failed, 'a balance transaction id is txn_…';
  failed := false;
  begin perform atelier.record_payment_fee('pi_fee_1', 'txn_fee_4', 11800, -1, 11801, 'eur', 'webhook');
  exception when others then failed := sqlerrm = 'atelier:invalid_input'; end;
  assert failed, 'no negative fee';

  -- Append-only for the service role.
  failed := false;
  begin update atelier.payment_fees set fee_cents = 0 where order_id = v_order; exception when insufficient_privilege then failed := true; end;
  assert failed, 'a stored fee cannot be changed';
  failed := false;
  begin delete from atelier.payment_fees where order_id = v_order; exception when insufficient_privilege then failed := true; end;
  assert failed, 'a stored fee cannot be deleted';
end $$;

-- A payment that is not verified (an order that was never paid) gets no fee.
reset role;
update atelier.orders set stripe_payment_intent = 'pi_fee_unpaid'
 where email = 'abandoned@example.invalid';
set role service_role;
do $$
declare r jsonb;
begin
  r := atelier.record_payment_fee('pi_fee_unpaid', 'txn_fee_5', 5900, 100, 5800, 'eur', 'webhook');
  assert r->>'outcome' = 'not_verified', r::text;
  assert not exists (select 1 from atelier.payment_fees where balance_transaction_id = 'txn_fee_5');
  assert not exists (select 1 from atelier.orders_awaiting_fee(25) x where x.payment_intent = 'pi_fee_unpaid'), 'an unpaid order is never awaited';
  raise notice 'F1 ok — M-01: Stripe''s own fee for verified payments only, idempotent, append-only, retry list';
end $$;

-- ── P1. grants ─────────────────────────────────────────────────────────────
reset role;
do $$
declare ro text; fn text;
begin
  foreach ro in array array['anon','authenticated'] loop
    assert not has_table_privilege(ro, 'atelier.payment_fees', 'SELECT') and not has_table_privilege(ro, 'atelier.payment_fees', 'INSERT'),
      format('%s reaches atelier.payment_fees', ro);
    foreach fn in array array['atelier.expire_stale_holds_by_edition()',
                              'atelier.add_edition_cost(uuid,text,text,integer,integer,text,text,text,text)',
                              'atelier.void_edition_cost(uuid,text,text)',
                              'atelier.correct_edition_cost(uuid,text,text,text,text,integer,integer,text,text,text)',
                              'atelier.record_payment_fee(text,text,integer,integer,integer,text,text)',
                              'atelier.orders_awaiting_fee(integer)'] loop
      assert not has_function_privilege(ro, fn, 'EXECUTE') and has_function_privilege('service_role', fn, 'EXECUTE'),
        format('%s can execute %s', ro, fn);
    end loop;
    assert not has_function_privilege(ro, 'atelier.guard_edition_cost()', 'EXECUTE'), format('%s can execute the cost guard', ro);
  end loop;
  raise notice 'P1 ok — nothing new for anon/authenticated';
end $$;

set client_min_messages = notice;
do $$ begin raise notice 'atelier economics: all assertions passed'; end $$;
