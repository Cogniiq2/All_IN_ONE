/**
 * The Atelier outbox drain (lib/atelier/email/outbox-logic.ts), against an
 * in-memory store: claim, send, record the provider id, back off, give up,
 * keep a missing configuration visible, suppress stale mail.
 */

import { describe, expect, it } from 'vitest';
import { drainOutbox, failurePatch, OUTBOX_KINDS, staleReason, type OutboxRow, type OutboxStore, type Prepared } from '@/lib/atelier/email/outbox-logic';
import { MAX_SEND_ATTEMPTS } from '@/lib/email/delivery';
import type { OutgoingMail, SendResult } from '@/lib/email/transport';

const NOW = new Date('2027-03-01T12:00:00Z');

function row(over: Partial<OutboxRow> = {}): OutboxRow {
  return { id: 'r1', kind: 'order_confirmation', status: 'pending', attempts: 0, order_id: 'o1', ref_id: null, note: null, created_at: '2027-03-01T11:59:00Z', claimed_at: null, next_attempt_at: null, delivery_state: null, ...over };
}

const MAIL: OutgoingMail = { to: 'guest@example.invalid', subject: 's', html: 'h', text: 't', idempotencyKey: 'r1' };

function memory(rows: OutboxRow[], opts: { claimFails?: boolean; updateFails?: boolean } = {}) {
  const patches: { id: string; patch: Record<string, unknown> }[] = [];
  const store: OutboxStore = {
    async candidates() {
      return rows;
    },
    async claim(r) {
      return opts.claimFails ? null : { ...r, status: 'sending' };
    },
    async update(id, patch) {
      if (opts.updateFails) throw new Error('db down');
      patches.push({ id, patch });
    },
  };
  return { store, patches };
}

function deps(prepared: Prepared | (() => Promise<Prepared>), result: SendResult) {
  const sent: OutgoingMail[] = [];
  return {
    sent,
    deps: {
      prepare: typeof prepared === 'function' ? prepared : async () => prepared,
      send: async (m: OutgoingMail) => {
        sent.push(m);
        return result;
      },
      now: () => NOW,
    },
  };
}

describe('drainOutbox', () => {
  it('records an accepted send as sent/accepted with the provider message id — not delivered', async () => {
    const { store, patches } = memory([row()]);
    const d = deps({ outcome: 'send', mail: MAIL }, { accepted: true, providerMessageId: 'em_1' });
    const r = await drainOutbox(store, d.deps);
    expect(r).toMatchObject({ sent: 1, failed: 0 });
    expect(patches[0].patch).toMatchObject({ status: 'sent', delivery_state: 'accepted', provider_message_id: 'em_1', provider_id: 'em_1', attempts: 1, last_error: null });
    expect(patches[0].patch).not.toHaveProperty('delivered_at');
  });

  it('backs off on a retryable failure (A-09) and stores next_attempt_at', async () => {
    const { store, patches } = memory([row({ attempts: 2 })]);
    const r = await drainOutbox(store, deps({ outcome: 'send', mail: MAIL }, { accepted: false, reason: 'http_503', retry: true }).deps);
    expect(r.failed).toBe(1);
    expect(patches[0].patch).toMatchObject({ status: 'failed', delivery_state: 'failed_retryable', attempts: 3, last_error: 'http_503', next_attempt_at: '2027-03-01T12:04:00.000Z' });
  });

  it('marks a row dead after the last attempt', async () => {
    const { store, patches } = memory([row({ attempts: MAX_SEND_ATTEMPTS - 1 })]);
    const r = await drainOutbox(store, deps({ outcome: 'send', mail: MAIL }, { accepted: false, reason: 'network', retry: true }).deps);
    expect(r.dead).toBe(1);
    expect(patches[0].patch).toMatchObject({ status: 'dead', delivery_state: 'dead', next_attempt_at: null });
  });

  it('a permanent provider refusal is dead at once', async () => {
    const { store, patches } = memory([row()]);
    await drainOutbox(store, deps({ outcome: 'send', mail: MAIL }, { accepted: false, reason: 'http_422', retry: false }).deps);
    expect(patches[0].patch).toMatchObject({ status: 'dead', last_error: 'http_422' });
  });

  it('a disabled transport defers without spending an attempt', async () => {
    const { store, patches } = memory([row({ attempts: 3 })]);
    const r = await drainOutbox(store, deps({ outcome: 'send', mail: MAIL }, { accepted: false, reason: 'transport_disabled', retry: true }).deps);
    expect(r.deferred).toBe(1);
    expect(patches[0].patch).toMatchObject({ status: 'pending', delivery_state: 'queued', last_error: 'transport_disabled' });
    expect(patches[0].patch).not.toHaveProperty('attempts');
  });

  it('suppresses a staging-allowlist refusal for good', async () => {
    const { store, patches } = memory([row()]);
    const r = await drainOutbox(store, deps({ outcome: 'send', mail: MAIL }, { accepted: false, reason: 'recipient_not_allowed', retry: false }).deps);
    expect(r.suppressed).toBe(1);
    expect(patches[0].patch).toMatchObject({ status: 'suppressed', delivery_state: 'suppressed' });
  });

  it('a missing notify address is a visible, retried failure — never a silent suppression (A-16)', async () => {
    const { store, patches } = memory([row({ kind: 'enquiry_notification' })]);
    const d = deps({ outcome: 'blocked', reason: 'notify_address_missing' }, { accepted: true, providerMessageId: 'x' });
    const r = await drainOutbox(store, d.deps);
    expect(d.sent).toHaveLength(0);
    expect(r.failed).toBe(1);
    expect(patches[0].patch).toMatchObject({ status: 'failed', last_error: 'notify_address_missing' });
  });

  it('a database error while preparing is transient, not "nothing to send" (A-03)', async () => {
    const { store, patches } = memory([row()]);
    const d = deps(async () => { throw new Error('orders read: connection reset'); }, { accepted: true, providerMessageId: 'x' });
    const r = await drainOutbox(store, d.deps);
    expect(r.suppressed).toBe(0);
    expect(r.failed).toBe(1);
    expect(String(patches[0].patch.last_error)).toMatch(/^transient:orders read/);
  });

  it('suppresses with a reason when there is genuinely nothing to send', async () => {
    const { store, patches } = memory([row()]);
    await drainOutbox(store, deps({ outcome: 'nothing', reason: 'stale:event_started' }, { accepted: true, providerMessageId: 'x' }).deps);
    expect(patches[0].patch).toMatchObject({ status: 'suppressed', last_error: 'stale:event_started' });
  });

  it('skips a row another drain claimed first', async () => {
    const { store, patches } = memory([row()], { claimFails: true });
    const d = deps({ outcome: 'send', mail: MAIL }, { accepted: true, providerMessageId: 'x' });
    expect(await drainOutbox(store, d.deps)).toMatchObject({ sent: 0 });
    expect(d.sent).toHaveLength(0);
    expect(patches).toHaveLength(0);
  });

  it('counts a failed write-back as an error (the row is reclaimed later with the same idempotency key)', async () => {
    const { store } = memory([row()], { updateFails: true });
    expect(await drainOutbox(store, deps({ outcome: 'send', mail: MAIL }, { accepted: true, providerMessageId: 'x' }).deps)).toMatchObject({ sent: 1, errors: 1 });
  });
});

