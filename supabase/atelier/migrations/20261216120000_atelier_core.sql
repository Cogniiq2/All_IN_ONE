-- ════════════════════════════════════════════════════════════════════════════
-- BoLaGio Atelier — core schema.
--
-- TARGET: the Atelier's OWN Supabase project. Never the shared accommodation
-- project. The application refuses to sell when ATELIER_SUPABASE_URL equals
-- SUPABASE_URL on staging/production (lib/atelier/config.ts).
--
-- Privilege model (docs/atelier/security-audit.md):
--   1. schema `atelier`: USAGE for service_role only. anon/authenticated
--      cannot even resolve a name in it.
--   2. tables/sequences: no privileges for PUBLIC/anon/authenticated.
--   3. RLS enabled on every table with NO policy (third layer).
--   4. functions: SECURITY INVOKER, search_path = '', EXECUTE revoked from
--      PUBLIC/anon/authenticated, granted to service_role only.
--   5. Callers never supply a price, currency, VAT rate, hold length, ticket
--      code or payment confirmation they could choose. Every authoritative
--      value is read or generated inside the function.
-- ════════════════════════════════════════════════════════════════════════════

create schema if not exists atelier;

revoke all on schema atelier from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on schema atelier from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'revoke all on schema atelier from authenticated'; end if;
end $$;
grant usage on schema atelier to service_role;

-- Objects created from here on by this role: nothing for PUBLIC/anon/authenticated.
alter default privileges in schema atelier revoke all on tables from public;
alter default privileges in schema atelier revoke all on sequences from public;
alter default privileges in schema atelier revoke execute on functions from public;
alter default privileges in schema atelier grant all on tables to service_role;
alter default privileges in schema atelier grant all on sequences to service_role;
alter default privileges in schema atelier grant execute on functions to service_role;

-- ── Formats ─────────────────────────────────────────────────────────────────
create table atelier.formats (
  code                  text primary key check (code ~ '^[a-z][a-z_]{1,30}$'),
  name_de               text not null,
  name_en               text not null,
  summary_de            text not null default '',
  summary_en            text not null default '',
  duration_minutes      integer not null check (duration_minutes between 30 and 720),
  default_price_cents   integer not null check (default_price_cents >= 0),
  default_capacity      integer not null check (default_capacity between 1 and 500),
  includes              jsonb not null default '[]'::jsonb check (jsonb_typeof(includes) = 'array'),
  active                boolean not null default false,
  sort                  integer not null default 0,
  updated_at            timestamptz not null default now()
);

-- ── Settings (operator-configurable, non-secret) ────────────────────────────
create table atelier.settings (
  key         text primary key check (key ~ '^[a-z][a-z0-9_.]{1,60}$'),
  value       jsonb not null,
  updated_at  timestamptz not null default now(),
  updated_by  text
);

-- ── Media (photographs; placeholders are flagged and never served in production)
create table atelier.media (
  id                 uuid primary key default gen_random_uuid(),
  url                text not null check (url ~ '^(/|https://)'),
  alt_de             text not null,
  alt_en             text not null,
  credit             text,
  is_placeholder     boolean not null default false,
  consent_confirmed  boolean not null default false,
  created_at         timestamptz not null default now(),
  created_by         text
);

-- ── Editions (one bookable evening) ─────────────────────────────────────────
create table atelier.editions (
  id                 uuid primary key default gen_random_uuid(),
  slug               text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{2,80}$'),
  format_code        text not null references atelier.formats(code),
  title_de           text not null,
  title_en           text not null,
  theme_de           text,
  theme_en           text,
  description_de     text not null default '',
  description_en     text not null default '',
  doors_at           timestamptz not null,
  starts_at          timestamptz not null,
  ends_at            timestamptz not null,
  capacity           integer not null check (capacity between 1 and 500),
  price_cents        integer not null check (price_cents >= 0),
  currency           text not null default 'EUR' check (currency = 'EUR'),
  vat_rate_bp        integer check (vat_rate_bp between 0 and 10000),
  max_per_order      integer not null default 6 check (max_per_order between 1 and 20),
  minimum_age        integer check (minimum_age between 0 and 99),
  status             text not null default 'draft'
                     check (status in ('draft','published','cancelled','archived')),
  sales_open_at      timestamptz,
  sales_close_at     timestamptz,
  hero_media_id      uuid references atelier.media(id),
  published_at       timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  created_by         text,
  updated_by         text,
  check (doors_at <= starts_at),
  check (ends_at > starts_at),
  check (sales_close_at is null or sales_open_at is null or sales_close_at > sales_open_at)
);
create index editions_status_starts_idx on atelier.editions (status, starts_at);

