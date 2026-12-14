-- ════════════════════════════════════════════════════════════════════════════
-- COMMERCIAL POLICIES — BoLaGio's versioned direct / member advantage.
-- docs/booking-platform/adr-002-commercial-pricing.md
--
-- One table of policy VERSIONS. A version is a JSON document (validated by
-- lib/pricing/commercial-policy.ts) plus a lifecycle:
--
--   draft ──approve──▶ approved ──activate──▶ active ◀──activate── suspended
--     │                   │                    │  └──suspend──────────▲
--     └──────retire───────┴────────retire──────┴─────────retire───────┘
--
--   draft      editable; priced nowhere
--   approved   an owner approved THIS document; it is frozen from here on
--   active     in force (at most ONE per policy_key, inside its effective window)
--   suspended  taken out of force at once, without a deploy; can be re-activated
--   retired    final
--
-- A quote names the version it was priced with in its commercial line, which
-- is persisted with the intent's `quote_components` by the existing `quoted`
-- transition — so the booking state machine is NOT changed by this migration.
--
-- Activation is one function so that "the old version leaves, the new one
-- arrives" is a single transaction: there is never a moment with two active
-- versions, and the partial unique index makes one impossible anyway.
--
-- Additive and idempotent. Rollback: supabase/ops/rollback_20261214.sql.
-- ════════════════════════════════════════════════════════════════════════════

