-- ════════════════════════════════════════════════════════════════════════════
-- PAYMENT PROVIDER NEUTRALITY — Stripe next to PayPal, one payable attempt.
-- docs/booking-platform/adr-001-payments.md
--
-- Three things, all additive:
--
--   1. `stripe` joins `bolagio_external_provider`, so the external-operation
--      ledger and the verified-event inbox can hold Stripe calls and events.
--      (`bolagio_payment_provider` has carried `stripe` since #1.)
--
--   2. `bolagio_payment_attempts` — every provider order / PaymentIntent ever
--      opened for a booking, with the amount it was opened for. A partial
--      unique index allows AT MOST ONE OPEN ATTEMPT PER BOOKING. Switching from
--      card to PayPal (or back) therefore has to close the previous attempt
--      first, in the database, before a second payable object can exist.
--      The capture validation (`bolagio_record_payment_capture`) is NOT
--      changed: it already refuses any capture whose order is not the intent's
--      current `payment_order_id`, which is the attempt this table says is
--      open. A trigger marks that attempt `captured` in the same transaction.
--
--   3. Finance accepts `stripe` as a payment source and account kind, and the
--      refund-evidence view learns Stripe's refund and dispute events.
--
-- What this migration deliberately does NOT do: change a booking status,
-- touch `bolagio_record_payment_capture`, or write any provider value into
-- an existing row. The backfill only INSERTS attempt rows describing orders
-- that already exist on intents.
--
-- `alter type … add value` cannot be USED in the transaction that adds it,
-- so nothing below compares a `bolagio_external_provider` to the literal
-- 'stripe'; the views compare `provider::text`.
--
-- Rollback: supabase/ops/rollback_20261215.sql (refuses once Stripe money has
-- been recorded — a rollback must never orphan a payment). The rollback KEEPS
-- bolagio_payment_attempts and every row in it; re-applying this file
-- reconciles the retained rows (see the block before the backfill).
-- ════════════════════════════════════════════════════════════════════════════

-- ── 1. Provider enum ──────────────────────────────────────────────────────
alter type bolagio_external_provider add value if not exists 'stripe';

-- ── 2. Payment attempts ───────────────────────────────────────────────────
create table if not exists bolagio_payment_attempts (
  id                  uuid primary key default gen_random_uuid(),
  intent_id           uuid not null references bolagio_booking_intents(id) on delete restrict,
  provider            bolagio_payment_provider not null,
  -- PayPal order id or Stripe PaymentIntent id. Null between "attempt opened"
  -- and "provider answered"; once set it never changes (trigger below).
  provider_object_id  text check (provider_object_id is null or length(provider_object_id) between 3 and 200),
  -- The quote this attempt charges. Amount and currency are copied from the
  -- intent by `bolagio_open_payment_attempt`; there is no parameter for them.
  quote_hash          text not null check (length(quote_hash) between 1 and 128),
  amount_cents        integer not null check (amount_cents > 0),
  currency            char(3) not null check (currency ~ '^[A-Z]{3}$'),
  state               text not null default 'open'
                        check (state in ('open','superseded','captured','failed','cancelled','expired')),
  close_reason        text check (close_reason is null or length(close_reason) <= 200),
  opened_at           timestamptz not null default now(),
  closed_at           timestamptz,
  updated_at          timestamptz not null default now(),
  constraint bolagio_payment_attempts_closed_shape
    check ((state = 'open') = (closed_at is null))
);

-- THE rule: one payable attempt per booking.
create unique index if not exists bolagio_payment_attempts_one_open
  on bolagio_payment_attempts (intent_id) where state = 'open';
-- A provider object belongs to exactly one attempt.
create unique index if not exists bolagio_payment_attempts_object
  on bolagio_payment_attempts (provider, provider_object_id) where provider_object_id is not null;
create index if not exists bolagio_payment_attempts_intent
  on bolagio_payment_attempts (intent_id, opened_at desc);

alter table bolagio_payment_attempts enable row level security;
comment on table bolagio_payment_attempts is
  'One row per payment order a booking opened (#16). Records: closed, never deleted.';
revoke all on bolagio_payment_attempts from anon, authenticated;

-- Immutable facts stay immutable: the booking, the provider, the amount, the
-- currency and the quote an attempt was opened for never change, a bound
-- object id is never re-pointed, and a closed attempt never re-opens.
create or replace function bolagio_payment_attempt_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'payment attempts are records; they are closed, never deleted' using errcode = 'BLG03';
  end if;
  if new.intent_id <> old.intent_id or new.provider <> old.provider
     or new.amount_cents <> old.amount_cents or new.currency <> old.currency
     or new.quote_hash <> old.quote_hash or new.opened_at <> old.opened_at then
    raise exception 'payment attempt % : its booking, provider, amount, currency and quote are fixed', old.id
      using errcode = 'BLG03';
  end if;
  if old.provider_object_id is not null and new.provider_object_id is distinct from old.provider_object_id then
    raise exception 'payment attempt % is already bound to %', old.id, old.provider_object_id using errcode = 'BLG03';
  end if;
  if old.state <> 'open' and new.state <> old.state then
    -- One exception: a superseded / cancelled / expired attempt whose money
    -- nevertheless arrived is recorded as `captured`, because that is what
    -- happened. The capture itself was routed to manual review.
    if new.state <> 'captured' then
      raise exception 'payment attempt % is closed (%)', old.id, old.state using errcode = 'BLG03';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists bolagio_payment_attempt_guard on bolagio_payment_attempts;
create trigger bolagio_payment_attempt_guard
  before update or delete on bolagio_payment_attempts
  for each row execute function bolagio_payment_attempt_guard();

-- Open (or return the already-open) attempt for a booking.
--
--   same provider + same quote already open  → that attempt (idempotent)
--   a DIFFERENT attempt is open               → SQLSTATE BLG02; the caller
--                                               must close it first
--   none open                                 → a new one
--
-- Amount and currency come from the locked intent row, never from a caller.
create or replace function bolagio_open_payment_attempt(
  p_intent_id  uuid,
  p_provider   bolagio_payment_provider,
  p_quote_hash text
) returns bolagio_payment_attempts
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_intent bolagio_booking_intents;
  v_open   bolagio_payment_attempts;
  v_new    bolagio_payment_attempts;
begin
  select * into v_intent from bolagio_booking_intents where id = p_intent_id for update;
  if not found then
    raise exception 'no booking intent %', p_intent_id using errcode = 'P0002';
  end if;
  if v_intent.quoted_total_cents is null or v_intent.quoted_total_cents <= 0 then
    raise exception 'booking % has no authoritative total', v_intent.reference using errcode = 'BLG04';
  end if;

  select * into v_open from bolagio_payment_attempts
   where intent_id = p_intent_id and state = 'open' for update;
  if found then
    if v_open.provider = p_provider and v_open.quote_hash = p_quote_hash
       and v_open.amount_cents = v_intent.quoted_total_cents and v_open.currency = upper(v_intent.currency) then
      return v_open;
    end if;
    raise exception 'booking % already has an open % payment attempt %', v_intent.reference, v_open.provider, v_open.id
      using errcode = 'BLG02';
  end if;

  insert into bolagio_payment_attempts (intent_id, provider, quote_hash, amount_cents, currency)
  values (p_intent_id, p_provider, p_quote_hash, v_intent.quoted_total_cents, upper(v_intent.currency))
  returning * into v_new;
  return v_new;
end $$;

-- Record the provider's object id on an attempt. Idempotent for the same id.
create or replace function bolagio_bind_payment_attempt(p_attempt_id uuid, p_object_id text)
returns bolagio_payment_attempts
language plpgsql
set search_path = public, pg_temp
as $$
declare v_row bolagio_payment_attempts;
begin
  update bolagio_payment_attempts
     set provider_object_id = p_object_id
   where id = p_attempt_id and (provider_object_id is null or provider_object_id = p_object_id)
  returning * into v_row;
  if not found then
    raise exception 'payment attempt % cannot be bound to %', p_attempt_id, p_object_id using errcode = 'BLG03';
  end if;
  return v_row;
end $$;

-- Close an attempt. Idempotent when it is already in the requested state.
create or replace function bolagio_close_payment_attempt(p_attempt_id uuid, p_state text, p_reason text default null)
returns bolagio_payment_attempts
language plpgsql
set search_path = public, pg_temp
as $$
declare v_row bolagio_payment_attempts;
begin
  if p_state not in ('superseded','captured','failed','cancelled','expired') then
    raise exception 'not a closing state: %', p_state using errcode = '22023';
  end if;
  select * into v_row from bolagio_payment_attempts where id = p_attempt_id for update;
  if not found then
    raise exception 'no payment attempt %', p_attempt_id using errcode = 'P0002';
  end if;
  if v_row.state = p_state then
    return v_row;
  end if;
  update bolagio_payment_attempts
     set state = p_state, close_reason = left(p_reason, 200), closed_at = coalesce(closed_at, now())
   where id = p_attempt_id
  returning * into v_row;
  return v_row;
end $$;

-- A capture recorded on the intent closes the attempt it belongs to, in the
-- same transaction as `bolagio_record_payment_capture`. Matching is by the
-- provider object id, so a capture of a SUPERSEDED order (which that function
-- routes to manual review without recording it) closes nothing here.
create or replace function bolagio_payment_attempt_on_capture()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.payment_capture_id is not null and new.payment_order_id is not null
     and new.payment_provider is not null
     and (old.payment_capture_id is null or old.payment_capture_id <> new.payment_capture_id) then
    update bolagio_payment_attempts
       set state = 'captured', close_reason = 'payment_captured', closed_at = coalesce(closed_at, now())
     where intent_id = new.id
       and provider = new.payment_provider
       and provider_object_id = new.payment_order_id
       and state <> 'captured';
  end if;
  return null;
end $$;

drop trigger if exists bolagio_booking_intents_attempt_capture on bolagio_booking_intents;
create trigger bolagio_booking_intents_attempt_capture
  after update of payment_capture_id on bolagio_booking_intents
  for each row execute function bolagio_payment_attempt_on_capture();

-- Reconcile attempt rows RETAINED by a rollback (rollback_20261215.sql keeps
-- the table and its history). On a first apply the table is empty and these
-- three statements change nothing. Each only CLOSES an attempt — never
-- re-opens, never deletes, never touches an intent — so history stays whole:
--   a) an order captured while #16 was rolled back closes as 'captured';
--   b) an open attempt that is no longer the intent's current order is
--      'superseded' (the old code replaced the order during the rollback);
--   c) an open attempt on an intent that can no longer pay is 'expired'.
update bolagio_payment_attempts a
   set state = 'captured', close_reason = 'payment_captured', closed_at = coalesce(a.closed_at, now())
  from bolagio_booking_intents i
 where i.id = a.intent_id
   and a.state <> 'captured'
   and i.payment_capture_id is not null
   and i.payment_provider = a.provider
   and i.payment_order_id = a.provider_object_id;

