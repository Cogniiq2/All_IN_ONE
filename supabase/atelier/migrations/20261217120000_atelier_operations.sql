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
--   provider_message_id, delivered_at, last_event_at, resend_of, five new kinds),
--   atelier.email_events, atelier.edition_costs, atelier.ops_events,
--   atelier.heartbeats.
--   D-7   the general ("next evening") waitlist: notify_waitlist_batch also
--         tells general entries — after the evening's own list, in the same
--         batch of k per free seat — ONCE per entry (kind waitlist_next_evening,
--         pointing at the evening; waitlist.notified_edition_id records which).
--         expire_stale_holds_by_edition() returns the evenings whose seats an
--         expired hold gave back, so the cron can notify their waitlists.
--   §4.8  edition costs are an accountable record: add, void (reason +
--         operator) and correct (void + replacement with corrects_id), each
--         audited; never edited or deleted (guard trigger, no DELETE grant).
--   M-01  atelier.payment_fees: Stripe's OWN fee per verified payment (balance
--         transaction fee/net/currency/id), append-only, idempotent per
--         balance transaction; orders_awaiting_fee() feeds a bounded retry.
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
                  'payment_received_pending','cancellation_accepted','refund_pending','internal_alert',
                  'waitlist_next_evening'));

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

-- ── 6. Edition costs: an accountable record ───────────────────────────────
-- An entry is never edited and never deleted. A mistake is VOIDED (when, by
-- whom, why); a correction voids the entry and adds its replacement, which
-- names the entry it corrects. Only non-voided actual costs count.
alter table atelier.edition_costs add column if not exists voided_at   timestamptz;
alter table atelier.edition_costs add column if not exists voided_by   text;
alter table atelier.edition_costs add column if not exists void_reason text;
alter table atelier.edition_costs add column if not exists corrects_id uuid;
alter table atelier.edition_costs drop constraint if exists edition_costs_void_check;
alter table atelier.edition_costs add constraint edition_costs_void_check check (
  (voided_at is null and voided_by is null and void_reason is null)
  or (voided_at is not null and length(btrim(voided_by)) between 1 and 200 and length(btrim(void_reason)) between 3 and 500));
alter table atelier.edition_costs drop constraint if exists edition_costs_corrects_id_fkey;
alter table atelier.edition_costs add constraint edition_costs_corrects_id_fkey
  foreign key (corrects_id) references atelier.edition_costs(id);
alter table atelier.edition_costs drop constraint if exists edition_costs_corrects_self_check;
alter table atelier.edition_costs add constraint edition_costs_corrects_self_check check (corrects_id is null or corrects_id <> id);
-- One replacement per entry: a second correction of the same entry is refused.
create unique index if not exists edition_costs_corrects_idx on atelier.edition_costs (corrects_id) where corrects_id is not null;

-- ── 7. Payment fees: Stripe's own figures, per verified payment ───────────
-- One row per Stripe balance transaction (txn_…), taken from the payment's
-- latest charge AFTER the payment was verified. Never estimated: when Stripe
-- has not reported the balance transaction yet, there is no row ("pending").
create table if not exists atelier.payment_fees (
  id                      uuid primary key default gen_random_uuid(),
  order_id                uuid not null references atelier.orders(id),
  payment_intent          text not null check (payment_intent ~ '^pi_[A-Za-z0-9_]{1,190}$'),
  balance_transaction_id  text not null unique check (balance_transaction_id ~ '^txn_[A-Za-z0-9_]{1,190}$'),
  amount_cents            integer not null check (amount_cents >= 0),
  fee_cents               integer not null check (fee_cents >= 0),
  net_cents               integer not null,
  currency                text not null check (currency ~ '^[A-Z]{3}$'),
  basis                   text not null default 'verified' check (basis = 'verified'),
  source                  text not null check (source in ('webhook','retry')),
  recorded_at             timestamptz not null default now(),
  check (net_cents = amount_cents - fee_cents)
);
-- One payment per order (Checkout, mode payment): one fee record per order.
create unique index if not exists payment_fees_order_idx on atelier.payment_fees (order_id);
comment on table atelier.payment_fees is
  'Stripe-reported fee per verified Atelier payment (balance transaction). Append-only; basis is always verified.';

