/**
 * WP-G: Stripe fee storage, stale-heartbeat incidents, page delivery, "run
 * now" rules. Pure functions and a recording fake database; no network.
 */
import { describe, expect, it } from 'vitest';
import { feeReadingFromIntent, runFeePass, storeFeePostings, withStoredFees, type FeeReading, type FeeStoreDb, type PaymentIntentLike } from '@/lib/reconciliation/fee-store';
import { feePostings } from '@/lib/reconciliation/fees';
import type { ProviderPayment } from '@/lib/reconciliation/types';
import { heartbeatConditions, isMoneyIncident, planMaterialisation, recordPageDelivery } from '@/lib/ops/incidents';
import type { HeartbeatRow } from '@/lib/ops/heartbeat';
import { coreTarget, atelierTarget } from '@/lib/ops/db';
import { JOBS, berlinClock, jobByKey } from '@/lib/ops/scheduler';
import { RUN_NOW_JOBS, extraCapability, isRunNowJob, runNowWaitSeconds } from '@/lib/admin/run-now';
import { can } from '@/lib/admin/permissions';
import { previewAllows } from '@/lib/admin/preview';
import { fakeDb } from './fake-db';

const PI = ['pi', 'wpg', 'one'].join('_');
const TXN = ['txn', 'wpg', 'one'].join('_');
const CH = ['ch', 'wpg', 'one'].join('_');

/* ── Stripe fee: the provider's figure, never an estimate ─────────────── */

describe('feeReadingFromIntent()', () => {
  const intent = (txn: unknown, status = 'succeeded') => ({ id: PI, status, latest_charge: { id: CH, balance_transaction: txn } }) as PaymentIntentLike;

  it('reads fee, gross, net and currency from the expanded balance transaction', () => {
    expect(feeReadingFromIntent(intent({ id: TXN, fee: 890, amount: 42500, net: 41610, currency: 'eur', created: 1798700000 }))).toEqual({
      state: 'verified',
      sourceRef: TXN,
      chargeRef: CH,
      feeCents: 890,
      grossCents: 42500,
      netCents: 41610,
      currency: 'EUR',
      occurredAt: new Date(1798700000 * 1000).toISOString(),
    });
  });

  it('a balance transaction not there yet → retry later; a non-integer fee → not reported (never rounded)', () => {
    expect(feeReadingFromIntent(intent(null))).toEqual({ state: 'unavailable', code: 'BALANCE_TRANSACTION_PENDING', retry: true });
    expect(feeReadingFromIntent(intent(TXN))).toEqual({ state: 'unavailable', code: 'BALANCE_TRANSACTION_PENDING', retry: true });
    expect(feeReadingFromIntent({ id: PI, status: 'succeeded', latest_charge: CH })).toMatchObject({ code: 'CHARGE_NOT_EXPANDED', retry: true });
    expect(feeReadingFromIntent(intent({ id: TXN, fee: 8.9, currency: 'eur' }))).toMatchObject({ code: 'FEE_NOT_REPORTED', retry: false });
    expect(feeReadingFromIntent(intent({ id: TXN, fee: 890, currency: 'eur' }, 'processing'))).toMatchObject({ code: 'PAYMENT_NOT_SUCCEEDED', retry: false });
  });
});

type Call = { name: string; args: Record<string, unknown> };
function feeDb(claimed: unknown[], options: { recordError?: boolean; deferAnswer?: string } = {}) {
  const calls: Call[] = [];
  const db: FeeStoreDb = {
    rpc(name, args) {
      calls.push({ name, args });
      if (name === 'bolagio_enqueue_payment_fee_requests') return Promise.resolve({ data: 1, error: null });
      if (name === 'bolagio_claim_payment_fee_requests') return Promise.resolve({ data: claimed, error: null });
      if (name === 'bolagio_record_payment_fee') return Promise.resolve(options.recordError ? { data: null, error: { code: '23514' } } : { data: [{ fee_id: 'f', recorded: true }], error: null });
      if (name === 'bolagio_defer_payment_fee_request') return Promise.resolve({ data: options.deferAnswer ?? 'pending', error: null });
      return Promise.resolve({ data: null, error: { code: 'XX' } });
    },
  };
  return { db, calls };
}