describe('failurePatch', () => {
  it('can record a failure without counting an attempt', () => {
    expect(failurePatch(row({ attempts: 2 }), 'x', NOW, false)).toMatchObject({ attempts: 2 });
  });
});

describe('staleReason (A-28)', () => {
  const created = '2027-03-01T10:00:00Z';
  const at = (iso: string) => new Date(iso);

  it('drops a reminder or change notice once the evening has started', () => {
    for (const kind of ['reminder', 'schedule_change', 'waitlist_opening', 'waitlist_next_evening']) {
      expect(staleReason(kind, { createdAt: created, startsAt: '2027-03-01T11:00:00Z' }, at('2027-03-01T11:00:01Z'))).toBe('stale:event_started');
      expect(staleReason(kind, { createdAt: created, startsAt: '2027-03-02T18:00:00Z' }, at('2027-03-01T11:00:00Z'))).toBeNull();
    }
  });

  it('drops a waitlist offer older than a day', () => {
    expect(staleReason('waitlist_opening', { createdAt: created, startsAt: '2027-04-01T18:00:00Z' }, at('2027-03-02T10:00:01Z'))).toBe('stale:offer_window_passed');
    expect(staleReason('waitlist_next_evening', { createdAt: created, startsAt: '2027-04-01T18:00:00Z' }, at('2027-03-02T10:00:01Z'))).toBe('stale:offer_window_passed');
  });

  it('drops late acknowledgements and thank-yous', () => {
    expect(staleReason('enquiry_receipt', { createdAt: created }, at('2027-03-08T10:00:01Z'))).toBe('stale:acknowledgement_too_late');
    expect(staleReason('thank_you', { createdAt: created, endsAt: '2027-03-01T21:00:00Z' }, at('2027-03-05T21:00:01Z'))).toBe('stale:thank_you_too_late');
    expect(staleReason('thank_you', { createdAt: created, endsAt: '2027-03-01T21:00:00Z' }, at('2027-03-02T10:00:00Z'))).toBeNull();
  });

  it('never drops confirmations, cancellations, refunds or internal mail', () => {
    const late = at('2028-01-01T00:00:00Z');
    for (const kind of ['order_confirmation', 'payment_received_pending', 'event_cancelled', 'cancellation_accepted', 'refund_confirmation', 'enquiry_notification', 'order_review', 'internal_alert']) {
      expect(staleReason(kind, { createdAt: created, startsAt: '2027-03-01T11:00:00Z' }, late), kind).toBeNull();
    }
  });

  it('knows every outbox kind it is asked about', () => {
    expect(OUTBOX_KINDS).toHaveLength(new Set(OUTBOX_KINDS).size);
  });
});
