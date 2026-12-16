/**
 * ══════════════════════════════════════════════════════════════════════════
 * Resend delivery webhooks — verify, store, apply. Shared by
 *
 *   POST /api/webhooks/resend          core      (RESEND_WEBHOOK_SECRET,
 *                                                 bolagio_mail_events →
 *                                                 bolagio_message_deliveries)
 *   POST /api/atelier/webhooks/resend  Atelier   (its own secret, its own
 *                                                 project: atelier.email_events
 *                                                 → atelier.email_outbox)
 *
 * Each route passes its own secret and its own database client; this module
 * holds neither and imports no database module, so the Atelier's isolation
 * boundary holds (tests/atelier/isolation.test.ts).
 *
 * ── Verification ─────────────────────────────────────────────────────────
 * Resend signs with Svix, which IS the Standard Webhooks scheme
 * (HMAC-SHA256 over "<id>.<timestamp>.<raw body>", `whsec_` base64 secret,
 * `v1,<sig>` list, 5-minute tolerance). We verify with the official
 * `standardwebhooks` library on the RAW body — never a hand-rolled HMAC.
 * Resend sends `svix-id/-timestamp/-signature`; the library reads
 * `webhook-*`; the names are mapped, the values untouched.
 *
 * ── Outcomes ─────────────────────────────────────────────────────────────
 *   no secret configured           503  (fail closed; the provider retries)
 *   body too large                 413
 *   unsigned / bad / stale sig     401
 *   malformed JSON after a valid signature  400 (cannot be fixed by retrying)
 *   stored (+ applied or not)      200  — only AFTER the event row is written
 *   storage failed                 500  (so the provider retries)
 *
 * Events are stored by provider event id (the svix-id) — a replay is a
 * no-op. The state is applied monotonically (lib/email/delivery.ts) to the
 * delivery row with the same provider message id. Bodies, addresses and
 * subjects are never logged or stored.
 * ══════════════════════════════════════════════════════════════════════════
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { Webhook } from 'standardwebhooks';
import { applyProviderEvent, isDeliveryState, mapResendEvent, type DeliveryState } from './delivery';

export const MAX_WEBHOOK_BYTES = 256 * 1024;

export interface MailEventRecord {
  id: string;
  provider: 'resend';
  type: string;
  providerMessageId: string | null;
  occurredAt: string | null;
  receivedAt: string;
}

export interface DeliveryRef {
  id: string;
  state: DeliveryState | null;
  lastEventAt: string | null;
}

export interface DeliveryPatch {
  delivery_state: DeliveryState;
  last_event_at: string;
  delivered_at?: string;
}

export interface MailEventStore {
  /** Insert by id if new. Reports whether an existing row was already applied. Throws on failure. */
  record(event: MailEventRecord): Promise<{ alreadyApplied: boolean }>;
  findDelivery(providerMessageId: string): Promise<DeliveryRef | null>;
  /** Compare-and-set on the current state; false when it changed in between. */
  setState(deliveryId: string, expected: DeliveryState | null, patch: DeliveryPatch): Promise<boolean>;
  markApplied(eventId: string, deliveryId: string | null, applied: boolean): Promise<void>;
}

export type WebhookOutcome =
  | 'not_configured'
  | 'too_large'
  | 'unauthorised'
  | 'malformed'
  | 'duplicate'
  | 'ignored'
  | 'unmatched'
  | 'applied'
  | 'not_applied'
  | 'storage_failed';

export interface WebhookResult {
  status: number;
  outcome: WebhookOutcome;
}

/* ── Verification ────────────────────────────────────────────────────────── */

type HeaderSource = Headers | Record<string, string | undefined>;

function header(h: HeaderSource, name: string): string | undefined {
  if (typeof (h as Headers).get === 'function') return (h as Headers).get(name) ?? undefined;
  const rec = h as Record<string, string | undefined>;
  const key = Object.keys(rec).find((k) => k.toLowerCase() === name);
  return key ? rec[key] : undefined;
}

export type Verified = { ok: true; id: string; payload: unknown } | { ok: false; reason: 'missing_headers' | 'invalid_signature' | 'bad_secret' };

/** Verify with the official Standard Webhooks library. Accepts svix-* (Resend) or webhook-* header names. */
export function verifyResendSignature(raw: string, headers: HeaderSource, secret: string): Verified {
  const id = header(headers, 'webhook-id') ?? header(headers, 'svix-id');
  const timestamp = header(headers, 'webhook-timestamp') ?? header(headers, 'svix-timestamp');
  const signature = header(headers, 'webhook-signature') ?? header(headers, 'svix-signature');
  if (!id || !timestamp || !signature) return { ok: false, reason: 'missing_headers' };
  let wh: Webhook;
  try {
    wh = new Webhook(secret);
  } catch {
    return { ok: false, reason: 'bad_secret' };
  }
  try {
    const payload = wh.verify(raw, { 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signature });
    return { ok: true, id, payload };
  } catch {
    // WebhookVerificationError: bad signature, stale or future timestamp.
    return { ok: false, reason: 'invalid_signature' };
  }
}

/* ── Payload ─────────────────────────────────────────────────────────────── */

interface ParsedEvent {
  type: string;
  providerMessageId: string | null;
  occurredAt: string | null;
}

function parseEvent(payload: unknown): ParsedEvent | null {
  if (!payload || typeof payload !== 'object') return null;
  const p = payload as { type?: unknown; created_at?: unknown; data?: unknown };
  if (typeof p.type !== 'string' || p.type.length === 0 || p.type.length > 64 || !/^[a-z0-9_.]+$/.test(p.type)) return null;
  const data = p.data && typeof p.data === 'object' ? (p.data as { email_id?: unknown }) : {};
  const emailId = typeof data.email_id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(data.email_id) ? data.email_id : null;
  const created = typeof p.created_at === 'string' && !Number.isNaN(Date.parse(p.created_at)) ? new Date(p.created_at).toISOString() : null;
  return { type: p.type, providerMessageId: emailId, occurredAt: created };
}

