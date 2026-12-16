-- ════════════════════════════════════════════════════════════════════════════
-- OPERATIONS PLATFORM (#17) — correctness fixes, the enquiry ledger, the mail
-- ledger extension and the operational event model.
-- docs/platform-audit/07-implementation-spec.md §7.3 (contract),
-- docs/platform-audit/03-findings.md (finding IDs below),
-- docs/platform-audit/04-target-architecture.md §4.3 (event envelope, incidents).
--
-- ── Correctness (replaces function BODIES; no signature changes) ──────────
--   R-01  bolagio_record_refund_outcome adopts refund evidence ONLY when its
--         amount equals the outstanding decided amount
--         (refund_required_cents - refunded_amount_cents). Anything else is
--         escalated as REFUND_AMOUNT_MISMATCH and the refund stays undecided.
--         (Dispute events never reach it: lib/payments/stripe/mapper.ts.)
--   R-02  bolagio_claim_payment_events / bolagio_claim_reconciliation_jobs
--         reclaim rows stuck in `claimed` past a 10-minute lease.
--   R-13  bolagio_record_payment_event: a VERIFIED delivery of an event whose
--         row was stored unverified/failed upgrades that row instead of being
--         dropped by `on conflict do nothing`.
--   I-02  search_path pinned on the eleven guard/trigger/helper functions the
--         Supabase advisor reported as role-mutable.
--   C-06  bolagio_admin_audit_log is append-only for service_role too.
--
-- ── New, additive ─────────────────────────────────────────────────────────
--   bolagio_enquiries, bolagio_enquiry_notes, bolagio_enquiry_record(jsonb)
--   bolagio_message_deliveries: enquiry kinds, division, subject_type,
--     delivery_state, delivered_at, last_event_at, resend_of (all nullable;
--     every existing row stays valid unchanged)
--   bolagio_mail_events, bolagio_ops_events, bolagio_incidents (+
--     bolagio_observe_incident), bolagio_heartbeats
--
-- Security posture of everything new: RLS on with no policy, nothing for
-- anon/authenticated, functions SECURITY INVOKER with a pinned search_path
-- and EXECUTE for service_role only.
--
-- Idempotent: every statement can run again. Rollback:
-- supabase/ops/rollback_20261217.sql (lossless — behaviour goes, records stay).
-- ════════════════════════════════════════════════════════════════════════════

-- ── 1. R-01: refund evidence must match the outstanding decided amount ───
create or replace function bolagio_record_refund_outcome(
  p_intent_id uuid,
  p_outcome text,
  p_refund_id text default null,
  p_amount_cents integer default null,
  p_error text default null,
  p_source text default 'saga',
  p_correlation_id text default null
) returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_row bolagio_booking_intents;
  v_total integer;
  v_outstanding integer;
  v_payment text;
  v_next bolagio_booking_intents;
begin
  select * into v_row from bolagio_booking_intents where id = p_intent_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'NOT_FOUND'); end if;

  if p_outcome = 'completed' then
    if p_refund_id is null or p_refund_id = '' or p_amount_cents is null or p_amount_cents <= 0 then
      return jsonb_build_object('ok', false, 'code', 'EVIDENCE_REQUIRED');
    end if;
    if v_row.refund_state = 'completed' and v_row.refund_id = p_refund_id then
      return jsonb_build_object('ok', true, 'duplicate', true, 'refund_state', 'completed');
    end if;
    if v_row.refund_state = 'completed' and v_row.refund_id <> p_refund_id then
      -- A second, different refund on the same capture. Money moved twice.
      perform bolagio_queue_reconciliation(p_intent_id, 'PAYMENT_REFUND_DUPLICATE', 1,
        jsonb_build_object('refund_id', p_refund_id, 'previous_refund_id', v_row.refund_id, 'amount_cents', p_amount_cents));
      return jsonb_build_object('ok', false, 'code', 'PAYMENT_REFUND_DUPLICATE');
    end if;
    if v_row.cancellation_authorized_by is null then
      -- Evidence of a refund nobody here authorised (a dashboard refund). It
      -- is recorded as a payment fact and escalated, never adopted as ours.
      return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED_REFUND_EVIDENCE');
    end if;

    -- R-01: the evidence settles the DECIDED refund only if it is exactly the
    -- amount still owed. A different amount (a dashboard refund of another
    -- sum, a partial chargeback) is real money and a real fact, but it is not
    -- the refund we decided: it never marks that refund completed.
    v_outstanding := coalesce(v_row.refund_required_cents, 0) - coalesce(v_row.refunded_amount_cents, 0);
    if p_amount_cents <> v_outstanding then
      perform bolagio_queue_reconciliation(p_intent_id, 'REFUND_AMOUNT_MISMATCH', 1,
        jsonb_build_object('refund_id', p_refund_id, 'amount_cents', p_amount_cents,
                           'outstanding_cents', v_outstanding, 'source', left(p_source, 40)));
      insert into bolagio_outbox_events (event_type, aggregate_id, reference, payload)
      values ('booking.manual_review_required', p_intent_id, v_row.reference,
              jsonb_build_object('code', 'REFUND_AMOUNT_MISMATCH', 'reference', v_row.reference));
      insert into bolagio_booking_intent_events (intent_id, from_status, to_status, reason, detail)
      values (p_intent_id, v_row.status, v_row.status, 'refund_amount_mismatch',
              jsonb_build_object('refund_id', left(p_refund_id, 200), 'amount_cents', p_amount_cents,
                                 'outstanding_cents', v_outstanding, 'source', left(p_source, 40)));
      return jsonb_build_object('ok', false, 'code', 'REFUND_AMOUNT_MISMATCH',
                                'amount_cents', p_amount_cents, 'outstanding_cents', v_outstanding);
    end if;

    v_total := v_row.refunded_amount_cents + p_amount_cents;
    v_payment := case when v_row.paid_amount_cents is not null and v_total >= v_row.paid_amount_cents then 'refunded' else 'partially_refunded' end;

    perform set_config('bolagio.refund_ok', 'yes', true);
    update bolagio_booking_intents set
      refund_state = 'completed', refund_id = p_refund_id, refund_completed_at = now(),
      refunded_amount_cents = v_total, refund_last_error = null
    where id = p_intent_id;
    perform set_config('bolagio.refund_ok', 'no', true);

    v_next := bolagio_booking_transition(
      p_intent_id, v_row.status, v_row.status, 'refund_completed:' || p_source,
      jsonb_build_object('payment_status', v_payment),
      p_correlation_id,
      'payment.refunded',
      jsonb_build_object('reference', v_row.reference, 'amountCents', p_amount_cents,
                         'currency', coalesce(v_row.paid_currency, v_row.currency),
                         'partial', v_payment = 'partially_refunded', 'refundId', p_refund_id));
    -- The refund was ours; the reconciliation job for its uncertainty, if any, is done.
    update bolagio_reconciliation_jobs set status = 'resolved', resolved_at = now(), resolution = 'refund evidence recorded'
    where intent_id = p_intent_id and reason = 'PAYMENT_REFUND_UNCERTAIN' and status in ('pending','claimed','failed');
    return jsonb_build_object('ok', true, 'refund_state', 'completed', 'payment_status', v_payment,
                              'refunded_amount_cents', v_total);
  end if;

  if p_outcome = 'unknown' then
    perform set_config('bolagio.refund_ok', 'yes', true);
    update bolagio_booking_intents set refund_state = 'unknown', refund_last_error = left(p_error, 400) where id = p_intent_id;
    perform set_config('bolagio.refund_ok', 'no', true);
    perform bolagio_queue_reconciliation(p_intent_id, 'PAYMENT_REFUND_UNCERTAIN', 1,
      jsonb_build_object('capture_id', v_row.payment_capture_id, 'amount_cents', v_row.refund_required_cents));
    insert into bolagio_outbox_events (event_type, aggregate_id, reference, payload)
    values ('booking.manual_review_required', p_intent_id, v_row.reference,
            jsonb_build_object('code', 'PAYMENT_REFUND_UNCERTAIN', 'reference', v_row.reference));
    return jsonb_build_object('ok', true, 'refund_state', 'unknown');
  end if;

  if p_outcome = 'failed' then
    perform set_config('bolagio.refund_ok', 'yes', true);
    update bolagio_booking_intents set refund_state = 'failed', refund_last_error = left(p_error, 400) where id = p_intent_id;
    perform set_config('bolagio.refund_ok', 'no', true);
    perform bolagio_queue_reconciliation(p_intent_id, 'PAYMENT_REFUND_FAILED', 2,
      jsonb_build_object('capture_id', v_row.payment_capture_id, 'error', left(p_error, 200)));
    return jsonb_build_object('ok', true, 'refund_state', 'failed');
  end if;

  return jsonb_build_object('ok', false, 'code', 'INVALID_OUTCOME');
