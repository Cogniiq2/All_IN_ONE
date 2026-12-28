-- ════════════════════════════════════════════════════════════════════════════
-- BoLaGio — POST-MIGRATION VERIFICATION. Read-only.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/ops/verify.sql
--
-- Every check raises if it fails, so a non-zero exit is a failed verification.
-- It does not write. It does not call any provider.
-- ════════════════════════════════════════════════════════════════════════════

\set ON_ERROR_STOP on

create or replace function pg_temp.v_assert(p_ok boolean, p_what text) returns void language plpgsql as $$
begin
  if not p_ok then raise exception 'VERIFY FAILED: %', p_what; end if;
  raise notice 'ok — %', p_what;
end $$;

set client_min_messages = notice;

do $$ begin
  -- Tables
  perform pg_temp.v_assert(to_regclass('public.bolagio_units') is not null, 'bolagio_units exists');
  perform pg_temp.v_assert(to_regclass('public.bolagio_booking_intents') is not null, 'bolagio_booking_intents exists');
  perform pg_temp.v_assert(to_regclass('public.bolagio_outbox_events') is not null, 'bolagio_outbox_events exists');
  perform pg_temp.v_assert(to_regclass('public.bolagio_payment_events') is not null, 'bolagio_payment_events exists');
  perform pg_temp.v_assert(to_regclass('public.bolagio_external_operations') is not null, 'bolagio_external_operations exists');
  perform pg_temp.v_assert(to_regclass('public.bolagio_reconciliation_jobs') is not null, 'bolagio_reconciliation_jobs exists');
  perform pg_temp.v_assert(to_regclass('public.bolagio_operators') is not null, 'bolagio_operators exists');
  perform pg_temp.v_assert(to_regclass('public.bolagio_admin_audit_log') is not null, 'bolagio_admin_audit_log exists');
  perform pg_temp.v_assert(to_regclass('public.bolagio_scheduler_runs') is not null, 'bolagio_scheduler_runs exists');
  perform pg_temp.v_assert(to_regclass('public.bolagio_turnovers') is not null, 'bolagio_turnovers exists');
  perform pg_temp.v_assert(to_regclass('public.bolagio_guest_events') is not null, 'bolagio_guest_events exists');
  -- Views
  perform pg_temp.v_assert(to_regclass('public.bolagio_ops_attention') is not null, 'bolagio_ops_attention view exists');
  perform pg_temp.v_assert(to_regclass('public.bolagio_ops_queues') is not null, 'bolagio_ops_queues view exists');
  perform pg_temp.v_assert(to_regclass('public.bolagio_scheduler_status') is not null, 'bolagio_scheduler_status view exists');
  -- Columns
  perform pg_temp.v_assert(exists (select 1 from information_schema.columns where table_name='bolagio_units' and column_name='check_in_time'), 'bolagio_units.check_in_time exists');
  perform pg_temp.v_assert(exists (select 1 from information_schema.columns where table_name='bolagio_booking_intents' and column_name='payment_status'), 'bolagio_booking_intents.payment_status exists');
  -- Functions, by exact signature
  perform pg_temp.v_assert(to_regprocedure('bolagio_booking_transition(uuid,bolagio_booking_status,bolagio_booking_status,text,jsonb,text,text,jsonb)') is not null, 'bolagio_booking_transition has the expected signature');
  perform pg_temp.v_assert(to_regprocedure('bolagio_begin_external_operation(text,bolagio_external_provider,text,uuid,jsonb,boolean)') is not null, 'bolagio_begin_external_operation has the 6-argument signature');
  perform pg_temp.v_assert(to_regprocedure('bolagio_begin_external_operation(text,bolagio_external_provider,text,uuid,jsonb)') is null, 'the old 5-argument bolagio_begin_external_operation is gone');
  perform pg_temp.v_assert(to_regprocedure('bolagio_record_payment_capture(text,bolagio_payment_provider,text,text,integer,bpchar,text)') is not null, 'bolagio_record_payment_capture exists');
  perform pg_temp.v_assert(to_regprocedure('bolagio_sync_turnovers(integer,timestamptz)') is not null, 'bolagio_sync_turnovers has the clock parameter');
  perform pg_temp.v_assert(to_regprocedure('bolagio_emit_guest_events(integer,integer,integer,timestamptz)') is not null, 'bolagio_emit_guest_events has the clock parameter');
  -- Platform completion (2026-09-21)
  perform pg_temp.v_assert(to_regclass('public.bolagio_message_deliveries') is not null, 'bolagio_message_deliveries exists');
  perform pg_temp.v_assert(to_regclass('public.bolagio_turnover_events') is not null, 'bolagio_turnover_events exists');
  perform pg_temp.v_assert(to_regclass('public.bolagio_integration_health') is not null, 'bolagio_integration_health exists');
  perform pg_temp.v_assert(to_regclass('public.bolagio_invoice_sequences') is not null, 'bolagio_invoice_sequences exists');
  perform pg_temp.v_assert(exists (select 1 from information_schema.columns where table_name='bolagio_booking_intents' and column_name='refund_state'), 'bolagio_booking_intents.refund_state exists');
  perform pg_temp.v_assert(exists (select 1 from information_schema.columns where table_name='bolagio_units' and column_name='prearrival_days'), 'bolagio_units.prearrival_days exists');
  perform pg_temp.v_assert(to_regprocedure('bolagio_request_cancellation(uuid,text,text,boolean,integer,text)') is not null, 'bolagio_request_cancellation exists');
  perform pg_temp.v_assert(to_regprocedure('bolagio_record_refund_outcome(uuid,text,text,integer,text,text,text)') is not null, 'bolagio_record_refund_outcome exists');
  perform pg_temp.v_assert(to_regprocedure('bolagio_begin_message_delivery(text,text,text,text,text,text,text,text,uuid,integer,integer)') is not null, 'bolagio_begin_message_delivery exists');
  perform pg_temp.v_assert(to_regprocedure('bolagio_set_turnover_status(uuid,text,text,text)') is not null, 'bolagio_set_turnover_status exists');
  perform pg_temp.v_assert(exists (select 1 from pg_constraint where conname='bolagio_refund_completed_evidence'), 'refund_completed requires provider evidence (constraint present)');
  perform pg_temp.v_assert(exists (select 1 from pg_constraint where conname='bolagio_refund_requires_authorization'), 'a refund requires an authorised cancellation (constraint present)');
  -- Finance foundation (2026-09-22)
  -- Conditional: the ops check verifies intermediate states in which 20260922 is rolled back.
  if to_regclass('public.bolagio_finance_transactions') is not null then
    perform pg_temp.v_assert(to_regclass('public.bolagio_finance_transactions') is not null, 'bolagio_finance_transactions exists');
    perform pg_temp.v_assert(to_regclass('public.bolagio_finance_transaction_lines') is not null, 'bolagio_finance_transaction_lines exists');
    perform pg_temp.v_assert(to_regclass('public.bolagio_finance_payments') is not null, 'bolagio_finance_payments exists');
    perform pg_temp.v_assert(to_regclass('public.bolagio_finance_documents') is not null, 'bolagio_finance_documents exists');
    perform pg_temp.v_assert(to_regclass('public.bolagio_finance_tax_periods') is not null, 'bolagio_finance_tax_periods exists');
    perform pg_temp.v_assert(to_regclass('public.bolagio_minibar_movements') is not null, 'bolagio_minibar_movements exists');
    perform pg_temp.v_assert(to_regclass('public.bolagio_finance_vat_monthly') is not null, 'bolagio_finance_vat_monthly view exists');
    perform pg_temp.v_assert(to_regprocedure('bolagio_finance_post_transaction(jsonb,jsonb,text)') is not null, 'bolagio_finance_post_transaction exists');
    perform pg_temp.v_assert(to_regprocedure('bolagio_finance_reverse_transaction(uuid,text,text,date)') is not null, 'bolagio_finance_reverse_transaction exists');
    perform pg_temp.v_assert(to_regprocedure('bolagio_finance_set_period_status(text,text,text,boolean,text)') is not null, 'bolagio_finance_set_period_status exists');
    perform pg_temp.v_assert((select count(*) from bolagio_finance_tax_codes where code in ('DE_ACCOMMODATION_REDUCED','DE_STANDARD','DE_REVERSE_CHARGE','DE_REVIEW_REQUIRED')) = 4, 'the core tax codes are seeded');
    perform pg_temp.v_assert(exists (select 1 from bolagio_finance_tax_rates where tax_type = 'gewst_hebesatz'), 'a trade-tax Hebesatz row exists (review flag tells whether it is confirmed)');
    perform pg_temp.v_assert(not exists (select 1 from bolagio_finance_transactions where gross_cents <> net_cents + vat_cents), 'no transaction violates gross = net + VAT');
    perform pg_temp.v_assert(not exists (
      select 1 from bolagio_finance_transactions t
      join (select transaction_id, sum(net_cents) n, sum(vat_cents) v, sum(gross_cents) g from bolagio_finance_transaction_lines group by 1) s on s.transaction_id = t.id
      where t.net_cents <> s.n or t.vat_cents <> s.v or t.gross_cents <> s.g), 'every header total equals the sum of its lines');
    perform pg_temp.v_assert(not exists (select 1 from bolagio_finance_transactions where status = 'reversed' and reversed_by is null), 'every reversed transaction names its reversal');
    perform pg_temp.v_assert(not exists (select 1 from bolagio_finance_transaction_lines where tax_code = 'DE_REVIEW_REQUIRED' and classification not in ('needs_review','suggested')), 'no review-required line is marked verified');
    raise notice 'ok — finance (20260922) verified';
  else
    raise notice 'finance (20260922) is not applied: finance assertions skipped';
  end if;
  if to_regclass('public.bolagio_finance_ota_settlements') is not null then
    perform pg_temp.v_assert(to_regprocedure('bolagio_finance_record_ota_settlement(jsonb,text)') is not null, 'bolagio_finance_record_ota_settlement exists');
    perform pg_temp.v_assert(to_regprocedure('bolagio_finance_accept_ota_amendment(uuid,text,text)') is not null, 'bolagio_finance_accept_ota_amendment exists');
    perform pg_temp.v_assert(exists (select 1 from pg_indexes where indexname = 'bolagio_finance_ota_settlements_current_uq'), 'one current settlement line per identity');
    perform pg_temp.v_assert(exists (select 1 from pg_trigger where tgname = 'bolagio_finance_ota_settlement_guard'), 'the settlement guard trigger is present');
    perform pg_temp.v_assert(not exists (select 1 from bolagio_finance_ota_settlements where net_cents <> gross_cents - commission_cents - payment_service_fee_cents), 'every settlement line balances: gross − commission − fee = net');
    perform pg_temp.v_assert(not exists (select 1 from bolagio_finance_ota_settlements where amendment_state = 'current' group by identity_key having count(*) > 1), 'no settlement identity has two current lines');
    perform pg_temp.v_assert(not exists (select 1 from bolagio_finance_ota_settlements s where not exists (select 1 from bolagio_finance_ota_payouts p where p.provider = s.provider and p.payout_id = s.payout_id)), 'every settlement line belongs to a recorded payout');
    perform pg_temp.v_assert(not exists (select 1 from bolagio_finance_payments p join bolagio_finance_ota_payouts o on o.payout_id = p.provider_reference where p.source = 'booking_com_payout' and o.bank_payment_id is not null), 'no Booking.com payout is both a provider payment and linked to a bank receipt');
    raise notice 'ok — Booking.com finance statement (20260926) verified';
  else
    raise notice 'Booking.com finance statement (20260926) is not applied: its assertions skipped';
  end if;
  if to_regclass('public.bolagio_finance_ingestion_queue') is not null then
    perform pg_temp.v_assert(exists (select 1 from pg_trigger where tgname = 'bolagio_booking_intents_finance_enqueue'), 'booking state changes queue finance work (trigger present)');
    perform pg_temp.v_assert(exists (select 1 from pg_trigger where tgname = 'bolagio_payment_events_finance_enqueue'), 'verified refund events queue finance work (trigger present)');
    perform pg_temp.v_assert(to_regprocedure('bolagio_finance_enqueue_missing(boolean,integer)') is not null, 'bolagio_finance_enqueue_missing exists');
    perform pg_temp.v_assert(to_regprocedure('bolagio_finance_claim_ingestion(text,integer)') is not null, 'bolagio_finance_claim_ingestion exists');
    perform pg_temp.v_assert(to_regprocedure('bolagio_finance_settle_ingestion(uuid,timestamptz,boolean,text)') is not null, 'bolagio_finance_settle_ingestion exists');
    perform pg_temp.v_assert(to_regclass('public.bolagio_finance_pipeline_status') is not null, 'the finance pipeline status view exists');
    perform pg_temp.v_assert(not has_table_privilege('anon', 'bolagio_finance_pipeline_status', 'select'), 'the browser cannot read the pipeline status');
    raise notice 'ok — finance ingestion pipeline (20260927) verified';
  else
    raise notice 'finance ingestion pipeline (20260927) is not applied: its assertions skipped';
  end if;
  if exists (select 1 from information_schema.columns where table_name = 'bolagio_booking_intents' and column_name = 'bedroom_package') then
    perform pg_temp.v_assert(exists (select 1 from pg_constraint where conname = 'bolagio_intent_bedroom_package_value'), 'bedroom_package accepts only the two packages');
    perform pg_temp.v_assert(exists (select 1 from pg_constraint where conname = 'bolagio_intent_bedroom_package_party'), 'one_bedroom is held to two guests by the database');
    perform pg_temp.v_assert(exists (select 1 from information_schema.columns where table_name = 'bolagio_booking_intents' and column_name = 'beds24_offer_id'), 'intents record the Beds24 offer');
    perform pg_temp.v_assert(exists (select 1 from information_schema.columns where table_name = 'bolagio_reservations' and column_name = 'bedroom_package'), 'imported reservations carry the bedroom package');
    raise notice 'ok — bedroom package (20261012) verified';
  else
    raise notice 'bedroom package (20261012) is not applied: its assertions skipped';
  end if;
  perform pg_temp.v_assert(not exists (
    select 1 from bolagio_booking_intents where refund_state = 'completed' and (refund_id is null or refunded_amount_cents <= 0)), 'no completed refund without evidence');
  perform pg_temp.v_assert(not exists (
    select 1 from bolagio_booking_intents where status in ('releasing','released','cancelled')
      and payment_status in ('paid','partially_refunded','disputed') and cancellation_authorized_by is null
      and cancellation_requested_at is not null), 'no released paid booking without an authorised cancellation');
  perform pg_temp.v_assert(to_regprocedure('bolagio_record_scheduler_run(text,timestamptz,boolean,jsonb,text,text)') is not null, 'bolagio_record_scheduler_run exists');
  -- Transition semantics
  perform pg_temp.v_assert(bolagio_payment_transition_allowed('denied','paid'), 'denied -> paid is legal');
  perform pg_temp.v_assert(not bolagio_payment_transition_allowed('paid','order_created'), 'paid -> order_created is illegal');
  perform pg_temp.v_assert(not bolagio_transition_allowed('confirmed','cancelled'), 'confirmed -> cancelled is illegal');
  perform pg_temp.v_assert(bolagio_transition_allowed('expired','paid'), 'expired -> paid is legal');
  perform pg_temp.v_assert(bolagio_status_reserves('release_failed') and bolagio_status_reserves('manual_review') and bolagio_status_reserves('expired') and bolagio_status_reserves('payment_failed'), 'failure states still reserve');
  perform pg_temp.v_assert(not bolagio_status_reserves('released') and not bolagio_status_reserves('cancelled'), 'released/cancelled do not reserve');
  -- Constraints and triggers
  perform pg_temp.v_assert(exists (select 1 from pg_constraint where conname='bolagio_booking_intents_no_overlap'), 'the no-overlap exclusion constraint is present');
  perform pg_temp.v_assert(exists (select 1 from pg_trigger where tgname='bolagio_booking_intents_status_guard'), 'the status guard trigger is present');
  perform pg_temp.v_assert(exists (select 1 from pg_indexes where indexname='bolagio_booking_intents_hold_idx' and indexdef like '%payment_failed%'), 'the hold-sweep index covers payment_failed');
  perform pg_temp.v_assert(exists (select 1 from pg_indexes where indexname='bolagio_reconciliation_open_uq'), 'one open reconciliation job per (intent, reason)');
  -- RLS on every bolagio_ table, no policies, no browser grants
  perform pg_temp.v_assert(not exists (
    select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind='r' and c.relname like 'bolagio\_%' and not c.relrowsecurity), 'RLS enabled on every bolagio_ table');
  perform pg_temp.v_assert(not exists (select 1 from pg_policies where schemaname='public' and tablename like 'bolagio\_%'), 'no policy on any bolagio_ table');
  perform pg_temp.v_assert(not exists (
    select 1 from information_schema.role_table_grants
    where table_schema='public' and table_name like 'bolagio\_%' and grantee in ('anon','authenticated')), 'anon/authenticated hold no privilege on bolagio_ tables');
  -- Command functions are not executable by browser roles
  perform pg_temp.v_assert(not has_function_privilege('anon', 'bolagio_booking_transition(uuid,bolagio_booking_status,bolagio_booking_status,text,jsonb,text,text,jsonb)', 'execute'), 'anon cannot execute bolagio_booking_transition');
  perform pg_temp.v_assert(not has_function_privilege('authenticated', 'bolagio_record_payment_capture(text,bolagio_payment_provider,text,text,integer,bpchar,text)', 'execute'), 'authenticated cannot execute bolagio_record_payment_capture');
  perform pg_temp.v_assert(has_function_privilege('service_role', 'bolagio_begin_external_operation(text,bolagio_external_provider,text,uuid,jsonb,boolean)', 'execute'), 'service_role can execute bolagio_begin_external_operation');
  perform pg_temp.v_assert(not exists (
    select 1 from information_schema.role_routine_grants
    where routine_schema = 'public' and (routine_name like 'bolagio\_finance\_%' or routine_name like 'bolagio\_minibar\_%')
      and grantee in ('PUBLIC', 'anon', 'authenticated') and privilege_type = 'EXECUTE'), 'no finance function is executable by PUBLIC, anon or authenticated');
  -- Data integrity
  perform pg_temp.v_assert(not exists (
    select 1 from bolagio_booking_intents where payment_capture_id is not null group by payment_capture_id having count(*) > 1), 'no capture id is shared by two bookings');
  perform pg_temp.v_assert(not exists (
    select 1 from bolagio_booking_intents where beds24_booking_id is not null group by beds24_booking_id having count(*) > 1), 'no Beds24 booking id is shared by two bookings');
  perform pg_temp.v_assert(not exists (
    select 1 from bolagio_booking_intents where status = 'confirmed' and source = 'direct' and payment_status not in ('paid','partially_refunded','disputed','refunded')), 'no direct confirmed booking without a settled payment');
  perform pg_temp.v_assert(not exists (
    select 1 from bolagio_units where is_bookable and not exists (
      select 1 from bolagio_unit_integrations i where i.unit_id = bolagio_units.id and i.enabled)), 'no bookable unit lacks an enabled provider mapping');

  -- ── Canonical reservations (20260923) ───────────────────────────────────
  perform pg_temp.v_assert(to_regclass('public.bolagio_reservations') is not null, 'bolagio_reservations exists');
  perform pg_temp.v_assert(exists (select 1 from pg_type where typname='bolagio_reservation_source'), 'bolagio_reservation_source type exists');
  perform pg_temp.v_assert(exists (select 1 from pg_type where typname='bolagio_reservation_class'), 'bolagio_reservation_class type exists');
  perform pg_temp.v_assert(exists (select 1 from pg_indexes where indexname='bolagio_reservations_provider_uq'), 'one row per (provider, external booking id)');
  perform pg_temp.v_assert(exists (
    select 1 from information_schema.columns
    where table_name='bolagio_reservations' and column_name='total_amount_cents' and data_type='integer'), 'reservation amounts are integer cents, never a float');
  perform pg_temp.v_assert(exists (
    select 1 from information_schema.columns
    where table_name='bolagio_reservations' and column_name='stay_range'), 'reservations carry the half-open stay range');
  -- The scheduler check must ACCEPT the new job and still accept the old ones.
  perform pg_temp.v_assert(
    pg_get_constraintdef((select oid from pg_constraint where conname='bolagio_scheduler_runs_job_check')) like '%reservation_sync%',
    'the scheduler heartbeat accepts reservation_sync');
  perform pg_temp.v_assert(not exists (
    select 1 from bolagio_reservations where check_out <= check_in), 'no reservation has a departure at or before its arrival');
  perform pg_temp.v_assert(not exists (
    select 1 from bolagio_reservations group by provider, external_booking_id having count(*) > 1), 'no provider booking id appears twice');
