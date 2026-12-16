-- ════════════════════════════════════════════════════════════════════════════
-- Atelier core — real-Postgres assertions. Run by scripts/atelier-db-test.sh
-- against a throwaway database with the migration applied. Every block raises
-- on failure; ON_ERROR_STOP makes the first failure fatal.
--
-- VAT values below (1900 bp) are TEST FIXTURES, not a tax decision.
-- ════════════════════════════════════════════════════════════════════════════
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- Fixtures (as the migration owner).
-- The 'test-no-vat' row is one the admin guard (20261216130000) would refuse
-- to publish. It is inserted with triggers off ON PURPOSE: it proves that
-- create_order_with_hold refuses on its own, should such a row ever exist.
set session_replication_role = replica;
insert into atelier.editions (id, slug, format_code, title_de, title_en, doors_at, starts_at, ends_at,
                              capacity, price_cents, vat_rate_bp, max_per_order, status, published_at)
values
  ('11111111-1111-4111-8111-111111111111', 'test-session', 'session', 'Test', 'Test',
   now() + interval '10 days', now() + interval '10 days 30 minutes', now() + interval '10 days 3 hours 30 minutes',
   20, 5900, 1900, 6, 'published', now()),
  ('22222222-2222-4222-8222-222222222222', 'test-draft', 'session', 'Draft', 'Draft',
   now() + interval '11 days', now() + interval '11 days 30 minutes', now() + interval '11 days 3 hours',
   20, 5900, 1900, 6, 'draft', null),
  ('33333333-3333-4333-8333-333333333333', 'test-no-vat', 'after_dark', 'NoVat', 'NoVat',
   now() + interval '12 days', now() + interval '12 days 30 minutes', now() + interval '12 days 4 hours',
   20, 6900, null, 6, 'published', now()),
  ('44444444-4444-4444-8444-444444444444', 'test-other', 'after_dark', 'Other', 'Other',
   now() + interval '13 days', now() + interval '13 days 30 minutes', now() + interval '13 days 4 hours',
   2, 6900, 1900, 6, 'published', now());
set session_replication_role = origin;

-- ── A1. anon and authenticated: no table, no sequence, no function ─────────
do $$
declare r record; roles text[] := array['anon','authenticated']; ro text;
begin
  foreach ro in array roles loop
    for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = 'atelier' and c.relkind = 'r' loop
      begin
        execute format('set local role %I', ro);
        execute format('select 1 from atelier.%I limit 1', r.relname);
        raise exception 'LEAK: % can read atelier.%', ro, r.relname;
      exception when insufficient_privilege then null;
      end;
      begin
        execute format('set local role %I', ro);
        execute format('delete from atelier.%I', r.relname);
        raise exception 'LEAK: % can delete atelier.%', ro, r.relname;
      exception when insufficient_privilege then null;
      end;
    end loop;
    -- Every function, with any arguments: the schema itself is closed.
    begin
      execute format('set local role %I', ro);
      perform atelier.create_order_with_hold('11111111-1111-4111-8111-111111111111', 1, 'A', 'B', 'a@b.de', 'de', false, 'v1', false);
      raise exception 'LEAK: % can create an order', ro;
    exception when insufficient_privilege then null;
    end;
    begin
      execute format('set local role %I', ro);
      perform atelier.confirm_order_paid('cs_test_x', 0, 'eur', 'pi_x', false);
      raise exception 'LEAK: % can confirm a payment', ro;
    exception when insufficient_privilege then null;
    end;
    begin
      execute format('set local role %I', ro);
      perform atelier.check_in('X', '11111111-1111-4111-8111-111111111111', 'x');
      raise exception 'LEAK: % can check in', ro;
    exception when insufficient_privilege then null;
    end;
    begin
      execute format('set local role %I', ro);
      perform * from atelier.public_editions(5);
      raise exception 'LEAK: % can call public_editions', ro;
    exception when insufficient_privilege then null;
    end;
    begin
      execute format('set local role %I', ro);
      perform atelier.expire_stale_holds();
      raise exception 'LEAK: % can expire holds', ro;
    exception when insufficient_privilege then null;
    end;
  end loop;
  raise notice 'A1 ok';