end $$;

-- ── 2. R-02: a claim is a lease, also for payment events and jobs ─────────
-- A worker killed between claim and settle left the row `claimed` forever:
-- a paid-but-unfinalised booking lost its automatic recovery. A claim older
-- than ten minutes is now claimable again. Ten minutes is well above the
-- longest legitimate run (one Beds24 finalisation with its read-back, bounded
-- by the 15-second provider timeouts) and well below the alert horizon.
-- `for update skip locked` keeps two concurrent workers disjoint; a stale row
-- is taken by exactly one of them.
create or replace function bolagio_claim_reconciliation_jobs(
  p_worker text,
  p_limit integer default 10
) returns setof bolagio_reconciliation_jobs
language plpgsql
set search_path = public, pg_temp
as $$
begin
  return query
  with claimable as (
    select id from bolagio_reconciliation_jobs
    where (status in ('pending','failed') and next_attempt_at <= now())
       or (status = 'claimed' and claimed_at < now() - interval '10 minutes')
    -- Severity first: a paid-but-unfinalized booking is worked before a stale
    -- hold, whatever order they arrived in.
    order by severity, next_attempt_at
    limit greatest(1, least(100, p_limit))
    for update skip locked
  )
  update bolagio_reconciliation_jobs j set
    status = 'claimed', claimed_at = now(),
    claimed_by = left(coalesce(p_worker,'unknown'), 100),
    attempts = j.attempts + 1, updated_at = now()
  from claimable c where j.id = c.id
  returning j.*;
end $$;

create or replace function bolagio_claim_payment_events(
  p_worker text, p_limit integer default 20
) returns setof bolagio_payment_events
language plpgsql
set search_path = public, pg_temp
as $$
begin
  return query
  with claimable as (
    select id from bolagio_payment_events
    where verification = 'verified'
      and processed_at is null
      and ((status in ('pending','failed') and available_at <= now())
           or (status = 'claimed' and claimed_at < now() - interval '10 minutes'))
    order by received_at
    limit greatest(1, least(100, p_limit))
    for update skip locked
  )
  update bolagio_payment_events e set
    status = 'claimed', claimed_at = now(),
    claimed_by = left(coalesce(p_worker,'unknown'), 100),
    attempts = e.attempts + 1
  from claimable c where e.id = c.id
  returning e.*;
