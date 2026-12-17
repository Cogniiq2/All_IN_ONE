/**
 * WP-A — Atelier operations fixes, TypeScript side.
 *
 *   A-01  cancelling an evening expires its open Stripe Checkout Sessions;
 *         a failure is recorded (audit + ops ledger), never silently lost
 *   A-12  waitlist notification is one database statement (notify_waitlist_batch)
 *   A-15  reminders are queued by one database statement (queue_reminders)
 *   A-16  a private enquiry and its emails are one idempotent call
 *   A-30  the deployment's sales gate reaches availability and JSON-LD
 *
 * The database rules themselves are proven against real Postgres by
 * tests/sql/atelier/operations.sql (./scripts/atelier-db-test.sh); here the
 * callers are pinned to them.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Result = { data: unknown; error: unknown };
type Op = { table: string; calls: Array<[string, unknown[]]> };

const h = vi.hoisted(() => ({
  ops: [] as Array<{ table: string; calls: Array<[string, unknown[]]> }>,
  rpcs: [] as Array<{ name: string; args: unknown }>,
  tableResult: (() => ({ data: null, error: null })) as (op: { table: string; calls: Array<[string, unknown[]]> }) => { data: unknown; error: unknown },
  rpcResult: (() => ({ data: null, error: null })) as (name: string, args: unknown) => { data: unknown; error: unknown },
  expire: vi.fn(async (_id: string): Promise<'expired' | 'complete' | 'already_closed'> => 'expired'),
  revalidated: [] as string[],
}));

function builder(table: string): unknown {
  const op: Op = { table, calls: [] };
  h.ops.push(op);
  const proxy: unknown = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'then') {
          return (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) => {
            try {
              return Promise.resolve(h.tableResult(op)).then(resolve, reject);
            } catch (e) {
              return Promise.reject(e).then(resolve, reject);
            }
          };
        }
        return (...args: unknown[]) => {
          op.calls.push([String(prop), args]);
          return proxy;
        };
      },
    },
  );
  return proxy;
}

vi.mock('@/lib/atelier/db', () => ({
  atelierDb: () => ({
    from: (table: string) => builder(table),
    rpc: async (name: string, args: unknown) => {
      h.rpcs.push({ name, args });
      return h.rpcResult(name, args);
    },
  }),
  isAtelierDbConfigured: () => true,
}));
vi.mock('@/lib/atelier/config', () => ({
  atelierConfig: () => ({ preview: false, database: { configured: true } }),
}));
vi.mock('@/lib/admin/auth', () => ({
  operatorFor: async () => ({ ok: true, operator: { email: 'operator@example.test' } }),
}));
vi.mock('next/cache', () => ({ revalidatePath: (p: string) => h.revalidated.push(p) }));
vi.mock('@/lib/atelier/email/outbox', () => ({ deliverPendingEmails: async () => ({ sent: 0, deferred: 0, failed: 0 }) }));
vi.mock('@/lib/atelier/stripe', () => ({
  createRefund: vi.fn(),
  expireCheckoutSession: (id: string) => h.expire(id),
}));

import { cancelEditionAction, notifyWaitlistAction } from '@/lib/atelier/admin-actions';
import { deriveAvailability, schemaAvailability } from '@/lib/atelier/availability';
import { queueReminders } from '@/lib/atelier/cron';
import { privateEnquiryDedupeKey, recordPrivateEnquiry, type PrivateEnquiryInput } from '@/lib/atelier/repository';
import { eventJsonLd } from '@/lib/atelier/seo';
import type { PublicEdition } from '@/lib/atelier/types';

const EDITION = 'e1e1e1e1-0000-4000-8000-000000000001';

beforeEach(() => {
  h.ops.length = 0;
  h.rpcs.length = 0;
  h.revalidated.length = 0;
  h.tableResult = () => ({ data: null, error: null });
  h.rpcResult = () => ({ data: null, error: null });
  h.expire.mockReset();
  h.expire.mockResolvedValue('expired');
});

const inserts = (table: string) =>
  h.ops.filter((o) => o.table === table).flatMap((o) => o.calls.filter(([m]) => m === 'insert').map(([, a]) => a[0] as Record<string, unknown>));

/* ── A-30 ─────────────────────────────────────────────────────────────── */