-- Artists, DJs, hosts. Only `confirmed` people are ever shown publicly.
create table atelier.edition_people (
  id          uuid primary key default gen_random_uuid(),
  edition_id  uuid not null references atelier.editions(id) on delete cascade,
  role        text not null check (role in ('artist','dj','host')),
  name        text not null,
  note_de     text,
  note_en     text,
  link        text check (link is null or link ~ '^https://'),
  confirmed   boolean not null default false,
  sort        integer not null default 0
);
create index edition_people_edition_idx on atelier.edition_people (edition_id);

-- ── Orders ──────────────────────────────────────────────────────────────────
create table atelier.orders (
  id                     uuid primary key default gen_random_uuid(),
  order_number           text not null unique check (order_number ~ '^ATL-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$'),
  edition_id             uuid not null references atelier.editions(id),
  quantity               integer not null check (quantity between 1 and 20),
  unit_price_cents       integer not null check (unit_price_cents >= 0),
  total_cents            integer not null check (total_cents = unit_price_cents * quantity),
  currency               text not null check (currency = 'EUR'),
  vat_rate_bp            integer not null check (vat_rate_bp between 0 and 10000),
  status                 text not null default 'pending'
                         check (status in ('pending','paid','requires_review','expired','cancelled',
                                           'refund_pending','refunded','partially_refunded')),
  review_reason          text,
  hold_expires_at        timestamptz not null,
  livemode               boolean not null,
  first_name             text not null check (length(first_name) between 1 and 120),
  last_name              text not null check (length(last_name) between 1 and 120),
  email                  text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 200),
  locale                 text not null default 'de' check (locale in ('de','en')),
  marketing_consent      boolean not null default false,
  terms_version          text not null,
  stripe_session_id      text unique,
  stripe_payment_intent  text unique,
  amount_received_cents  integer,
  refunded_cents         integer not null default 0 check (refunded_cents >= 0),
  paid_at                timestamptz,
  cancelled_at           timestamptz,
  reminder_sent_at       timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create index orders_edition_status_idx on atelier.orders (edition_id, status);
create index orders_email_idx on atelier.orders (lower(email));

-- ── Tickets ─────────────────────────────────────────────────────────────────
create table atelier.tickets (
  id              uuid primary key default gen_random_uuid(),
  order_id        uuid not null references atelier.orders(id),
  edition_id      uuid not null references atelier.editions(id),
  seq             integer not null check (seq >= 1),
  code            text not null unique check (code ~ '^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){3}$'),
  status          text not null default 'valid' check (status in ('valid','checked_in','void')),
  checked_in_at   timestamptz,
  checked_in_by   text,
  voided_at       timestamptz,
  void_reason     text,
  created_at      timestamptz not null default now(),
  unique (order_id, seq)
);
create index tickets_edition_idx on atelier.tickets (edition_id);

create table atelier.checkins (
  id              bigint generated always as identity primary key,
  edition_id      uuid references atelier.editions(id),
  ticket_id       uuid references atelier.tickets(id),
  code_attempted  text not null,
  result          text not null check (result in ('admitted','duplicate','void','unknown','wrong_edition','not_paid')),
  operator        text not null,
  at              timestamptz not null default now()
);

