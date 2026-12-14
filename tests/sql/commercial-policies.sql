-- ════════════════════════════════════════════════════════════════════════════
-- REAL Postgres tests for 20261214120000_commercial_policies.sql.
--
-- Runs after tests/sql/concurrency.sql on the same throwaway database (the
-- helper `t_assert` is defined there). Every assertion raises on failure.
--
-- What is proven here:
--   • the lifecycle draft → approved → active ⇄ suspended → retired, and
--     nothing else (no draft → active, no retired → anything)
--   • an approved document and its window are frozen; a draft's are not
--   • approval, activation and suspension must name who and (suspension) why
--   • activation retires the version in force in the SAME transaction; two
--     active versions in one family are impossible even by direct UPDATE
--   • only a draft can be deleted; history cannot
--   • the document must be a schemaVersion 1 object
--   • the browser roles cannot read the table or call the function
-- ════════════════════════════════════════════════════════════════════════════

\set ON_ERROR_STOP on
set client_min_messages = notice;

do $$
declare
  doc jsonb := '{"schemaVersion":1,"currency":"EUR","tiers":{"public":null,"member":null},"minAccommodationCentsPerNight":null}';
  v1 bolagio_commercial_policies; v2 bolagio_commercial_policies; r bolagio_commercial_policies;
