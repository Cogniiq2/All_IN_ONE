/**
 * Resend delivery webhooks: signed with the Standard Webhooks scheme (Svix),
 * verified by the official library, stored idempotently by event id, applied
 * monotonically by provider message id. Fixtures are signed here with
 * node:crypto exactly as the provider signs; the secret is built at runtime.
 */

import { createHmac, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { handleResendWebhook, supabaseMailEventStore, verifyResendSignature, type DeliveryPatch, type MailEventRecord, type MailEventStore } from '@/lib/email/resend-webhook';
import type { DeliveryState } from '@/lib/email/delivery';

const KEY = randomBytes(24);
const SECRET = ['whsec', KEY.toString('base64')].join('_');
const OTHER = ['whsec', randomBytes(24).toString('base64')].join('_');

const NOW = new Date('2027-03-01T12:00:00Z');
const nowSec = () => Math.floor(Date.now() / 1000);

function sign(raw: string, opts: { id?: string; ts?: number; key?: Buffer; prefix?: 'svix' | 'webhook' } = {}) {
  const id = opts.id ?? `msg_${randomBytes(8).toString('hex')}`;
  const ts = String(opts.ts ?? nowSec());
  const sig = createHmac('sha256', opts.key ?? KEY).update(`${id}.${ts}.${raw}`).digest('base64');
  const p = opts.prefix ?? 'svix';
  return { [`${p}-id`]: id, [`${p}-timestamp`]: ts, [`${p}-signature`]: `v1,${sig}` } as Record<string, string>;
}

function event(type: string, emailId = 'em_123', createdAt = '2027-03-01T11:59:00.000Z') {
  return JSON.stringify({ type, created_at: createdAt, data: { email_id: emailId, to: ['guest@example.invalid'], subject: 'x' } });
}

/** In-memory store with the same contract as the Supabase one. */
function memoryStore(initial: { id: string; providerMessageId: string; state: DeliveryState | null }[] = []) {
  const events = new Map<string, MailEventRecord & { applied: boolean; deliveryId: string | null }>();
  const deliveries = new Map(initial.map((d) => [d.id, { ...d, lastEventAt: null as string | null, deliveredAt: null as string | null }]));
  const store: MailEventStore = {
    async record(e) {
      const existing = events.get(e.id);
      if (existing) return { alreadyApplied: existing.applied };
      events.set(e.id, { ...e, applied: false, deliveryId: null });
      return { alreadyApplied: false };
    },
    async findDelivery(pmid) {
      const all = Array.from(deliveries.values()).filter((d) => d.providerMessageId === pmid);
      const d = all[all.length - 1];
      return d ? { id: d.id, state: d.state, lastEventAt: d.lastEventAt } : null;
    },
    async setState(id, expected, patch: DeliveryPatch) {
      const d = deliveries.get(id);
      if (!d || d.state !== expected) return false;
      d.state = patch.delivery_state;
      d.lastEventAt = patch.last_event_at;
      if (patch.delivered_at) d.deliveredAt = patch.delivered_at;
      return true;
    },
    async markApplied(eventId, deliveryId, applied) {
      const e = events.get(eventId)!;
      e.applied = applied;
      e.deliveryId = deliveryId;
    },
  };
  return { store, events, deliveries };
}

async function post(raw: string, headers: Record<string, string>, store: MailEventStore, secret: string | undefined = SECRET) {
  return handleResendWebhook({ raw, headers, secret, store: () => store, now: () => NOW });
}

describe('signature verification', () => {
  it('accepts a correctly signed event under svix-* and webhook-* header names', () => {
    const raw = event('email.delivered');
    expect(verifyResendSignature(raw, sign(raw), SECRET).ok).toBe(true);
    expect(verifyResendSignature(raw, sign(raw, { prefix: 'webhook' }), SECRET).ok).toBe(true);
    expect(verifyResendSignature(raw, new Headers(sign(raw)), SECRET).ok).toBe(true);
  });

  it('rejects a wrong key, a tampered body, missing headers and a stale or future timestamp', () => {
    const raw = event('email.delivered');
    expect(verifyResendSignature(raw, sign(raw, { key: randomBytes(24) }), SECRET)).toEqual({ ok: false, reason: 'invalid_signature' });
    expect(verifyResendSignature(raw.replace('delivered', 'bounced'), sign(raw), SECRET).ok).toBe(false);
    const { 'svix-signature': _s, ...unsigned } = sign(raw);
    expect(verifyResendSignature(raw, unsigned, SECRET)).toEqual({ ok: false, reason: 'missing_headers' });
    expect(verifyResendSignature(raw, sign(raw, { ts: nowSec() - 10 * 60 }), SECRET).ok).toBe(false);
    expect(verifyResendSignature(raw, sign(raw, { ts: nowSec() + 10 * 60 }), SECRET).ok).toBe(false);
  });
});

describe('handleResendWebhook', () => {
  it('answers 503 when no secret is configured, before touching storage', async () => {
    const raw = event('email.delivered');
    let touched = false;
    const r = await handleResendWebhook({ raw, headers: sign(raw), secret: undefined, store: () => { touched = true; throw new Error('no'); } });
    expect(r).toEqual({ status: 503, outcome: 'not_configured' });
    expect(touched).toBe(false);
  });

  it('answers 401 to an unsigned or mis-signed request and stores nothing', async () => {
    const { store, events } = memoryStore();
    const raw = event('email.delivered');
    expect(await post(raw, {}, store)).toEqual({ status: 401, outcome: 'unauthorised' });
    expect(await post(raw, sign(raw), store, OTHER)).toEqual({ status: 401, outcome: 'unauthorised' });
    expect(events.size).toBe(0);
  });

  it('answers 413 to an oversized body', async () => {
    const { store } = memoryStore();
    const raw = JSON.stringify({ type: 'email.sent', data: { email_id: 'a', pad: 'x'.repeat(300 * 1024) } });
    expect((await post(raw, sign(raw), store)).status).toBe(413);
  });

  it('answers 400 to a signed but malformed payload', async () => {
    const { store } = memoryStore();
    const raw = JSON.stringify({ hello: 'world' });
    expect(await post(raw, sign(raw), store)).toEqual({ status: 400, outcome: 'malformed' });
  });

  it('applies a delivered event to the matching row, with delivered_at', async () => {
    const { store, deliveries, events } = memoryStore([{ id: 'd1', providerMessageId: 'em_123', state: 'accepted' }]);
    const raw = event('email.delivered');
    const headers = sign(raw, { id: 'msg_a' });
    expect(await post(raw, headers, store)).toEqual({ status: 200, outcome: 'applied' });
    expect(deliveries.get('d1')).toMatchObject({ state: 'delivered', deliveredAt: '2027-03-01T11:59:00.000Z', lastEventAt: '2027-03-01T11:59:00.000Z' });
    expect(events.get('msg_a')).toMatchObject({ applied: true, deliveryId: 'd1', type: 'email.delivered' });
  });

  it('is idempotent: a redelivered event is a duplicate and changes nothing', async () => {
    const { store, deliveries } = memoryStore([{ id: 'd1', providerMessageId: 'em_123', state: 'accepted' }]);
    const raw = event('email.delivered');
    const headers = sign(raw, { id: 'msg_dup' });
    await post(raw, headers, store);
    deliveries.get('d1')!.state = 'accepted'; // would be re-applied if the duplicate were processed
    expect(await post(raw, headers, store)).toEqual({ status: 200, outcome: 'duplicate' });
    expect(deliveries.get('d1')!.state).toBe('accepted');
  });

  it('is monotonic: a late "sent" after "delivered" does not move the row back', async () => {
    const { store, deliveries } = memoryStore([{ id: 'd1', providerMessageId: 'em_123', state: 'accepted' }]);
    const delivered = event('email.delivered', 'em_123', '2027-03-01T11:59:30.000Z');
    const sent = event('email.sent', 'em_123', '2027-03-01T11:59:00.000Z');
    await post(delivered, sign(delivered), store);
    expect(await post(sent, sign(sent), store)).toEqual({ status: 200, outcome: 'not_applied' });
    expect(deliveries.get('d1')).toMatchObject({ state: 'delivered', lastEventAt: '2027-03-01T11:59:30.000Z' });
  });

  it('a bounce after delivery wins and is final', async () => {
    const { store, deliveries } = memoryStore([{ id: 'd1', providerMessageId: 'em_123', state: 'delivered' }]);
    const bounced = event('email.bounced');
    expect((await post(bounced, sign(bounced), store)).outcome).toBe('applied');
    const delivered = event('email.delivered');
    expect((await post(delivered, sign(delivered), store)).outcome).toBe('not_applied');
    expect(deliveries.get('d1')!.state).toBe('bounced');
  });

  it('stores but ignores unknown and engagement events (no open/click tracking applied)', async () => {
    const { store, deliveries, events } = memoryStore([{ id: 'd1', providerMessageId: 'em_123', state: 'accepted' }]);
    for (const type of ['email.opened', 'email.clicked', 'contact.created', 'domain.updated']) {
      const raw = event(type);
      expect(await post(raw, sign(raw), store)).toEqual({ status: 200, outcome: 'ignored' });
    }
    expect(events.size).toBe(4);
    expect(deliveries.get('d1')!.state).toBe('accepted');
  });

  it('answers 200 unmatched for an email it does not know', async () => {
    const { store } = memoryStore();
    const raw = event('email.delivered', 'em_unknown');
    expect(await post(raw, sign(raw), store)).toEqual({ status: 200, outcome: 'unmatched' });
  });

  it('answers 500 when storage fails, so the provider retries', async () => {
    const failing: MailEventStore = {
      record: async () => { throw new Error('db down'); },
      findDelivery: async () => null,
      setState: async () => false,
      markApplied: async () => undefined,
    };
    const raw = event('email.delivered');
    expect(await post(raw, sign(raw), failing)).toEqual({ status: 500, outcome: 'storage_failed' });
  });

  it('re-reads and retries when a concurrent event wins the compare-and-set', async () => {
    const { store, deliveries } = memoryStore([{ id: 'd1', providerMessageId: 'em_123', state: 'accepted' }]);
    let raced = false;
    const racing: MailEventStore = {
      ...store,
      async setState(id, expected, patch) {
        if (!raced) {
          raced = true;
          deliveries.get('d1')!.state = 'delayed'; // another event landed first
          return false;
        }
        return store.setState(id, expected, patch);
      },
    };
    const raw = event('email.delivered');
    expect((await post(raw, sign(raw), racing)).outcome).toBe('applied');
    expect(deliveries.get('d1')!.state).toBe('delivered');
  });
});

/* ── The Supabase adapter, against a fake chainable client ─────────────── */

type Call = { table: string; op: string; args: unknown[] };

function fakeClient(responses: Record<string, { data: unknown; error: { message: string } | null }>) {
  const calls: Call[] = [];
  const client = {
    from(table: string) {
      let key = '';
      const chain: Record<string, unknown> = {};
      const record = (op: string) => (...args: unknown[]) => {
        calls.push({ table, op, args });
        if (!key) key = `${table}.${op}`;
        return chain;
      };
      for (const op of ['select', 'upsert', 'update', 'eq', 'is', 'order', 'limit', 'maybeSingle']) chain[op] = record(op);
      chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
        Promise.resolve(responses[key] ?? { data: null, error: null }).then(resolve, reject);
      return chain;
    },
  };
  return { client: client as never, calls };
}

describe('supabaseMailEventStore', () => {
  const tables = { events: 'email_events', deliveries: 'email_outbox', deliveryLink: 'outbox_id' as const };

  it('inserts events with ignoreDuplicates on the provider event id and reads back applied', async () => {
    const { client, calls } = fakeClient({ 'email_events.select': { data: { applied: true }, error: null } });
    const store = supabaseMailEventStore(client, tables);
    const r = await store.record({ id: 'msg_1', provider: 'resend', type: 'email.sent', providerMessageId: 'em', occurredAt: null, receivedAt: NOW.toISOString() });
    expect(r).toEqual({ alreadyApplied: true });
    const upsert = calls.find((c) => c.op === 'upsert')!;
    expect(upsert.table).toBe('email_events');
    expect(upsert.args[1]).toEqual({ onConflict: 'id', ignoreDuplicates: true });
  });

  it('throws on any database error (the handler turns it into 500)', async () => {
    const { client } = fakeClient({ 'email_events.upsert': { data: null, error: { message: 'boom' } } });
    const store = supabaseMailEventStore(client, tables);
    await expect(store.record({ id: 'x', provider: 'resend', type: 'email.sent', providerMessageId: null, occurredAt: null, receivedAt: '' })).rejects.toThrow(/mail event insert/);
  });

  it('compare-and-sets on the current state (is null for a fresh row)', async () => {
    const { client, calls } = fakeClient({ 'email_outbox.update': { data: [{ id: 'd1' }], error: null } });
    const store = supabaseMailEventStore(client, tables);
    expect(await store.setState('d1', null, { delivery_state: 'accepted', last_event_at: 'x' })).toBe(true);
    expect(calls.some((c) => c.op === 'is' && c.args[0] === 'delivery_state' && c.args[1] === null)).toBe(true);
    const { client: c2, calls: calls2 } = fakeClient({ 'email_outbox.update': { data: [], error: null } });
    expect(await supabaseMailEventStore(c2, tables).setState('d1', 'accepted', { delivery_state: 'delivered', last_event_at: 'x' })).toBe(false);
    expect(calls2.some((c) => c.op === 'eq' && c.args[0] === 'delivery_state' && c.args[1] === 'accepted')).toBe(true);
  });

  it('maps an unknown stored state to null rather than trusting it', async () => {
    const { client } = fakeClient({ 'email_outbox.select': { data: { id: 'd1', delivery_state: 'weird', last_event_at: null }, error: null } });
    expect(await supabaseMailEventStore(client, tables).findDelivery('em')).toEqual({ id: 'd1', state: null, lastEventAt: null });
  });
});
