-- Post-migration verification for the Atelier project. Read-only.
-- Every check raises on failure; a clean run prints "atelier verify: ok".
do $$
declare r record; bad integer;
begin
  -- 1. No schema USAGE for PUBLIC/anon/authenticated.
  for r in select unnest(array['public','anon','authenticated']) as role loop
    if r.role <> 'public' and not exists (select 1 from pg_roles where rolname = r.role) then continue; end if;
    if r.role = 'public' then
      if exists (select 1 from aclexplode((select nspacl from pg_namespace where nspname='atelier')) a where a.grantee = 0) then
        raise exception 'verify: PUBLIC holds a privilege on schema atelier';
      end if;
    elsif has_schema_privilege(r.role, 'atelier', 'USAGE') then
      raise exception 'verify: % has USAGE on schema atelier', r.role;
    end if;
  end loop;

  -- 2. No table privilege for anon/authenticated; RLS on everywhere.
  select count(*) into bad from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'atelier' and c.relkind = 'r' and not c.relrowsecurity;
  if bad > 0 then raise exception 'verify: % atelier tables without RLS', bad; end if;

  for r in select c.oid, c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'atelier' and c.relkind in ('r','v','m','S') loop
    if exists (select 1 from aclexplode((select relacl from pg_class where oid = r.oid)) a where a.grantee = 0) then
      raise exception 'verify: PUBLIC holds a privilege on atelier.%', r.relname;
    end if;
    if exists (select 1 from pg_roles where rolname='anon')
       and (has_table_privilege('anon', r.oid, 'SELECT') or has_table_privilege('anon', r.oid, 'INSERT')
         or has_table_privilege('anon', r.oid, 'UPDATE') or has_table_privilege('anon', r.oid, 'DELETE')) then
      raise exception 'verify: anon holds a privilege on atelier.%', r.relname;
    end if;
    if exists (select 1 from pg_roles where rolname='authenticated')
       and (has_table_privilege('authenticated', r.oid, 'SELECT') or has_table_privilege('authenticated', r.oid, 'INSERT')
         or has_table_privilege('authenticated', r.oid, 'UPDATE') or has_table_privilege('authenticated', r.oid, 'DELETE')) then
      raise exception 'verify: authenticated holds a privilege on atelier.%', r.relname;
    end if;
  end loop;

  -- 3. Functions: no SECURITY DEFINER, pinned search_path, no EXECUTE for PUBLIC/anon/authenticated.
  for r in select p.oid, p.proname, p.prosecdef, p.proconfig, p.proacl from pg_proc p
             join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'atelier' loop
    if r.prosecdef then raise exception 'verify: atelier.% is SECURITY DEFINER', r.proname; end if;
    if r.proconfig is null or not ('search_path=""' = any(r.proconfig)) then
      raise exception 'verify: atelier.% has no pinned empty search_path', r.proname;
    end if;
    if r.proacl is null or exists (select 1 from aclexplode(r.proacl) a where a.grantee = 0) then
      raise exception 'verify: PUBLIC can execute atelier.%', r.proname;
    end if;
    if exists (select 1 from pg_roles where rolname='anon') and has_function_privilege('anon', r.oid, 'EXECUTE') then
      raise exception 'verify: anon can execute atelier.%', r.proname;
    end if;
    if exists (select 1 from pg_roles where rolname='authenticated') and has_function_privilege('authenticated', r.oid, 'EXECUTE') then
      raise exception 'verify: authenticated can execute atelier.%', r.proname;
    end if;
  end loop;

  -- 4. No function takes a caller-chosen price, currency, VAT, hold or code.
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'atelier' and p.proname = 'create_order_with_hold'
                and exists (select 1 from unnest(p.proargnames) a
                             where a ~ '(price|currency|vat|hold|amount|total|code)')) then
    raise exception 'verify: create_order_with_hold accepts an authoritative value from its caller';
  end if;

  -- 5. Formats seeded; VAT not invented.
  if (select count(*) from atelier.formats where code in ('session','after_dark') and active) <> 2 then
    raise exception 'verify: formats session/after_dark missing';
  end if;
  if exists (select 1 from atelier.editions where vat_rate_bp is not null and status = 'draft' and created_by = 'migration') then
    raise exception 'verify: a migration set a VAT rate';
  end if;

  -- 6. 20261217120000 operations (checked when applied).
  if to_regprocedure('atelier.record_private_enquiry(jsonb)') is not null then
    if has_table_privilege('service_role', 'atelier.ops_events', 'UPDATE') or has_table_privilege('service_role', 'atelier.ops_events', 'DELETE')
       or has_table_privilege('service_role', 'atelier.audit_log', 'UPDATE') or has_table_privilege('service_role', 'atelier.audit_log', 'DELETE') then
      raise exception 'verify: the ops event ledger or the audit log is not append-only for service_role';
    end if;
    if pg_get_functiondef('atelier.confirm_order_paid(text,integer,text,text,boolean)'::regprocedure) not like '%edition_not_published%' then
      raise exception 'verify: confirm_order_paid does not refuse an unpublished edition (A-01)';
    end if;
    if pg_get_functiondef('atelier.record_refund(text,text,integer,text,text)'::regprocedure) not like '%regression_refused%' then
      raise exception 'verify: record_refund is not monotonic (A-11)';
    end if;
    if pg_get_constraintdef((select oid from pg_constraint where conname = 'email_outbox_status_check' and conrelid = 'atelier.email_outbox'::regclass)) not like '%dead%' then
      raise exception 'verify: email_outbox has no dead status';
    end if;
    if not exists (select 1 from pg_indexes where schemaname = 'atelier' and indexname = 'private_enquiries_dedupe_key_idx') then
      raise exception 'verify: private enquiries are not unique per dedupe key (A-16)';
    end if;
    if exists (select 1 from atelier.orders o where o.status in ('paid','partially_refunded','refund_pending','refunded')
                and exists (select 1 from atelier.tickets t where t.order_id = o.id)
                and exists (select 1 from atelier.editions e where e.id = o.edition_id and e.status = 'draft')) then
      raise exception 'verify: tickets exist for an order on a draft edition';
    end if;
    -- §4.8: costs are voided or corrected, never edited or deleted.
    if has_table_privilege('service_role', 'atelier.edition_costs', 'DELETE') or has_table_privilege('service_role', 'atelier.edition_costs', 'TRUNCATE') then
      raise exception 'verify: service_role can delete edition costs';
    end if;
    if not exists (select 1 from pg_trigger where tgname = 'edition_costs_guard' and tgrelid = 'atelier.edition_costs'::regclass and not tgisinternal) then
      raise exception 'verify: edition costs have no guard trigger (entries could be edited)';
    end if;
    -- M-01: stored fees are append-only and only ever verified.
    if has_table_privilege('service_role', 'atelier.payment_fees', 'UPDATE') or has_table_privilege('service_role', 'atelier.payment_fees', 'DELETE')
       or has_table_privilege('service_role', 'atelier.payment_fees', 'TRUNCATE') then
      raise exception 'verify: payment fees are not append-only for service_role';
    end if;
    if exists (select 1 from atelier.payment_fees where basis <> 'verified' or net_cents <> amount_cents - fee_cents) then
      raise exception 'verify: a stored fee is not a verified Stripe figure';
    end if;
    -- D-7: the batch covers the general list; expiry reports its evenings.
    if pg_get_functiondef('atelier.notify_waitlist_batch(uuid,integer)'::regprocedure) not like '%waitlist_next_evening%' then
      raise exception 'verify: notify_waitlist_batch does not notify the general waitlist (D-7)';
    end if;
    if to_regprocedure('atelier.expire_stale_holds_by_edition()') is null then
      raise exception 'verify: expire_stale_holds_by_edition is missing (expired holds would notify nobody)';
    end if;
    if exists (select 1 from atelier.waitlist where notified_edition_id is not null and (edition_id is not null or notified_at is null)) then
      raise exception 'verify: a waitlist entry records a general notice it cannot have';
    end if;
  end if;

  raise notice 'atelier verify: ok';
end $$;
