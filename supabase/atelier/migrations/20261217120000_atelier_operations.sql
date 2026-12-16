-- ════════════════════════════════════════════════════════════════════════
-- BoLaGio Atelier — operations: payment/refund correctness, atomic commands,
-- delivery tracking, costs, ops events. The Atelier's OWN project only.
--
-- Spec: docs/platform-audit/07-implementation-spec.md §7.3 (Atelier).
--
--   A-01  confirm_order_paid sends a payment for an edition that is not
--         `published` (cancelled, archived, back to draft) to requires_review
--         with reason `edition_not_published`: no ticket, no confirmation
--         email; the review email to the team is queued.
--   A-10  request_refund also refunds the REMAINDER of a partially_refunded order.
--   A-11  record_refund is monotonic: a succeeded refund never regresses; a
--         failure reported after success is kept out of the money state and
--         raised as an ops event for a human.
--   A-12  notify_waitlist_batch(edition, per_seat): published, on-sale editions
--         only, oldest first, notified_at set in the same statement that queues
--         the email.
--   A-15  queue_reminders(from, to): reminders also for partially_refunded orders
--         that still hold valid tickets; the outbox row and reminder_sent_at are
--         written together.
--   A-16  record_private_enquiry(p): the enquiry and its two emails in ONE
--         transaction, idempotent per dedupe key.
--   Outbox delivery tracking (status `dead`, delivery_state, next_attempt_at,
--   provider_message_id, delivered_at, last_event_at, resend_of, four new kinds),
--   atelier.email_events, atelier.edition_costs, atelier.ops_events,
--   atelier.heartbeats.
--
-- Same posture as 20261216120000: SECURITY INVOKER, search_path '', RLS on,
-- nothing for PUBLIC/anon/authenticated, EXECUTE for service_role only, the
-- ops event ledger append-only even for service_role.
--
-- Idempotent (re-running it changes nothing). Rollback:
-- supabase/atelier/ops/rollback_20261217120000.sql (behaviour goes, records stay).
-- ════════════════════════════════════════════════════════════════════════

-- ── 1. Outbox delivery tracking ───────────────────────────────────────────
alter table atelier.email_outbox add column if not exists next_attempt_at     timestamptz;
alter table atelier.email_outbox add column if not exists provider_message_id text;
alter table atelier.email_outbox add column if not exists delivery_state      text;
alter table atelier.email_outbox add column if not exists delivered_at        timestamptz;
alter table atelier.email_outbox add column if not exists last_event_at       timestamptz;
alter table atelier.email_outbox add column if not exists resend_of           uuid;

alter table atelier.email_outbox drop constraint if exists email_outbox_status_check;
alter table atelier.email_outbox add constraint email_outbox_status_check
  check (status in ('pending','sending','sent','failed','suppressed','dead'));

alter table atelier.email_outbox drop constraint if exists email_outbox_kind_check;
alter table atelier.email_outbox add constraint email_outbox_kind_check
  check (kind in ('order_confirmation','reminder','schedule_change','event_cancelled',
                  'refund_confirmation','waitlist_joined','waitlist_opening',
                  'enquiry_receipt','enquiry_notification','order_review','thank_you',
                  'payment_received_pending','cancellation_accepted','refund_pending','internal_alert'));

alter table atelier.email_outbox drop constraint if exists email_outbox_delivery_state_check;
alter table atelier.email_outbox add constraint email_outbox_delivery_state_check
  check (delivery_state is null or delivery_state in ('queued','processing','accepted','delivered','delayed',
                                                      'bounced','complained','suppressed','failed_retryable','dead','unconfirmed'));
alter table atelier.email_outbox drop constraint if exists email_outbox_provider_message_id_check;
alter table atelier.email_outbox add constraint email_outbox_provider_message_id_check
  check (provider_message_id is null or length(provider_message_id) <= 200);
alter table atelier.email_outbox drop constraint if exists email_outbox_resend_of_fkey;
alter table atelier.email_outbox add constraint email_outbox_resend_of_fkey
  foreign key (resend_of) references atelier.email_outbox(id) on delete set null;