end $$;

-- ── 3. R-13: a verified redelivery upgrades an unverified row ─────────────
-- The provider resends an event whose first delivery failed verification
-- (a key rotation, a clock skew, a proxy that altered the body). Before, the
-- verified resend hit `on conflict do nothing` and was lost. Now it replaces
-- the unverified row's facts and queues it. A row that is ALREADY verified is
-- never touched: that is the ordinary duplicate.
create or replace function bolagio_record_payment_event(
  p_provider          bolagio_external_provider,
  p_provider_event_id text,
  p_event_type        text,
  p_verification      text,
  p_payload           jsonb,
  p_event_time        timestamptz default null,
  p_transmission_time timestamptz default null,
  p_transmission_id   text default null,
  p_order_id          text default null,
  p_capture_id        text default null,
  p_reference         text default null,
  p_amount_cents      integer default null,
  p_currency          char(3) default null
) returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare v_id uuid;
begin
  insert into bolagio_payment_events (
    provider, provider_event_id, event_type, verification, payload,
    event_time, transmission_time, transmission_id,
    order_id, capture_id, reference, amount_cents, currency,
    -- An event that did not verify is stored (so a forged-signature attempt is
    -- visible) but is never queued for processing.
    status)
  values (
    p_provider, p_provider_event_id, p_event_type, p_verification, p_payload,
    p_event_time, p_transmission_time, p_transmission_id,
    p_order_id, p_capture_id, p_reference, p_amount_cents, p_currency,
    case when p_verification = 'verified' then 'pending'::bolagio_job_status
         else 'failed'::bolagio_job_status end)
  on conflict (provider, provider_event_id) do nothing
  returning id into v_id;

  if v_id is not null then
    return jsonb_build_object('duplicate', false, 'id', v_id);
  end if;

  if p_verification = 'verified' then
    update bolagio_payment_events set
      event_type = p_event_type, verification = 'verified', payload = p_payload,
      event_time = p_event_time, transmission_time = p_transmission_time, transmission_id = p_transmission_id,
      order_id = p_order_id, capture_id = p_capture_id, reference = p_reference,
      amount_cents = p_amount_cents, currency = p_currency,
      status = 'pending', available_at = now(), claimed_at = null, claimed_by = null,
      last_error = left('upgraded by a verified redelivery', 500), processed_at = null
    where provider = p_provider and provider_event_id = p_provider_event_id
      and verification <> 'verified'
    returning id into v_id;
    if v_id is not null then
      return jsonb_build_object('duplicate', false, 'id', v_id, 'upgraded', true);
    end if;
  end if;
  return jsonb_build_object('duplicate', true);
end $$;

-- ── 4. I-02: pin search_path on the remaining guard/trigger functions ─────
-- All are SECURITY INVOKER, so the risk was low; this is defence in depth and
-- what the Supabase advisor asks for. `public, pg_temp` is the house style of
-- every other BoLaGio function. (A later `create or replace` of one of these
-- in an older migration file would drop the setting again; re-applying this
-- migration restores it — the verify asserts it.)
do $$
declare fn text;
begin
  foreach fn in array array[
    'bolagio_touch_updated_at()',
    'bolagio_finance_append_only()',
    'bolagio_finance_tax_adjustment_guard()',
    'bolagio_finance_document_guard()',
    'bolagio_finance_payment_guard()',
    'bolagio_status_reserves(bolagio_booking_status)',
    'bolagio_transition_allowed(bolagio_booking_status,bolagio_booking_status)',
    'bolagio_payment_transition_allowed(bolagio_payment_status,bolagio_payment_status)',
    'bolagio_booking_status_guard()',
    'bolagio_finance_period_key(date)',
    'bolagio_finance_invoice_guard()'
  ] loop
    if to_regprocedure(fn) is not null then
      execute format('alter function %s set search_path = public, pg_temp', fn);
    end if;
  end loop;
end $$;

-- ── 5. C-06: the operator audit log is append-only for service_role too ──
-- Same rule as atelier.audit_log. Inserts stay allowed (lib/admin/auth.ts).
revoke update, delete, truncate on bolagio_admin_audit_log from service_role;