-- ── Refunds (a request is not a refund) ─────────────────────────────────────
create table atelier.refunds (
  id                uuid primary key default gen_random_uuid(),
  order_id          uuid not null references atelier.orders(id),
  stripe_refund_id  text unique,
  amount_cents      integer not null check (amount_cents > 0),
  status            text not null default 'requested'
                    check (status in ('requested','pending','succeeded','failed','canceled')),
  reason            text,
  requested_by      text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index refunds_order_idx on atelier.refunds (order_id);

-- ── Stripe event inbox (reliable, replay-safe) ──────────────────────────────
create table atelier.stripe_events (
  event_id      text primary key check (event_id ~ '^evt_'),
  type          text not null,
  livemode      boolean not null,
  status        text not null default 'processing' check (status in ('processing','processed','ignored','failed')),
  attempts      integer not null default 1,
  last_error    text,
  received_at   timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- ── Waitlist and private enquiries ──────────────────────────────────────────
create table atelier.waitlist (
  id           uuid primary key default gen_random_uuid(),
  edition_id   uuid references atelier.editions(id) on delete set null,
  name         text not null check (length(name) between 1 and 120),
  email        text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 200),
  quantity     integer not null default 1 check (quantity between 1 and 20),
  locale       text not null default 'de' check (locale in ('de','en')),
  notified_at  timestamptz,
  created_at   timestamptz not null default now()
);
create unique index waitlist_unique_idx on atelier.waitlist (coalesce(edition_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(email));

create table atelier.private_enquiries (
  id               uuid primary key default gen_random_uuid(),
  kind             text not null check (kind in ('private_atelier','corporate_atelier','private_after_dark','other')),
  group_size       integer not null check (group_size between 1 and 200),
  preferred_date   date,
  name             text not null check (length(name) between 1 and 120),
  email            text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 200),
  phone            text check (phone is null or length(phone) <= 40),
  company          text check (company is null or length(company) <= 160),
  message          text not null default '' check (length(message) <= 4000),
  locale           text not null default 'de' check (locale in ('de','en')),
  status           text not null default 'new' check (status in ('new','contacted','offered','won','lost','closed')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- ── Email outbox (exactly-once per dedupe key; content rendered at send) ────
create table atelier.email_outbox (
  id            uuid primary key default gen_random_uuid(),
  dedupe_key    text not null unique,
  kind          text not null check (kind in ('order_confirmation','reminder','schedule_change','event_cancelled',
                                              'refund_confirmation','waitlist_joined','waitlist_opening',
                                              'enquiry_receipt','enquiry_notification','order_review','thank_you')),
  order_id      uuid references atelier.orders(id),
  ref_id        uuid,
  note          text,
  status        text not null default 'pending' check (status in ('pending','sending','sent','failed','suppressed')),
  attempts      integer not null default 0,
  provider_id   text,
  last_error    text,
  created_at    timestamptz not null default now(),
  claimed_at    timestamptz,
  sent_at       timestamptz
);
create index email_outbox_status_idx on atelier.email_outbox (status, created_at);

-- ── Audit ───────────────────────────────────────────────────────────────────
create table atelier.audit_log (
  id         bigint generated always as identity primary key,
  actor      text not null,
  action     text not null,
  entity     text not null,
  entity_id  text,
  detail     jsonb not null default '{}'::jsonb,
  at         timestamptz not null default now()
);

-- ════════════════════════════════════════════════════════════════════════════
-- Functions. SECURITY INVOKER (the default, stated), search_path = ''.
-- ════════════════════════════════════════════════════════════════════════════

-- Crockford base32 without I, L, O, U. 32 symbols: a byte mod 32 is uniform.
create function atelier.random_code(p_chars integer)
returns text
language plpgsql volatile security invoker set search_path = ''
as $$
declare
  alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_out text := '';
  b bytea;
  i integer;
  -- uuid v4: byte 6 high nibble and byte 8 high bits are fixed; skip both bytes.
  positions constant integer[] := array[0,1,2,3,4,5,7,9,10,11,12,13,14,15];
begin
  while length(v_out) < p_chars loop
    b := pg_catalog.uuid_send(pg_catalog.gen_random_uuid());
    foreach i in array positions loop
      exit when length(v_out) >= p_chars;
      v_out := v_out || substr(alphabet, (get_byte(b, i) % 32) + 1, 1);
    end loop;
  end loop;
  return v_out;
end $$;

-- Seats taken: paid/held-for-review/refund-pending, plus live holds.
create function atelier.seats_taken(p_edition_id uuid, p_exclude_order uuid default null)
returns integer
language sql stable security invoker set search_path = ''
as $$
  select coalesce(sum(o.quantity), 0)::integer
  from atelier.orders o
  where o.edition_id = p_edition_id
    and (p_exclude_order is null or o.id <> p_exclude_order)
    and (o.status in ('paid','requires_review','refund_pending','partially_refunded')
         or (o.status = 'pending' and o.hold_expires_at > now()));
$$;

-- Hold length is a constant of the system, not a parameter: the Checkout
-- Session expires after 30 minutes (Stripe's minimum), the hold 5 minutes later.
create function atelier.hold_minutes()
returns integer language sql immutable security invoker set search_path = '' as $$ select 35 $$;

create function atelier.create_order_with_hold(
  p_edition_id uuid,
  p_quantity integer,
  p_first_name text,
  p_last_name text,
  p_email text,
  p_locale text,
  p_marketing_consent boolean,
  p_terms_version text,
  p_livemode boolean
)
returns atelier.orders
language plpgsql volatile security invoker set search_path = ''
as $$
declare
  ed atelier.editions;
  remaining integer;
  o atelier.orders;
  attempt integer := 0;
begin
  if p_quantity is null or p_quantity < 1 then
    raise exception 'atelier:invalid_quantity' using errcode = 'P0001';
  end if;

  select * into ed from atelier.editions where id = p_edition_id for update;
  if not found then raise exception 'atelier:edition_not_found' using errcode = 'P0001'; end if;
  if ed.status <> 'published' then raise exception 'atelier:not_on_sale' using errcode = 'P0001'; end if;
  if ed.starts_at <= now() then raise exception 'atelier:not_on_sale' using errcode = 'P0001'; end if;
  if ed.sales_open_at is not null and ed.sales_open_at > now() then raise exception 'atelier:not_on_sale' using errcode = 'P0001'; end if;
  if ed.sales_close_at is not null and ed.sales_close_at <= now() then raise exception 'atelier:not_on_sale' using errcode = 'P0001'; end if;
  if ed.vat_rate_bp is null then raise exception 'atelier:vat_not_configured' using errcode = 'P0001'; end if;
  if ed.price_cents <= 0 then raise exception 'atelier:price_not_configured' using errcode = 'P0001'; end if;
  if p_quantity > ed.max_per_order then raise exception 'atelier:quantity_limit' using errcode = 'P0001'; end if;

  remaining := ed.capacity - atelier.seats_taken(ed.id);
  if remaining < p_quantity then
    raise exception 'atelier:capacity:%', greatest(remaining, 0) using errcode = 'P0001';
  end if;

  loop
    attempt := attempt + 1;
    begin
      insert into atelier.orders (
        order_number, edition_id, quantity, unit_price_cents, total_cents, currency, vat_rate_bp,
        hold_expires_at, livemode, first_name, last_name, email, locale, marketing_consent, terms_version
      ) values (
        'ATL-' || atelier.random_code(4) || '-' || atelier.random_code(4),
        ed.id, p_quantity, ed.price_cents, ed.price_cents * p_quantity, ed.currency, ed.vat_rate_bp,
        now() + make_interval(mins => atelier.hold_minutes()), p_livemode,
        btrim(p_first_name), btrim(p_last_name), lower(btrim(p_email)),
        case when p_locale = 'en' then 'en' else 'de' end,
        coalesce(p_marketing_consent, false), p_terms_version
      ) returning * into o;
      exit;
    exception when unique_violation then
      if attempt >= 5 then raise; end if;
    end;
  end loop;

  return o;
end $$;

-- Binds the Stripe Checkout Session to the order exactly once.
create function atelier.attach_checkout_session(p_order_id uuid, p_session_id text)
returns void
language plpgsql volatile security invoker set search_path = ''
as $$
declare o atelier.orders;
begin
  if p_session_id !~ '^cs_(test|live)_[A-Za-z0-9]+$' then
    raise exception 'atelier:invalid_session' using errcode = 'P0001';
  end if;
  select * into o from atelier.orders where id = p_order_id for update;
  if not found then raise exception 'atelier:order_not_found' using errcode = 'P0001'; end if;
  if o.stripe_session_id is not null and o.stripe_session_id <> p_session_id then
    raise exception 'atelier:session_already_attached' using errcode = 'P0001';
  end if;
  if (p_session_id like 'cs_live_%') <> o.livemode then
    raise exception 'atelier:mode_mismatch' using errcode = 'P0001';
  end if;
  update atelier.orders set stripe_session_id = p_session_id, updated_at = now() where id = o.id;
end $$;

-- Issues tickets for a VERIFIED payment. Every fact is compared again here,
-- against the order the database holds; a mismatch never issues a ticket.
create function atelier.confirm_order_paid(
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

-- Releases an unpaid hold (session expired, guest cancelled). Never touches a paid order.
create function atelier.cancel_pending_order(p_session_id text, p_reason text)
returns text
language plpgsql volatile security invoker set search_path = ''
as $$
declare o atelier.orders;
begin
  select * into o from atelier.orders where stripe_session_id = p_session_id for update;
  if not found then return 'unknown_order'; end if;
  if o.status <> 'pending' then return 'not_pending'; end if;
  update atelier.orders
     set status = case when p_reason = 'expired' then 'expired' else 'cancelled' end,
         cancelled_at = now(), updated_at = now()
   where id = o.id;
  return 'released';
end $$;

create function atelier.expire_stale_holds()
returns integer
language sql volatile security invoker set search_path = ''
as $$
  with expired as (
    update atelier.orders set status = 'expired', updated_at = now()
     where status = 'pending' and hold_expires_at < now() - interval '15 minutes'
     returning 1)
  select count(*)::integer from expired;
$$;

-- Admission. Atomic: two simultaneous scans of one code admit once.
create function atelier.check_in(p_code text, p_edition_id uuid, p_operator text)
returns jsonb
language plpgsql volatile security invoker set search_path = ''
as $$
declare
  t atelier.tickets;
  o atelier.orders;
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g'));
  normalised text;
  result text;
begin
  if p_operator is null or btrim(p_operator) = '' then
    raise exception 'atelier:operator_required' using errcode = 'P0001';
  end if;
  if length(v_code) = 20 then
    normalised := substr(v_code,1,5) || '-' || substr(v_code,6,5) || '-' || substr(v_code,11,5) || '-' || substr(v_code,16,5);
  else
    normalised := coalesce(p_code, '');
  end if;

  select * into t from atelier.tickets tk where tk.code = normalised for update;
  if not found then
    result := 'unknown';
  else
    select * into o from atelier.orders where id = t.order_id;
    if t.edition_id <> p_edition_id then result := 'wrong_edition';
    elsif t.status = 'void' then result := 'void';
    elsif o.status not in ('paid','partially_refunded') then result := 'not_paid';
    elsif t.status = 'checked_in' then result := 'duplicate';
    else
      update atelier.tickets set status = 'checked_in', checked_in_at = now(), checked_in_by = p_operator
       where id = t.id returning * into t;
      result := 'admitted';
    end if;
  end if;

  insert into atelier.checkins (edition_id, ticket_id, code_attempted, result, operator)
    values (p_edition_id, t.id, left(coalesce(p_code, ''), 64), result, p_operator);

  return jsonb_build_object(
    'result', result,
    'ticket_id', t.id,
    'seq', t.seq,
    'order_number', o.order_number,
    'name', case when o.id is null then null else o.first_name || ' ' || left(o.last_name, 1) || '.' end,
    'quantity', o.quantity,
    'checked_in_at', t.checked_in_at
  );
end $$;

-- An operator's refund REQUEST. Blocks admission; changes no money.
create function atelier.request_refund(p_order_id uuid, p_operator text, p_reason text)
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

-- Binds Stripe's refund id to the request once the API accepted it.
create function atelier.attach_refund(p_refund_id uuid, p_stripe_refund_id text, p_status text)
returns void
language plpgsql volatile security invoker set search_path = ''
as $$
begin
  if p_stripe_refund_id !~ '^re_' then raise exception 'atelier:invalid_refund' using errcode = 'P0001'; end if;
  update atelier.refunds
     set stripe_refund_id = p_stripe_refund_id,
         status = case when status = 'requested' then 'pending' else status end,
         updated_at = now()
   where id = p_refund_id and (stripe_refund_id is null or stripe_refund_id = p_stripe_refund_id);
  if not found then raise exception 'atelier:refund_not_found' using errcode = 'P0001'; end if;
  -- The API's own status is not trusted for completion: only the webhook
  -- (record_refund) moves money state.
  perform p_status;
end $$;

-- Stripe's VERIFIED refund state. The only path that marks money returned.
create function atelier.record_refund(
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

-- Public read model. Called server-side with the service role; returns only
-- published, upcoming editions and only aggregate seat numbers.
create function atelier.public_editions(p_limit integer default 50)
returns table (
  id uuid, slug text, format_code text, title_de text, title_en text, theme_de text, theme_en text,
  description_de text, description_en text, doors_at timestamptz, starts_at timestamptz, ends_at timestamptz,
  capacity integer, price_cents integer, currency text, vat_configured boolean, max_per_order integer,
  minimum_age integer, sales_open_at timestamptz, sales_close_at timestamptz, remaining integer,
  hero_url text, hero_alt_de text, hero_alt_en text, hero_is_placeholder boolean, published_at timestamptz
)
language sql stable security invoker set search_path = ''
as $$
  select e.id, e.slug, e.format_code, e.title_de, e.title_en, e.theme_de, e.theme_en,
         e.description_de, e.description_en, e.doors_at, e.starts_at, e.ends_at,
         e.capacity, e.price_cents, e.currency, e.vat_rate_bp is not null, e.max_per_order,
         e.minimum_age, e.sales_open_at, e.sales_close_at,
         greatest(e.capacity - atelier.seats_taken(e.id), 0),
         m.url, m.alt_de, m.alt_en, m.is_placeholder, e.published_at
    from atelier.editions e
    left join atelier.media m on m.id = e.hero_media_id
   where e.status in ('published','cancelled') and e.ends_at > now()
   order by e.starts_at
   limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

-- ════════════════════════════════════════════════════════════════════════════
-- Privileges, stated explicitly (defaults above are belt; this is braces).
-- ════════════════════════════════════════════════════════════════════════════
alter table atelier.formats            enable row level security;
alter table atelier.settings           enable row level security;
alter table atelier.media              enable row level security;
alter table atelier.editions           enable row level security;
alter table atelier.edition_people     enable row level security;
alter table atelier.orders             enable row level security;
alter table atelier.tickets            enable row level security;
alter table atelier.checkins           enable row level security;
alter table atelier.refunds            enable row level security;
alter table atelier.stripe_events      enable row level security;
alter table atelier.waitlist           enable row level security;
alter table atelier.private_enquiries  enable row level security;
alter table atelier.email_outbox       enable row level security;
alter table atelier.audit_log          enable row level security;

revoke all on all tables    in schema atelier from public;
revoke all on all sequences in schema atelier from public;
revoke all on all functions in schema atelier from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all tables in schema atelier from anon';
    execute 'revoke all on all sequences in schema atelier from anon';
    execute 'revoke all on all functions in schema atelier from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on all tables in schema atelier from authenticated';
    execute 'revoke all on all sequences in schema atelier from authenticated';
    execute 'revoke all on all functions in schema atelier from authenticated';
  end if;
end $$;
grant all on all tables    in schema atelier to service_role;
grant all on all sequences in schema atelier to service_role;
grant execute on all functions in schema atelier to service_role;

-- The audit trail is append-only, even for the service role.
revoke update, delete, truncate on atelier.audit_log from service_role;
revoke update, delete, truncate on atelier.checkins from service_role;

-- ── Seed: formats from the owners' brief. Prices gross, EUR. VAT NOT seeded.
insert into atelier.formats (code, name_de, name_en, summary_de, summary_en, duration_minutes, default_price_cents, default_capacity, includes, active, sort) values
  ('session', 'Atelier Session', 'Atelier Session',
   'Ein geführter Malabend in der Galerie 26: Leinwand, Material, Anleitung und ein Welcome Drink.',
   'A guided painting evening at Galerie 26: canvas, materials, guidance and a welcome drink.',
   180, 5900, 20,
   '[{"de":"Leinwand und Staffelei","en":"Canvas and easel"},{"de":"Farben, Pinsel und Schürze","en":"Paints, brushes and apron"},{"de":"Anleitung durch den Abend","en":"Guidance through the evening"},{"de":"Welcome Drink und Wasser","en":"Welcome drink and water"},{"de":"Zugang zur Galerie 26","en":"Access to Galerie 26"}]'::jsonb,
   true, 10),
  ('after_dark', 'Atelier After Dark', 'Atelier After Dark',
   'Der längere Abend: Gast-DJ, ein Thema und mehr Zeit füreinander.',
   'The longer evening: a guest DJ, a theme and more time together.',
   210, 6900, 20,
   '[{"de":"Alles aus der Atelier Session","en":"Everything in the Atelier Session"},{"de":"Gast-DJ","en":"Guest DJ"},{"de":"Ein Thema für den Abend","en":"A theme for the evening"},{"de":"Mehr Zeit danach","en":"More time afterwards"}]'::jsonb,
   true, 20),
  ('masterclass', 'Atelier Masterclass', 'Atelier Masterclass', '', '', 240, 0, 12, '[]'::jsonb, false, 30),
  ('brunch', 'Atelier Brunch', 'Atelier Brunch', '', '', 180, 0, 20, '[]'::jsonb, false, 40);

insert into atelier.settings (key, value) values
  ('sales.terms_version', 'null'::jsonb),
  ('private.prices_published', 'false'::jsonb),
  ('private.proposed_prices', '{"private_atelier":119000,"corporate_atelier":139000,"private_after_dark":169000}'::jsonb),
  ('availability.thresholds', '{"few":5}'::jsonb);