-- Rows from before this migration: the state their status already states.
-- `sent` means the provider ACCEPTED the message; delivery is unknown.
update atelier.email_outbox
   set delivery_state = case status when 'pending' then 'queued' when 'sending' then 'processing'
                                    when 'sent' then 'accepted' when 'suppressed' then 'suppressed'
                                    when 'failed' then 'failed_retryable' else 'dead' end
 where delivery_state is null;
update atelier.email_outbox set provider_message_id = provider_id
 where provider_message_id is null and provider_id is not null;
alter table atelier.email_outbox alter column delivery_state set default 'queued';

create index if not exists email_outbox_provider_message_idx on atelier.email_outbox (provider_message_id)
  where provider_message_id is not null;
create index if not exists email_outbox_due_idx on atelier.email_outbox (next_attempt_at)
  where status in ('pending','failed');

-- ── 2. Mail-provider webhook events (like core bolagio_mail_events) ───────
create table if not exists atelier.email_events (
  id                   text primary key check (length(id) between 3 and 200),   -- the provider's event id
  provider             text not null default 'resend' check (provider in ('resend')),
  type                 text not null check (type ~ '^[a-z][a-z0-9_.]{1,60}$'),
  provider_message_id  text check (provider_message_id is null or length(provider_message_id) <= 200),
  occurred_at          timestamptz,
  received_at          timestamptz not null default now(),
  outbox_id            uuid references atelier.email_outbox(id) on delete set null,
  applied              boolean not null default false
);
create index if not exists email_events_message_idx on atelier.email_events (provider_message_id);
create index if not exists email_events_outbox_idx on atelier.email_events (outbox_id) where outbox_id is not null;
comment on table atelier.email_events is
  'Verified mail-provider webhook events, deduplicated by provider event id. No message body, no address.';

-- ── 3. Edition costs (04 §4.8): budget and actual, integer cents ──────────
create table if not exists atelier.edition_costs (
  id            uuid primary key default gen_random_uuid(),
  edition_id    uuid not null references atelier.editions(id),
  category      text not null check (category in ('artist','dj','staff','materials','cleaning','marketing',
                                                  'venue_allocation','drinks_cogs','other')),
  kind          text not null check (kind in ('budget','actual')),
  amount_cents  integer not null check (amount_cents between 0 and 100000000),
  vat_rate_bp   integer check (vat_rate_bp is null or vat_rate_bp between 0 and 10000),
  supplier      text check (supplier is null or length(supplier) <= 160),
  document_ref  text check (document_ref is null or length(document_ref) <= 200),
  entered_by    text not null check (length(btrim(entered_by)) between 1 and 200),
  entered_at    timestamptz not null default now(),
  note          text check (note is null or length(note) <= 1000)
);
create index if not exists edition_costs_edition_idx on atelier.edition_costs (edition_id, kind);
comment on table atelier.edition_costs is
  'Per-edition costs entered by an operator (budget and actual). Gross amounts in integer cents; VAT rate only when a document states it.';

-- ── 4. Ops events and heartbeats (same shape as core) ─────────────────────
create table if not exists atelier.ops_events (
  id               uuid primary key default gen_random_uuid(),
  event_type       text not null check (event_type ~ '^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$' and length(event_type) <= 80),
  schema_version   smallint not null default 1 check (schema_version >= 1),
  division         text not null default 'atelier' check (division in ('residences','galerie','atelier','platform','cafe')),
  -- From APP_ENV. 'unknown' only for rows a database function writes.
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
  error_detail     text check (error_detail is null or length(error_detail) <= 500),
  provider_ref     text check (provider_ref is null or length(provider_ref) <= 200),
  workflow_ref     text check (workflow_ref is null or length(workflow_ref) <= 200),
  delivery_ref     uuid,
  actor            text check (actor is null or length(actor) <= 200),
  incident_id      uuid
);
create index if not exists ops_events_recent_idx on atelier.ops_events (recorded_at desc);
create index if not exists ops_events_correlation_idx on atelier.ops_events (correlation_id);
create index if not exists ops_events_subject_idx on atelier.ops_events (subject_ref) where subject_ref is not null;
create index if not exists ops_events_problem_idx on atelier.ops_events (status, recorded_at desc)
  where status in ('failed','dead','retrying');
comment on table atelier.ops_events is
  'Operational events (04 §4.3.2). Append-only; references ledgers, never copies amounts or personal data.';