-- ── 6. Crockford reference codes (as the Atelier's ATL-XXXX-XXXX) ────────
-- 32 symbols without I, L, O, U. A random byte mod 32 is uniform.
create or replace function bolagio_crockford_code(p_chars integer)
returns text
language plpgsql
volatile
set search_path = public, pg_temp
as $$
declare
  alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_out text := '';
  b bytea;
  i integer;
  -- uuid v4: byte 6 high nibble and byte 8 high bits are fixed; skip both bytes.
  positions constant integer[] := array[0,1,2,3,4,5,7,9,10,11,12,13,14,15];
begin
  if p_chars is null or p_chars < 1 or p_chars > 32 then
    raise exception 'bolagio_crockford_code: 1..32 characters' using errcode = '22023';
  end if;
  while length(v_out) < p_chars loop
    b := uuid_send(gen_random_uuid());
    foreach i in array positions loop
      exit when length(v_out) >= p_chars;
      v_out := v_out || substr(alphabet, (get_byte(b, i) % 32) + 1, 1);
    end loop;
  end loop;
  return v_out;
end $$;

-- ── 7. The enquiry ledger ─────────────────────────────────────────────────
create table if not exists bolagio_enquiries (
  id              uuid primary key default gen_random_uuid(),
  reference       text not null unique
                    check (reference ~ '^ENQ-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$'),
  division        text not null check (division in ('residences','galerie')),
  -- The form's own kind ('stay-enquiry', 'business-enquiry', 'artwork', …).
  kind            text not null check (kind ~ '^[a-z][a-z0-9_-]{1,40}$'),
  status          text not null default 'new'
                    check (status in ('new','in_progress','offer_sent','won','lost','spam')),
  received_at     timestamptz not null default now(),
  locale          text not null default 'de' check (locale in ('de','en')),
  name            text not null check (length(btrim(name)) between 1 and 160),
  email           text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 254),
  phone           text check (phone is null or length(phone) <= 40),
  -- Normalised form fields (strings, numbers, dates as ISO strings). Never a
  -- rendered message or HTML; the application normalises before it writes.
  details         jsonb not null default '{}'::jsonb
                    check (jsonb_typeof(details) = 'object' and pg_column_size(details) <= 32768),
  -- One line for lists.
  summary         text not null default '' check (length(summary) <= 300 and summary !~ '[\r\n]'),
  artwork_slug    text check (artwork_slug is null or artwork_slug ~ '^[a-z0-9][a-z0-9-]{0,120}$'),
  owner_operator  text check (owner_operator is null or length(owner_operator) <= 200),
  follow_up_at    timestamptz,
  outcome_ref     text check (outcome_ref is null or length(outcome_ref) <= 200),
  lost_reason     text check (lost_reason is null or lost_reason in ('price','date','no_answer','other')),
  correlation_id  uuid not null default gen_random_uuid(),
  dedupe_key      text not null unique check (length(dedupe_key) between 8 and 200),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint bolagio_enquiries_lost_reason_shape check (lost_reason is null or status = 'lost')
);
create index if not exists bolagio_enquiries_inbox_idx on bolagio_enquiries (status, received_at desc);
create index if not exists bolagio_enquiries_follow_up_idx on bolagio_enquiries (follow_up_at)
  where follow_up_at is not null and status in ('new','in_progress','offer_sent');
create index if not exists bolagio_enquiries_email_idx on bolagio_enquiries (lower(email));
create index if not exists bolagio_enquiries_correlation_idx on bolagio_enquiries (correlation_id);

do $$ begin
  create trigger bolagio_enquiries_touch before update on bolagio_enquiries
    for each row execute function bolagio_touch_updated_at();
exception when duplicate_object then null; end $$;

comment on table bolagio_enquiries is
  'Website enquiry ledger (Residences, Galerie 26): one row per enquiry, written before any delivery. Personal data: see lib/retention/policy.ts.';

create table if not exists bolagio_enquiry_notes (
  id          uuid primary key default gen_random_uuid(),
  enquiry_id  uuid not null references bolagio_enquiries(id) on delete restrict,
  author      text not null check (length(btrim(author)) between 1 and 200),
  body        text not null check (length(btrim(body)) between 1 and 4000),
  created_at  timestamptz not null default now()
);
create index if not exists bolagio_enquiry_notes_enquiry_idx on bolagio_enquiry_notes (enquiry_id, created_at);
comment on table bolagio_enquiry_notes is 'Operator notes on an enquiry. Append-only.';

-- Append-only, enforced twice: no privilege, and a trigger for the owner.
create or replace function bolagio_append_only_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = 'BLG10';
end $$;

drop trigger if exists bolagio_enquiry_notes_append_only on bolagio_enquiry_notes;
create trigger bolagio_enquiry_notes_append_only
  before update or delete on bolagio_enquiry_notes
  for each row execute function bolagio_append_only_guard();

-- ── 8. The mail ledger: bolagio_message_deliveries, extended ─────────────
alter table bolagio_message_deliveries
  add column if not exists division       text,
  add column if not exists subject_type   text,
  add column if not exists delivery_state text,
  add column if not exists delivered_at   timestamptz,
  add column if not exists last_event_at  timestamptz,
  add column if not exists resend_of      uuid;

alter table bolagio_message_deliveries drop constraint if exists bolagio_message_deliveries_kind_check;
alter table bolagio_message_deliveries add constraint bolagio_message_deliveries_kind_check
  check (kind in ('booking_confirmation','prearrival','checkin','checkout','review_request',
                  'enquiry_ack','enquiry_notify'));
alter table bolagio_message_deliveries drop constraint if exists bolagio_message_deliveries_division_check;
alter table bolagio_message_deliveries add constraint bolagio_message_deliveries_division_check
  check (division is null or division in ('residences','galerie','atelier','control'));
alter table bolagio_message_deliveries drop constraint if exists bolagio_message_deliveries_subject_type_check;
alter table bolagio_message_deliveries add constraint bolagio_message_deliveries_subject_type_check
  check (subject_type is null or subject_type in ('booking','enquiry','order','edition','system'));
alter table bolagio_message_deliveries drop constraint if exists bolagio_message_deliveries_delivery_state_check;
alter table bolagio_message_deliveries add constraint bolagio_message_deliveries_delivery_state_check
  check (delivery_state is null or delivery_state in ('queued','processing','accepted','delivered','delayed',
                                                      'bounced','complained','suppressed','failed_retryable',
                                                      'dead','unconfirmed'));
do $$ begin
  alter table bolagio_message_deliveries add constraint bolagio_message_deliveries_resend_of_fkey
    foreign key (resend_of) references bolagio_message_deliveries(id) on delete set null;