describe('A-30 — the sales gate reaches availability and structured data', () => {
  const now = new Date('2027-03-01T12:00:00Z');
  const ed = {
    remaining: 20, capacity: 20, startsAt: '2027-03-10T18:30:00Z', salesOpenAt: null, salesCloseAt: null,
    cancelled: false, vatConfigured: true, priceCents: 5900,
  };

  it('is never bookable while sales are closed on this deployment', () => {
    expect(deriveAvailability(ed, now, undefined, { salesPermitted: false })).toEqual({ state: 'announced', remaining: 20, bookable: false });
    expect(deriveAvailability({ ...ed, remaining: 2 }, now, undefined, { salesPermitted: false }).bookable).toBe(false);
    expect(schemaAvailability(deriveAvailability(ed, now, undefined, { salesPermitted: false }))).toBeNull();
  });

  it('keeps the truthful states (cancelled, past) and the open-sales behaviour', () => {
    expect(deriveAvailability({ ...ed, cancelled: true }, now, undefined, { salesPermitted: false }).state).toBe('cancelled');
    expect(deriveAvailability({ ...ed, startsAt: '2027-02-01T00:00:00Z' }, now, undefined, { salesPermitted: false }).state).toBe('past');
    expect(deriveAvailability(ed, now, undefined, { salesPermitted: true })).toEqual({ state: 'available', remaining: 20, bookable: true });
  });

  const edition: PublicEdition = {
    id: EDITION, slug: 'session-maerz', formatCode: 'atelier_session' as PublicEdition['formatCode'],
    title: { de: 'Session', en: 'Session' }, theme: null, description: { de: 'Malen', en: 'Paint' },
    doorsAt: '2099-03-10T18:00:00Z', startsAt: '2099-03-10T18:30:00Z', endsAt: '2099-03-10T22:00:00Z',
    capacity: 20, priceCents: 5900, currency: 'EUR', vatConfigured: true, maxPerOrder: 6, minimumAge: 18,
    salesOpenAt: null, salesCloseAt: null, remaining: 20, hero: null, cancelled: false, people: [],
  };

  it('publishes no Offer and no seat count while sales are closed', () => {
    const ld = eventJsonLd(edition, { salesOpen: false }) as Record<string, unknown>;
    expect(ld['@type']).toBe('Event');
    expect(ld.offers).toBeUndefined();
    expect(ld.remainingAttendeeCapacity).toBeUndefined();
    expect(JSON.stringify(ld)).not.toContain('InStock');
  });

  it('publishes the real Offer once sales are open', () => {
    const ld = eventJsonLd(edition, { salesOpen: true }) as { offers: Record<string, unknown>; remainingAttendeeCapacity: number };
    expect(ld.offers).toMatchObject({ '@type': 'Offer', price: '59.00', priceCurrency: 'EUR', availability: 'https://schema.org/InStock' });
    expect(ld.remainingAttendeeCapacity).toBe(20);
  });
});

/* ── A-16 ─────────────────────────────────────────────────────────────── */

describe('A-16 — a private enquiry is one idempotent call', () => {
  const input: PrivateEnquiryInput = {
    kind: 'private_atelier', groupSize: 8, preferredDate: '2027-05-01', name: 'Gast', email: 'Gast@Example.test',
    phone: null, company: null, message: 'Geburtstag', locale: 'de',
  };
  const day = new Date('2027-03-01T09:00:00Z');

  it('derives the same key for the same submission on the same day, and no personal data in it', () => {
    const k = privateEnquiryDedupeKey(input, day);
    expect(k).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(privateEnquiryDedupeKey({ ...input, email: ' gast@example.test ' }, new Date('2027-03-01T22:00:00Z'))).toBe(k);
    expect(k).not.toContain('example');
    expect(privateEnquiryDedupeKey({ ...input, message: 'Firmenfeier' }, day)).not.toBe(k);
    expect(privateEnquiryDedupeKey(input, new Date('2027-03-02T09:00:00Z'))).not.toBe(k);
  });

  it('calls record_private_enquiry once — the enquiry and both emails in one transaction', async () => {
    h.rpcResult = () => ({ data: [{ enquiry_id: 'q-1', created: false }], error: null });
    await expect(recordPrivateEnquiry(input, day)).resolves.toEqual({ id: 'q-1', created: false });
    expect(h.rpcs).toHaveLength(1);
    expect(h.rpcs[0].name).toBe('record_private_enquiry');
    expect(h.rpcs[0].args).toEqual({
      p: {
        kind: 'private_atelier', group_size: 8, preferred_date: '2027-05-01', name: 'Gast', email: 'gast@example.test',
        phone: null, company: null, message: 'Geburtstag', locale: 'de', dedupe_key: privateEnquiryDedupeKey(input, day),
      },
    });
    // Nothing is written outside the function: no separate outbox insert.
    expect(h.ops).toHaveLength(0);
  });

  it('surfaces a database refusal', async () => {
    h.rpcResult = () => ({ data: null, error: { message: 'atelier:invalid_input' } });
    await expect(recordPrivateEnquiry(input, day)).rejects.toThrow();
  });
});

