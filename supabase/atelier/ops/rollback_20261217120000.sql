-- ════════════════════════════════════════════════════════════════════════
-- Rollback of 20261217120000_atelier_operations.sql — the Atelier's own project only.
-- ONE transaction:
--
--   psql "$ATELIER_DATABASE_URL" -1 -v ON_ERROR_STOP=1 -f supabase/atelier/ops/rollback_20261217120000.sql
--
-- Lossless: BEHAVIOUR goes, RECORDS stay.
--
--   restored verbatim (20261216120000)  confirm_order_paid, request_refund, record_refund
--   dropped                             notify_waitlist_batch, expire_stale_holds_by_edition,
--                                       queue_reminders, record_private_enquiry,
--                                       add_edition_cost, void_edition_cost,
--                                       correct_edition_cost, record_payment_fee,
--                                       orders_awaiting_fee, record_ops_event, the
--                                       edition_costs guard trigger and its function
--
--   KEPT, with every row: atelier.email_events, atelier.edition_costs (with its
--   void/correction columns: voided entries stay voided), atelier.payment_fees,
--   atelier.ops_events, atelier.heartbeats; the new email_outbox columns and its
--   widened status/kind checks (rows of the new kinds or in status `dead` may
--   exist; code from before this migration never writes them); the dedupe_key
--   column of private_enquiries and its unique index; waitlist.notified_edition_id
--   (which evening a general entry was told about); the `waitlist.per_seat`
--   setting. Removing any of these is a separate, explicitly authorised data
--   deletion, after an export — never part of a rollback. Privileges stay as
--   the migration left them (costs and fees cannot be deleted by service_role).
--
-- Before running it: deploy an application version from before this migration
-- (it calls none of the dropped functions). Re-applying the migration afterwards
-- is idempotent and finds every kept row as it was.
-- ════════════════════════════════════════════════════════════════════════
\set ON_ERROR_STOP on

drop function if exists atelier.notify_waitlist_batch(uuid, integer);
drop function if exists atelier.expire_stale_holds_by_edition();
drop function if exists atelier.queue_reminders(timestamptz, timestamptz);
drop function if exists atelier.record_private_enquiry(jsonb);
drop trigger if exists edition_costs_guard on atelier.edition_costs;
drop function if exists atelier.guard_edition_cost();
drop function if exists atelier.add_edition_cost(uuid, text, text, integer, integer, text, text, text, text);
drop function if exists atelier.void_edition_cost(uuid, text, text);
drop function if exists atelier.correct_edition_cost(uuid, text, text, text, text, integer, integer, text, text, text);
drop function if exists atelier.record_payment_fee(text, text, integer, integer, integer, text, text);
drop function if exists atelier.orders_awaiting_fee(integer);

