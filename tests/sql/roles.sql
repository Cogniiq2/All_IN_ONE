-- Who may touch what, over EVERY bolagio_ object rather than a chosen few:
--   R1  anon and authenticated (a signed-in Supabase user who is no operator) are
--       refused at execution time on every table and view
--   R2  they can execute no function
--   R3  RLS is on everywhere and no policy opens anything
--   R4  a definer function never trusts the caller's search_path
-- What service_role may do is Supabase's default privilege, which a bare cluster
-- does not have; scripts/test-stack.sh grants it, and a new project is checked for
-- it (docs/release/dedicated-project.md).
-- There is no "guest role" in the database: a guest is anon behind the Worker,
-- which answers by booking reference with a masked view. An operator's role
-- (viewer, operator, admin) is enforced in the application (lib/admin/permissions.ts).
\set ON_ERROR_STOP on

do $$
declare r record; ro text; n_tables integer := 0; n_functions integer := 0; open_functions text[] := '{}';
begin
  for r in
    select c.oid, c.relname, c.relkind from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p') and c.relname like 'bolagio\_%'
  loop
    n_tables := n_tables + 1;
    foreach ro in array array['anon', 'authenticated'] loop
      if has_table_privilege(ro, r.oid, 'select, insert, update, delete, truncate, references, trigger') then
        raise exception 'R1: % holds a privilege on %', ro, r.relname;
      end if;
      begin
        execute format('set local role %I', ro);
        execute format('select 1 from public.%I limit 1', r.relname);
        raise exception 'R1: % can read %', ro, r.relname;
      exception when insufficient_privilege then null;
      end;
      reset role;
    end loop;
    if r.relkind = 'r' and not (select relrowsecurity from pg_class where oid = r.oid) then
      raise exception 'R3: RLS is off on %', r.relname;
    end if;
  end loop;

  if exists (select 1 from pg_policies where schemaname = 'public' and tablename like 'bolagio\_%') then
    raise exception 'R3: a policy opens a bolagio_ table';
  end if;

  for r in
    select p.oid, p.proname, p.oid::regprocedure::text as sig, p.prosecdef, p.proconfig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname like 'bolagio\_%'
       and p.prorettype <> 'trigger'::regtype -- cannot be called, only fired
  loop
    n_functions := n_functions + 1;
    foreach ro in array array['anon', 'authenticated'] loop
      -- Three transition rules answer a question about two labels and read nothing;
      -- a constraint and two triggers call them. They stay open on purpose.
      if has_function_privilege(ro, r.oid, 'execute')
         and r.proname not in ('bolagio_transition_allowed', 'bolagio_payment_transition_allowed', 'bolagio_status_reserves') then
        open_functions := open_functions || (ro || ' → ' || r.sig);
      end if;
    end loop;
    if r.prosecdef and not exists (select 1 from unnest(coalesce(r.proconfig, '{}')) s where s like 'search_path=%') then
      raise exception 'R4: % runs as its owner on the caller''s search_path', r.sig;
    end if;
  end loop;

  if cardinality(open_functions) > 0 then
    raise exception 'R2: executable from a browser: %', array_to_string(open_functions, ', ');
  end if;
  if n_tables < 30 or n_functions < 50 then
    raise exception 'the enumeration found only % tables and % functions', n_tables, n_functions;
  end if;
  raise notice 'R1–R4 ok — % tables and views, % functions closed to the browser roles', n_tables, n_functions;
end $$;
