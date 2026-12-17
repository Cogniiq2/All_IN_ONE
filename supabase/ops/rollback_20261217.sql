-- ════════════════════════════════════════════════════════════════════════════
-- ROLLBACK of 20261217120000_operations_platform.sql (#17). ONE transaction:
--
--   psql "$DATABASE_URL" -1 -v ON_ERROR_STOP=1 -f supabase/ops/rollback_20261217.sql
--
-- Lossless: BEHAVIOUR goes, RECORDS stay (the rule of rollback_20261215).
--
--   restored verbatim  bolagio_record_refund_outcome, bolagio_claim_payment_events,
--                      bolagio_claim_reconciliation_jobs, bolagio_record_payment_event
--                      (#3 / #6 definitions), bolagio_begin_message_delivery and
--                      bolagio_complete_message_delivery (#6)
--                      bolagio_requeue_message_delivery (#6)
--   dropped            bolagio_enquiry_record, bolagio_observe_incident,
--                      bolagio_crockford_code — the commands that create rows;
--                      bolagio_claim_enquiry_deliveries (the application mail
--                      sender's lease) and the four payment-fee functions
--
--   KEPT, with every row
--     bolagio_enquiries, bolagio_enquiry_notes   guest enquiries are business
--                                                records and personal data under
--                                                a retention policy: never dropped
--                                                by a rollback
--     bolagio_mail_events, bolagio_ops_events, bolagio_incidents, bolagio_heartbeats
--     the new nullable columns of bolagio_message_deliveries and its widened
--     kind/state checks (rows of the enquiry kinds may exist; code from before
--     #17 never writes them, so the wider checks are inert)
--     the append-only and incident guards on the kept tables
--     bolagio_payment_fees (append-only provider fees: accounting evidence)
--     and bolagio_payment_fee_requests, with every row
--     bolagio_incidents.last_paged_at / pages_delivered (nullable / default 0;
--     inert for code from before #17)
--
--   KEPT on purpose (hardening the previous application never relied on):
--     I-02 the pinned search_path of the eleven functions,
--     C-06 no UPDATE/DELETE/TRUNCATE on bolagio_admin_audit_log for service_role.
--
-- Removing a kept table is a separate, explicitly authorised data deletion,
-- after an export — never part of a rollback.
--
-- Before running it: deploy an application version from before #17, which
-- does not call the dropped functions. Re-applying #17 afterwards is
-- idempotent and finds every kept row as it was.
-- ════════════════════════════════════════════════════════════════════════════
\set ON_ERROR_STOP on

drop function if exists bolagio_claim_outbox_events_for(text,integer,integer,text[],text[]);
drop function if exists bolagio_enquiry_record(jsonb);
drop function if exists bolagio_observe_incident(text,text,text,text,text);
drop function if exists bolagio_crockford_code(integer);
drop function if exists bolagio_claim_enquiry_deliveries(text,integer,integer,text[]);
drop function if exists bolagio_enqueue_payment_fee_requests(integer);
drop function if exists bolagio_claim_payment_fee_requests(text,integer,integer);
drop function if exists bolagio_record_payment_fee(jsonb);
drop function if exists bolagio_defer_payment_fee_request(text,text,boolean);

-- verbatim from 20260921120000_platform_completion.sql
create or replace function bolagio_requeue_message_delivery(p_id uuid, p_actor text) returns boolean
language plpgsql
set search_path = public, pg_temp
as $$
declare v_row bolagio_message_deliveries;
begin
  select * into v_row from bolagio_message_deliveries where id = p_id for update;
  if not found or v_row.status <> 'failed' then return false; end if;
  update bolagio_message_deliveries set
    status = 'pending', retryable = true, next_attempt_at = null, claim_expires_at = null,
    max_attempts = greatest(max_attempts, attempts + 3),
    requeued_at = now(), requeued_by = left(p_actor, 200)
  where id = p_id;
  return true;
end $$;

-- verbatim from 20260917110000_booking_core_hardening.sql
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
    where status in ('pending','failed')
      and next_attempt_at <= now()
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

-- verbatim from 20260917110000_booking_core_hardening.sql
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

  if v_id is null then
    return jsonb_build_object('duplicate', true);
  end if;
  return jsonb_build_object('duplicate', false, 'id', v_id);
end $$;

-- verbatim from 20260917110000_booking_core_hardening.sql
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
    where status in ('pending','failed')
      and verification = 'verified'
      and processed_at is null
      and available_at <= now()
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

-- verbatim from 20260921120000_platform_completion.sql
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

-- verbatim from 20260921120000_platform_completion.sql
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
  v_key text;
  v_row bolagio_message_deliveries;
begin
  select id into v_intent from bolagio_booking_intents where reference = p_reference;
  if v_intent is null then
    return jsonb_build_object('outcome','unknown_reference');
  end if;

  v_key := p_reference || ':' || p_kind || ':' || greatest(1, p_sequence);

  insert into bolagio_message_deliveries (intent_id, reference, kind, sequence, dedupe_key, channel, locale,
                                          template_id, template_version, destination_masked, destination_hash, outbox_event_id)
  values (v_intent, p_reference, p_kind, greatest(1, p_sequence), v_key, p_channel, p_locale,
          p_template_id, p_template_version, p_destination_masked, p_destination_hash, p_outbox_event_id)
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

-- verbatim from 20260921120000_platform_completion.sql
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
declare v_row bolagio_message_deliveries;
begin
  select * into v_row from bolagio_message_deliveries where id = p_id for update;
  if not found then return false; end if;
  -- Only the run holding the claim settles it. A late completion from a
  -- previous, lapsed attempt is ignored rather than overwriting the record.
  if v_row.status <> 'sending' then return false; end if;

  if p_outcome = 'sent' then
    update bolagio_message_deliveries set
      status = 'sent', provider = left(p_provider, 60), provider_message_id = left(p_provider_message_id, 200),
      sent_at = now(), claim_expires_at = null, last_error = null, next_attempt_at = null
    where id = p_id;
  elsif p_outcome in ('skipped','suppressed') then
    update bolagio_message_deliveries set
      status = p_outcome, provider = left(p_provider, 60), claim_expires_at = null, last_error = left(p_error, 400)
    where id = p_id;
  elsif p_outcome = 'failed' then
    update bolagio_message_deliveries set
      status = 'failed', failed_at = now(), claim_expires_at = null,
      provider = coalesce(left(p_provider, 60), provider),
      last_error = left(coalesce(p_error, 'unspecified'), 400),
      retryable = p_retryable and v_row.attempts < v_row.max_attempts,
      next_attempt_at = now() + make_interval(secs => least(3600, power(2, least(v_row.attempts, 8))::integer * 30))
    where id = p_id;
  else
    return false;
  end if;
  return true;
end $$;

comment on table bolagio_enquiries is
  'Enquiry ledger retained by rollback_20261217 (#17 rolled back). Records with personal data; never delete outside the retention policy. Re-applying #17 resumes it.';
comment on table bolagio_ops_events is
  'Operational events retained by rollback_20261217 (#17 rolled back). Append-only.';
comment on table bolagio_payment_fees is
  'Provider fees retained by rollback_20261217 (#17 rolled back). Append-only accounting evidence; re-applying #17 resumes it.';