-- ── 8. The general ("next evening") waitlist ──────────────────────────────
-- An entry without an edition is told ONCE, about one evening that is on sale
-- with free seats; the evening it was told about is recorded here. Joining
-- the general list again later re-arms the entry (lib/atelier/repository.ts).
alter table atelier.waitlist add column if not exists notified_edition_id uuid;
alter table atelier.waitlist drop constraint if exists waitlist_notified_edition_id_fkey;
alter table atelier.waitlist add constraint waitlist_notified_edition_id_fkey
  foreign key (notified_edition_id) references atelier.editions(id) on delete set null;
alter table atelier.waitlist drop constraint if exists waitlist_notified_edition_check;
alter table atelier.waitlist add constraint waitlist_notified_edition_check
  check (notified_edition_id is null or (edition_id is null and notified_at is not null));
create index if not exists waitlist_general_waiting_idx on atelier.waitlist (created_at, id)
  where edition_id is null and notified_at is null;

-- D-7: k people per free seat, operator-configurable (1–20); 3 by default.
insert into atelier.settings (key, value) values ('waitlist.per_seat', '3'::jsonb) on conflict (key) do nothing;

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

-- A-12 / D-7. Tell the waitlist that seats are free — at most `per_seat`
-- people per free seat, oldest first, each exactly once. Only for a published
-- evening that is on sale now. The evening's OWN list comes first; what is
-- left of the batch goes to the GENERAL ("next evening") list, oldest first,
-- whose entries are told once in all (notified_edition_id records the
-- evening) with an email that points at this evening. The email rows and
-- notified_at are written by the same statements; two operators pressing the
-- button at once notify nobody twice (row locks, skip locked).
-- Dropped first: the result gained `scope` (the migration was never applied
-- with the older shape, and a re-run recreates it identically).
drop function if exists atelier.notify_waitlist_batch(uuid, integer);
create function atelier.notify_waitlist_batch(p_edition_id uuid, p_per_seat integer default 3)
returns table (waitlist_id uuid, name text, email text, locale text, quantity integer, remaining integer, scope text)
language plpgsql volatile security invoker set search_path = ''
as $$
#variable_conflict use_column
declare ed atelier.editions; v_remaining integer; v_limit integer; v_own integer; v_general integer := 0;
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

  -- 1. The evening's own waitlist.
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
  select m.id, m.name, m.email, m.locale, m.quantity, v_remaining, 'edition'::text from marked m
   order by m.id;
  get diagnostics v_own = row_count;

  -- 2. The general list, with what is left of the batch.
  if v_limit - v_own > 0 then
    return query
    with picked as (
      select w.id from atelier.waitlist w
       where w.edition_id is null and w.notified_at is null
       order by w.created_at, w.id
       limit v_limit - v_own
       for update skip locked
    ), marked as (
      update atelier.waitlist w set notified_at = now(), notified_edition_id = ed.id
        from picked where w.id = picked.id
      returning w.id, w.name, w.email, w.locale, w.quantity, w.created_at
    ), queued as (
      -- The key carries the entry's (re-armed) join time, so someone who joins
      -- again after being told is told again — never twice for one joining.
      insert into atelier.email_outbox (dedupe_key, kind, ref_id, note)
      select 'waitlist_next_evening:' || m.id || ':' || ed.id || ':' || floor(extract(epoch from m.created_at))::bigint,
             'waitlist_next_evening', m.id, v_remaining::text from marked m
      on conflict (dedupe_key) do nothing
      returning 1
    )
    select m.id, m.name, m.email, m.locale, m.quantity, v_remaining, 'general'::text from marked m
     order by m.id;
    get diagnostics v_general = row_count;
  end if;

  insert into atelier.audit_log (actor, action, entity, entity_id, detail)
    values ('system', 'waitlist.batch', 'edition', ed.id::text,
            jsonb_build_object('remaining', v_remaining, 'per_seat', p_per_seat, 'edition_list', v_own, 'general_list', v_general));
end $$;

-- D-7. Expire stale holds and say WHICH evenings got seats back, so the
-- caller (the Atelier cron) can run each evening's waitlist batch. Same rule
-- as expire_stale_holds() (20261216120000), which stays for older callers.
create or replace function atelier.expire_stale_holds_by_edition()
returns table (edition_id uuid, released_seats integer, orders integer)
language sql volatile security invoker set search_path = ''
as $$
  with expired as (
    update atelier.orders o set status = 'expired', updated_at = now()
     where o.status = 'pending' and o.hold_expires_at < now() - interval '15 minutes'
     returning o.edition_id, o.quantity)
  select x.edition_id, sum(x.quantity)::integer, count(*)::integer
    from expired x group by x.edition_id order by x.edition_id;