create table if not exists bolagio_commercial_policies (
  id                 uuid primary key default gen_random_uuid(),
  -- The family a version belongs to. One family today ('direct'); the key
  -- exists so a second, independent policy never has to share a version line.
  policy_key         text not null default 'direct' check (policy_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  version            integer not null check (version >= 1),
  status             text not null default 'draft'
                       check (status in ('draft','approved','active','suspended','retired')),
  document           jsonb not null
                       check (jsonb_typeof(document) = 'object' and document->>'schemaVersion' = '1'),
  -- Scheduling: an active version prices only inside [effective_from, effective_to).
  effective_from     timestamptz,
  effective_to       timestamptz,
  -- What the owner should know about this version. Operational text only.
  note               text check (note is null or char_length(note) <= 500),

  created_by         text not null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  approved_by        text,
  approved_at        timestamptz,
  activated_by       text,
  activated_at       timestamptz,
  suspended_by       text,
  suspended_at       timestamptz,
  suspension_reason  text check (suspension_reason is null or char_length(suspension_reason) <= 500),
  retired_by         text,
  retired_at         timestamptz,

  unique (policy_key, version),
  constraint bolagio_commercial_policies_window_check
    check (effective_from is null or effective_to is null or effective_from < effective_to),
  constraint bolagio_commercial_policies_approval_check
    check (status = 'draft' or status = 'retired' or (approved_by is not null and approved_at is not null)),
  constraint bolagio_commercial_policies_active_check
    check (status <> 'active' or (activated_by is not null and activated_at is not null)),
  constraint bolagio_commercial_policies_suspension_check
    check (status <> 'suspended' or (suspended_by is not null and suspended_at is not null and suspension_reason is not null))
);

-- THE invariant: never two versions in force for one family.
create unique index if not exists bolagio_commercial_policies_one_active
  on bolagio_commercial_policies (policy_key) where status = 'active';

comment on table bolagio_commercial_policies is
  'Versioned BoLaGio commercial policies (direct / member advantage over the Beds24 offer). Lifecycle draft → approved → active ⇄ suspended → retired; the document is frozen once approved. See docs/booking-platform/adr-002-commercial-pricing.md.';
comment on column bolagio_commercial_policies.document is
  'The policy document, schemaVersion 1, validated by lib/pricing/commercial-policy.ts (policyDocumentSchema). Amounts in integer cents, rates in basis points.';
comment on column bolagio_commercial_policies.effective_from is
  'An active version prices quotes only from this instant (null = immediately).';
comment on column bolagio_commercial_policies.effective_to is
  'An active version stops pricing at this instant (null = open-ended). Quotes already made keep the version they were priced with.';

-- ── The guard: frozen documents, legal transitions, no deleting history ────

create or replace function bolagio_commercial_policy_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then
      raise exception 'bolagio: commercial policy % v% is % and cannot be deleted; retire it', old.policy_key, old.version, old.status
        using errcode = 'check_violation';
    end if;
    return old;
  end if;

  if new.id <> old.id or new.policy_key <> old.policy_key or new.version <> old.version
     or new.created_by <> old.created_by or new.created_at <> old.created_at then
    raise exception 'bolagio: a commercial policy''s identity is immutable'
      using errcode = 'check_violation';
  end if;

  if old.status <> 'draft' and (
       new.document is distinct from old.document
       or new.effective_from is distinct from old.effective_from
       or new.effective_to is distinct from old.effective_to) then
    raise exception 'bolagio: commercial policy % v% is % — its document and window are frozen; create a new version', old.policy_key, old.version, old.status
      using errcode = 'check_violation';
  end if;

  if new.status <> old.status and not (
       (old.status = 'draft'     and new.status in ('approved','retired'))
    or (old.status = 'approved'  and new.status in ('active','retired'))
    or (old.status = 'active'    and new.status in ('suspended','retired'))
    or (old.status = 'suspended' and new.status in ('active','retired'))
  ) then
    raise exception 'bolagio: commercial policy transition % → % is not allowed', old.status, new.status
      using errcode = 'check_violation';
  end if;

  new.updated_at := now();
  return new;
end $$;

drop trigger if exists bolagio_commercial_policy_guard on bolagio_commercial_policies;
create trigger bolagio_commercial_policy_guard
  before update or delete on bolagio_commercial_policies
  for each row execute function bolagio_commercial_policy_guard();

-- ── Activation: one transaction, never two in force ───────────────────────

create or replace function bolagio_activate_commercial_policy(
  p_id    uuid,
  p_actor text
) returns bolagio_commercial_policies
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_target bolagio_commercial_policies;
begin
  if p_actor is null or btrim(p_actor) = '' then
    raise exception 'bolagio: activation needs an actor' using errcode = 'check_violation';
  end if;

  select * into v_target from bolagio_commercial_policies where id = p_id for update;
  if not found then
    raise exception 'bolagio: commercial policy % not found', p_id using errcode = 'no_data_found';
  end if;
  if v_target.status not in ('approved','suspended') then
    raise exception 'bolagio: only an approved or suspended version can be activated (v% is %)', v_target.version, v_target.status
      using errcode = 'check_violation';
  end if;

  -- Serialise activations of one family.
  perform pg_advisory_xact_lock(hashtext('bolagio_commercial_policy:' || v_target.policy_key));

  update bolagio_commercial_policies
     set status = 'retired', retired_by = p_actor, retired_at = now()
   where policy_key = v_target.policy_key and status = 'active' and id <> p_id;

  update bolagio_commercial_policies
     set status = 'active', activated_by = p_actor, activated_at = now(),
         suspended_by = null, suspended_at = null, suspension_reason = null
   where id = p_id
  returning * into v_target;

  return v_target;
end $$;

comment on function bolagio_activate_commercial_policy(uuid, text) is
  'Put an approved (or suspended) commercial policy version in force, retiring the version in force before it, in one transaction.';

-- ── Access: identical to every other bolagio_* table ──────────────────────
--
-- RLS on, no policy, browser roles revoked. The discount configuration is
-- commercially sensitive; only the server (service role) reads or writes it.

alter table bolagio_commercial_policies enable row level security;
revoke all on bolagio_commercial_policies from anon, authenticated;

do $$
declare fn text;
begin
  foreach fn in array array[
    'bolagio_activate_commercial_policy(uuid,text)',
    'bolagio_commercial_policy_guard()'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end $$;