-- ── Restored verbatim from 20261216120000_atelier_core.sql ──────────────
-- (create or replace keeps each function's privileges: service_role only.)

create or replace function atelier.confirm_order_paid(
  p_session_id text,
  p_amount_total integer,
  p_currency text,
  p_payment_intent text,
  p_livemode boolean
)
returns jsonb
language plpgsql volatile security invoker set search_path = ''
as $$
declare
  o atelier.orders;
  ed atelier.editions;
  remaining integer;
  mismatch text;
  i integer;
  attempt integer;
begin
  select * into o from atelier.orders where stripe_session_id = p_session_id for update;
  if not found then
    return jsonb_build_object('outcome', 'unknown_order');
  end if;

  if o.status in ('paid','refund_pending','refunded','partially_refunded') then
    return jsonb_build_object('outcome', 'already_issued', 'order_id', o.id, 'order_number', o.order_number);
  end if;
  if o.status = 'requires_review' then
    return jsonb_build_object('outcome', 'requires_review', 'order_id', o.id, 'order_number', o.order_number, 'reason', o.review_reason);
  end if;

  mismatch := case
    when p_amount_total is distinct from o.total_cents then 'amount_mismatch'
    when lower(coalesce(p_currency, '')) <> lower(o.currency) then 'currency_mismatch'
    when p_livemode is distinct from o.livemode then 'mode_mismatch'
    when p_payment_intent is null or p_payment_intent !~ '^pi_' then 'payment_intent_missing'
    else null end;

  if mismatch is null and (o.status <> 'pending' or o.hold_expires_at <= now()) then
    -- The hold lapsed or the order was cancelled/expired while the guest paid.
    -- Issue only if the seats are still free; otherwise a human decides.
    select * into ed from atelier.editions where id = o.edition_id for update;
    remaining := ed.capacity - atelier.seats_taken(ed.id, o.id);
    if remaining < o.quantity then mismatch := 'capacity_lost_after_hold'; end if;
  end if;

  if mismatch is not null then
    update atelier.orders
       set status = 'requires_review', review_reason = mismatch,
           stripe_payment_intent = coalesce(stripe_payment_intent, nullif(p_payment_intent, '')),
           amount_received_cents = p_amount_total, updated_at = now()
     where id = o.id;
    insert into atelier.audit_log (actor, action, entity, entity_id, detail)
      values ('stripe', 'order.requires_review', 'order', o.id::text,
              jsonb_build_object('reason', mismatch, 'amount', p_amount_total, 'currency', p_currency));
    insert into atelier.email_outbox (dedupe_key, kind, order_id)
      values ('order_review:' || o.id, 'order_review', o.id) on conflict (dedupe_key) do nothing;
    return jsonb_build_object('outcome', 'requires_review', 'order_id', o.id, 'order_number', o.order_number, 'reason', mismatch);
  end if;

  for i in 1..o.quantity loop
    attempt := 0;
    loop
      attempt := attempt + 1;
      begin
        insert into atelier.tickets (order_id, edition_id, seq, code)
          values (o.id, o.edition_id, i,
                  atelier.random_code(5) || '-' || atelier.random_code(5) || '-' ||
                  atelier.random_code(5) || '-' || atelier.random_code(5));
        exit;
      exception when unique_violation then
        if attempt >= 5 then raise; end if;
      end;
    end loop;
  end loop;

  update atelier.orders
     set status = 'paid', paid_at = now(), stripe_payment_intent = p_payment_intent,
         amount_received_cents = p_amount_total, review_reason = null, updated_at = now()
   where id = o.id;
  insert into atelier.audit_log (actor, action, entity, entity_id, detail)
    values ('stripe', 'order.paid', 'order', o.id::text, jsonb_build_object('tickets', o.quantity));
  insert into atelier.email_outbox (dedupe_key, kind, order_id)
    values ('order_confirmation:' || o.id, 'order_confirmation', o.id) on conflict (dedupe_key) do nothing;

  return jsonb_build_object('outcome', 'issued', 'order_id', o.id, 'order_number', o.order_number, 'tickets', o.quantity);
end $$;

create or replace function atelier.request_refund(p_order_id uuid, p_operator text, p_reason text)
returns atelier.refunds
language plpgsql volatile security invoker set search_path = ''
as $$
declare o atelier.orders; r atelier.refunds;
begin
  if p_operator is null or btrim(p_operator) = '' then
    raise exception 'atelier:operator_required' using errcode = 'P0001';
  end if;
  select * into o from atelier.orders where id = p_order_id for update;
  if not found then raise exception 'atelier:order_not_found' using errcode = 'P0001'; end if;
  if o.status not in ('paid','requires_review') or o.stripe_payment_intent is null then
    raise exception 'atelier:not_refundable' using errcode = 'P0001';
  end if;
  if exists (select 1 from atelier.refunds where order_id = o.id and status in ('requested','pending')) then
    raise exception 'atelier:refund_in_flight' using errcode = 'P0001';
  end if;
  insert into atelier.refunds (order_id, amount_cents, reason, requested_by)
    values (o.id, coalesce(o.amount_received_cents, o.total_cents) - o.refunded_cents, p_reason, p_operator)
    returning * into r;
  update atelier.orders set status = 'refund_pending', updated_at = now() where id = o.id;
  insert into atelier.audit_log (actor, action, entity, entity_id, detail)
    values (p_operator, 'refund.requested', 'order', o.id::text, jsonb_build_object('amount', r.amount_cents, 'reason', p_reason));
  return r;
end $$;

create or replace function atelier.record_refund(
  p_payment_intent text,
  p_stripe_refund_id text,
  p_amount_cents integer,
  p_currency text,
  p_status text
)
returns jsonb
language plpgsql volatile security invoker set search_path = ''
as $$
declare
  o atelier.orders;
  r atelier.refunds;
  total_refunded integer;
begin
  select * into o from atelier.orders where stripe_payment_intent = p_payment_intent for update;
  if not found then return jsonb_build_object('outcome', 'unknown_order'); end if;
  if lower(coalesce(p_currency, '')) <> lower(o.currency) then
    insert into atelier.audit_log (actor, action, entity, entity_id, detail)
      values ('stripe', 'refund.currency_mismatch', 'order', o.id::text, jsonb_build_object('refund', p_stripe_refund_id));
    return jsonb_build_object('outcome', 'currency_mismatch');
  end if;
  if p_status not in ('pending','succeeded','failed','canceled','requires_action') then
    return jsonb_build_object('outcome', 'ignored_status');
  end if;

  select * into r from atelier.refunds where stripe_refund_id = p_stripe_refund_id for update;
  if not found then
    -- Refund made in the Stripe dashboard: adopt it, or the request that has no id yet.
    select * into r from atelier.refunds
     where order_id = o.id and stripe_refund_id is null and status = 'requested'
     order by created_at limit 1 for update;
    if found then
      update atelier.refunds set stripe_refund_id = p_stripe_refund_id, updated_at = now() where id = r.id returning * into r;
    else
      insert into atelier.refunds (order_id, stripe_refund_id, amount_cents, status, requested_by, reason)
        values (o.id, p_stripe_refund_id, p_amount_cents, 'pending', 'stripe', 'created outside BoLaGio Control')
        returning * into r;
    end if;
  end if;

  update atelier.refunds
     set status = case when p_status = 'requires_action' then 'pending' else p_status end,
         amount_cents = p_amount_cents, updated_at = now()
   where id = r.id;

  select coalesce(sum(amount_cents), 0)::integer into total_refunded
    from atelier.refunds where order_id = o.id and status = 'succeeded';

  if total_refunded >= coalesce(o.amount_received_cents, o.total_cents) then
    update atelier.orders set status = 'refunded', refunded_cents = total_refunded, updated_at = now() where id = o.id;
    update atelier.tickets set status = 'void', voided_at = now(), void_reason = 'refunded'
     where order_id = o.id and status <> 'void';
    insert into atelier.email_outbox (dedupe_key, kind, order_id)
      values ('refund_confirmation:' || o.id, 'refund_confirmation', o.id) on conflict (dedupe_key) do nothing;
  elsif total_refunded > 0 then
    update atelier.orders set status = 'partially_refunded', refunded_cents = total_refunded,
           review_reason = 'partial_refund', updated_at = now() where id = o.id;
  elsif p_status in ('failed','canceled') and o.status = 'refund_pending'
        and not exists (select 1 from atelier.refunds where order_id = o.id and status in ('requested','pending')) then
    update atelier.orders set status = 'paid', updated_at = now() where id = o.id;
  end if;

  insert into atelier.audit_log (actor, action, entity, entity_id, detail)
    values ('stripe', 'refund.' || p_status, 'order', o.id::text,
            jsonb_build_object('refund', p_stripe_refund_id, 'amount', p_amount_cents, 'total_refunded', total_refunded));

  select * into o from atelier.orders where id = o.id;
  return jsonb_build_object('outcome', 'recorded', 'order_status', o.status, 'refunded_cents', total_refunded);
end $$;

-- Dropped last: the restored functions above no longer call it.
drop function if exists atelier.record_ops_event(text, text, text, text, text, text, text, text);