end $$;

-- ── A2. even with schema USAGE granted by mistake, objects stay closed ─────
begin;
grant usage on schema atelier to anon;
do $$
declare r record;
begin
  for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'atelier' and c.relkind = 'r' loop
    begin
      execute 'set local role anon';
      execute format('select 1 from atelier.%I limit 1', r.relname);
      raise exception 'LEAK (layer 2): anon can read atelier.%', r.relname;
    exception when insufficient_privilege then null;
    end;
  end loop;
  begin
    execute 'set local role anon';
    perform atelier.confirm_order_paid('cs_test_x', 0, 'eur', 'pi_x', false);
    raise exception 'LEAK (layer 2): anon can execute confirm_order_paid';
  exception when insufficient_privilege then null;
  end;
  raise notice 'A2 ok';
end $$;
rollback;

-- ── A3. the service role works ─────────────────────────────────────────────
set role service_role;
do $$
begin
  assert (select count(*) from atelier.public_editions(50)) = 3, 'public_editions must list the 3 published editions only';
  assert not exists (select 1 from atelier.public_editions(50) where slug = 'test-draft'), 'draft leaked';
  assert (select vat_configured from atelier.public_editions(50) where slug = 'test-no-vat') = false;
  raise notice 'A3 ok';
end $$;

-- ── B. orders: the server decides price, currency, VAT and hold ────────────
do $$
declare o atelier.orders; minutes numeric;
begin
  o := atelier.create_order_with_hold('11111111-1111-4111-8111-111111111111', 2, ' Ada ', 'Lovelace', ' Ada@Example.DE ', 'de', true, 'terms-test', false);
  assert o.unit_price_cents = 5900 and o.total_cents = 11800, 'price must come from the edition';
  assert o.currency = 'EUR' and o.vat_rate_bp = 1900;
  assert o.email = 'ada@example.de' and o.first_name = 'Ada';
  assert o.order_number ~ '^ATL-', 'namespaced order number';
  minutes := extract(epoch from (o.hold_expires_at - now())) / 60;
  assert minutes between 34 and 36, 'hold is the server constant (35 min)';
  assert o.status = 'pending';
  raise notice 'B1 ok';
end $$;

do $$
declare msg text;
begin
  begin perform atelier.create_order_with_hold('11111111-1111-4111-8111-111111111111', 7, 'A','B','a@b.de','de',false,'v',false);
        raise exception 'quantity limit not enforced';
  exception when others then get stacked diagnostics msg = message_text; assert msg = 'atelier:quantity_limit', msg; end;
  begin perform atelier.create_order_with_hold('11111111-1111-4111-8111-111111111111', 0, 'A','B','a@b.de','de',false,'v',false);
        raise exception 'zero quantity accepted';
  exception when others then get stacked diagnostics msg = message_text; assert msg = 'atelier:invalid_quantity', msg; end;
  begin perform atelier.create_order_with_hold('22222222-2222-4222-8222-222222222222', 1, 'A','B','a@b.de','de',false,'v',false);
        raise exception 'draft sold';
  exception when others then get stacked diagnostics msg = message_text; assert msg = 'atelier:not_on_sale', msg; end;
  begin perform atelier.create_order_with_hold('33333333-3333-4333-8333-333333333333', 1, 'A','B','a@b.de','de',false,'v',false);
        raise exception 'sold without VAT';
  exception when others then get stacked diagnostics msg = message_text; assert msg = 'atelier:vat_not_configured', msg; end;
  begin perform atelier.create_order_with_hold('11111111-1111-4111-8111-111111111111', 1, 'A','B','not-an-email','de',false,'v',false);
        raise exception 'invalid email accepted';
  exception when check_violation then null; end;
  raise notice 'B2 ok';
end $$;

-- The signature itself offers no authoritative parameter.
do $$
begin
  assert not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace,
                       unnest(p.proargnames) a
                      where n.nspname = 'atelier' and p.proname = 'create_order_with_hold'
                        and a ~ '(price|currency|vat|hold|amount|total|code)'), 'authoritative parameter exposed';
  raise notice 'B3 ok';