update bolagio_payment_attempts a
   set state = 'superseded', close_reason = 'reconciled_after_rollback', closed_at = now()
  from bolagio_booking_intents i
 where i.id = a.intent_id
   and a.state = 'open'
   and (i.payment_order_id is null
        or i.payment_provider is distinct from a.provider
        or a.provider_object_id is distinct from i.payment_order_id);

update bolagio_payment_attempts a
   set state = 'expired', close_reason = 'reconciled_after_rollback', closed_at = now()
  from bolagio_booking_intents i
 where i.id = a.intent_id
   and a.state = 'open'
   and i.status::text not in ('payment_session_created','awaiting_payment','payment_pending','payment_failed');

-- Backfill: one attempt row per order that already exists on an intent, so
-- the "one open attempt" rule holds for bookings created before this
-- migration. INSERT only; no intent is changed. Re-running inserts nothing.
insert into bolagio_payment_attempts
  (intent_id, provider, provider_object_id, quote_hash, amount_cents, currency, state, close_reason, opened_at, closed_at)
select i.id,
       i.payment_provider,
       i.payment_order_id,
       coalesce(nullif(i.quote_hash, ''), 'legacy'),
       i.quoted_total_cents,
       upper(i.currency),
       case
         when i.payment_capture_id is not null then 'captured'
         when i.status::text in ('payment_session_created','awaiting_payment','payment_pending','payment_failed') then 'open'
         else 'expired'
       end,
       case
         when i.payment_capture_id is not null then 'payment_captured'
         when i.status::text in ('payment_session_created','awaiting_payment','payment_pending','payment_failed') then null
         else 'backfill_not_payable'
       end,
       coalesce(i.created_at, now()),
       case
         when i.status::text in ('payment_session_created','awaiting_payment','payment_pending','payment_failed')
              and i.payment_capture_id is null then null
         else coalesce(i.updated_at, now())
       end