$$;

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

-- §4.8. Edition costs are never edited or deleted: an UPDATE may only VOID a
-- live entry (voided_at/voided_by/void_reason, nothing else), and a DELETE is
-- refused — even for the service role, even where a default privilege
-- granted it.
create or replace function atelier.guard_edition_cost()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'atelier:cost_immutable' using errcode = 'P0001';
  end if;
  if old.voided_at is not null then
    raise exception 'atelier:cost_already_voided' using errcode = 'P0001';
  end if;
  if new.voided_at is null
     or (new.id, new.edition_id, new.category, new.kind, new.amount_cents, new.vat_rate_bp, new.supplier,
         new.document_ref, new.entered_by, new.entered_at, new.note, new.corrects_id)
        is distinct from
        (old.id, old.edition_id, old.category, old.kind, old.amount_cents, old.vat_rate_bp, old.supplier,
         old.document_ref, old.entered_by, old.entered_at, old.note, old.corrects_id) then
    raise exception 'atelier:cost_immutable' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists edition_costs_guard on atelier.edition_costs;
create trigger edition_costs_guard before update or delete on atelier.edition_costs
  for each row execute function atelier.guard_edition_cost();

-- One cost entry, audited in the same transaction. VAT only when the operator
-- enters it from a document; never defaulted.
create or replace function atelier.add_edition_cost(
  p_edition_id uuid, p_category text, p_kind text, p_amount_cents integer, p_vat_rate_bp integer,
  p_supplier text, p_document_ref text, p_note text, p_operator text
)
returns atelier.edition_costs
language plpgsql volatile security invoker set search_path = ''
as $$
declare c atelier.edition_costs;
begin
  if p_operator is null or btrim(p_operator) = '' then
    raise exception 'atelier:operator_required' using errcode = 'P0001';
  end if;
  if not exists (select 1 from atelier.editions where id = p_edition_id) then
    raise exception 'atelier:edition_not_found' using errcode = 'P0001';
  end if;
  insert into atelier.edition_costs (edition_id, category, kind, amount_cents, vat_rate_bp, supplier, document_ref, note, entered_by)
  values (p_edition_id, p_category, p_kind, p_amount_cents, p_vat_rate_bp,
          nullif(btrim(p_supplier), ''), nullif(btrim(p_document_ref), ''), nullif(btrim(p_note), ''), btrim(p_operator))
  returning * into c;
  insert into atelier.audit_log (actor, action, entity, entity_id, detail)
    values (c.entered_by, 'cost.added', 'edition', c.edition_id::text,
            jsonb_build_object('cost', c.id, 'category', c.category, 'kind', c.kind, 'amount', c.amount_cents));
  return c;
end $$;

-- Void a live entry: when, by whom and why. The row and its amount stay.
create or replace function atelier.void_edition_cost(p_cost_id uuid, p_reason text, p_operator text)
returns atelier.edition_costs
language plpgsql volatile security invoker set search_path = ''
as $$
declare c atelier.edition_costs;
begin
  if p_operator is null or btrim(p_operator) = '' then
    raise exception 'atelier:operator_required' using errcode = 'P0001';
  end if;
  if p_reason is null or length(btrim(p_reason)) not between 3 and 500 then
    raise exception 'atelier:reason_required' using errcode = 'P0001';
  end if;
  select * into c from atelier.edition_costs where id = p_cost_id for update;
  if not found then raise exception 'atelier:cost_not_found' using errcode = 'P0001'; end if;
  if c.voided_at is not null then raise exception 'atelier:cost_already_voided' using errcode = 'P0001'; end if;
  update atelier.edition_costs
     set voided_at = now(), voided_by = btrim(p_operator), void_reason = btrim(p_reason)
   where id = c.id
  returning * into c;
  insert into atelier.audit_log (actor, action, entity, entity_id, detail)
    values (c.voided_by, 'cost.voided', 'edition', c.edition_id::text,
            jsonb_build_object('cost', c.id, 'amount', c.amount_cents, 'reason', c.void_reason));
  return c;
end $$;