describe('runFeePass()', () => {
  const verified: FeeReading = { state: 'verified', sourceRef: TXN, chargeRef: CH, feeCents: 890, grossCents: 42500, netCents: 41610, currency: 'EUR', occurredAt: null };

  it('enqueues, claims, reads and stores the verified fee keyed by the balance transaction', async () => {
    const { db, calls } = feeDb([{ payment_ref: PI, booking_reference: 'BLG-WPG001' }]);
    const out = await runFeePass({ db, read: async () => verified });
    expect(out).toEqual({ enqueued: 1, claimed: 1, verified: 1, deferred: 0, gaveUp: 0 });
    expect(calls.map((c) => c.name)).toEqual(['bolagio_enqueue_payment_fee_requests', 'bolagio_claim_payment_fee_requests', 'bolagio_record_payment_fee']);
    expect(calls[2].args.p).toMatchObject({ provider: 'stripe_residences', source_ref: TXN, provider_ref: PI, fee_cents: 890, currency: 'EUR', origin: 'payment_verified', booking_reference: 'BLG-WPG001' });
  });

  it('a fee not yet readable, or a reader that throws, is deferred with its code; a final failure gives up', async () => {
    const a = feeDb([{ payment_ref: PI, booking_reference: null }]);
    expect(await runFeePass({ db: a.db, read: async () => ({ state: 'unavailable', code: 'BALANCE_TRANSACTION_PENDING', retry: true }) })).toMatchObject({ deferred: 1 });
    expect(a.calls[2]).toEqual({ name: 'bolagio_defer_payment_fee_request', args: { p_payment_ref: PI, p_error_code: 'BALANCE_TRANSACTION_PENDING', p_retryable: true } });

    const b = feeDb([{ payment_ref: PI, booking_reference: null }], { deferAnswer: 'gave_up' });
    expect(await runFeePass({ db: b.db, read: async () => { throw new Error('network'); } })).toMatchObject({ gaveUp: 1 });
    expect(b.calls[2].args).toMatchObject({ p_error_code: 'FEE_READ_FAILED', p_retryable: true });
  });

  it('a store failure is deferred, not lost', async () => {
    const { db, calls } = feeDb([{ payment_ref: PI, booking_reference: null }], { recordError: true });
    expect(await runFeePass({ db, read: async () => verified })).toMatchObject({ verified: 0, deferred: 1 });
    expect(calls[3].args).toMatchObject({ p_error_code: 'FEE_STORE_FAILED' });
  });

  it('ignores claim rows that are not PaymentIntents', async () => {
    const { db } = feeDb([{ payment_ref: 'cs_x' }, null]);
    expect(await runFeePass({ db, read: async () => verified })).toMatchObject({ claimed: 0 });
  });
});

const payment = (over: Partial<ProviderPayment> = {}): ProviderPayment => ({
  provider: 'paypal',
  providerRef: 'CAPWPG1',
  status: 'paid',
  amountCents: 10000,
  currency: 'EUR',
  refundedCents: 0,
  localRef: 'BLG-WPG002',
  createdAt: '2027-01-01T10:00:00.000Z',
  fee: { amountCents: 150, currency: 'EUR', sourceRef: 'CAPWPG1' },
  ...over,
});

describe('reconciliation: stored fees in, postings kept', () => {
  it('storeFeePostings keeps PayPal and Stripe postings, never the Atelier account; a custom id is not a booking reference', async () => {
    const calls: Call[] = [];
    const db: FeeStoreDb = { rpc: (name, args) => (calls.push({ name, args }), Promise.resolve({ data: [{ recorded: calls.length === 1 }], error: null })) };
    const postings = feePostings([payment(), payment({ provider: 'stripe_residences', providerRef: PI, localRef: 'custom-7', fee: { amountCents: 890, currency: 'EUR', sourceRef: TXN } }), payment({ provider: 'stripe_atelier', providerRef: 'cs_x', fee: { amountCents: 50, currency: 'EUR', sourceRef: 'txn_atl' } })]);
    expect(await storeFeePostings(db, postings)).toEqual({ recorded: 1, existing: 1, refused: 1 });
    expect(calls.map((c) => (c.args.p as Record<string, unknown>).provider)).toEqual(['paypal', 'stripe_residences']);
    expect((calls[1].args.p as Record<string, unknown>).booking_reference).toBeNull();
    expect((calls[0].args.p as Record<string, unknown>).origin).toBe('reconciliation');
  });

  it('withStoredFees fills only a missing fee, from the same provider and payment', () => {
    const listed = [payment({ provider: 'stripe_residences', providerRef: PI, fee: null }), payment({ fee: null, providerRef: 'CAPOTHER' })];
    const out = withStoredFees(listed, [{ provider: 'stripe_residences', providerRef: PI, sourceRef: TXN, feeCents: 890, currency: 'EUR' }]);
    expect(out[0].fee).toEqual({ amountCents: 890, currency: 'EUR', sourceRef: TXN });
    expect(out[1].fee).toBeNull();
    expect(feePostings(out).map((p) => p.idempotencyKey)).toEqual([`fee:stripe_residences:${TXN}`]);
  });
});