end $$;

\echo ''
\echo '── 20261014 channel turnovers (verified when applied) ──'
do $$ begin
  if to_regprocedure('bolagio_sync_channel_turnovers(integer,timestamptz)') is null then
    raise notice 'info — 20261014120000_channel_turnovers not applied: its assertions skipped';
    return;
  end if;
  perform pg_temp.v_assert(exists (select 1 from information_schema.columns where table_name = 'bolagio_turnovers' and column_name = 'reservation_id'), '20261014 bolagio_turnovers.reservation_id exists');
  perform pg_temp.v_assert((select is_nullable from information_schema.columns where table_name = 'bolagio_turnovers' and column_name = 'intent_id') = 'YES', '20261014 intent_id is nullable');
  perform pg_temp.v_assert(exists (select 1 from pg_constraint where conname = 'bolagio_turnovers_origin_check'), '20261014 exactly-one-origin check exists');
  perform pg_temp.v_assert(exists (select 1 from pg_indexes where indexname = 'bolagio_turnovers_reservation_uq'), '20261014 one turnover per reservation');
  perform pg_temp.v_assert(not exists (select 1 from bolagio_turnovers where (intent_id is null) = (reservation_id is null)), '20261014 every turnover has exactly one origin');
  perform pg_temp.v_assert(not exists (select 1 from bolagio_turnovers t join bolagio_turnovers o on o.unit_id = t.unit_id and o.departure = t.departure and o.id <> t.id where t.reservation_id is not null and o.intent_id is not null and t.status <> 'void' and o.status <> 'void'), '20261014 no stay is derived twice');
  perform pg_temp.v_assert(has_function_privilege('service_role', 'bolagio_sync_channel_turnovers(integer,timestamptz)', 'execute') and not has_function_privilege('anon', 'bolagio_sync_channel_turnovers(integer,timestamptz)', 'execute'), '20261014 bolagio_sync_channel_turnovers: service_role, not anon');