exception when duplicate_object then null; end $$;
create index if not exists bolagio_message_deliveries_provider_msg_idx
  on bolagio_message_deliveries (provider_message_id) where provider_message_id is not null;

-- Claiming a delivery: unchanged for bookings; an enquiry delivery is
-- addressed by its ENQ- reference. The two enquiry kinds are queued by
-- bolagio_enquiry_record, so they normally already exist here.
create or replace function bolagio_begin_message_delivery(
  p_reference text,
  p_kind text,
  p_channel text default 'email',
  p_locale text default 'de',
  p_template_id text default null,
  p_template_version text default null,
  p_destination_masked text default null,
  p_destination_hash text default null,
  p_outbox_event_id uuid default null,
  p_sequence integer default 1,
  p_lease_seconds integer default 300
) returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_intent uuid;
  v_enquiry bolagio_enquiries;
  v_key text;
  v_row bolagio_message_deliveries;
begin
  if p_kind in ('enquiry_ack','enquiry_notify') then
    select * into v_enquiry from bolagio_enquiries where reference = p_reference;
    if v_enquiry.id is null then
      return jsonb_build_object('outcome','unknown_reference');
    end if;
  else
    select id into v_intent from bolagio_booking_intents where reference = p_reference;
    if v_intent is null then
      return jsonb_build_object('outcome','unknown_reference');
    end if;
  end if;

  v_key := p_reference || ':' || p_kind || ':' || greatest(1, p_sequence);

  insert into bolagio_message_deliveries (intent_id, reference, kind, sequence, dedupe_key, channel, locale,
                                          template_id, template_version, destination_masked, destination_hash, outbox_event_id,
                                          division, subject_type, delivery_state)
  values (v_intent, p_reference, p_kind, greatest(1, p_sequence), v_key, p_channel, p_locale,
          p_template_id, p_template_version, p_destination_masked, p_destination_hash, p_outbox_event_id,
          case when v_enquiry.id is not null then v_enquiry.division else 'residences' end,
          case when v_enquiry.id is not null then 'enquiry' else 'booking' end,
          'queued')
  on conflict (dedupe_key) do nothing;

  select * into v_row from bolagio_message_deliveries where dedupe_key = v_key for update;

  if v_row.status in ('sent','skipped','suppressed') then
    return jsonb_build_object('outcome','already_sent','id', v_row.id, 'status', v_row.status,
                              'provider', v_row.provider, 'provider_message_id', v_row.provider_message_id, 'sent_at', v_row.sent_at);
  end if;
  if v_row.status = 'sending' and v_row.claim_expires_at is not null and v_row.claim_expires_at > now() then
    return jsonb_build_object('outcome','in_progress','id', v_row.id);
  end if;
  if v_row.status = 'failed' and not v_row.retryable then
    return jsonb_build_object('outcome','not_retryable','id', v_row.id, 'last_error', v_row.last_error);
  end if;
  if v_row.status = 'failed' and v_row.next_attempt_at is not null and v_row.next_attempt_at > now() then
    return jsonb_build_object('outcome','backoff','id', v_row.id, 'next_attempt_at', v_row.next_attempt_at);
  end if;

  update bolagio_message_deliveries set
    status = 'sending',
    delivery_state = 'processing',
    attempts = attempts + 1,
    claim_expires_at = now() + make_interval(secs => greatest(30, least(3600, p_lease_seconds))),
    channel = p_channel, locale = p_locale,
    template_id = coalesce(p_template_id, template_id),
    template_version = coalesce(p_template_version, template_version),
    destination_masked = coalesce(p_destination_masked, destination_masked),
    destination_hash = coalesce(p_destination_hash, destination_hash),
    outbox_event_id = coalesce(outbox_event_id, p_outbox_event_id)
  where id = v_row.id
  returning * into v_row;

  return jsonb_build_object('outcome','claimed','id', v_row.id, 'attempt', v_row.attempts, 'sequence', v_row.sequence);
end $$;

-- Completion: unchanged semantics, plus the delivery_state it implies.
-- `accepted` = the provider took it; `delivered` and later states come only
-- from the provider's verified delivery webhook (bolagio_mail_events).
create or replace function bolagio_complete_message_delivery(
  p_id uuid,
  p_outcome text,
  p_provider text default null,
  p_provider_message_id text default null,
  p_error text default null,
  p_retryable boolean default true
) returns boolean
language plpgsql
set search_path = public, pg_temp
as $$
declare v_row bolagio_message_deliveries; v_retry boolean;
begin
  select * into v_row from bolagio_message_deliveries where id = p_id for update;
  if not found then return false; end if;
  -- Only the run holding the claim settles it. A late completion from a
  -- previous, lapsed attempt is ignored rather than overwriting the record.
  if v_row.status <> 'sending' then return false; end if;

  if p_outcome = 'sent' then
    update bolagio_message_deliveries set
      status = 'sent', provider = left(p_provider, 60), provider_message_id = left(p_provider_message_id, 200),
      sent_at = now(), claim_expires_at = null, last_error = null, next_attempt_at = null,
      delivery_state = 'accepted'
    where id = p_id;
  elsif p_outcome in ('skipped','suppressed') then
    update bolagio_message_deliveries set
      status = p_outcome, provider = left(p_provider, 60), claim_expires_at = null, last_error = left(p_error, 400),
      delivery_state = case when p_outcome = 'suppressed' then 'suppressed' else delivery_state end
    where id = p_id;
  elsif p_outcome = 'failed' then
    v_retry := p_retryable and v_row.attempts < v_row.max_attempts;
    update bolagio_message_deliveries set
      status = 'failed', failed_at = now(), claim_expires_at = null,
      provider = coalesce(left(p_provider, 60), provider),
      last_error = left(coalesce(p_error, 'unspecified'), 400),
      retryable = v_retry,
      delivery_state = case when v_retry then 'failed_retryable' else 'dead' end,
      next_attempt_at = now() + make_interval(secs => least(3600, power(2, least(v_row.attempts, 8))::integer * 30))
    where id = p_id;
  else
    return false;
  end if;
  return true;
