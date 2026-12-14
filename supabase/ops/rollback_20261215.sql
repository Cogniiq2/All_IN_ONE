-- ════════════════════════════════════════════════════════════════════════════
-- ROLLBACK of 20261215120000_payment_provider_neutrality.sql. ONE transaction:
--
--   psql "$DATABASE_URL" -1 -v ON_ERROR_STOP=1 -f supabase/ops/rollback_20261215.sql
--
-- Restores the PayPal-only finance checks and refund views and removes the
-- payment-attempt BEHAVIOUR (the open/bind/close functions and the capture
-- trigger). It does NOT drop `bolagio_payment_attempts`.
--
-- ── Payment-attempt history is kept ───────────────────────────────────────
-- Every attempt row — PayPal included — is a record of a payment order that
-- existed. The table, its rows, its RLS, its grants and its guard trigger
-- (no delete, fixed facts) all stay. Code from before #16 never reads it, so
-- it is inert; re-applying #16 reconciles the retained rows with whatever
-- happened while it was rolled back (closing, never re-opening or deleting).
-- Removing the table is a separate, explicitly authorised data deletion, and
-- only after it has been exported — never part of a rollback.
--
-- ── It REFUSES when Stripe money has been recorded ────────────────────────
-- If any intent, payment event, external operation, attempt or finance row
-- names Stripe, the first block raises and nothing is changed. Resolve those
-- records first (they are real money), or do not roll back.
--
-- ── What else stays ───────────────────────────────────────────────────────
-- The enum value `stripe` on `bolagio_external_provider`. PostgreSQL cannot
-- remove an enum value; with no row using it (checked below) it is inert.
--
-- Before running it: deploy an application version from before #16, because
-- the #16 code calls the functions this script removes.
-- ════════════════════════════════════════════════════════════════════════════
\set ON_ERROR_STOP on

do $$
begin
  if exists (select 1 from bolagio_booking_intents where payment_provider::text = 'stripe')
     or exists (select 1 from bolagio_payment_events where provider::text = 'stripe')
     or exists (select 1 from bolagio_external_operations where provider::text = 'stripe')
     or exists (select 1 from bolagio_finance_payments where source = 'stripe')
     or exists (select 1 from bolagio_finance_accounts where kind = 'stripe')
     or (to_regclass('public.bolagio_payment_attempts') is not null
         and exists (select 1 from bolagio_payment_attempts where provider::text = 'stripe')) then
    raise exception 'ROLLBACK REFUSED: Stripe records exist. They are payments; resolve them before removing Stripe support.';
  end if;
end $$;

-- Finance views and trigger function with #12's (20260927120000) PayPal-only
-- filters. The two columns #16 APPENDED to the refund view (`provider`,
-- `is_reversal`) stay: removing a column needs DROP VIEW, which would cascade
-- to `bolagio_finance_pipeline_status`. Readers that predate #16 never select
-- them, and with only PayPal rows they are constant.
create or replace view bolagio_finance_refund_events with (security_invoker = true) as
select e.id                                   as event_id,
       e.event_type,
       e.received_at,
       coalesce(e.event_time, e.received_at)  as occurred_at,
       case when e.event_type = 'PAYMENT.CAPTURE.REVERSED' then 'reversal:' || e.capture_id else e.capture_id end
                                              as provider_reference,
       e.amount_cents,
       e.currency,
       (select i.id from bolagio_booking_intents i
         where (e.reference is not null and i.reference = e.reference)
            or (e.order_id is not null and i.payment_order_id = e.order_id)
            or (e.event_type = 'PAYMENT.CAPTURE.REVERSED' and i.payment_capture_id = e.capture_id)
         order by (i.reference = e.reference) desc nulls last
         limit 1)                             as intent_id,
       e.provider::text                       as provider,
       (e.event_type = 'PAYMENT.CAPTURE.REVERSED') as is_reversal
from bolagio_payment_events e
where e.verification = 'verified'
  and e.event_type in ('PAYMENT.CAPTURE.REFUNDED', 'PAYMENT.CAPTURE.REVERSED')
  and e.capture_id is not null
  and coalesce(e.amount_cents, 0) > 0;

create or replace view bolagio_finance_ingestion_gaps with (security_invoker = true) as
select i.id as intent_id,
       i.reference,
       i.updated_at,
       (i.status::text in ('confirmed', 'paid', 'paid_unfinalized', 'finalizing', 'finalization_failed')
         and coalesce(i.quoted_total_cents, 0) > 0
         and not exists (select 1 from bolagio_finance_transactions t
                          where t.source_system = 'booking' and t.source_reference = 'booking:' || i.id::text))
         as revenue_missing,
       (i.payment_capture_id is not null and coalesce(i.paid_amount_cents, 0) > 0
         and i.payment_status::text in ('paid', 'partially_refunded', 'refunded', 'disputed')
         and not exists (select 1 from bolagio_finance_payments p
                          where p.source in ('paypal', 'other') and p.provider_reference = i.payment_capture_id))
         as capture_missing,
       (i.refund_state = 'completed' and i.refund_id is not null and coalesce(i.refunded_amount_cents, 0) > 0
         and not exists (select 1 from bolagio_finance_payments p
                          where p.source in ('paypal', 'other') and p.provider_reference = i.refund_id))
         as refund_missing,
       exists (select 1 from bolagio_finance_refund_events r
                where r.intent_id = i.id
                  and not exists (select 1 from bolagio_finance_payments p
                                   where p.source in ('paypal', 'other') and p.provider_reference = r.provider_reference))
         as refund_event_missing
from bolagio_booking_intents i;

create or replace function bolagio_finance_enqueue_on_payment_event()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_intent uuid;
begin
  if new.verification = 'verified'
     and new.event_type in ('PAYMENT.CAPTURE.REFUNDED', 'PAYMENT.CAPTURE.REVERSED')
     and new.capture_id is not null then
    begin
      select r.intent_id into v_intent from bolagio_finance_refund_events r where r.event_id = new.id;
      if v_intent is not null then
        perform bolagio_finance_enqueue(v_intent, 'refund_event');
      end if;
    exception when others then
      raise warning 'bolagio finance enqueue failed for payment event %: %', new.id, sqlerrm;
    end;
  end if;
  return null;
end $$;

alter table bolagio_finance_accounts drop constraint if exists bolagio_finance_accounts_kind_check;
alter table bolagio_finance_accounts add constraint bolagio_finance_accounts_kind_check
  check (kind in ('bank','paypal','cash','ota_wallet','other'));

alter table bolagio_finance_payments drop constraint if exists bolagio_finance_payments_source_check;
alter table bolagio_finance_payments add constraint bolagio_finance_payments_source_check
  check (source in ('paypal','booking_com_payout','bank','cash','manual','other'));

-- Attempts: behaviour goes, history stays (see the header).
drop trigger if exists bolagio_booking_intents_attempt_capture on bolagio_booking_intents;
drop function if exists bolagio_payment_attempt_on_capture();
drop function if exists bolagio_open_payment_attempt(uuid, bolagio_payment_provider, text);
drop function if exists bolagio_bind_payment_attempt(uuid, text);
drop function if exists bolagio_close_payment_attempt(uuid, text, text);
comment on table bolagio_payment_attempts is
  'Payment-attempt history retained by rollback_20261215 (#16 rolled back). Records; never delete. Re-applying #16 reconciles it.';