create table if not exists atelier.heartbeats (
  key                     text primary key check (key ~ '^[a-z][a-z0-9_.-]{1,60}$'),
  expected_every_seconds  integer not null check (expected_every_seconds between 30 and 604800),
  last_started_at         timestamptz,
  last_ok_at              timestamptz,
  last_error_at           timestamptz,
  last_error_code         text check (last_error_code is null or last_error_code ~ '^[A-Z][A-Z0-9_]{1,60}$'),
  details                 jsonb check (details is null or (jsonb_typeof(details) = 'object' and pg_column_size(details) <= 8192))
);

-- ── 5. Private enquiries: one row per submission ──────────────────────────
alter table atelier.private_enquiries add column if not exists dedupe_key text;
alter table atelier.private_enquiries drop constraint if exists private_enquiries_dedupe_key_check;
alter table atelier.private_enquiries add constraint private_enquiries_dedupe_key_check
  check (dedupe_key is null or length(dedupe_key) between 8 and 200);
create unique index if not exists private_enquiries_dedupe_key_idx on atelier.private_enquiries (dedupe_key);

-- ════════════════════════════════════════════════════════════════════════
-- Functions. SECURITY INVOKER, search_path = ''.
-- ════════════════════════════════════════════════════════════════════════

-- Internal: one ops event written by a database function. The database does
-- not know the deployment, so environment is 'unknown'; no amounts, no
-- personal data — the subject reference points at the ledger row.
create or replace function atelier.record_ops_event(
  p_event_type text, p_status text, p_subject_type text, p_subject_ref text,
  p_origin text, p_component text, p_error_code text default null, p_detail text default null
)
returns uuid
language plpgsql volatile security invoker set search_path = ''
as $$
declare v_id uuid;
begin
  insert into atelier.ops_events (event_type, division, environment, occurred_at, correlation_id, subject_type,
                                  subject_ref, origin, component, status, error_code, error_detail)
  values (p_event_type, 'atelier', 'unknown', pg_catalog.now(), pg_catalog.gen_random_uuid(), p_subject_type,
          p_subject_ref, p_origin, p_component, p_status, p_error_code, left(p_detail, 500))
  returning id into v_id;
  return v_id;
end $$;

-- A-01. Issues tickets for a VERIFIED payment — only for a published edition.
-- Lock order edition → order, the same as create_order_with_hold and
-- cancel_edition, so a payment racing a cancellation waits instead of
-- deadlocking, and sees the cancellation.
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
  v_edition_id uuid;
  remaining integer;
  mismatch text;
  i integer;
  attempt integer;
begin
  select edition_id into v_edition_id from atelier.orders where stripe_session_id = p_session_id;
  if not found then
    return jsonb_build_object('outcome', 'unknown_order');
  end if;
  select * into ed from atelier.editions where id = v_edition_id for update;
  select * into o from atelier.orders where stripe_session_id = p_session_id for update;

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
    -- A-01: a cancelled, archived or unpublished evening never gets tickets.
    when ed.status <> 'published' then 'edition_not_published'
    else null end;

  if mismatch is null and (o.status <> 'pending' or o.hold_expires_at <= now()) then
    -- The hold lapsed or the order was cancelled/expired while the guest paid.
    -- Issue only if the seats are still free; otherwise a human decides.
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
    perform atelier.record_ops_event('order.requires_review', 'pending', 'order', o.order_number, 'stripe',
                                     'atelier.confirm_order_paid', upper(mismatch), null);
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

