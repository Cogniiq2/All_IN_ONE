-- ════════════════════════════════════════════════════════════════════════
-- BoLaGio Atelier — operator rules, enforced in the database.
--
-- BoLaGio Control (/admin/atelier) edits editions with the service role.
-- The rules that protect guests and money are NOT left to the screen:
--
--   · capacity can never fall below the seats already held or sold;
--   · an edition is published only with a price > 0 (no free tickets), a
--     configured VAT rate and a start in the future;
--   · a published edition with orders cannot go back to draft (cancel it);
--   · cancelled and archived are final;
--   · cancelling releases pending holds and queues the cancellation email to
--     every paying guest — it does NOT refund: refunds stay an explicit,
--     gated operator procedure (request_refund → Stripe → record_refund).
--
-- Same posture as 20261216120000: SECURITY INVOKER, search_path '', EXECUTE
-- for service_role only. Rollback: supabase/atelier/ops/rollback_20261216130000.sql
-- ════════════════════════════════════════════════════════════════════════

-- ── Edition guard ─────────────────────────────────────────────────────────
create function atelier.guard_edition()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
declare taken integer; has_orders boolean;
begin
  if tg_op = 'UPDATE' then
    if old.status in ('cancelled','archived') and new.status is distinct from old.status then
      raise exception 'atelier:edition_final' using errcode = 'P0001';
    end if;
    if old.status = 'cancelled' and (new.starts_at, new.capacity, new.price_cents) is distinct from (old.starts_at, old.capacity, old.price_cents) then
      raise exception 'atelier:edition_final' using errcode = 'P0001';
    end if;
    taken := atelier.seats_taken(new.id);
    if new.capacity < taken then
      raise exception 'atelier:capacity_below_sold:%', taken using errcode = 'P0001';
    end if;
    if old.status = 'published' and new.status = 'draft' then
      select exists (select 1 from atelier.orders where edition_id = new.id and status <> 'expired' and status <> 'cancelled') into has_orders;
      if has_orders then raise exception 'atelier:has_orders' using errcode = 'P0001'; end if;
      new.published_at := null;
    end if;
  end if;

  if new.status = 'published' and (tg_op = 'INSERT' or old.status is distinct from 'published') then
    if new.price_cents <= 0 then raise exception 'atelier:price_required' using errcode = 'P0001'; end if;
    if new.vat_rate_bp is null then raise exception 'atelier:vat_not_configured' using errcode = 'P0001'; end if;
    if new.starts_at <= now() then raise exception 'atelier:starts_in_past' using errcode = 'P0001'; end if;
    new.published_at := coalesce(new.published_at, now());
  end if;
  if new.status = 'published' and new.price_cents <= 0 then
    raise exception 'atelier:price_required' using errcode = 'P0001';
  end if;

  new.updated_at := now();
  return new;
end $$;

create trigger editions_guard
  before insert or update on atelier.editions
  for each row execute function atelier.guard_edition();

-- ── Cancel an edition ─────────────────────────────────────────────────────
create function atelier.cancel_edition(p_edition_id uuid, p_operator text, p_reason text)
returns jsonb
language plpgsql volatile security invoker set search_path = ''
as $$
declare e atelier.editions; released integer; notified integer;
begin
  if p_operator is null or btrim(p_operator) = '' then
    raise exception 'atelier:operator_required' using errcode = 'P0001';
  end if;
  select * into e from atelier.editions where id = p_edition_id for update;
  if not found then raise exception 'atelier:edition_not_found' using errcode = 'P0001'; end if;
  if e.status = 'cancelled' then return jsonb_build_object('outcome', 'already_cancelled'); end if;
  if e.status not in ('draft','published') then raise exception 'atelier:edition_final' using errcode = 'P0001'; end if;

  update atelier.editions set status = 'cancelled', updated_by = p_operator where id = e.id;

  with r as (
    update atelier.orders set status = 'cancelled', cancelled_at = now(), updated_at = now()
     where edition_id = e.id and status = 'pending' returning 1)
  select count(*)::integer into released from r;

  with n as (
    insert into atelier.email_outbox (dedupe_key, kind, order_id)
    select 'event_cancelled:' || o.id, 'event_cancelled', o.id
      from atelier.orders o
     where o.edition_id = e.id and o.status in ('paid','requires_review','refund_pending','partially_refunded')
    on conflict (dedupe_key) do nothing
    returning 1)
  select count(*)::integer into notified from n;

  insert into atelier.audit_log (actor, action, entity, entity_id, detail)
    values (p_operator, 'edition.cancelled', 'edition', e.id::text,
            jsonb_build_object('reason', left(coalesce(p_reason, ''), 300), 'released_holds', released, 'guests_notified', notified));
  return jsonb_build_object('outcome', 'cancelled', 'released_holds', released, 'guests_notified', notified);
end $$;