/* ── A-15 ─────────────────────────────────────────────────────────────── */

describe('A-15 — reminders are queued by one statement', () => {
  it('passes the 20–28 h window to queue_reminders and returns its count', async () => {
    h.rpcResult = () => ({ data: 3, error: null });
    const now = new Date('2027-03-01T12:00:00Z');
    await expect(queueReminders(now)).resolves.toBe(3);
    expect(h.rpcs).toEqual([{ name: 'queue_reminders', args: { p_from: '2027-03-02T08:00:00.000Z', p_to: '2027-03-02T16:00:00.000Z' } }]);
    expect(h.ops).toHaveLength(0);
  });

  it('fails loudly when the database refuses (the stamp is no longer ignored)', async () => {
    h.rpcResult = () => ({ data: null, error: { message: 'atelier:invalid_input' } });
    await expect(queueReminders()).rejects.toThrow('atelier:invalid_input');
  });
});

/* ── A-12 ─────────────────────────────────────────────────────────────── */

describe('A-12 — waitlist notification is atomic', () => {
  it('uses notify_waitlist_batch with three people per free seat', async () => {
    h.rpcResult = () => ({
      data: [
        { waitlist_id: 'w-1', name: 'A', email: 'a@example.test', locale: 'de', quantity: 1, remaining: 1 },
        { waitlist_id: 'w-2', name: 'B', email: 'b@example.test', locale: 'en', quantity: 2, remaining: 1 },
      ],
      error: null,
    });
    await expect(notifyWaitlistAction(EDITION)).resolves.toEqual({ ok: true, notified: 2, general: 0, remaining: 1 });
    expect(h.rpcs).toEqual([{ name: 'notify_waitlist_batch', args: { p_edition_id: EDITION, p_per_seat: 3 } }]);
    // No per-row outbox upsert or waitlist update outside the function — only
    // the read of the per-seat setting (D-7) and the audit row.
    expect(h.ops.filter((o) => o.table !== 'audit_log' && o.table !== 'settings')).toHaveLength(0);
    expect(h.ops.filter((o) => o.table === 'settings').every((o) => o.calls.every(([m]) => ['select', 'eq', 'maybeSingle'].includes(m)))).toBe(true);
    expect(inserts('audit_log')).toEqual([expect.objectContaining({ action: 'waitlist.notified', detail: { notified: 2, general: 0, remaining: 1 } })]);
  });

  it('takes k from the waitlist.per_seat setting and counts the general list (D-7)', async () => {
    h.tableResult = (op) => (op.table === 'settings' ? { data: { value: 5 }, error: null } : { data: null, error: null });
    h.rpcResult = () => ({
      data: [
        { waitlist_id: 'w-1', name: 'A', email: 'a@example.test', locale: 'de', quantity: 1, remaining: 1, scope: 'edition' },
        { waitlist_id: 'w-9', name: 'G', email: 'g@example.test', locale: 'de', quantity: 1, remaining: 1, scope: 'general' },
      ],
      error: null,
    });
    await expect(notifyWaitlistAction(EDITION)).resolves.toEqual({ ok: true, notified: 2, general: 1, remaining: 1 });
    expect(h.rpcs).toEqual([{ name: 'notify_waitlist_batch', args: { p_edition_id: EDITION, p_per_seat: 5 } }]);
  });

  it('ignores a per_seat setting outside 1–20 and uses three', async () => {
    h.tableResult = (op) => (op.table === 'settings' ? { data: { value: 500 }, error: null } : { data: null, error: null });
    h.rpcResult = () => ({ data: [], error: null });
    await notifyWaitlistAction(EDITION);
    expect(h.rpcs).toEqual([{ name: 'notify_waitlist_batch', args: { p_edition_id: EDITION, p_per_seat: 3 } }]);
  });

  it('refuses an evening that is not on sale with a clear reason', async () => {
    h.rpcResult = () => ({ data: null, error: { message: 'atelier:not_on_sale' } });
    const r = await notifyWaitlistAction(EDITION);
    expect(r).toMatchObject({ ok: false, reason: 'refused' });
  });

  it('says so when nobody is waiting', async () => {
    h.rpcResult = () => ({ data: [], error: null });
    await expect(notifyWaitlistAction(EDITION)).resolves.toMatchObject({ ok: false, reason: 'refused' });
  });
});