end $$;

-- ── 9. The enquiry command: insert-or-return, and queue both emails ──────
-- One transaction: the enquiry exists if and only if its guest
-- acknowledgement and its internal notification are queued. A retry with the
-- same dedupe key returns the same row and queues nothing new.
--
-- p (jsonb):
--   division   'residences' | 'galerie'                 required
--   kind       the form kind                            required
--   name, email                                         required
--   dedupe_key stable per identical submission          required
--   locale     'de' | 'en'                              default 'de'
--   phone, summary, artwork_slug                        optional
--   details    object of normalised form fields         default {}
--   correlation_id uuid                                 default new
--   received_at timestamptz                             default now()
create or replace function bolagio_enquiry_record(p jsonb)
returns table (enquiry_id uuid, reference text, created boolean)
language plpgsql
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_row bolagio_enquiries;
  v_email text := lower(btrim(coalesce(p->>'email', '')));
  v_locale text := case when p->>'locale' = 'en' then 'en' else 'de' end;
  v_details jsonb := coalesce(p->'details', '{}'::jsonb);
  v_masked text;
  attempt integer := 0;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'bolagio_enquiry_record: payload must be an object' using errcode = '22023';
  end if;
  if coalesce(p->>'dedupe_key', '') = '' then
    raise exception 'bolagio_enquiry_record: dedupe_key is required' using errcode = '22023';
  end if;
  if jsonb_typeof(v_details) <> 'object' then
    raise exception 'bolagio_enquiry_record: details must be an object' using errcode = '22023';
  end if;

  -- The same submission again (a retry, a double click, a second worker).
  select * into v_row from bolagio_enquiries e where e.dedupe_key = p->>'dedupe_key';
  if found then
    return query select v_row.id, v_row.reference, false;
    return;
  end if;

  loop
    attempt := attempt + 1;
    begin
      insert into bolagio_enquiries (reference, division, kind, received_at, locale, name, email, phone,
                                     details, summary, artwork_slug, correlation_id, dedupe_key)
      values ('ENQ-' || bolagio_crockford_code(4) || '-' || bolagio_crockford_code(4),
              p->>'division', p->>'kind',
              coalesce((p->>'received_at')::timestamptz, now()),
              v_locale, btrim(coalesce(p->>'name', '')), v_email, nullif(btrim(coalesce(p->>'phone', '')), ''),
              v_details, left(regexp_replace(coalesce(p->>'summary', ''), '[\r\n]+', ' ', 'g'), 300),
              nullif(p->>'artwork_slug', ''),
              coalesce((p->>'correlation_id')::uuid, gen_random_uuid()),
              p->>'dedupe_key')
      on conflict (dedupe_key) do nothing
      returning * into v_row;
      exit;
    exception when unique_violation then
      -- A reference collision (1 in 32^8 per pair): draw again.
      if attempt >= 5 then raise; end if;
    end;
  end loop;

  if v_row.id is null then
    -- A concurrent transaction recorded the same submission first.
    select * into v_row from bolagio_enquiries e where e.dedupe_key = p->>'dedupe_key';
    return query select v_row.id, v_row.reference, false;
    return;
  end if;

  v_masked := left(v_row.email, 1) || '***@' || split_part(v_row.email, '@', 2);
  insert into bolagio_message_deliveries (intent_id, reference, kind, sequence, dedupe_key, channel, locale,
                                          destination_masked, division, subject_type, delivery_state)
  values (null, v_row.reference, 'enquiry_ack', 1, v_row.reference || ':enquiry_ack:1', 'email', v_row.locale,
          v_masked, v_row.division, 'enquiry', 'queued'),
         -- Internal: addressed by configuration, not by this row; German.
         (null, v_row.reference, 'enquiry_notify', 1, v_row.reference || ':enquiry_notify:1', 'email', 'de',
          null, v_row.division, 'enquiry', 'queued')
  on conflict (dedupe_key) do nothing;

  return query select v_row.id, v_row.reference, true;
end $$;

-- ── 10. Provider mail events (Resend webhook inbox) ──────────────────────
create table if not exists bolagio_mail_events (
  id                   text primary key check (length(id) between 3 and 200),   -- the provider's event id
  provider             text not null check (provider in ('resend')),
  type                 text not null check (type ~ '^[a-z][a-z0-9_.]{1,60}$'),
  provider_message_id  text check (provider_message_id is null or length(provider_message_id) <= 200),
  occurred_at          timestamptz,
  received_at          timestamptz not null default now(),
  delivery_id          uuid references bolagio_message_deliveries(id) on delete set null,
  applied              boolean not null default false
);
create index if not exists bolagio_mail_events_message_idx on bolagio_mail_events (provider_message_id);
create index if not exists bolagio_mail_events_delivery_idx on bolagio_mail_events (delivery_id) where delivery_id is not null;
comment on table bolagio_mail_events is
  'Verified mail-provider webhook events, deduplicated by provider event id. No message body, no address.';