/* ── Stale heartbeats → incidents, only when the scheduler runs ───────── */

const NOW = new Date('2027-01-01T12:00:00Z');
const hb = (key: string, okMinutesAgo: number | null): HeartbeatRow => ({
  key,
  expected_every_seconds: 300,
  last_started_at: okMinutesAgo === null ? null : new Date(NOW.getTime() - okMinutesAgo * 60_000).toISOString(),
  last_ok_at: okMinutesAgo === null ? null : new Date(NOW.getTime() - okMinutesAgo * 60_000).toISOString(),
  last_error_at: null,
  last_error_code: null,
  details: null,
});

describe('heartbeatConditions()', () => {
  const core = JOBS.filter((j) => j.database === 'core');
  const beats = new Map<string, HeartbeatRow>([
    ['booking.reconcile', hb('booking.reconcile', 60)],
    ['mail.outbox', hb('mail.outbox', 12)],
    ['ops.incidents', hb('ops.incidents', 1)],
  ]);

  it('scheduler not enabled → never late, nothing raised', () => {
    expect(heartbeatConditions(core, beats, NOW, { triggerEnabled: false, prerequisites: {} })).toEqual([]);
  });

  it('enabled: unavailable → P1, degraded → P2; unknown and not-configured raise nothing', () => {
    const conditions = heartbeatConditions(core, beats, NOW, { triggerEnabled: true, prerequisites: { 'beds24.inventory': 'not configured' } });
    const byKey = Object.fromEntries(conditions.map((c) => [c.dedupeKey, c.priority]));
    expect(byKey['heartbeat:booking.reconcile']).toBe('P1');
    expect(byKey['heartbeat:mail.outbox']).toBe('P2');
    expect(byKey['heartbeat:ops.incidents']).toBeUndefined();
    expect(byKey['heartbeat:beds24.inventory']).toBeUndefined();
    expect(byKey['heartbeat:recon.daily']).toBeUndefined(); // never observed = unknown
  });

  it('a heartbeat incident is re-checkable: it auto-resolves when the job runs again', () => {
    expect(isMoneyIncident('heartbeat:booking.reconcile')).toBe(false);
    expect(isMoneyIncident('something:else')).toBe(true);
    const open = [{ id: 'i1', dedupe_key: 'heartbeat:booking.reconcile', priority: 'P1' as const, title: 't', division: 'platform' as const, subject_ref: null, opened_at: NOW.toISOString(), last_seen_at: NOW.toISOString(), occurrences: 1, acknowledged_by: null, acknowledged_at: null, resolved_by: null, resolved_at: null, resolution_note: null, verification: null }];
    expect(planMaterialisation(open, [], NOW).autoResolve.map((r) => r.id)).toEqual(['i1']);
  });
});

/* ── Page delivered (n8n W3) — never acknowledgement ──────────────────── */

