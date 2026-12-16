-- ════════════════════════════════════════════════════════════════════════════
-- Atelier operator rules (20261216130000) — real-Postgres assertions.
-- Runs after core.sql and race.sh in scripts/atelier-db-test.sh, on its own
-- editions. VAT 1900 bp is a TEST FIXTURE, not a tax decision.
-- ════════════════════════════════════════════════════════════════════════════
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into atelier.editions (id, slug, format_code, title_de, title_en, doors_at, starts_at, ends_at,
                              capacity, price_cents, vat_rate_bp, max_per_order, status)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'admin-test', 'session', 'Admin', 'Admin',
        now() + interval '20 days', now() + interval '20 days 30 minutes', now() + interval '20 days 3 hours',
        10, 5900, null, 6, 'draft');

-- ── H1. publishing needs a VAT rate, a price > 0 and a future start ────────
do $$ begin
  begin
    update atelier.editions set status = 'published' where slug = 'admin-test';
    raise exception 'FAIL: published without VAT';
  exception when others then if sqlerrm not like 'atelier:vat_not_configured%' then raise; end if; end;
  update atelier.editions set vat_rate_bp = 1900, price_cents = 0 where slug = 'admin-test';
  begin
    update atelier.editions set status = 'published' where slug = 'admin-test';
    raise exception 'FAIL: published a free edition';
  exception when others then if sqlerrm not like 'atelier:price_required%' then raise; end if; end;
  begin
    insert into atelier.editions (slug, format_code, title_de, title_en, doors_at, starts_at, ends_at, capacity, price_cents, vat_rate_bp, status)
    values ('admin-past', 'session', 'P', 'P', now() - interval '2 days', now() - interval '1 day', now() - interval '20 hours', 10, 5900, 1900, 'published');
    raise exception 'FAIL: published an edition in the past';
  exception when others then if sqlerrm not like 'atelier:starts_in_past%' then raise; end if; end;
  update atelier.editions set price_cents = 5900, status = 'published' where slug = 'admin-test';
  if (select published_at from atelier.editions where slug = 'admin-test') is null then raise exception 'FAIL: published_at not set'; end if;
  begin
    update atelier.editions set price_cents = 0 where slug = 'admin-test';
    raise exception 'FAIL: a published edition became free';
  exception when others then if sqlerrm not like 'atelier:price_required%' then raise; end if; end;
  raise notice 'H1 ok';
end $$;