-- ── 11. Operational events (04 §4.3.2 envelope) ───────────────────────────
create table if not exists bolagio_ops_events (
  id               uuid primary key default gen_random_uuid(),
  event_type       text not null check (event_type ~ '^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$' and length(event_type) <= 80),
  schema_version   smallint not null default 1 check (schema_version >= 1),
  division         text not null check (division in ('residences','galerie','atelier','platform','cafe')),
  -- From APP_ENV. 'unknown' only for rows a database function writes, which
  -- cannot know the deployment.
  environment      text not null check (environment in ('local','preview','staging','production','unknown')),
  occurred_at      timestamptz not null,
  recorded_at      timestamptz not null default now(),
  correlation_id   uuid not null,
  causation_id     uuid,
  subject_type     text not null check (subject_type in ('booking','order','enquiry','edition','system')),
  subject_ref      text check (subject_ref is null or length(subject_ref) <= 80),
  origin           text not null check (origin in ('stripe','paypal','beds24','resend','app','cron','n8n','operator')),
  component        text not null check (component ~ '^[a-z][a-z0-9_.-]{1,60}$'),
  status           text not null check (status in ('ok','pending','retrying','failed','dead','skipped')),
  attempt          smallint not null default 0 check (attempt >= 0),
  last_attempt_at  timestamptz,
  next_attempt_at  timestamptz,
  error_code       text check (error_code is null or error_code ~ '^[A-Z][A-Z0-9_]{1,60}$'),
  -- Sanitised by lib/ops/sanitise.ts before it gets here. The cap is enforced here too.
  error_detail     text check (error_detail is null or length(error_detail) <= 500),
  provider_ref     text check (provider_ref is null or length(provider_ref) <= 200),
  workflow_ref     text check (workflow_ref is null or length(workflow_ref) <= 200),
  delivery_ref     uuid,
  actor            text check (actor is null or length(actor) <= 200),
  incident_id      uuid
);
create index if not exists bolagio_ops_events_recent_idx on bolagio_ops_events (recorded_at desc);
create index if not exists bolagio_ops_events_correlation_idx on bolagio_ops_events (correlation_id);
create index if not exists bolagio_ops_events_subject_idx on bolagio_ops_events (subject_ref) where subject_ref is not null;
create index if not exists bolagio_ops_events_problem_idx on bolagio_ops_events (status, recorded_at desc)
  where status in ('failed','dead','retrying');
comment on table bolagio_ops_events is
  'Operational events (04 §4.3.2). Append-only; references ledgers, never copies amounts or personal data. Retention 180 days.';

-- ── 12. Incidents (04 §4.3.3) ─────────────────────────────────────────────
create table if not exists bolagio_incidents (
  id               uuid primary key default gen_random_uuid(),
  dedupe_key       text not null check (length(dedupe_key) between 3 and 200),
  priority         text not null check (priority in ('P0','P1','P2','P3')),
  title            text not null check (length(btrim(title)) between 1 and 200),
  division         text not null check (division in ('residences','galerie','atelier','platform','cafe')),
  subject_ref      text check (subject_ref is null or length(subject_ref) <= 80),
  opened_at        timestamptz not null default now(),
  last_seen_at     timestamptz not null default now(),
  occurrences      integer not null default 1 check (occurrences >= 1),
  acknowledged_by  text check (acknowledged_by is null or length(acknowledged_by) <= 200),
  acknowledged_at  timestamptz,
  resolved_by      text check (resolved_by is null or length(resolved_by) <= 200),
  resolved_at      timestamptz,
  resolution_note  text check (resolution_note is null or length(resolution_note) <= 2000),
  -- 'auto: reconciliation clean at …' or the operator's note.
  verification     text check (verification is null or length(verification) <= 500),
  constraint bolagio_incidents_ack_shape check ((acknowledged_by is null) = (acknowledged_at is null)),
  constraint bolagio_incidents_resolved_shape check ((resolved_by is null) = (resolved_at is null)),
  constraint bolagio_incidents_resolution_evidence check (resolved_at is null or verification is not null or resolution_note is not null)
);
-- ONE open incident per condition. A recurrence after resolution opens a new one.
create unique index if not exists bolagio_incidents_open_dedupe on bolagio_incidents (dedupe_key) where resolved_at is null;
create index if not exists bolagio_incidents_open_idx on bolagio_incidents (priority, opened_at) where resolved_at is null;
comment on table bolagio_incidents is
  'Incidents: the only resolution state of the operational model. One open row per dedupe_key; resolved rows are final.';

-- A resolved incident is history: it is never reopened or edited. Facts of
-- an open one (key, opening time) never change.
create or replace function bolagio_incident_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'incidents are records; they are resolved, never deleted' using errcode = 'BLG03';
  end if;
  if old.resolved_at is not null then
    raise exception 'incident % is resolved and final', old.id using errcode = 'BLG03';
  end if;
  if new.dedupe_key <> old.dedupe_key or new.opened_at <> old.opened_at or new.division <> old.division then
    raise exception 'incident %: dedupe key, division and opening time are fixed', old.id using errcode = 'BLG03';
  end if;
  return new;
end $$;

drop trigger if exists bolagio_incidents_guard on bolagio_incidents;
create trigger bolagio_incidents_guard
  before update or delete on bolagio_incidents
  for each row execute function bolagio_incident_guard();