end $$;

\echo ''
\echo '── 20261214 commercial policies (verified when applied) ──'
do $$ begin
  if to_regclass('public.bolagio_commercial_policies') is null then
    raise notice 'info — 20261214120000_commercial_policies not applied: its assertions skipped';
    return;
  end if;
  perform pg_temp.v_assert(exists (select 1 from pg_indexes where indexname = 'bolagio_commercial_policies_one_active'), '20261214 one active version per policy family');
  perform pg_temp.v_assert(exists (select 1 from pg_trigger where tgname = 'bolagio_commercial_policy_guard'), '20261214 lifecycle guard trigger exists');
  perform pg_temp.v_assert((select relrowsecurity from pg_class where oid = 'public.bolagio_commercial_policies'::regclass), '20261214 RLS on bolagio_commercial_policies');
  perform pg_temp.v_assert(not has_table_privilege('anon', 'public.bolagio_commercial_policies', 'select'), '20261214 anon cannot read commercial policies');
  perform pg_temp.v_assert(has_function_privilege('service_role', 'bolagio_activate_commercial_policy(uuid,text)', 'execute') and not has_function_privilege('anon', 'bolagio_activate_commercial_policy(uuid,text)', 'execute'), '20261214 bolagio_activate_commercial_policy: service_role, not anon');
  perform pg_temp.v_assert(not exists (select 1 from bolagio_commercial_policies where status <> 'draft' and status <> 'retired' and approved_at is null), '20261214 every approved, active or suspended version names its approval');
  perform pg_temp.v_assert(not exists (select 1 from bolagio_commercial_policies group by policy_key having count(*) filter (where status = 'active') > 1), '20261214 never two active versions in one family');