-- A-10. An operator's refund REQUEST — of the whole payment, or of what is
-- left of it after a partial refund. Blocks admission; changes no money.
create or replace function atelier.request_refund(p_order_id uuid, p_operator text, p_reason text)
returns atelier.refunds
language plpgsql volatile security invoker set search_path = ''
as $$
declare o atelier.orders; r atelier.refunds; v_amount integer;
begin
  if p_operator is null or btrim(p_operator) = '' then
    raise exception 'atelier:operator_required' using errcode = 'P0001';
  end if;
  select * into o from atelier.orders where id = p_order_id for update;
  if not found then raise exception 'atelier:order_not_found' using errcode = 'P0001'; end if;
  if o.status not in ('paid','requires_review','partially_refunded') or o.stripe_payment_intent is null then
    raise exception 'atelier:not_refundable' using errcode = 'P0001';
  end if;
  if exists (select 1 from atelier.refunds where order_id = o.id and status in ('requested','pending')) then
    raise exception 'atelier:refund_in_flight' using errcode = 'P0001';
  end if;
  v_amount := coalesce(o.amount_received_cents, o.total_cents) - o.refunded_cents;
  if v_amount <= 0 then
    raise exception 'atelier:not_refundable' using errcode = 'P0001';
  end if;
  insert into atelier.refunds (order_id, amount_cents, reason, requested_by)
    values (o.id, v_amount, p_reason, p_operator)
    returning * into r;
  update atelier.orders set status = 'refund_pending', updated_at = now() where id = o.id;
  insert into atelier.audit_log (actor, action, entity, entity_id, detail)
    values (p_operator, 'refund.requested', 'order', o.id::text,
            jsonb_build_object('amount', r.amount_cents, 'reason', p_reason, 'remainder', o.refunded_cents > 0));
  return r;
end $$;

-- A-11. Stripe's VERIFIED refund state, monotonic. The only path that marks
-- money returned. States only move forward (requested → pending → final);
-- a succeeded refund is final: a later `failed`/`canceled` for it is kept
-- out of the money state, audited and raised as an ops event, because money
-- that Stripe reported returned needs a human to look at a reversal.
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
  v_new text;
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
  v_new := case when p_status = 'requires_action' then 'pending' else p_status end;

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

  -- Monotonic. A final state is never overwritten by an earlier one arriving
  -- late (pending after succeeded), and succeeded never becomes failed.
  if r.status = 'succeeded' and v_new <> 'succeeded' then
    insert into atelier.audit_log (actor, action, entity, entity_id, detail)
      values ('stripe', 'refund.regression_refused', 'order', o.id::text,
              jsonb_build_object('refund', p_stripe_refund_id, 'reported', p_status, 'kept', r.status));
    if v_new in ('failed','canceled') then
      perform atelier.record_ops_event('refund.failed_after_success', 'failed', 'order', o.order_number, 'stripe',
                                       'atelier.record_refund', 'REFUND_FAILED_AFTER_SUCCESS',
                                       'Stripe reported ' || p_status || ' for a refund it had reported succeeded');
    end if;
    return jsonb_build_object('outcome', 'regression_refused', 'order_status', o.status, 'refunded_cents', o.refunded_cents);
  end if;
  if r.status in ('failed','canceled') and v_new in ('pending','failed','canceled') then
    return jsonb_build_object('outcome', 'already_final', 'order_status', o.status, 'refunded_cents', o.refunded_cents);
  end if;
  if r.status = 'pending' and v_new = 'pending' and r.amount_cents = p_amount_cents then
    return jsonb_build_object('outcome', 'unchanged', 'order_status', o.status, 'refunded_cents', o.refunded_cents);
  end if;

  update atelier.refunds
     set status = v_new, amount_cents = p_amount_cents, updated_at = now()
   where id = r.id;

  -- One guest email per PROVIDER-CONFIRMED refund (full or partial), keyed by
  -- the refund row, so a remainder refund (A-10) is reported too. `r` still
  -- holds the state before this update.
  if v_new = 'succeeded' and r.status <> 'succeeded' then
    insert into atelier.email_outbox (dedupe_key, kind, order_id, ref_id)
      values ('refund_confirmation:' || r.id, 'refund_confirmation', o.id, r.id)
      on conflict (dedupe_key) do nothing;
  end if;

  select coalesce(sum(amount_cents), 0)::integer into total_refunded
    from atelier.refunds where order_id = o.id and status = 'succeeded';

  if total_refunded >= coalesce(o.amount_received_cents, o.total_cents) then
    update atelier.orders set status = 'refunded', refunded_cents = total_refunded, updated_at = now() where id = o.id;
    update atelier.tickets set status = 'void', voided_at = now(), void_reason = 'refunded'
     where order_id = o.id and status <> 'void';
  elsif total_refunded > 0 then
    -- Still refund_pending while another refund for this order is in flight.
    update atelier.orders
       set status = case when exists (select 1 from atelier.refunds x where x.order_id = o.id and x.status in ('requested','pending'))
                         then 'refund_pending' else 'partially_refunded' end,
           refunded_cents = total_refunded, review_reason = 'partial_refund', updated_at = now()
     where id = o.id;
  elsif v_new in ('failed','canceled') and o.status = 'refund_pending'
        and not exists (select 1 from atelier.refunds where order_id = o.id and status in ('requested','pending')) then
    update atelier.orders set status = 'paid', updated_at = now() where id = o.id;
  end if;

  if v_new in ('failed','canceled') then
    perform atelier.record_ops_event('refund.failed', 'failed', 'order', o.order_number, 'stripe',
                                     'atelier.record_refund', 'REFUND_' || upper(v_new), null);
  end if;

  insert into atelier.audit_log (actor, action, entity, entity_id, detail)
    values ('stripe', 'refund.' || p_status, 'order', o.id::text,
            jsonb_build_object('refund', p_stripe_refund_id, 'amount', p_amount_cents, 'total_refunded', total_refunded));

  select * into o from atelier.orders where id = o.id;
  return jsonb_build_object('outcome', 'recorded', 'order_status', o.status, 'refunded_cents', total_refunded);