-- ── H2. capacity never below seats held or sold; no unpublish with orders ──
do $$ declare o atelier.orders; begin
  o := atelier.create_order_with_hold('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 4, 'A', 'B', 'a@example.com', 'de', false, 'v1', false);
  begin
    update atelier.editions set capacity = 3 where slug = 'admin-test';
    raise exception 'FAIL: capacity below the seats held';
  exception when others then if sqlerrm not like 'atelier:capacity_below_sold:4%' then raise; end if; end;
  update atelier.editions set capacity = 4 where slug = 'admin-test';
  begin
    update atelier.editions set status = 'draft' where slug = 'admin-test';
    raise exception 'FAIL: unpublished an edition with an order';
  exception when others then if sqlerrm not like 'atelier:has_orders%' then raise; end if; end;
  raise notice 'H2 ok';
end $$;

-- ── H3. figures are integer, VAT contained rounds half-up ─────────────────
do $$ declare o atelier.orders; f record; out jsonb; begin
  update atelier.editions set capacity = 10 where slug = 'admin-test';
  select * into o from atelier.orders where edition_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  perform atelier.attach_checkout_session(o.id, 'cs_test_admin1');
  out := atelier.confirm_order_paid('cs_test_admin1', 23600, 'eur', 'pi_admin1', false);
  if out->>'outcome' <> 'issued' then raise exception 'FAIL: %', out; end if;
  select * into f from atelier.edition_figures('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  -- 23600 gross at 19 %: 23600 × 1900 / 11900 = 3768.07 → 3768
  if f.seats_sold <> 4 or f.gross_cents <> 23600 or f.net_cents <> 23600 or f.vat_contained_cents <> 3768 or f.orders_paid <> 1 then
    raise exception 'FAIL: figures %', row_to_json(f);
  end if;
  raise notice 'H3 ok';
end $$;

-- ── H3b. a refund request Stripe never accepted can be withdrawn; a bound one cannot
do $$ declare r atelier.refunds; o atelier.orders; begin
  select * into o from atelier.orders where stripe_session_id = 'cs_test_admin1';
  r := atelier.request_refund(o.id, 'ops@example.com', 'test');
  if (select status from atelier.orders where id = o.id) <> 'refund_pending' then raise exception 'FAIL: not pending'; end if;
  perform atelier.withdraw_refund_request(r.id, 'ops@example.com', 'stripe refused');
  if (select status from atelier.orders where id = o.id) <> 'paid' then raise exception 'FAIL: order not back to paid'; end if;
  if (select status from atelier.refunds where id = r.id) <> 'canceled' then raise exception 'FAIL: refund not withdrawn'; end if;
  r := atelier.request_refund(o.id, 'ops@example.com', 'again');
  perform atelier.attach_refund(r.id, 're_admin1', 'pending');
  begin
    perform atelier.withdraw_refund_request(r.id, 'ops@example.com', 'x');
    raise exception 'FAIL: withdrew a refund Stripe accepted';
  exception when others then if sqlerrm not like 'atelier:refund_bound%' then raise; end if; end;
  -- Stripe says it failed: the order returns to paid, tickets stay valid.
  perform atelier.record_refund('pi_admin1', 're_admin1', 23600, 'eur', 'failed');
  if (select status from atelier.orders where id = o.id) <> 'paid' then raise exception 'FAIL: order not paid after failed refund'; end if;
  if exists (select 1 from atelier.tickets where order_id = o.id and status = 'void') then raise exception 'FAIL: tickets voided'; end if;
  raise notice 'H3b ok';
end $$;

-- ── H4. duplicate: a draft, shifted in time, people unconfirmed ────────────
do $$ declare d atelier.editions; begin
  insert into atelier.edition_people (edition_id, role, name, confirmed) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'dj', 'Test DJ', true);
  d := atelier.duplicate_edition('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'admin-test-copy', now() + interval '27 days 30 minutes', 'ops@example.com');
  if d.status <> 'draft' or d.published_at is not null then raise exception 'FAIL: copy not a draft'; end if;
  if d.ends_at - d.starts_at <> interval '2 hours 30 minutes' then raise exception 'FAIL: duration not kept'; end if;
  if exists (select 1 from atelier.edition_people where edition_id = d.id and confirmed) then raise exception 'FAIL: people copied as confirmed'; end if;
  if not exists (select 1 from atelier.edition_people where edition_id = d.id) then raise exception 'FAIL: people not copied'; end if;
  raise notice 'H4 ok';
end $$;

-- ── H5. cancel: holds released, payers notified, NO refund, final ──────────
do $$ declare o2 atelier.orders; r jsonb; refunds_before integer; begin
  select count(*) into refunds_before from atelier.refunds;
  o2 := atelier.create_order_with_hold('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 2, 'C', 'D', 'c@example.com', 'de', false, 'v1', false);
  r := atelier.cancel_edition('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'ops@example.com', 'test');
  if r->>'outcome' <> 'cancelled' or (r->>'released_holds')::int <> 1 or (r->>'guests_notified')::int <> 1 then raise exception 'FAIL: %', r; end if;
  if (select status from atelier.orders where id = o2.id) <> 'cancelled' then raise exception 'FAIL: hold kept'; end if;
  if (select count(*) from atelier.refunds) <> refunds_before then
    raise exception 'FAIL: cancel created a refund by itself';
  end if;
  if (select status from atelier.orders where stripe_session_id = 'cs_test_admin1') <> 'paid' then raise exception 'FAIL: paid order changed'; end if;
  if not exists (select 1 from atelier.email_outbox where kind = 'event_cancelled') then raise exception 'FAIL: no cancellation email'; end if;
  if (atelier.cancel_edition('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'ops@example.com', 'again'))->>'outcome' <> 'already_cancelled' then raise exception 'FAIL: not idempotent'; end if;
  begin
    update atelier.editions set status = 'published' where slug = 'admin-test';
    raise exception 'FAIL: a cancelled edition came back';
  exception when others then if sqlerrm not like 'atelier:edition_final%' then raise; end if; end;
  begin
    perform atelier.create_order_with_hold('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 1, 'E', 'F', 'e@example.com', 'de', false, 'v1', false);
    raise exception 'FAIL: sold a seat for a cancelled edition';
  exception when others then if sqlerrm not like 'atelier:%' or sqlerrm like 'FAIL%' then raise; end if; end;
  raise notice 'H5 ok';
end $$;

-- ── H6. the new functions are closed to anon and authenticated ─────────────
do $$ declare ro text; begin
  foreach ro in array array['anon','authenticated'] loop
    begin
      execute format('set local role %I', ro);
      perform atelier.cancel_edition('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'x', 'x');
      raise exception 'LEAK: % can cancel an edition', ro;
    exception when insufficient_privilege then null; end;
    begin
      execute format('set local role %I', ro);
      perform * from atelier.edition_figures(null);
      raise exception 'LEAK: % can read figures', ro;
    exception when insufficient_privilege then null; end;
    reset role;
  end loop;
  raise notice 'H6 ok';
end $$;

reset role;
\echo 'atelier admin: all assertions passed'