end $$;

\echo ''
\echo '── 20261215 payment provider neutrality (verified when applied) ──'
do $$ begin
  if to_regprocedure('public.bolagio_open_payment_attempt(uuid,bolagio_payment_provider,text)') is null then
    raise notice 'info — 20261215120000_payment_provider_neutrality not applied: its assertions skipped';
    return;
  end if;
  perform pg_temp.v_assert(exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'bolagio_external_provider' and e.enumlabel = 'stripe'), '20261215 bolagio_external_provider has stripe');
  perform pg_temp.v_assert(exists (select 1 from pg_indexes where indexname = 'bolagio_payment_attempts_one_open'), '20261215 one open payment attempt per booking');
  perform pg_temp.v_assert(not exists (select 1 from bolagio_payment_attempts where state = 'open' group by intent_id having count(*) > 1), '20261215 no booking has two open attempts');
  perform pg_temp.v_assert(exists (select 1 from pg_trigger where tgname = 'bolagio_payment_attempt_guard'), '20261215 attempt guard trigger exists');
  perform pg_temp.v_assert(exists (select 1 from pg_trigger where tgname = 'bolagio_booking_intents_attempt_capture'), '20261215 capture closes its attempt');
  perform pg_temp.v_assert((select relrowsecurity from pg_class where oid = 'public.bolagio_payment_attempts'::regclass), '20261215 RLS on bolagio_payment_attempts');
  perform pg_temp.v_assert(not has_table_privilege('anon', 'public.bolagio_payment_attempts', 'select'), '20261215 anon cannot read payment attempts');
  perform pg_temp.v_assert(has_function_privilege('service_role', 'bolagio_open_payment_attempt(uuid,bolagio_payment_provider,text)', 'execute') and not has_function_privilege('anon', 'bolagio_open_payment_attempt(uuid,bolagio_payment_provider,text)', 'execute'), '20261215 bolagio_open_payment_attempt: service_role, not anon');
  perform pg_temp.v_assert(pg_get_constraintdef((select oid from pg_constraint where conname = 'bolagio_finance_payments_source_check')) like '%stripe%', '20261215 finance payments accept source stripe');
  perform pg_temp.v_assert(exists (select 1 from information_schema.columns where table_name = 'bolagio_finance_refund_events' and column_name = 'is_reversal'), '20261215 refund evidence view knows reversals per provider');