-- Correct an entry: void it (with the reason) and add its replacement, which
-- names the entry it corrects — one transaction, one audit row.
create or replace function atelier.correct_edition_cost(
  p_cost_id uuid, p_reason text, p_operator text,
  p_category text, p_kind text, p_amount_cents integer, p_vat_rate_bp integer,
  p_supplier text, p_document_ref text, p_note text
)
returns atelier.edition_costs
language plpgsql volatile security invoker set search_path = ''
as $$
declare old_c atelier.edition_costs; c atelier.edition_costs;
begin
  if p_operator is null or btrim(p_operator) = '' then
    raise exception 'atelier:operator_required' using errcode = 'P0001';
  end if;
  if p_reason is null or length(btrim(p_reason)) not between 3 and 500 then
    raise exception 'atelier:reason_required' using errcode = 'P0001';
  end if;
  select * into old_c from atelier.edition_costs where id = p_cost_id for update;
  if not found then raise exception 'atelier:cost_not_found' using errcode = 'P0001'; end if;
  if old_c.voided_at is not null then raise exception 'atelier:cost_already_voided' using errcode = 'P0001'; end if;
  update atelier.edition_costs
     set voided_at = now(), voided_by = btrim(p_operator), void_reason = 'corrected: ' || btrim(p_reason)
   where id = old_c.id;
  insert into atelier.edition_costs (edition_id, category, kind, amount_cents, vat_rate_bp, supplier, document_ref, note, entered_by, corrects_id)
  values (old_c.edition_id, p_category, p_kind, p_amount_cents, p_vat_rate_bp,
          nullif(btrim(p_supplier), ''), nullif(btrim(p_document_ref), ''), nullif(btrim(p_note), ''), btrim(p_operator), old_c.id)
  returning * into c;
  insert into atelier.audit_log (actor, action, entity, entity_id, detail)
    values (c.entered_by, 'cost.corrected', 'edition', c.edition_id::text,
            jsonb_build_object('cost', c.id, 'corrects', old_c.id, 'amount_before', old_c.amount_cents,
                               'amount', c.amount_cents, 'reason', btrim(p_reason)));
  return c;
end $$;

-- M-01. Store Stripe's own fee for a VERIFIED payment. Called after the
-- webhook verified the payment (and by the bounded retry), with the figures
-- of the payment's balance transaction. Idempotent per balance transaction;
-- changes no order, ticket or email. Outcomes:
--   recorded | duplicate | unknown_order | not_verified | conflict
create or replace function atelier.record_payment_fee(
  p_payment_intent text, p_balance_transaction text, p_amount_cents integer,
  p_fee_cents integer, p_net_cents integer, p_currency text, p_source text
)
returns jsonb
language plpgsql volatile security invoker set search_path = ''
as $$
declare o atelier.orders; f atelier.payment_fees; v_id uuid;
begin
  if p_payment_intent is null or p_payment_intent !~ '^pi_[A-Za-z0-9_]{1,190}$'
     or p_balance_transaction is null or p_balance_transaction !~ '^txn_[A-Za-z0-9_]{1,190}$'
     or p_amount_cents is null or p_amount_cents < 0 or p_fee_cents is null or p_fee_cents < 0
     or p_net_cents is null or p_net_cents <> p_amount_cents - p_fee_cents
     or p_currency is null or p_currency !~ '^[A-Za-z]{3}$' or p_source not in ('webhook','retry') then
    raise exception 'atelier:invalid_input' using errcode = 'P0001';
  end if;
  select * into f from atelier.payment_fees where balance_transaction_id = p_balance_transaction;
  if found then return jsonb_build_object('outcome', 'duplicate', 'order_id', f.order_id); end if;

  select * into o from atelier.orders where stripe_payment_intent = p_payment_intent;
  if not found then return jsonb_build_object('outcome', 'unknown_order'); end if;
  -- Only a payment the webhook verified: money received and recorded on the order.
  if o.status not in ('paid','requires_review','refund_pending','partially_refunded','refunded')
     or o.amount_received_cents is null then
    return jsonb_build_object('outcome', 'not_verified', 'order_id', o.id);
  end if;
  select * into f from atelier.payment_fees where order_id = o.id;
  if found then
    -- A second, different balance transaction for one order: a person looks.
    perform atelier.record_ops_event('payment.fee_conflict', 'failed', 'order', o.order_number, 'stripe',
                                     'atelier.record_payment_fee', 'FEE_CONFLICT', null);
    return jsonb_build_object('outcome', 'conflict', 'order_id', o.id);
  end if;

  insert into atelier.payment_fees (order_id, payment_intent, balance_transaction_id, amount_cents, fee_cents, net_cents, currency, source)
  values (o.id, p_payment_intent, p_balance_transaction, p_amount_cents, p_fee_cents, p_net_cents, upper(p_currency), p_source)
  on conflict do nothing
  returning id into v_id;
  if v_id is null then
    return jsonb_build_object('outcome', 'duplicate', 'order_id', o.id);
  end if;
  insert into atelier.audit_log (actor, action, entity, entity_id, detail)
    values ('stripe', 'payment.fee_recorded', 'order', o.id::text,
            jsonb_build_object('fee', p_fee_cents, 'currency', upper(p_currency), 'source', p_source));
  return jsonb_build_object('outcome', 'recorded', 'order_id', o.id, 'fee_cents', p_fee_cents);