/* ── A-01 ─────────────────────────────────────────────────────────────── */

describe('A-01 — cancelling an evening closes its open Checkout Sessions', () => {
  const unpaid = [
    { id: 'o-1', order_number: 'ATL-AAAA-0001', stripe_session_id: 'cs_test_one' },
    { id: 'o-2', order_number: 'ATL-AAAA-0002', stripe_session_id: 'cs_test_two' },
    { id: 'o-3', order_number: 'ATL-AAAA-0003', stripe_session_id: 'cs_test_three' },
  ];

  function wire() {
    h.rpcResult = (name) => (name === 'cancel_edition' ? { data: { released_holds: 3, guests_notified: 1 }, error: null } : { data: null, error: null });
    h.tableResult = (op) => {
      const methods = op.calls.map(([m]) => m);
      if (op.table === 'editions') return { data: { slug: 'session-maerz' }, error: null };
      if (op.table === 'orders' && methods.includes('not')) return { data: unpaid, error: null };
      if (op.table === 'orders') return { data: unpaid.map(({ id }) => ({ id })), error: null };
      return { data: null, error: null };
    };
  }

  it('expires every unpaid session after the database cancellation', async () => {
    wire();
    const r = await cancelEditionAction(EDITION, 'session-maerz', 'Die Künstlerin ist erkrankt');
    expect(r).toEqual({ ok: true, releasedHolds: 3, guestsNotified: 1, sessionsExpired: 3, sessionsFailed: 0 });
    expect(h.expire.mock.calls.map(([id]) => id)).toEqual(['cs_test_one', 'cs_test_two', 'cs_test_three']);
    // Only unpaid orders with a session are selected.
    const sel = h.ops.find((o) => o.table === 'orders' && o.calls.some(([m]) => m === 'not'))!;
    expect(sel.calls).toEqual(expect.arrayContaining([
      ['eq', ['edition_id', EDITION]],
      ['in', ['status', ['pending', 'cancelled', 'expired']]],
      ['is', ['paid_at', null]],
      ['not', ['stripe_session_id', 'is', null]],
    ]));
    expect(h.rpcs[0].name).toBe('cancel_edition');
    expect(inserts('audit_log')).toEqual([expect.objectContaining({ action: 'edition.sessions_expired', detail: { expired: 3, failed: 0 } })]);
  });

  it('records a session that could not be expired, and still reports the cancellation', async () => {
    wire();
    h.expire.mockImplementation(async (id: string) => {
      if (id === 'cs_test_two') throw new Error('Stripe unavailable');
      return id === 'cs_test_three' ? 'complete' : 'expired';
    });
    const r = await cancelEditionAction(EDITION, 'session-maerz', 'Die Künstlerin ist erkrankt');
    expect(r).toEqual({ ok: true, releasedHolds: 3, guestsNotified: 1, sessionsExpired: 1, sessionsFailed: 1 });
    expect(inserts('audit_log')).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'edition.session_expiry_failed', entity: 'order', entity_id: 'o-2' }),
      expect.objectContaining({ action: 'edition.sessions_expired', detail: { expired: 1, failed: 1 } }),
    ]));
    const [event] = inserts('ops_events');
    expect(event).toMatchObject({
      event_type: 'checkout.session_expiry_failed', division: 'atelier', status: 'failed', subject_type: 'order',
      subject_ref: 'ATL-AAAA-0002', origin: 'operator', component: 'atelier.cancel_edition', error_code: 'SESSION_EXPIRY_FAILED',
    });
    // The ledger names the order by number — no guest data.
    expect(JSON.stringify(event)).not.toMatch(/@/);
  });

  it('does not touch Stripe when the typed address is wrong', async () => {
    wire();
    const r = await cancelEditionAction(EDITION, 'wrong-slug', 'Die Künstlerin ist erkrankt');
    expect(r).toMatchObject({ ok: false, reason: 'invalid' });
    expect(h.expire).not.toHaveBeenCalled();
    expect(h.rpcs).toHaveLength(0);
  });
});