end $$;

\echo ''
\echo '── 20261217 operations platform (verified when applied) ──'
do $$
declare fn text;
begin
  if to_regprocedure('public.bolagio_enquiry_record(jsonb)') is null then
    raise notice 'info — 20261217120000_operations_platform not applied: its assertions skipped';
    return;
  end if;
  -- I-02: every SQL function written before #17 without one now has a pinned search_path.
  foreach fn in array array[
    'bolagio_touch_updated_at()', 'bolagio_finance_append_only()', 'bolagio_finance_tax_adjustment_guard()',
    'bolagio_finance_document_guard()', 'bolagio_finance_payment_guard()', 'bolagio_status_reserves(bolagio_booking_status)',
    'bolagio_transition_allowed(bolagio_booking_status,bolagio_booking_status)',
    'bolagio_payment_transition_allowed(bolagio_payment_status,bolagio_payment_status)',
    'bolagio_booking_status_guard()', 'bolagio_finance_period_key(date)', 'bolagio_finance_invoice_guard()'] loop
    perform pg_temp.v_assert(coalesce((select proconfig from pg_proc where oid = to_regprocedure(fn)::oid), '{}') @> array['search_path=public, pg_temp'],
      '20261217 ' || fn || ' has a pinned search_path');
  end loop;
  -- C-06: the operator audit log, the ops event ledger and enquiry notes are append-only for service_role.
  perform pg_temp.v_assert(not has_table_privilege('service_role', 'public.bolagio_admin_audit_log', 'update') and not has_table_privilege('service_role', 'public.bolagio_admin_audit_log', 'delete'), '20261217 service_role cannot rewrite the operator audit log');
  perform pg_temp.v_assert(not has_table_privilege('service_role', 'public.bolagio_ops_events', 'update') and not has_table_privilege('service_role', 'public.bolagio_ops_events', 'delete'), '20261217 ops events are append-only');
  perform pg_temp.v_assert(exists (select 1 from pg_trigger where tgname = 'bolagio_enquiry_notes_append_only'), '20261217 enquiry notes are append-only');
  -- R-01, R-02
  perform pg_temp.v_assert(pg_get_functiondef('bolagio_record_refund_outcome(uuid,text,text,integer,text,text,text)'::regprocedure) like '%REFUND_AMOUNT_MISMATCH%', '20261217 refund evidence must match the decided amount');
  perform pg_temp.v_assert(pg_get_functiondef('bolagio_claim_reconciliation_jobs(text,integer)'::regprocedure) like '%10 minutes%', '20261217 stale reconciliation claims are reclaimed');
  perform pg_temp.v_assert(pg_get_functiondef('bolagio_claim_payment_events(text,integer)'::regprocedure) like '%10 minutes%', '20261217 stale payment-event claims are reclaimed');
  -- Incidents, enquiries, deliveries
  perform pg_temp.v_assert(exists (select 1 from pg_indexes where indexname = 'bolagio_incidents_open_dedupe'), '20261217 one open incident per dedupe key');
  perform pg_temp.v_assert(to_regprocedure('bolagio_claim_outbox_events_for(text,integer,integer,text[],text[])') is not null and not has_function_privilege('anon', 'bolagio_claim_outbox_events_for(text,integer,integer,text[],text[])', 'execute'), '20261217 the n8n audience claim exists and is service_role only');
  perform pg_temp.v_assert(not exists (select 1 from bolagio_incidents where resolved_at is null group by dedupe_key having count(*) > 1), '20261217 no condition has two open incidents');
  perform pg_temp.v_assert(exists (select 1 from pg_constraint where conname = 'bolagio_enquiries_dedupe_key_key'), '20261217 one enquiry per dedupe key');
  perform pg_temp.v_assert(exists (select 1 from information_schema.columns where table_name = 'bolagio_message_deliveries' and column_name = 'delivery_state'), '20261217 deliveries carry a delivery state');
  -- Grants
  perform pg_temp.v_assert(not exists (
    select 1 from unnest(array['bolagio_enquiries','bolagio_enquiry_notes','bolagio_mail_events','bolagio_ops_events','bolagio_incidents','bolagio_heartbeats']) t
     where not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass)
        or has_table_privilege('anon', 'public.' || t, 'select') or has_table_privilege('authenticated', 'public.' || t, 'select')
        or has_table_privilege('anon', 'public.' || t, 'insert') or has_table_privilege('authenticated', 'public.' || t, 'insert')),
    '20261217 RLS on, and nothing for anon/authenticated, on every new table');
  perform pg_temp.v_assert(has_function_privilege('service_role', 'bolagio_enquiry_record(jsonb)', 'execute') and not has_function_privilege('anon', 'bolagio_enquiry_record(jsonb)', 'execute') and not has_function_privilege('authenticated', 'bolagio_enquiry_record(jsonb)', 'execute'), '20261217 bolagio_enquiry_record: service_role only');
  perform pg_temp.v_assert(has_function_privilege('service_role', 'bolagio_observe_incident(text,text,text,text,text)', 'execute') and not has_function_privilege('anon', 'bolagio_observe_incident(text,text,text,text,text)', 'execute') and not has_function_privilege('authenticated', 'bolagio_observe_incident(text,text,text,text,text)', 'execute'), '20261217 bolagio_observe_incident: service_role only');
  -- WP-G: the application mail sender, provider fees, incident pages
  foreach fn in array array['bolagio_claim_enquiry_deliveries(text,integer,integer,text[])', 'bolagio_enqueue_payment_fee_requests(integer)',
    'bolagio_claim_payment_fee_requests(text,integer,integer)', 'bolagio_record_payment_fee(jsonb)', 'bolagio_defer_payment_fee_request(text,text,boolean)'] loop
    perform pg_temp.v_assert(to_regprocedure(fn) is not null and has_function_privilege('service_role', fn, 'execute')
      and not has_function_privilege('anon', fn, 'execute') and not has_function_privilege('authenticated', fn, 'execute'), '20261217 ' || fn || ': service_role only');
  end loop;
  perform pg_temp.v_assert(pg_get_functiondef('bolagio_claim_enquiry_deliveries(text,integer,integer,text[])'::regprocedure) like '%skip locked%', '20261217 the mail sender''s lease uses SKIP LOCKED');
  perform pg_temp.v_assert(pg_get_functiondef('bolagio_requeue_message_delivery(uuid,text)'::regprocedure) like '%''queued''%', '20261217 a requeued delivery is queued again (not shown dead)');
  perform pg_temp.v_assert(not has_table_privilege('service_role', 'public.bolagio_payment_fees', 'update') and not has_table_privilege('service_role', 'public.bolagio_payment_fees', 'delete')
    and exists (select 1 from pg_trigger where tgname = 'bolagio_payment_fees_append_only'), '20261217 provider fees are append-only');
  perform pg_temp.v_assert(exists (select 1 from pg_constraint where conname = 'bolagio_payment_fees_idempotency_key_key'), '20261217 one fee row per provider figure');
  perform pg_temp.v_assert(not exists (select 1 from bolagio_payment_fees where basis <> 'verified'), '20261217 every stored fee is a verified provider figure');
  perform pg_temp.v_assert(exists (select 1 from information_schema.columns where table_name = 'bolagio_incidents' and column_name = 'last_paged_at'), '20261217 incidents record the last delivered page');
  perform pg_temp.v_assert(not exists (
    select 1 from unnest(array['bolagio_payment_fees','bolagio_payment_fee_requests']) t
     where not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass)
        or has_table_privilege('anon', 'public.' || t, 'select') or has_table_privilege('authenticated', 'public.' || t, 'select')),
    '20261217 RLS on, and nothing for anon/authenticated, on the fee tables');