function later(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(a) >= Date.parse(b) ? a : b;
}

/* ── The handler ─────────────────────────────────────────────────────────── */

export async function handleResendWebhook(input: {
  raw: string;
  headers: HeaderSource;
  secret: string | null | undefined;
  store: () => MailEventStore;
  now?: () => Date;
}): Promise<WebhookResult> {
  if (!input.secret) return { status: 503, outcome: 'not_configured' };
  if (new TextEncoder().encode(input.raw).length > MAX_WEBHOOK_BYTES) return { status: 413, outcome: 'too_large' };

  const verified = verifyResendSignature(input.raw, input.headers, input.secret);
  if (!verified.ok) return verified.reason === 'bad_secret' ? { status: 503, outcome: 'not_configured' } : { status: 401, outcome: 'unauthorised' };
  if (verified.id.length > 200) return { status: 400, outcome: 'malformed' };

  const event = parseEvent(verified.payload);
  if (!event) return { status: 400, outcome: 'malformed' };

  const now = (input.now ?? (() => new Date()))();
  let store: MailEventStore;
  try {
    store = input.store();
  } catch {
    return { status: 503, outcome: 'not_configured' };
  }

  try {
    const { alreadyApplied } = await store.record({
      id: verified.id,
      provider: 'resend',
      type: event.type,
      providerMessageId: event.providerMessageId,
      occurredAt: event.occurredAt,
      receivedAt: now.toISOString(),
    });
    if (alreadyApplied) return { status: 200, outcome: 'duplicate' };

    const incoming = mapResendEvent(event.type);
    if (!incoming || !event.providerMessageId) return { status: 200, outcome: 'ignored' };

    let delivery = await store.findDelivery(event.providerMessageId);
    if (!delivery) return { status: 200, outcome: 'unmatched' };

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const next = applyProviderEvent(delivery.state, incoming);
      if (!next.applied || !next.state) {
        await store.markApplied(verified.id, delivery.id, false);
        return { status: 200, outcome: 'not_applied' };
      }
      const at = event.occurredAt ?? now.toISOString();
      const patch: DeliveryPatch = { delivery_state: next.state, last_event_at: later(delivery.lastEventAt, at) ?? at };
      if (next.state === 'delivered') patch.delivered_at = at;
      if (await store.setState(delivery.id, delivery.state, patch)) {
        await store.markApplied(verified.id, delivery.id, true);
        return { status: 200, outcome: 'applied' };
      }
      // Lost a race with a concurrent event: re-read and decide again.
      const fresh = await store.findDelivery(event.providerMessageId);
      if (!fresh) return { status: 200, outcome: 'unmatched' };
      delivery = fresh;
    }
    return { status: 500, outcome: 'storage_failed' };
  } catch {
    return { status: 500, outcome: 'storage_failed' };
  }
}

/* ── Supabase-backed store (the caller supplies its own client) ─────────── */

export interface MailEventTables {
  events: string;
  deliveries: string;
  /** The events table's link to the delivery row (core: `delivery_id`, Atelier: `outbox_id`). */
  deliveryLink: 'delivery_id' | 'outbox_id';
}

export const CORE_MAIL_TABLES: MailEventTables = { events: 'bolagio_mail_events', deliveries: 'bolagio_message_deliveries', deliveryLink: 'delivery_id' };
export const ATELIER_MAIL_TABLES: MailEventTables = { events: 'email_events', deliveries: 'email_outbox', deliveryLink: 'outbox_id' };

type AnyClient = SupabaseClient<any, any, any>;

function check<T>(r: { data: T; error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
}

export function supabaseMailEventStore(db: AnyClient, tables: MailEventTables): MailEventStore {
  return {
    async record(e) {
      check(
        await db.from(tables.events).upsert(
          {
            id: e.id,
            provider: e.provider,
            type: e.type,
            provider_message_id: e.providerMessageId,
            occurred_at: e.occurredAt,
            received_at: e.receivedAt,
            applied: false,
          },
          { onConflict: 'id', ignoreDuplicates: true },
        ),
        'mail event insert',
      );
      const row = check(await db.from(tables.events).select('applied').eq('id', e.id).maybeSingle(), 'mail event read') as { applied?: boolean } | null;
      if (!row) throw new Error('mail event not stored');
      return { alreadyApplied: row.applied === true };
    },
    async findDelivery(providerMessageId) {
      const row = check(
        await db.from(tables.deliveries).select('id, delivery_state, last_event_at').eq('provider_message_id', providerMessageId).order('created_at', { ascending: false }).limit(1).maybeSingle(),
        'delivery read',
      ) as { id: string; delivery_state: string | null; last_event_at: string | null } | null;
      if (!row) return null;
      return { id: row.id, state: isDeliveryState(row.delivery_state) ? row.delivery_state : null, lastEventAt: row.last_event_at };
    },
    async setState(deliveryId, expected, patch) {
      let update = db.from(tables.deliveries).update(patch).eq('id', deliveryId);
      update = expected === null ? update.is('delivery_state', null) : update.eq('delivery_state', expected);
      const rows = check(await update.select('id'), 'delivery update') as unknown[] | null;
      return (rows?.length ?? 0) > 0;
    },
    async markApplied(eventId, deliveryId, applied) {
      check(await db.from(tables.events).update({ [tables.deliveryLink]: deliveryId, applied }).eq('id', eventId), 'mail event update');
    },
  };
}