-- ── Duplicate an edition as a new draft ───────────────────────────────────
create function atelier.duplicate_edition(p_edition_id uuid, p_slug text, p_starts_at timestamptz, p_operator text)
returns atelier.editions
language plpgsql volatile security invoker set search_path = ''
as $$
declare e atelier.editions; d atelier.editions; shift interval;
begin
  if p_operator is null or btrim(p_operator) = '' then
    raise exception 'atelier:operator_required' using errcode = 'P0001';
  end if;
  select * into e from atelier.editions where id = p_edition_id;
  if not found then raise exception 'atelier:edition_not_found' using errcode = 'P0001'; end if;
  shift := p_starts_at - e.starts_at;

  insert into atelier.editions (slug, format_code, title_de, title_en, theme_de, theme_en, description_de, description_en,
                                doors_at, starts_at, ends_at, capacity, price_cents, currency, vat_rate_bp, max_per_order,
                                minimum_age, status, hero_media_id, created_by, updated_by)
  values (p_slug, e.format_code, e.title_de, e.title_en, e.theme_de, e.theme_en, e.description_de, e.description_en,
          e.doors_at + shift, p_starts_at, e.ends_at + shift, e.capacity, e.price_cents, e.currency, e.vat_rate_bp, e.max_per_order,
          e.minimum_age, 'draft', e.hero_media_id, p_operator, p_operator)
  returning * into d;

  -- People are copied UNCONFIRMED: an artist or DJ for one evening is not
  -- confirmed for the next until an operator says so.
  insert into atelier.edition_people (edition_id, role, name, note_de, note_en, link, confirmed, sort)
  select d.id, role, name, note_de, note_en, link, false, sort from atelier.edition_people where edition_id = e.id;

  insert into atelier.audit_log (actor, action, entity, entity_id, detail)
    values (p_operator, 'edition.duplicated', 'edition', d.id::text, jsonb_build_object('from', e.id));
  return d;
end $$;

-- ── Figures per edition (integer cents; VAT contained, rounded half-up) ───
create function atelier.edition_figures(p_edition_id uuid default null)
returns table (
  edition_id uuid, seats_sold integer, seats_held integer, checked_in integer, orders_paid integer,
  gross_cents bigint, refunded_cents bigint, net_cents bigint, vat_contained_cents bigint,
  requires_review integer, refunds_in_flight integer
)
language sql stable security invoker set search_path = ''
as $$
  select e.id,
         coalesce(sum(o.quantity) filter (where o.status in ('paid','requires_review','refund_pending','partially_refunded')), 0)::integer,
         coalesce(sum(o.quantity) filter (where o.status = 'pending' and o.hold_expires_at > now()), 0)::integer,
         (select count(*) from atelier.tickets t where t.edition_id = e.id and t.status = 'checked_in')::integer,
         count(o.id) filter (where o.paid_at is not null)::integer,
         coalesce(sum(coalesce(o.amount_received_cents, 0)) filter (where o.paid_at is not null), 0)::bigint,
         coalesce(sum(o.refunded_cents), 0)::bigint,
         (coalesce(sum(coalesce(o.amount_received_cents, 0)) filter (where o.paid_at is not null), 0) - coalesce(sum(o.refunded_cents), 0))::bigint,
         coalesce(sum(round(((coalesce(o.amount_received_cents, 0) - o.refunded_cents)::numeric * o.vat_rate_bp) / (10000 + o.vat_rate_bp)))
                  filter (where o.paid_at is not null), 0)::bigint,
         count(o.id) filter (where o.status = 'requires_review')::integer,
         count(o.id) filter (where o.status = 'refund_pending')::integer
    from atelier.editions e
    left join atelier.orders o on o.edition_id = e.id
   where p_edition_id is null or e.id = p_edition_id
   group by e.id;
$$;

-- ── Withdraw a refund request Stripe never accepted ───────────────────────
-- Only while NO Stripe refund id is bound to it (Stripe refused, or the
-- operator decides not to retry). If Stripe did create a refund after all,
-- its webhook still records it (record_refund adopts or inserts it), so
-- money state can never be lost by a withdrawal.
create function atelier.withdraw_refund_request(p_refund_id uuid, p_operator text, p_reason text)
returns jsonb
language plpgsql volatile security invoker set search_path = ''
as $$
declare r atelier.refunds; o atelier.orders;
begin
  if p_operator is null or btrim(p_operator) = '' then
    raise exception 'atelier:operator_required' using errcode = 'P0001';
  end if;
  select * into r from atelier.refunds where id = p_refund_id for update;
  if not found then raise exception 'atelier:refund_not_found' using errcode = 'P0001'; end if;
  if r.stripe_refund_id is not null or r.status <> 'requested' then
    raise exception 'atelier:refund_bound' using errcode = 'P0001';
  end if;
  select * into o from atelier.orders where id = r.order_id for update;
  update atelier.refunds set status = 'canceled', reason = left(coalesce(r.reason, '') || ' · withdrawn: ' || coalesce(p_reason, ''), 300), updated_at = now()
   where id = r.id;
  if o.status = 'refund_pending' and not exists (
       select 1 from atelier.refunds where order_id = o.id and status in ('requested','pending')) then
    update atelier.orders set status = case when o.refunded_cents > 0 then 'partially_refunded' else 'paid' end, updated_at = now() where id = o.id;
  end if;
  insert into atelier.audit_log (actor, action, entity, entity_id, detail)
    values (p_operator, 'refund.withdrawn', 'order', o.id::text, jsonb_build_object('refund', r.id, 'reason', left(coalesce(p_reason, ''), 300)));
  return jsonb_build_object('outcome', 'withdrawn');
end $$;

-- ── Privileges ────────────────────────────────────────────────────────────
revoke all on function atelier.guard_edition() from public, anon, authenticated;
revoke all on function atelier.cancel_edition(uuid, text, text) from public, anon, authenticated;
revoke all on function atelier.duplicate_edition(uuid, text, timestamptz, text) from public, anon, authenticated;
revoke all on function atelier.edition_figures(uuid) from public, anon, authenticated;
revoke all on function atelier.withdraw_refund_request(uuid, text, text) from public, anon, authenticated;
grant execute on function atelier.withdraw_refund_request(uuid, text, text) to service_role;
grant execute on function atelier.cancel_edition(uuid, text, text) to service_role;
grant execute on function atelier.duplicate_edition(uuid, text, timestamptz, text) to service_role;
grant execute on function atelier.edition_figures(uuid) to service_role;