end $$;

-- M-01 retry. Verified payments of the last 14 days whose fee is not stored
-- yet — newest first, so one payment Stripe never settles cannot starve the
-- others; at most 25 per call.
create or replace function atelier.orders_awaiting_fee(p_limit integer default 10)
returns table (order_id uuid, order_number text, payment_intent text, paid_at timestamptz)
language sql stable security invoker set search_path = ''
as $$
  select o.id, o.order_number, o.stripe_payment_intent, o.paid_at
    from atelier.orders o
   where o.status in ('paid','requires_review','refund_pending','partially_refunded','refunded')
     and o.amount_received_cents is not null
     and o.stripe_payment_intent ~ '^pi_'
     and coalesce(o.paid_at, o.updated_at) > now() - interval '14 days'
     and not exists (select 1 from atelier.payment_fees f where f.order_id = o.id)
   order by coalesce(o.paid_at, o.updated_at) desc, o.id
   limit least(greatest(coalesce(p_limit, 10), 1), 25);
$$;

-- ════════════════════════════════════════════════════════════════════════
-- Privileges. New objects explicitly; nothing broader is re-granted, so the
-- append-only revokes of 20261216120000 stay as they are.
-- ════════════════════════════════════════════════════════════════════════
alter table atelier.email_events  enable row level security;
alter table atelier.edition_costs enable row level security;
alter table atelier.ops_events    enable row level security;
alter table atelier.heartbeats    enable row level security;
alter table atelier.payment_fees  enable row level security;

revoke all on atelier.email_events, atelier.edition_costs, atelier.ops_events, atelier.heartbeats, atelier.payment_fees from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on atelier.email_events, atelier.edition_costs, atelier.ops_events, atelier.heartbeats, atelier.payment_fees from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on atelier.email_events, atelier.edition_costs, atelier.ops_events, atelier.heartbeats, atelier.payment_fees from authenticated';
  end if;
end $$;
grant select, insert, update, delete on atelier.email_events, atelier.heartbeats to service_role;
-- Costs: insert and void (the guard trigger allows an UPDATE only to void); never delete.
grant select, insert, update on atelier.edition_costs to service_role;
grant select, insert on atelier.ops_events, atelier.payment_fees to service_role;
-- Append-only, even for the service role (and even where a default privilege granted more).
revoke update, delete, truncate on atelier.ops_events, atelier.payment_fees from service_role;
revoke delete, truncate on atelier.edition_costs from service_role;
revoke truncate on atelier.email_events, atelier.heartbeats from service_role;

do $$
declare fn text;
begin
  foreach fn in array array[
    'atelier.record_ops_event(text,text,text,text,text,text,text,text)',
    'atelier.confirm_order_paid(text,integer,text,text,boolean)',
    'atelier.request_refund(uuid,text,text)',
    'atelier.record_refund(text,text,integer,text,text)',
    'atelier.notify_waitlist_batch(uuid,integer)',
    'atelier.expire_stale_holds_by_edition()',
    'atelier.queue_reminders(timestamptz,timestamptz)',
    'atelier.record_private_enquiry(jsonb)',
    'atelier.guard_edition_cost()',
    'atelier.add_edition_cost(uuid,text,text,integer,integer,text,text,text,text)',
    'atelier.void_edition_cost(uuid,text,text)',
    'atelier.correct_edition_cost(uuid,text,text,text,text,integer,integer,text,text,text)',
    'atelier.record_payment_fee(text,text,integer,integer,integer,text,text)',
    'atelier.orders_awaiting_fee(integer)'] loop
    execute format('revoke all on function %s from public', fn);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on function %s from anon', fn); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('revoke all on function %s from authenticated', fn); end if;
    -- The trigger function is invoked by the trigger, never called.
    if fn <> 'atelier.guard_edition_cost()' then
      execute format('grant execute on function %s to service_role', fn);
    end if;
  end loop;
end $$;
