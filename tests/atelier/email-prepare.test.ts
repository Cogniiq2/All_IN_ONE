/**
 * Rendering outbox rows from the database (lib/atelier/email/outbox.ts
 * `prepareRow`), against a fake Supabase client: tickets only for issued
 * tickets, refunds only when the provider confirmed them, a missing team
 * address is a visible failure, a database error is transient.
 */

import { vi, describe, expect, it } from 'vitest';

vi.mock('@/lib/atelier/db', () => ({ atelierDb: () => { throw new Error('not in tests'); } }));

import { prepareRow, supabaseOutboxStore } from '@/lib/atelier/email/outbox';
import { createTicketToken } from '@/lib/atelier/ticket-link';
import type { OutboxRow } from '@/lib/atelier/email/outbox-logic';

type Rows = Record<string, Record<string, unknown>[]>;

/** A chainable fake: eq filters, maybeSingle, and per-table forced errors. */
function fakeDb(tables: Rows, failing: string[] = []) {
  const calls: { table: string; op: string; args: unknown[] }[] = [];
  return {
    calls,
    db: {
      from(table: string) {
        const filters: [string, unknown][] = [];
        let single = false;
        const chain: Record<string, unknown> = {};
        const pass = (op: string) => (...args: unknown[]) => {
          calls.push({ table, op, args });
          return chain;
        };
        for (const op of ['select', 'update', 'order', 'limit', 'or', 'lt', 'is', 'in']) chain[op] = pass(op);
        chain.eq = (col: string, val: unknown) => {
          calls.push({ table, op: 'eq', args: [col, val] });
          filters.push([col, val]);
          return chain;
        };
        chain.maybeSingle = () => {
          single = true;
          return chain;
        };
        chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
          if (failing.includes(table)) return Promise.resolve({ data: null, error: { message: 'connection reset' } }).then(resolve, reject);
          const rows = (tables[table] ?? []).filter((r) => filters.every(([c, v]) => r[c] === v));
          return Promise.resolve({ data: single ? rows[0] ?? null : rows, error: null }).then(resolve, reject);
        };
        return chain;
      },
    } as never,
  };
}

const ORDER_ID = '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b';
const SECRET = ['ticket', 'link', 'secret', 'for', 'tests', 'only', '0123456789'].join('_');

const TABLES = (): Rows => ({
  orders: [
    {
      id: ORDER_ID, order_number: 'ATL-1', status: 'paid', edition_id: 'e1', email: 'guest@example.invalid', first_name: 'Clara', last_name: 'B',
      quantity: 2, total_cents: 9800, vat_rate_bp: 1900, locale: 'de', amount_received_cents: 9800, refunded_cents: 0, review_reason: 'amount_mismatch',
    },
  ],
  editions: [
    { id: 'e1', slug: 's', status: 'published', format_code: 'session', title_de: 'Atelier Abend', title_en: 'Atelier Evening', theme_de: null, theme_en: null,
      doors_at: '2027-03-12T17:30:00Z', starts_at: '2027-03-12T18:00:00Z', ends_at: '2027-03-12T21:00:00Z', minimum_age: 18 },
  ],
  formats: [{ code: 'session', includes: [{ de: 'Leinwand', en: 'Canvas' }] }],
  tickets: [
    { order_id: ORDER_ID, seq: 1, code: 'AAAA-BBBB', status: 'valid' },
    { order_id: ORDER_ID, seq: 2, code: 'CCCC-DDDD', status: 'void' },
  ],
  settings: [{ key: 'sales.terms_url', value: '/atelier/faq' }],
  refunds: [
    { id: 'rf1', order_id: ORDER_ID, amount_cents: 4900, status: 'succeeded' },
    { id: 'rf2', order_id: ORDER_ID, amount_cents: 4900, status: 'pending' },
  ],
  private_enquiries: [
    { id: 'p1', kind: 'private_atelier', group_size: 8, preferred_date: null, name: 'Clara Beispiel', email: 'clara@example.invalid', phone: '+49 1', company: null, message: 'Hallo', locale: 'de' },
  ],
});