end $$;

-- A-12. Tell the waitlist that seats are free — at most `per_seat` people per
-- free seat, oldest first, each exactly once. Only for a published evening
-- that is on sale now. The email row and notified_at are written by the same
-- statement; two operators pressing the button at once notify nobody twice.
create or replace function atelier.notify_waitlist_batch(p_edition_id uuid, p_per_seat integer default 3)
returns table (waitlist_id uuid, name text, email text, locale text, quantity integer, remaining integer)
language plpgsql volatile security invoker set search_path = ''
as $$
#variable_conflict use_column
declare ed atelier.editions; v_remaining integer; v_limit integer;
begin
  if p_per_seat is null or p_per_seat not between 1 and 20 then
    raise exception 'atelier:invalid_quantity' using errcode = 'P0001';
  end if;
  select * into ed from atelier.editions e where e.id = p_edition_id for update;
  if not found then raise exception 'atelier:edition_not_found' using errcode = 'P0001'; end if;
  if ed.status <> 'published' or ed.starts_at <= now()
     or (ed.sales_open_at is not null and ed.sales_open_at > now())
     or (ed.sales_close_at is not null and ed.sales_close_at <= now()) then
    raise exception 'atelier:not_on_sale' using errcode = 'P0001';
  end if;
  v_remaining := greatest(ed.capacity - atelier.seats_taken(ed.id), 0);
  if v_remaining = 0 then return; end if;
  v_limit := v_remaining * p_per_seat;

  return query
  with picked as (
    select w.id from atelier.waitlist w
     where w.edition_id = ed.id and w.notified_at is null
     order by w.created_at, w.id
     limit v_limit
     for update skip locked
  ), marked as (
    update atelier.waitlist w set notified_at = now()
      from picked where w.id = picked.id
    returning w.id, w.name, w.email, w.locale, w.quantity
  ), queued as (
    insert into atelier.email_outbox (dedupe_key, kind, ref_id, note)
    select 'waitlist_opening:' || m.id || ':' || ed.id, 'waitlist_opening', m.id, v_remaining::text from marked m
    on conflict (dedupe_key) do nothing
    returning 1
  )
  select m.id, m.name, m.email, m.locale, m.quantity, v_remaining from marked m
   order by m.id;

  insert into atelier.audit_log (actor, action, entity, entity_id, detail)
    values ('system', 'waitlist.batch', 'edition', ed.id::text, jsonb_build_object('remaining', v_remaining, 'per_seat', p_per_seat));
end $$;

-- A-15. Reminders for paid AND partially refunded orders that still hold a
-- valid ticket, for published evenings starting in [p_from, p_to]. The outbox
-- row and reminder_sent_at are written together; returns the number queued.
create or replace function atelier.queue_reminders(p_from timestamptz, p_to timestamptz)
returns integer
language plpgsql volatile security invoker set search_path = ''
as $$
declare n integer;
begin
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '7 days' then
    raise exception 'atelier:invalid_input' using errcode = 'P0001';
  end if;
  with due as (
    select o.id from atelier.orders o
      join atelier.editions e on e.id = o.edition_id
     where e.status = 'published' and e.starts_at between p_from and p_to
       and o.status in ('paid','partially_refunded') and o.reminder_sent_at is null
       and exists (select 1 from atelier.tickets t where t.order_id = o.id and t.status = 'valid')
     for update of o skip locked
  ), stamped as (
    update atelier.orders o set reminder_sent_at = now(), updated_at = now()
      from due where o.id = due.id
    returning o.id
  ), queued as (
    insert into atelier.email_outbox (dedupe_key, kind, order_id)
    select 'reminder:' || s.id, 'reminder', s.id from stamped s
    on conflict (dedupe_key) do nothing
    returning 1
  )
  select count(*)::integer into n from stamped;
  return n;