describe('recordPageDelivery()', () => {
  const ID = '44444444-4444-4444-8444-444444444444';
  const incident = (over: Record<string, unknown> = {}) => ({ id: ID, division: 'platform', resolved_at: null, acknowledged_at: null, pages_delivered: 2, ...over });

  it('delivered: the DATABASE counts the page (never read-then-write), and an ops event records it', async () => {
    const { db, writes, calls } = fakeDb({ rows: { bolagio_incidents: [incident()] } });
    const out = await recordPageDelivery(coreTarget(db), { incidentId: ID, slot: 3, outcome: 'delivered', channel: 'email', workflowRef: 'exec-91' }, NOW);
    expect(out).toEqual({ ok: true, recorded: true, incident: 'open' });
    expect(calls).toEqual([{ name: 'bolagio_record_incident_page', args: { p_incident_id: ID, p_now: NOW.toISOString() } }]);
    // Nothing else about the incident is written: a page is not an acknowledgement.
    expect(writes.filter((w) => w.table === 'bolagio_incidents')).toEqual([]);
    const event = writes.find((w) => w.table === 'bolagio_ops_events')?.values as Record<string, unknown>;
    expect(event).toMatchObject({ event_type: 'incident.page.delivered', origin: 'n8n', incident_id: ID, workflow_ref: 'exec-91', status: 'ok' });
  });

  it('a resolved incident is left untouched; failed only records the event; unknown is not_found', async () => {
    const resolved = fakeDb({ rows: { bolagio_incidents: [incident({ resolved_at: NOW.toISOString() })] } });
    expect(await recordPageDelivery(coreTarget(resolved.db), { incidentId: ID, slot: 0, outcome: 'delivered', channel: 'email' }, NOW)).toEqual({ ok: true, recorded: false, incident: 'resolved' });
    expect(resolved.writes.filter((w) => w.table === 'bolagio_incidents')).toEqual([]);
    expect(resolved.calls).toEqual([]);

    const failed = fakeDb({ rows: { bolagio_incidents: [incident({ acknowledged_at: NOW.toISOString() })] } });
    expect(await recordPageDelivery(coreTarget(failed.db), { incidentId: ID, slot: 0, outcome: 'failed', channel: 'telegram' }, NOW)).toEqual({ ok: true, recorded: false, incident: 'acknowledged' });
    expect(failed.writes.find((w) => w.table === 'bolagio_ops_events')?.values).toMatchObject({ event_type: 'incident.page.failed', error_code: 'PAGE_NOT_DELIVERED' });

    const broken = fakeDb({ rows: { bolagio_incidents: [incident()] }, failOn: ['bolagio_record_incident_page'] });
    expect(await recordPageDelivery(coreTarget(broken.db), { incidentId: ID, slot: 0, outcome: 'delivered', channel: 'email' }, NOW)).toEqual({ ok: false, reason: 'failed' });

    const none = fakeDb();
    expect(await recordPageDelivery(coreTarget(none.db), { incidentId: ID, slot: 0, outcome: 'delivered', channel: 'email' }, NOW)).toEqual({ ok: false, reason: 'not_found' });
    expect(await recordPageDelivery(atelierTarget(none.db), { incidentId: ID, slot: 0, outcome: 'delivered', channel: 'email' }, NOW)).toEqual({ ok: false, reason: 'failed' });
  });
});

/* ── Run now and the fee job ──────────────────────────────────────────── */

describe('run now', () => {
  it('only safe jobs, each a real scheduler job; booking.reconcile also needs run_reconciliation_pass', () => {
    for (const job of RUN_NOW_JOBS) expect(jobByKey(job)).toBeDefined();
    expect(isRunNowJob('beds24.import')).toBe(false);
    expect(isRunNowJob('atelier.cron')).toBe(false);
    expect(isRunNowJob('retention.daily')).toBe(false);
    expect(extraCapability('booking.reconcile')).toBe('run_reconciliation_pass');
    expect(extraCapability('mail.outbox')).toBeNull();
  });

  it('operators and admins may run; viewers and the preview may not', () => {
    expect(can('operator', 'automation.run')).toBe(true);
    expect(can('admin', 'automation.run')).toBe(true);
    expect(can('viewer', 'automation.run')).toBe(false);
    expect(previewAllows('automation.run')).toBe(false);
  });

  it('once a minute per job', () => {
    expect(runNowWaitSeconds(null, NOW)).toBe(0);
    expect(runNowWaitSeconds(new Date(NOW.getTime() - 20_000).toISOString(), NOW)).toBe(40);
    expect(runNowWaitSeconds(NOW.getTime() - 61_000, NOW)).toBe(0);
    expect(runNowWaitSeconds('garbage', NOW)).toBe(0);
  });

  it('payments.fees runs every 15 minutes, never on the recon.recent tick', () => {
    const fees = jobByKey('payments.fees')!;
    const recent = jobByKey('recon.recent')!;
    let runs = 0;
    for (let minute = 0; minute < 60; minute += 5) {
      const clock = { ...berlinClock(NOW), minute };
      if (fees.due(clock)) runs++;
      expect(fees.due(clock) && recent.due(clock)).toBe(false);
    }
    expect(runs).toBe(4);
  });
});