end $$;

-- ── C. sessions bind once; payment is verified field by field ─────────────
do $$
declare o atelier.orders; r jsonb; msg text; n integer;
begin
  select * into o from atelier.orders where email = 'ada@example.de';
  perform atelier.attach_checkout_session(o.id, 'cs_test_ada1');
  perform atelier.attach_checkout_session(o.id, 'cs_test_ada1'); -- idempotent
  begin perform atelier.attach_checkout_session(o.id, 'cs_test_other');
        raise exception 'second session attached';
  exception when others then get stacked diagnostics msg = message_text; assert msg = 'atelier:session_already_attached', msg; end;

  -- Unknown session: nothing happens.
  r := atelier.confirm_order_paid('cs_test_nobody', 11800, 'eur', 'pi_1', false);
  assert r->>'outcome' = 'unknown_order';

  -- Correct payment issues exactly quantity tickets.
  r := atelier.confirm_order_paid('cs_test_ada1', 11800, 'eur', 'pi_ada1', false);
  assert r->>'outcome' = 'issued', r::text;
  select count(*) into n from atelier.tickets where order_id = o.id;
  assert n = 2, 'two tickets';
  assert (select bool_and(code ~ '^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){3}$') from atelier.tickets), 'code format';

  -- Replay: no second issuance, no second email.
  r := atelier.confirm_order_paid('cs_test_ada1', 11800, 'eur', 'pi_ada1', false);
  assert r->>'outcome' = 'already_issued';
  select count(*) into n from atelier.tickets where order_id = o.id;
  assert n = 2, 'replay issued tickets';
  assert (select count(*) from atelier.email_outbox where order_id = o.id and kind = 'order_confirmation') = 1;
  raise notice 'C1 ok';
end $$;

do $$
declare o atelier.orders; r jsonb;
begin
  -- Amount manipulation: a session that charged less never issues a ticket.
  o := atelier.create_order_with_hold('11111111-1111-4111-8111-111111111111', 1, 'Low','Pay','low@example.de','de',false,'v',false);
  perform atelier.attach_checkout_session(o.id, 'cs_test_low');
  r := atelier.confirm_order_paid('cs_test_low', 100, 'eur', 'pi_low', false);
  assert r->>'outcome' = 'requires_review' and r->>'reason' = 'amount_mismatch', r::text;
  assert not exists (select 1 from atelier.tickets where order_id = o.id), 'ticket for underpayment';
  -- Even the right amount afterwards does not silently issue: a human decides.
  r := atelier.confirm_order_paid('cs_test_low', 5900, 'eur', 'pi_low', false);
  assert r->>'outcome' = 'requires_review';
  assert not exists (select 1 from atelier.tickets where order_id = o.id);

  o := atelier.create_order_with_hold('11111111-1111-4111-8111-111111111111', 1, 'Usd','Pay','usd@example.de','de',false,'v',false);
  perform atelier.attach_checkout_session(o.id, 'cs_test_usd');
  r := atelier.confirm_order_paid('cs_test_usd', 5900, 'usd', 'pi_usd', false);
  assert r->>'reason' = 'currency_mismatch', r::text;
  assert not exists (select 1 from atelier.tickets where order_id = o.id);

  o := atelier.create_order_with_hold('11111111-1111-4111-8111-111111111111', 1, 'Live','Pay','live@example.de','de',false,'v',false);
  perform atelier.attach_checkout_session(o.id, 'cs_test_live');
  r := atelier.confirm_order_paid('cs_test_live', 5900, 'eur', 'pi_live', true);
  assert r->>'reason' = 'mode_mismatch', r::text;
  assert not exists (select 1 from atelier.tickets where order_id = o.id);
  raise notice 'C2 ok';
end $$;