end $$;

\echo ''
\echo '── 20261228: guest mail and payment recovery (verified when applied) ──'
do $$
declare fn text;
begin
  if to_regprocedure('public.bolagio_record_dispute(uuid,text,text,text,integer,text,text)') is null then
    raise notice 'info — 20261228 20261228120000_guest_mail_and_payment_recovery not applied: its assertions skipped';
    return;
  end if;
  foreach fn in array array['bolagio_queue_guest_mail_event()', 'bolagio_defer_outbox_event(uuid,text,timestamptz,text)',
    'bolagio_settle_unconfirmed_deliveries()', 'bolagio_record_external_refund(uuid,text,integer,text,text)',
    'bolagio_record_dispute(uuid,text,text,text,integer,text,text)', 'bolagio_record_incident_page(uuid,timestamptz)',
    'bolagio_store_paypal_fees(integer)'] loop
    perform pg_temp.v_assert(has_function_privilege('service_role', 'public.' || fn, 'execute')
      and not has_function_privilege('anon', 'public.' || fn, 'execute') and not has_function_privilege('authenticated', 'public.' || fn, 'execute'),
      '20261228 ' || fn || ': service_role only');
  end loop;
  perform pg_temp.v_assert(exists (select 1 from pg_trigger where tgname = 'bolagio_booking_intents_guest_mail' and tgrelid = 'public.bolagio_booking_intents'::regclass), '20261228 guest mail events are queued with the change');
  -- #17 re-applied AFTER #18 would silently restore the older bodies.
  perform pg_temp.v_assert(pg_get_functiondef('public.bolagio_record_refund_outcome(uuid,text,text,integer,text,text,text)'::regprocedure) like '%EXTERNAL_REFUND_ALREADY_RECORDED%'
    and pg_get_functiondef('public.bolagio_requeue_message_delivery(uuid,text)'::regprocedure) like '%bolagio_outbox_events%', '20261228 is the last migration that defined its functions (re-apply it after #17)');
  perform pg_temp.v_assert(pg_get_functiondef('public.bolagio_begin_refund(uuid,text)'::regprocedure) like '%PAYMENT_DISPUTED%', '20261228 no refund while a dispute is open');
  perform pg_temp.v_assert(pg_get_constraintdef((select oid from pg_constraint where conname = 'bolagio_scheduler_runs_job_check')) like '%hold_sweep%', '20261228 the hold sweep has a heartbeat');
  perform pg_temp.v_assert(not exists (select 1 from bolagio_booking_intents where paid_amount_cents is not null and refunded_amount_cents + external_refunded_cents > paid_amount_cents), '20261228 no booking has been refunded more than was paid');
end $$;

\echo ''
\echo '── Operational snapshot (informational) ────────────────────────────────'
select * from bolagio_ops_queues order by 1,2;
select job, ok, finished_at, error from bolagio_scheduler_status order by job;
select count(*) as attention_rows, min(severity) as worst_severity from bolagio_ops_attention;
select source, status_class, count(*) as reservations from bolagio_reservations group by source, status_class order by 1, 2;
\echo '════════ verification passed ════════'