end $$;

-- A-16. A private enquiry and its two emails, atomically; the same dedupe key
-- (a hash of the submission, computed by the caller) returns the first row.
create or replace function atelier.record_private_enquiry(p jsonb)
returns table (enquiry_id uuid, created boolean)
language plpgsql volatile security invoker set search_path = ''
as $$
#variable_conflict use_column
declare v_id uuid; v_key text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'atelier:invalid_input' using errcode = 'P0001';
  end if;
  v_key := p->>'dedupe_key';
  if v_key is null or length(v_key) not between 8 and 200 then
    raise exception 'atelier:invalid_input' using errcode = 'P0001';
  end if;

  select pe.id into v_id from atelier.private_enquiries pe where pe.dedupe_key = v_key;
  if found then
    return query select v_id, false;
    return;
  end if;

  insert into atelier.private_enquiries (kind, group_size, preferred_date, name, email, phone, company, message, locale, dedupe_key)
  values (p->>'kind', (p->>'group_size')::integer, nullif(p->>'preferred_date', '')::date, p->>'name',
          lower(p->>'email'), nullif(p->>'phone', ''), nullif(p->>'company', ''), coalesce(p->>'message', ''),
          coalesce(nullif(p->>'locale', ''), 'de'), v_key)
  on conflict (dedupe_key) do nothing
  returning id into v_id;

  if v_id is null then
    -- A concurrent submission of the same enquiry won the insert.
    select pe.id into v_id from atelier.private_enquiries pe where pe.dedupe_key = v_key;
    return query select v_id, false;
    return;
  end if;

  insert into atelier.email_outbox (dedupe_key, kind, ref_id)
  values ('enquiry_receipt:' || v_id, 'enquiry_receipt', v_id),
         ('enquiry_notification:' || v_id, 'enquiry_notification', v_id)
  on conflict (dedupe_key) do nothing;
  return query select v_id, true;
end $$;

-- ════════════════════════════════════════════════════════════════════════
-- Privileges. New objects explicitly; nothing broader is re-granted, so the
-- append-only revokes of 20261216120000 stay as they are.
-- ════════════════════════════════════════════════════════════════════════
alter table atelier.email_events  enable row level security;
alter table atelier.edition_costs enable row level security;
alter table atelier.ops_events    enable row level security;
alter table atelier.heartbeats    enable row level security;

revoke all on atelier.email_events, atelier.edition_costs, atelier.ops_events, atelier.heartbeats from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on atelier.email_events, atelier.edition_costs, atelier.ops_events, atelier.heartbeats from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on atelier.email_events, atelier.edition_costs, atelier.ops_events, atelier.heartbeats from authenticated';
  end if;
end $$;
grant select, insert, update, delete on atelier.email_events, atelier.edition_costs, atelier.heartbeats to service_role;
grant select, insert on atelier.ops_events to service_role;
-- Append-only, even for the service role (and even where a default privilege granted more).
revoke update, delete, truncate on atelier.ops_events from service_role;
revoke truncate on atelier.email_events, atelier.edition_costs, atelier.heartbeats from service_role;

do $$
declare fn text;
begin
  foreach fn in array array[
    'atelier.record_ops_event(text,text,text,text,text,text,text,text)',
    'atelier.confirm_order_paid(text,integer,text,text,boolean)',
    'atelier.request_refund(uuid,text,text)',
    'atelier.record_refund(text,text,integer,text,text)',
    'atelier.notify_waitlist_batch(uuid,integer)',
    'atelier.queue_reminders(timestamptz,timestamptz)',
    'atelier.record_private_enquiry(jsonb)'] loop
    execute format('revoke all on function %s from public', fn);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on function %s from anon', fn); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('revoke all on function %s from authenticated', fn); end if;
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end $$;