-- Open, or bump the open incident for the same condition. Atomic on the
-- partial unique index, so two concurrent detectors open ONE incident. The
-- priority only ever rises (P0 is highest; text order P0 < P1 < …).
create or replace function bolagio_observe_incident(
  p_dedupe_key text,
  p_priority text,
  p_title text,
  p_division text,
  p_subject_ref text default null
) returns table (incident_id uuid, opened boolean, occurrences integer)
language plpgsql
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare v_id uuid; v_inserted boolean; v_occurrences integer;
begin
  insert into bolagio_incidents as i (dedupe_key, priority, title, division, subject_ref)
  values (p_dedupe_key, p_priority, left(p_title, 200), p_division, left(p_subject_ref, 80))
  on conflict (dedupe_key) where resolved_at is null do update set
    last_seen_at = now(),
    occurrences  = i.occurrences + 1,
    priority     = least(i.priority, excluded.priority),
    title        = excluded.title
  returning i.id, (i.xmax = 0), i.occurrences into v_id, v_inserted, v_occurrences;
  return query select v_id, v_inserted, v_occurrences;
end $$;

-- ── 13. Heartbeats (one row per scheduled job) ────────────────────────────
create table if not exists bolagio_heartbeats (
  key                     text primary key check (key ~ '^[a-z][a-z0-9_.-]{1,60}$'),
  expected_every_seconds  integer not null check (expected_every_seconds between 30 and 604800),
  last_started_at         timestamptz,
  last_ok_at              timestamptz,
  last_error_at           timestamptz,
  last_error_code         text check (last_error_code is null or last_error_code ~ '^[A-Z][A-Z0-9_]{1,60}$'),
  details                 jsonb check (details is null or (jsonb_typeof(details) = 'object' and pg_column_size(details) <= 8192))
);
comment on table bolagio_heartbeats is
  'Last start / success / failure per scheduled job. A missing or late heartbeat is itself an incident (04 §4.9).';

-- ── 13b. The n8n audience claim (04 §4.4.2) ──────────────────────────────
--
-- n8n may claim only staff-facing ("ops") events. The filter runs in the
-- database under the same lease and SKIP LOCKED as bolagio_claim_outbox_events,
-- so a guest-message event is never leased to — let alone logged by — n8n.
-- An empty filter claims nothing (fail closed), never "everything".
create or replace function bolagio_claim_outbox_events_for(
  p_worker          text,
  p_limit           integer,
  p_lease_seconds   integer,
  p_event_types     text[],
  p_event_families  text[]
) returns setof bolagio_outbox_events
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if coalesce(cardinality(p_event_types), 0) = 0 and coalesce(cardinality(p_event_families), 0) = 0 then
    return;
  end if;
  return query
  with claimable as (
    select id from bolagio_outbox_events
    where status in ('pending','claimed')
      and processed_at is null
      and available_at <= now()
      and (claim_expires_at is null or claim_expires_at < now())
      and (event_type = any(coalesce(p_event_types, '{}'::text[]))
           or split_part(event_type, '.', 1) = any(coalesce(p_event_families, '{}'::text[])))
    order by created_at
    limit greatest(1, least(200, coalesce(p_limit, 20)))
    for update skip locked
  )
  update bolagio_outbox_events o set
    status = 'claimed',
    claimed_at = now(),
    claimed_by = left(coalesce(p_worker, 'unknown'), 100),
    claim_expires_at = now() + make_interval(secs => greatest(30, least(3600, coalesce(p_lease_seconds, 300)))),
    attempts = o.attempts + 1
  from claimable c
  where o.id = c.id
  returning o.*;
end $$;

-- ── 14. Privileges ────────────────────────────────────────────────────────
alter table bolagio_enquiries      enable row level security;
alter table bolagio_enquiry_notes  enable row level security;
alter table bolagio_mail_events    enable row level security;
alter table bolagio_ops_events     enable row level security;
alter table bolagio_incidents      enable row level security;
alter table bolagio_heartbeats     enable row level security;

revoke all on bolagio_enquiries, bolagio_enquiry_notes, bolagio_mail_events,
              bolagio_ops_events, bolagio_incidents, bolagio_heartbeats
  from anon, authenticated;
grant select, insert, update, delete on bolagio_enquiries, bolagio_mail_events, bolagio_incidents, bolagio_heartbeats
  to service_role;
grant select, insert on bolagio_enquiry_notes, bolagio_ops_events to service_role;
-- Append-only, even for the service role (as bolagio_admin_audit_log above).
revoke update, delete, truncate on bolagio_enquiry_notes, bolagio_ops_events from service_role;

do $$
declare fn text;
begin
  foreach fn in array array[
    'bolagio_crockford_code(integer)',
    'bolagio_append_only_guard()',
    'bolagio_enquiry_record(jsonb)',
    'bolagio_incident_guard()',
    'bolagio_observe_incident(text,text,text,text,text)',
    'bolagio_claim_outbox_events_for(text,integer,integer,text[],text[])',
    'bolagio_record_refund_outcome(uuid,text,text,integer,text,text,text)',
    'bolagio_claim_reconciliation_jobs(text,integer)',
    'bolagio_claim_payment_events(text,integer)',
    'bolagio_record_payment_event(bolagio_external_provider,text,text,text,jsonb,timestamp with time zone,timestamp with time zone,text,text,text,text,integer,character)',
    'bolagio_begin_message_delivery(text,text,text,text,text,text,text,text,uuid,integer,integer)',
    'bolagio_complete_message_delivery(uuid,text,text,text,text,boolean)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end $$;