-- A live session cannot be bound to a test-mode order (and vice versa).
do $$
declare o atelier.orders; msg text;
begin
  o := atelier.create_order_with_hold('44444444-4444-4444-8444-444444444444', 1, 'M','M','m@example.de','de',false,'v',false);
  begin perform atelier.attach_checkout_session(o.id, 'cs_live_abc');
        raise exception 'live session on test order';
  exception when others then get stacked diagnostics msg = message_text; assert msg = 'atelier:mode_mismatch', msg; end;
  perform atelier.cancel_pending_order('cs_test_none', 'x');
  update atelier.orders set status = 'cancelled' where id = o.id;
  raise notice 'C3 ok';
end $$;

-- ── D. capacity: never oversold, late payments respect lost seats ──────────
do $$
declare o atelier.orders; taken integer; msg text; r jsonb; late atelier.orders;
begin
  -- Edition 4 has capacity 2. Hold 1, let it lapse, sell 2 to others, then the late payer pays.
  late := atelier.create_order_with_hold('44444444-4444-4444-8444-444444444444', 1, 'Late','Payer','late@example.de','de',false,'v',false);
  perform atelier.attach_checkout_session(late.id, 'cs_test_late');
  reset role;
  update atelier.orders set hold_expires_at = now() - interval '1 minute' where id = late.id;
  set role service_role;
  o := atelier.create_order_with_hold('44444444-4444-4444-8444-444444444444', 2, 'Full','House','full@example.de','de',false,'v',false);
  begin perform atelier.create_order_with_hold('44444444-4444-4444-8444-444444444444', 1, 'One','More','more@example.de','de',false,'v',false);
        raise exception 'oversold';
  exception when others then get stacked diagnostics msg = message_text; assert msg = 'atelier:capacity:0', msg; end;
  r := atelier.confirm_order_paid('cs_test_late', 6900, 'eur', 'pi_late', false);
  assert r->>'outcome' = 'requires_review' and r->>'reason' = 'capacity_lost_after_hold', r::text;
  assert not exists (select 1 from atelier.tickets where order_id = late.id);
  taken := atelier.seats_taken('44444444-4444-4444-8444-444444444444');
  -- The 2 held seats plus the late payer's review row: the review row counts, so
  -- a human sees "3 of 2" and must refund — the count never hides money.
  assert taken = 3, format('seats_taken %s', taken);
  raise notice 'D1 ok';
end $$;

do $$
declare o atelier.orders; r jsonb;
begin
  -- A lapsed hold whose seats are still free is honoured.
  o := atelier.create_order_with_hold('11111111-1111-4111-8111-111111111111', 1, 'Slow','Payer','slow@example.de','de',false,'v',false);
  perform atelier.attach_checkout_session(o.id, 'cs_test_slow');
  reset role;
  update atelier.orders set hold_expires_at = now() - interval '20 minutes' where id = o.id;
  set role service_role;
  assert atelier.expire_stale_holds() >= 1;
  assert (select status from atelier.orders where id = o.id) = 'expired';
  r := atelier.confirm_order_paid('cs_test_slow', 5900, 'eur', 'pi_slow', false);
  assert r->>'outcome' = 'issued', r::text;
  assert atelier.cancel_pending_order('cs_test_slow', 'expired') = 'not_pending', 'paid order released';
  raise notice 'D2 ok';
end $$;

-- ── E. check-in: atomic, audited, no second admission ─────────────────────
do $$
declare t atelier.tickets; r jsonb; raw text;
begin
  select tk.* into t from atelier.tickets tk join atelier.orders o on o.id = tk.order_id
   where o.email = 'ada@example.de' order by tk.seq limit 1;
  r := atelier.check_in(t.code, '11111111-1111-4111-8111-111111111111', 'door@bolagio');
  assert r->>'result' = 'admitted', r::text;
  assert r->>'name' = 'Ada L.', 'minimal personal data at the door';
  r := atelier.check_in(t.code, '11111111-1111-4111-8111-111111111111', 'door2@bolagio');
  assert r->>'result' = 'duplicate', r::text;
  r := atelier.check_in(t.code, '44444444-4444-4444-8444-444444444444', 'door@bolagio');
  assert r->>'result' = 'wrong_edition', r::text;
  r := atelier.check_in('ZZZZZ-ZZZZZ-ZZZZZ-ZZZZZ', '11111111-1111-4111-8111-111111111111', 'door@bolagio');
  assert r->>'result' = 'unknown', r::text;
  -- Typed in lower case, without dashes: same ticket set, second seat.
  select tk.code into raw from atelier.tickets tk join atelier.orders o on o.id = tk.order_id
   where o.email = 'ada@example.de' and tk.seq = 2;
  r := atelier.check_in(lower(replace(raw, '-', '')), '11111111-1111-4111-8111-111111111111', 'door@bolagio');
  assert r->>'result' = 'admitted', r::text;
  assert (select count(*) from atelier.checkins) = 5, 'every attempt audited';
  raise notice 'E1 ok';