from bolagio_booking_intents i
where i.payment_order_id is not null
  and i.payment_provider is not null
  and coalesce(i.quoted_total_cents, 0) > 0
  and i.currency ~* '^[a-z]{3}$'
  and not exists (select 1 from bolagio_payment_attempts a
                   where a.provider = i.payment_provider and a.provider_object_id = i.payment_order_id);

do $$
declare fn text;
begin
  foreach fn in array array[
    'bolagio_open_payment_attempt(uuid,bolagio_payment_provider,text)',
    'bolagio_bind_payment_attempt(uuid,text)',
    'bolagio_close_payment_attempt(uuid,text,text)',
    'bolagio_payment_attempt_guard()',
    'bolagio_payment_attempt_on_capture()'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end $$;

-- ── 3. Finance: `stripe` as a payment source and an account kind ─────────
alter table bolagio_finance_payments drop constraint if exists bolagio_finance_payments_source_check;
alter table bolagio_finance_payments add constraint bolagio_finance_payments_source_check
  check (source in ('paypal','stripe','booking_com_payout','bank','cash','manual','other'));

alter table bolagio_finance_accounts drop constraint if exists bolagio_finance_accounts_kind_check;
alter table bolagio_finance_accounts add constraint bolagio_finance_accounts_kind_check
  check (kind in ('bank','paypal','stripe','cash','ota_wallet','other'));

-- ── 4. Refund evidence: PayPal and Stripe ─────────────────────────────────
-- Columns are APPENDED (`provider`, `is_reversal`), so existing readers keep
-- working. Per provider:
--
--   PayPal  PAYMENT.CAPTURE.REFUNDED         resource = the refund   → its id
--           PAYMENT.CAPTURE.REVERSED         resource = the capture  → reversal:<capture id>
--   Stripe  refund.created / refund.updated  object = the Refund; only status
--                                            'succeeded' is money that left → its id
--           charge.dispute.funds_withdrawn   object = the Dispute; capture_id
--                                            holds its charge         → reversal:<charge id>
--
-- A Stripe refund announced twice (created, then updated) is one refund id,
-- and finance payments are unique on (source, provider_reference).
create or replace view bolagio_finance_refund_events with (security_invoker = true) as
select e.id                                   as event_id,
       e.event_type,
       e.received_at,
       coalesce(e.event_time, e.received_at)  as occurred_at,
       case when e.event_type in ('PAYMENT.CAPTURE.REVERSED', 'charge.dispute.funds_withdrawn')
            then 'reversal:' || e.capture_id else e.capture_id end
                                              as provider_reference,
       e.amount_cents,
       e.currency,
       (select i.id from bolagio_booking_intents i
         where (e.reference is not null and i.reference = e.reference)
            or (e.order_id is not null and i.payment_order_id = e.order_id)
            or (e.event_type in ('PAYMENT.CAPTURE.REVERSED', 'charge.dispute.funds_withdrawn')
                and i.payment_capture_id = e.capture_id)
         order by (i.reference = e.reference) desc nulls last
         limit 1)                             as intent_id,
       e.provider::text                       as provider,
       (e.event_type in ('PAYMENT.CAPTURE.REVERSED', 'charge.dispute.funds_withdrawn'))
                                              as is_reversal
from bolagio_payment_events e
where e.verification = 'verified'
  and e.capture_id is not null
  and coalesce(e.amount_cents, 0) > 0
  and (
        (e.provider::text = 'paypal'
          and e.event_type in ('PAYMENT.CAPTURE.REFUNDED', 'PAYMENT.CAPTURE.REVERSED'))
     or (e.provider::text = 'stripe'
          and ((e.event_type in ('refund.created', 'refund.updated')
                and e.payload #>> '{data,object,status}' = 'succeeded')
               or e.event_type = 'charge.dispute.funds_withdrawn'))
      );

create or replace function bolagio_finance_enqueue_on_payment_event()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_intent uuid;
begin
  if new.verification = 'verified'
     and new.capture_id is not null then
    begin
      -- The view is the single definition of "refund evidence"; a row it
      -- does not list (a pending Stripe refund, any non-refund event) queues
      -- nothing.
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
                          where p.source in ('paypal', 'stripe', 'other') and p.provider_reference = i.payment_capture_id))
         as capture_missing,
       (i.refund_state = 'completed' and i.refund_id is not null and coalesce(i.refunded_amount_cents, 0) > 0
         and not exists (select 1 from bolagio_finance_payments p
                          where p.source in ('paypal', 'stripe', 'other') and p.provider_reference = i.refund_id))
         as refund_missing,
       exists (select 1 from bolagio_finance_refund_events r
                where r.intent_id = i.id
                  and not exists (select 1 from bolagio_finance_payments p
                                   where p.source in ('paypal', 'stripe', 'other') and p.provider_reference = r.provider_reference))
         as refund_event_missing
from bolagio_booking_intents i;
