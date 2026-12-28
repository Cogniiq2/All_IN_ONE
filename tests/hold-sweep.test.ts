/**
 * ══════════════════════════════════════════════════════════════════════════
 * THE HOLD SWEEP — when an unpaid hold gives its nights back.
 *
 * The real sweep and the real lease check on an injected clock; the database,
 * the Beds24 release and the attempt close are replaced. The compare-and-set
 * the fakes perform is the one `bolagio_booking_transition` performs, so two
 * concurrent sweeps race here the way they do there. The same path against
 * Postgres and a simulated Beds24: tests/integration/hold-sweep.test.ts.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IntentRecord } from '@/lib/booking/repository';

const h = vi.hoisted(() => ({
  status: new Map<string, string>(),
  releases: [] as string[],
  closed: [] as string[],
  flagged: [] as string[],
  uncertain: new Set<string>(),
  inbox: [] as Array<{ order_id: string }>,
  releaseFails: new Set<string>(),
  releaseMs: 0,
  expiredArgs: [] as Array<{ limit: number; now: Date }>,
  candidates: [] as unknown[],
}));

vi.mock('@/lib/supabase/server', () => ({
  isSupabaseConfigured: () => true,
  supabaseAdmin: () => {
    const c: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'is', 'in', 'or', 'not', 'limit', 'order']) c[m] = () => c;
    c.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: h.inbox, count: h.inbox.length, error: null }).then(resolve);
    return { from: () => c };
  },
}));
vi.mock('@/lib/booking/repository', async () => ({
  ...(await vi.importActual<object>('@/lib/booking/repository')),
  findExpiredHolds: async (limit: number, now: Date) => {
    h.expiredArgs.push({ limit, now });
    return h.candidates;
  },
}));
vi.mock('@/lib/booking/commands', async () => ({
  ...(await vi.importActual<object>('@/lib/booking/commands')),
  transitionIntent: async (id: string, o: { expected: string; to: string }) => {
    await Promise.resolve();
    if (h.status.get(id) !== o.expected) return null;
    h.status.set(id, o.to);
    return { ...(h.candidates.find((c) => (c as IntentRecord).id === id) as object), status: o.to };
  },
  queueReconciliation: async (id: string) => { h.flagged.push(id); return 'job'; },
}));
vi.mock('@/lib/booking/release', async () => ({
  ...(await vi.importActual<object>('@/lib/booking/release')),
  releaseHold: async (intent: IntentRecord) => {
    if (h.releaseMs) vi.advanceTimersByTime(h.releaseMs);
    if (h.releaseFails.has(intent.id)) throw new Error('beds24 down');
    h.releases.push(intent.id);
    return { outcome: 'released' };
  },
}));
vi.mock('@/lib/booking/payment-attempts', async () => ({
  ...(await vi.importActual<object>('@/lib/booking/payment-attempts')),
  closeAttemptForReleasedHold: async (intent: IntentRecord) => { h.closed.push(intent.id); },
}));
vi.mock('@/lib/ops/external-operations', async () => ({
  ...(await vi.importActual<object>('@/lib/ops/external-operations')),
  findOperation: async () => null,
  findUncertainOperations: async (id: string) => (h.uncertain.has(id) ? [{ id: 'op' }] : []),
}));

import { expireStaleHolds, runHoldSweep } from '@/lib/booking/service';
import { createLogger } from '@/lib/booking/logger';

const LEASE_END = Date.parse('2027-01-10T12:00:00.000Z');
const at = (seconds: number) => new Date(LEASE_END + seconds * 1000);
const logger = createLogger();

function hold(id: string, over: Partial<IntentRecord> = {}): IntentRecord {
  const intent = {
    id, reference: `BLG-${id}`, unitSlug: 'schulstrasse-i', status: 'payment_session_created', paymentStatus: 'order_created',
    paymentProvider: 'paypal', paymentOrderId: `ORD-${id}`, beds24BookingId: `b-${id}`, holdExpiresAt: new Date(LEASE_END).toISOString(), ...over,
  } as IntentRecord;
  h.status.set(id, intent.status);
  h.candidates.push(intent);
  return intent;
}

beforeEach(() => {
  h.status.clear(); h.uncertain.clear(); h.releaseFails.clear();
  for (const list of [h.releases, h.closed, h.flagged, h.inbox, h.expiredArgs, h.candidates]) list.length = 0;
  h.releaseMs = 0;
  vi.stubEnv('BOOKING_LEASE_GRACE_SECONDS', '');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('the boundary: lease end plus 120 seconds of grace', () => {
  it.each([
    [-1, 0], [0, 0], [119, 0], [119.999, 0], [120, 1], [121, 1],
  ])('%ss after the lease ran out → %i released', async (seconds, released) => {
    const intent = hold('A');
    expect(await expireStaleHolds([intent], logger, { now: at(seconds) })).toMatchObject({ released, heldForPayment: 0, failed: 0 });
    expect(h.releases).toHaveLength(released);
  });

  it('ticks missed for an hour change nothing: the next one releases it, once', async () => {
    const intent = hold('A');
    expect((await expireStaleHolds([intent], logger, { now: at(3600) })).released).toBe(1);
    expect((await expireStaleHolds([intent], logger, { now: at(3900) })).released).toBe(0);
    expect(h.releases).toEqual(['A']);
  });

  it('a hold with no lease recorded is never released by the clock', async () => {
    expect((await expireStaleHolds([hold('A', { holdExpiresAt: null })], logger, { now: at(86_400) })).released).toBe(0);
  });
});

describe('money, or no way to rule it out', () => {
  it.each(['approved', 'capture_pending', 'unknown'] as const)('payment %s keeps the nights and queues a person', async (paymentStatus) => {
    const r = await expireStaleHolds([hold('A', { paymentStatus })], logger, { now: at(600) });
    expect(r).toMatchObject({ released: 0, heldForPayment: 1 });
    expect(h.flagged).toEqual(['A']);
    expect(h.status.get('A')).toBe('payment_session_created');
  });

  it('a capture call whose outcome was lost keeps them', async () => {
    h.uncertain.add('A');
    expect(await expireStaleHolds([hold('A')], logger, { now: at(600) })).toMatchObject({ released: 0, heldForPayment: 1 });
  });

  it('a verified webhook nobody has processed keeps them', async () => {
    h.inbox.push({ order_id: 'ORD-A' });
    expect(await expireStaleHolds([hold('A')], logger, { now: at(600) })).toMatchObject({ released: 0, heldForPayment: 1 });
  });

  it('a payment that lands between the read and the release wins', async () => {
    const intent = hold('A');
    h.status.set('A', 'paid');
    expect((await expireStaleHolds([intent], logger, { now: at(600) })).released).toBe(0);
    expect(h.releases).toEqual([]);
    expect(h.status.get('A')).toBe('paid');
  });
});

describe('a pass', () => {
  it('two sweeps at the same moment release each hold once', async () => {
    const intents = ['A', 'B', 'C'].map((id) => hold(id));
    const [x, y] = await Promise.all([expireStaleHolds(intents, logger, { now: at(600) }), expireStaleHolds(intents, logger, { now: at(600) })]);
    expect(x.released + y.released).toBe(3);
    expect([...h.releases].sort()).toEqual(['A', 'B', 'C']);
  });

  it('one release that fails is counted and the others still run', async () => {
    const intents = ['A', 'B', 'C'].map((id) => hold(id));
    h.releaseFails.add('B');
    expect(await expireStaleHolds(intents, logger, { now: at(600) })).toEqual({ released: 2, heldForPayment: 0, failed: 1, deferred: 0 });
    // `expired` still reserves the nights; reconciliation retries the release.
    expect(h.status.get('B')).toBe('expired');
    expect(h.releases).toEqual(['A', 'C']);
  });

  it('starts nothing new once its time budget is used, and says how many wait', async () => {
    vi.useFakeTimers({ now: at(600) });
    h.releaseMs = 5_000;
    const intents = ['A', 'B', 'C', 'D', 'E'].map((id) => hold(id));
    const r = await expireStaleHolds(intents, logger, { now: at(600), budgetMs: 12_000 });
    expect(r).toEqual({ released: 3, heldForPayment: 0, failed: 0, deferred: 2 });
    h.releaseMs = 0;
    expect((await expireStaleHolds(intents, logger, { now: at(900) })).released).toBe(2);
  });

  it('closes the payment attempt with the hold, so no order stays payable', async () => {
    await expireStaleHolds([hold('A')], logger, { now: at(600) });
    expect(h.closed).toEqual(['A']);
  });

  it('the scheduled pass is bounded and judges every hold by one clock', async () => {
    hold('A');
    const now = at(600);
    expect(await runHoldSweep(logger, now)).toEqual({ scanned: 1, released: 1, heldForPayment: 0, failed: 0, deferred: 0 });
    expect(h.expiredArgs).toEqual([{ limit: 50, now }]);
  });
});

describe('the schedule', () => {
  it('is due every five minutes, apart from the 30-minute Beds24 refresh', async () => {
    const { jobByKey, berlinClock } = await import('@/lib/ops/scheduler');
    // The trigger ticks every five minutes; a job says on which ticks it is due.
    const due = (key: string) => Array.from({ length: 12 }, (_, tick) => tick * 5).filter((minute) => jobByKey(key as never)!.due({ ...berlinClock(at(0)), minute }));
    expect(due('booking.holds')).toHaveLength(12);
    expect(due('beds24.inventory').length).toBeLessThanOrEqual(2);
  });
});