end $$;

-- ── F. refunds: a request blocks entry; only Stripe's success voids tickets ─
do $$
declare o atelier.orders; rf atelier.refunds; r jsonb; t atelier.tickets; msg text;
begin
  select * into o from atelier.orders where email = 'slow@example.de';
  rf := atelier.request_refund(o.id, 'owner@bolagio', 'guest request');
  assert rf.amount_cents = 5900 and rf.status = 'requested';
  assert (select status from atelier.orders where id = o.id) = 'refund_pending';
  begin perform atelier.request_refund(o.id, 'owner@bolagio', 'again');
        raise exception 'double refund request';
  exception when others then get stacked diagnostics msg = message_text; assert msg = 'atelier:not_refundable', msg; end;
  select * into t from atelier.tickets where order_id = o.id;
  r := atelier.check_in(t.code, '11111111-1111-4111-8111-111111111111', 'door@bolagio');
  assert r->>'result' = 'not_paid', 'refund-pending ticket admitted';
  assert t.status = 'valid', 'request alone must not void';

  perform atelier.attach_refund(rf.id, 're_slow1', 'pending');
  r := atelier.record_refund('pi_slow', 're_slow1', 5900, 'eur', 'failed');
  assert (select status from atelier.orders where id = o.id) = 'paid', 'failed refund restores paid';
  assert (select status from atelier.tickets where order_id = o.id) = 'valid';

  rf := atelier.request_refund(o.id, 'owner@bolagio', 'retry');
  perform atelier.attach_refund(rf.id, 're_slow2', 'pending');
  r := atelier.record_refund('pi_slow', 're_slow2', 5900, 'eur', 'succeeded');
  assert r->>'order_status' = 'refunded', r::text;
  assert (select status from atelier.tickets where order_id = o.id) = 'void';
  assert exists (select 1 from atelier.email_outbox where kind = 'refund_confirmation' and order_id = o.id);
  -- Replay of the same webhook changes nothing.
  r := atelier.record_refund('pi_slow', 're_slow2', 5900, 'eur', 'succeeded');
  assert (select refunded_cents from atelier.orders where id = o.id) = 5900;
  raise notice 'F1 ok';
end $$;

do $$
declare o atelier.orders; r jsonb;
begin
  -- A dashboard partial refund is adopted and flagged; tickets stay valid.
  select * into o from atelier.orders where email = 'ada@example.de';
  r := atelier.record_refund('pi_ada1', 're_partial', 2000, 'eur', 'succeeded');
  assert r->>'order_status' = 'partially_refunded', r::text;
  assert (select review_reason from atelier.orders where id = o.id) = 'partial_refund';
  assert (select count(*) from atelier.tickets where order_id = o.id and status = 'void') = 0;
  r := atelier.record_refund('pi_unknown', 're_x', 100, 'eur', 'succeeded');
  assert r->>'outcome' = 'unknown_order';
  raise notice 'F2 ok';
end $$;

-- ── G. the audit trail is append-only, even for the service role ──────────
do $$
begin
  begin update atelier.audit_log set actor = 'x'; raise exception 'audit_log is mutable';
  exception when insufficient_privilege then null; end;
  begin delete from atelier.checkins; raise exception 'checkins deletable';
  exception when insufficient_privilege then null; end;
  raise notice 'G1 ok';
end $$;

reset role;
\echo 'atelier core: all assertions passed'