const NOW = new Date('2027-03-01T12:00:00Z');

function env(tables: Rows, opts: { notify?: string; secret?: string; failing?: string[] } = {}) {
  const { db } = fakeDb(tables, opts.failing);
  return {
    db,
    // The secret sits where atelierConfig() puts it: top level, not under `email`.
    config: { email: { transport: 'disabled', allowedRecipients: null, notify: opts.notify }, ticketLinkSecret: opts.secret } as never,
    siteUrl: 'https://bolagio-residences.de',
    now: NOW,
  };
}

function row(kind: string, over: Partial<OutboxRow> = {}): OutboxRow {
  return { id: 'row1', kind, status: 'sending', attempts: 0, order_id: ORDER_ID, ref_id: null, note: null, created_at: '2027-03-01T11:00:00Z', claimed_at: null, ...over };
}

describe('prepareRow', () => {
  it('order confirmation: only issued tickets, as cid PNG attachments, with signed links when a secret exists', async () => {
    const p = await prepareRow(row('order_confirmation'), env(TABLES(), { secret: SECRET }));
    expect(p.outcome).toBe('send');
    if (p.outcome !== 'send') return;
    expect(p.mail.to).toBe('guest@example.invalid');
    expect(p.mail.idempotencyKey).toBe('atelier-row1');
    expect(p.mail.tags).toEqual({ division: 'atelier', kind: 'order_confirmation' });
    expect(p.mail.attachments).toHaveLength(1);
    expect(p.mail.attachments![0]).toMatchObject({ contentId: 'ticket-1@atelier', contentType: 'image/png', filename: 'ticket-1.png' });
    expect(p.mail.html).toContain('src="cid:ticket-1@atelier"');
    expect(p.mail.text).toContain('AAAA-BBBB');
    expect(p.mail.text).not.toContain('CCCC-DDDD');
    const token = await createTicketToken(ORDER_ID, SECRET);
    expect(p.mail.text).toContain(`/atelier/tickets/${token}`);
    expect(p.mail.text).toContain('Leinwand');
  });

  it('no ticket link without a secret', async () => {
    const p = await prepareRow(row('order_confirmation'), env(TABLES()));
    expect(p.outcome === 'send' && p.mail.text).not.toContain('/atelier/tickets/');
  });

  it('never confirms an order that is not paid', async () => {
    const t = TABLES();
    t.orders[0].status = 'requires_review';
    expect(await prepareRow(row('order_confirmation'), env(t))).toEqual({ outcome: 'nothing', reason: 'order_requires_review' });
  });

  it('refund confirmation reports only a provider-confirmed refund', async () => {
    const p = await prepareRow(row('refund_confirmation', { ref_id: 'rf1' }), env(TABLES()));
    expect(p.outcome).toBe('send');
    if (p.outcome === 'send') {
      expect(p.mail.text).toContain('49,00 €');
      expect(p.mail.text).toMatch(/Teil/); // partial
    }
    expect(await prepareRow(row('refund_confirmation', { ref_id: 'rf2' }), env(TABLES()))).toEqual({ outcome: 'nothing', reason: 'refund_not_provider_confirmed' });
    const none = TABLES();
    none.refunds = [{ id: 'rf3', order_id: ORDER_ID, amount_cents: 9800, status: 'pending' }];
    expect(await prepareRow(row('refund_confirmation'), env(none))).toEqual({ outcome: 'nothing', reason: 'refund_not_provider_confirmed' });
  });

  it('refund pending covers only open refunds', async () => {
    const p = await prepareRow(row('refund_pending'), env(TABLES()));
    expect(p.outcome === 'send' && p.mail.text).toContain('49,00 €');
  });

  it('cancellation accepted needs a well-formed note', async () => {
    expect(await prepareRow(row('cancellation_accepted', { note: 'free text' }), env(TABLES()))).toEqual({ outcome: 'blocked', reason: 'invalid_note' });
    const p = await prepareRow(row('cancellation_accepted', { note: JSON.stringify({ refundCents: 9800 }) }), env(TABLES()));
    expect(p.outcome === 'send' && p.mail.text).toContain('veranlassen wir');
  });

  it('internal mail without a team address is blocked (visible), not suppressed (A-16)', async () => {
    expect(await prepareRow(row('order_review'), env(TABLES()))).toEqual({ outcome: 'blocked', reason: 'notify_address_missing' });
    expect(await prepareRow(row('enquiry_notification', { order_id: null, ref_id: 'p1' }), env(TABLES()))).toEqual({ outcome: 'blocked', reason: 'notify_address_missing' });
    expect(await prepareRow(row('internal_alert', { order_id: null, note: '{}' }), env(TABLES()))).toEqual({ outcome: 'blocked', reason: 'notify_address_missing' });
  });

  it('enquiry notification goes to the team with Reply-To the guest and no guest contact in the body', async () => {
    const p = await prepareRow(row('enquiry_notification', { order_id: null, ref_id: 'p1' }), env(TABLES(), { notify: 'team@example.invalid' }));
    expect(p.outcome).toBe('send');
    if (p.outcome !== 'send') return;
    expect(p.mail.to).toBe('team@example.invalid');
    expect(p.mail.replyTo).toBe('clara@example.invalid');
    for (const part of [p.mail.html, p.mail.text, p.mail.subject]) {
      expect(part).not.toContain('clara@example.invalid');
      expect(part).not.toContain('+49 1');
      expect(part).not.toContain('Clara Beispiel');
    }
  });

  it('an internal alert with a malformed note is blocked', async () => {
    expect(await prepareRow(row('internal_alert', { order_id: null, note: 'nope' }), env(TABLES(), { notify: 'team@example.invalid' }))).toEqual({ outcome: 'blocked', reason: 'invalid_note' });
  });

  it('a database error throws (the drain records it as transient), never "nothing to send" (A-03)', async () => {
    await expect(prepareRow(row('order_confirmation'), env(TABLES(), { failing: ['tickets'] }))).rejects.toThrow(/tickets read: connection reset/);
    await expect(prepareRow(row('order_confirmation'), env(TABLES(), { failing: ['orders'] }))).rejects.toThrow(/order read/);
  });

  it('a reminder after the evening started is stale', async () => {
    const e = env(TABLES());
    e.now = new Date('2027-03-12T18:00:01Z');
    expect(await prepareRow(row('reminder'), e)).toEqual({ outcome: 'nothing', reason: 'stale:event_started' });
  });
});

describe('supabaseOutboxStore', () => {
  it('surfaces a database error instead of returning no work', async () => {
    const { db } = fakeDb({}, ['email_outbox']);
    await expect(supabaseOutboxStore(db).candidates(NOW, 10)).rejects.toThrow(/outbox read/);
    await expect(supabaseOutboxStore(db).update('x', {})).rejects.toThrow(/outbox update/);
  });

  it('claims by compare-and-set on status and claimed_at', async () => {
    const { db, calls } = fakeDb({ email_outbox: [{ id: 'r1', status: 'pending', claimed_at: null }] });
    await supabaseOutboxStore(db).claim({ id: 'r1', kind: 'reminder', status: 'pending', attempts: 0, order_id: null, ref_id: null, note: null, created_at: '', claimed_at: null }, NOW);
    expect(calls).toEqual(
      expect.arrayContaining([
        { table: 'email_outbox', op: 'eq', args: ['status', 'pending'] },
        { table: 'email_outbox', op: 'is', args: ['claimed_at', null] },
      ]),
    );
    const update = calls.find((c) => c.op === 'update')!;
    expect(update.args[0]).toMatchObject({ status: 'sending', delivery_state: 'processing' });
  });
});