begin
  -- History cannot be deleted by design; a rerun against the same database
  -- resets it with the guard switched off for the fixture only.
  alter table bolagio_commercial_policies disable trigger bolagio_commercial_policy_guard;
  delete from bolagio_commercial_policies;
  alter table bolagio_commercial_policies enable trigger bolagio_commercial_policy_guard;

  insert into bolagio_commercial_policies (version, document, created_by) values (1, doc, 'owner@example.com') returning * into v1;
  perform t_assert(v1.status = 'draft' and v1.policy_key = 'direct', 'a new version is a draft of the direct family');

  -- A draft is editable.
  update bolagio_commercial_policies set document = jsonb_set(doc, '{currency}', '"EUR"'), effective_from = now() where id = v1.id;
  raise notice 'ok — a draft''s document and window can be edited';

  -- draft → active is refused (approval is not optional).
  begin
    perform bolagio_activate_commercial_policy(v1.id, 'owner@example.com');
    raise exception 'FAILED: a draft was activated';
  exception when check_violation then null;
  end;
  raise notice 'ok — a draft cannot be activated';

  -- Approval must name who.
  begin
    update bolagio_commercial_policies set status = 'approved' where id = v1.id;
    raise exception 'FAILED: an approval without an approver was accepted';
  exception when check_violation then null;
  end;
  update bolagio_commercial_policies set status = 'approved', approved_by = 'owner@example.com', approved_at = now() where id = v1.id;
  raise notice 'ok — approval needs an approver';

  -- Approved = frozen.
  begin
    update bolagio_commercial_policies set document = jsonb_set(doc, '{currency}', '"CHF"') where id = v1.id;
    raise exception 'FAILED: an approved document was edited';
  exception when check_violation then null;
  end;
  begin
    update bolagio_commercial_policies set effective_to = now() + interval '1 day' where id = v1.id;
    raise exception 'FAILED: an approved window was edited';
  exception when check_violation then null;
  end;
  raise notice 'ok — an approved document and its window are frozen';

  r := bolagio_activate_commercial_policy(v1.id, 'owner@example.com');
  perform t_assert(r.status = 'active' and r.activated_by = 'owner@example.com' and r.activated_at is not null, 'v1 activated, with actor and time');

  -- Suspension must say who and why.
  begin
    update bolagio_commercial_policies set status = 'suspended', suspended_by = 'ops@example.com', suspended_at = now() where id = v1.id;
    raise exception 'FAILED: a suspension without a reason was accepted';
  exception when check_violation then null;
  end;
  update bolagio_commercial_policies set status = 'suspended', suspended_by = 'ops@example.com', suspended_at = now(), suspension_reason = 'test' where id = v1.id;
  perform t_assert((select count(*) from bolagio_commercial_policies where status = 'active') = 0, 'after suspension nothing is in force');
  r := bolagio_activate_commercial_policy(v1.id, 'owner@example.com');
  perform t_assert(r.status = 'active' and r.suspension_reason is null, 'a suspended version can be re-activated; the suspension is cleared');

  -- v2 replaces v1 atomically.
  insert into bolagio_commercial_policies (version, document, created_by) values (2, doc, 'owner@example.com') returning * into v2;
  update bolagio_commercial_policies set status = 'approved', approved_by = 'owner@example.com', approved_at = now() where id = v2.id;
  -- A direct second activation is refused by the index.
  begin
    update bolagio_commercial_policies set status = 'active', activated_by = 'x', activated_at = now() where id = v2.id;
    raise exception 'FAILED: two active versions coexisted';
  exception when unique_violation then null;
  end;
  raise notice 'ok — two active versions in one family are impossible';
  r := bolagio_activate_commercial_policy(v2.id, 'owner@example.com');
  perform t_assert(r.status = 'active', 'v2 is in force');
  perform t_assert((select status from bolagio_commercial_policies where id = v1.id) = 'retired', 'v1 was retired in the same transaction');
  perform t_assert((select retired_by from bolagio_commercial_policies where id = v1.id) = 'owner@example.com', 'the retirement names the actor');

  -- Retired is final.
  begin
    update bolagio_commercial_policies set status = 'active' where id = v1.id;
    raise exception 'FAILED: a retired version came back';
  exception when check_violation then null;
  end;
  begin
    perform bolagio_activate_commercial_policy(v1.id, 'owner@example.com');
    raise exception 'FAILED: a retired version was activated';
  exception when check_violation then null;
  end;
  raise notice 'ok — retired is final';

  -- History cannot be deleted; a draft can.
  begin
    delete from bolagio_commercial_policies where id = v1.id;
    raise exception 'FAILED: a retired version was deleted';
  exception when check_violation then null;
  end;
  insert into bolagio_commercial_policies (version, document, created_by) values (3, doc, 'owner@example.com') returning * into r;
  delete from bolagio_commercial_policies where id = r.id;
  raise notice 'ok — only a draft can be deleted';

  -- Identity is immutable.
  begin
    update bolagio_commercial_policies set version = 9 where id = v2.id;
    raise exception 'FAILED: a version number was changed';
  exception when check_violation then null;
  end;
  raise notice 'ok — the version number is immutable';

  -- The document shape.
  begin
    insert into bolagio_commercial_policies (version, document, created_by) values (4, '[]', 'owner@example.com');
    raise exception 'FAILED: a non-object document was accepted';
  exception when check_violation then null;
  end;
  begin
    insert into bolagio_commercial_policies (version, document, created_by) values (4, '{"schemaVersion":2}', 'owner@example.com');
    raise exception 'FAILED: an unknown schemaVersion was accepted';
  exception when check_violation then null;
  end;
  begin
    insert into bolagio_commercial_policies (version, document, created_by) values (2, doc, 'owner@example.com');
    raise exception 'FAILED: a duplicate version was accepted';
  exception when unique_violation then null;
  end;
  raise notice 'ok — the document must be a schemaVersion 1 object; versions are unique';

  -- Another family has its own active version.
  insert into bolagio_commercial_policies (policy_key, version, document, created_by) values ('t_other', 1, doc, 'owner@example.com') returning * into r;
  update bolagio_commercial_policies set status = 'approved', approved_by = 'o', approved_at = now() where id = r.id;
  perform bolagio_activate_commercial_policy(r.id, 'owner@example.com');
  perform t_assert((select count(*) from bolagio_commercial_policies where status = 'active') = 2, 'two families, one active version each');
  perform t_assert((select status from bolagio_commercial_policies where id = v2.id) = 'active', 'activating another family leaves this one alone');

  -- Browser roles.
  perform t_assert(not has_table_privilege('anon', 'bolagio_commercial_policies', 'select'), 'anon cannot read policies');
  perform t_assert(not has_table_privilege('authenticated', 'bolagio_commercial_policies', 'select'), 'authenticated cannot read policies');
  perform t_assert(not has_function_privilege('anon', 'bolagio_activate_commercial_policy(uuid,text)', 'execute'), 'anon cannot activate');

  -- Leave nothing in force for a later file.
  update bolagio_commercial_policies set status = 'retired', retired_by = 'test', retired_at = now() where status in ('active','approved','suspended');
end $$;

\echo '════════ commercial policy tests passed ════════'
