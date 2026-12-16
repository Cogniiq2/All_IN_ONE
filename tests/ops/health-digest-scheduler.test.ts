/**
 * lib/ops: the health cards and verdict (unknown never counts as healthy;
 * 503 when a card is unavailable), the aggregate-only digest and its Berlin
 * windows, the scheduler's due-job table and isolated, time-boxed dispatch,
 * and the preview data (labelled, never healthy, no real people).
 */

import { describe, expect, it, vi } from 'vitest';
import { collectHealth, healthHttpStatus, overall, HEALTH_CARD_IDS, type HealthCard, type HealthInput } from '@/lib/ops/health';
import { buildDigest, digestWindow } from '@/lib/ops/digest';
import { berlinClock, dispatch, dueJobs, inProcessInvoker, JOBS, SCHEDULER_CRON, SCHEDULER_PATH, type JobSpec } from '@/lib/ops/scheduler';
import { PREVIEW_LABEL, previewDigest, previewHealthCards, previewHeartbeats, previewIncidents, previewOpsEvents } from '@/lib/ops/preview';

const NOW = new Date('2026-12-15T12:00:00.000Z');
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

/* ── Health ───────────────────────────────────────────────────────────── */

function allHealthy(): HealthInput {
  const ok = { ok: true, latencyMs: 40 };
  const provider = { configured: true, lastVerifiedAt: ago(60), probe: ok };
  const hb = (key: string) => ({ key, expected_every_seconds: 300, last_started_at: ago(2), last_ok_at: ago(2), last_error_at: null, last_error_code: null, details: null });
  return {
    now: NOW,
    version: { id: 'abcdef1234567890', tag: 'v1', deployedAt: ago(600) },
    supabaseCore: { configured: true, probe: ok },
    supabaseAtelier: { configured: true, probe: ok },
    stripeResidences: provider,
    stripeAtelier: provider,
    paypal: provider,
    beds24: { configured: true, importHeartbeat: { ...hb('beds24.import'), expected_every_seconds: 3600 }, lastTokenRefreshAt: ago(30) },
    email: { configured: true, sent24h: 100, failed24h: 1, lastDeliveryEventAt: ago(10) },
    n8nHeartbeat: hb('n8n.watchdog'),
    schedulerHeartbeats: [{ key: 'booking.reconcile', expectedEverySeconds: 300, row: hb('booking.reconcile') }],
    webhooks: { failed24h: 0, unverified24h: 0, oldestUnprocessedAt: null },
    outbox: { backlog: 2, oldestPendingAt: ago(1), deadLetters: 0 },
    reconciliation: { openP0: 0, openP1: 0, lastRunAt: ago(60) },
    backups: { manifestAt: ago(60), lastRestoreDrillAt: '2026-12-01T00:00:00.000Z' },
    environment: { appEnv: 'production', directBooking: 'off', atelierSales: false, atelierPreview: false, beds24Mode: 'live', refusals: 0 },
  };
}

const stateOf = (cards: HealthCard[], id: string) => cards.find((c) => c.id === id)!.state;

describe('health', () => {
  it('returns one card per id, all healthy when everything is measured and fine', () => {
    const cards = collectHealth(allHealthy());
    expect(cards.map((c) => c.id)).toEqual([...HEALTH_CARD_IDS]);
    expect(overall(cards)).toBe('healthy');
    expect(healthHttpStatus(cards)).toBe(200);
  });

  it('unknown never counts as healthy, and is not a 503', () => {
    const cards = collectHealth({ ...allHealthy(), backups: null });
    expect(stateOf(cards, 'backups')).toBe('unknown');
    expect(cards.find((c) => c.id === 'backups')!.awaitingInfrastructure).toBe(true);
    expect(overall(cards)).toBe('unknown');
    expect(healthHttpStatus(cards)).toBe(200);
  });

  it('answers 503 when any card is unavailable (O-06)', () => {
    const cards = collectHealth({ ...allHealthy(), supabaseCore: { configured: true, probe: { ok: false, latencyMs: null, failure: 'error' } } });
    expect(stateOf(cards, 'supabase_core')).toBe('unavailable');
    expect(overall(cards)).toBe('unavailable');
    expect(healthHttpStatus(cards)).toBe(503);
  });

  it('a probe timeout is unknown, not down; a slow answer is degraded', () => {
    expect(stateOf(collectHealth({ ...allHealthy(), supabaseCore: { configured: true, probe: { ok: false, latencyMs: null, failure: 'timeout' } } }), 'supabase_core')).toBe('unknown');
    expect(stateOf(collectHealth({ ...allHealthy(), supabaseCore: { configured: true, probe: { ok: true, latencyMs: 1500 } } }), 'supabase_core')).toBe('degraded');
  });

  it('no email in 24 h is unknown; a 50 % failure rate is unavailable', () => {
    expect(stateOf(collectHealth({ ...allHealthy(), email: { configured: true, sent24h: 0, failed24h: 0, lastDeliveryEventAt: null } }), 'email')).toBe('unknown');
    expect(stateOf(collectHealth({ ...allHealthy(), email: { configured: true, sent24h: 10, failed24h: 5, lastDeliveryEventAt: null } }), 'email')).toBe('unavailable');
  });

  it('scheduler: nothing reporting is unknown (cron off); one silent job among reporting ones is a gap', () => {
    expect(collectHealth({ ...allHealthy(), schedulerHeartbeats: [{ key: 'a', expectedEverySeconds: 300, row: null }] }).find((c) => c.id === 'scheduler')).toMatchObject({ state: 'unknown', awaitingInfrastructure: true });
    const base = allHealthy().schedulerHeartbeats!;
    expect(stateOf(collectHealth({ ...allHealthy(), schedulerHeartbeats: [...base, { key: 'b', expectedEverySeconds: 300, row: null }] }), 'scheduler')).toBe('degraded');
  });

  it('an open P0 reconciliation incident makes payments unavailable; backups beyond 72 h too', () => {
    expect(stateOf(collectHealth({ ...allHealthy(), reconciliation: { openP0: 1, openP1: 0, lastRunAt: ago(10) } }), 'payment_discrepancies')).toBe('unavailable');
    expect(stateOf(collectHealth({ ...allHealthy(), backups: { manifestAt: ago(30 * 60), lastRestoreDrillAt: null } }), 'backups')).toBe('degraded');
    expect(stateOf(collectHealth({ ...allHealthy(), backups: { manifestAt: ago(80 * 60), lastRestoreDrillAt: null } }), 'backups')).toBe('unavailable');
  });

  it('summaries name counts and variables, never values', () => {
    const text = JSON.stringify(collectHealth(allHealthy()));
    expect(text).not.toMatch(/@|https?:\/\//);
  });
});

/* ── Digest ───────────────────────────────────────────────────────────── */

describe('digest', () => {
  it('windows: previous Berlin day; previous ISO week Monday→Monday; DST-correct', () => {
    expect(digestWindow('day', new Date('2026-12-16T06:30:00Z'))).toEqual({ period: 'day', key: 'day:2026-12-15', from: '2026-12-14T23:00:00.000Z', to: '2026-12-15T23:00:00.000Z' });
    expect(digestWindow('week', new Date('2026-12-14T06:30:00Z'))).toEqual({ period: 'week', key: 'week:2026-12-07', from: '2026-12-06T23:00:00.000Z', to: '2026-12-13T23:00:00.000Z' });
    expect(digestWindow('day', new Date('2026-10-26T06:30:00Z'))).toMatchObject({ key: 'day:2026-10-25', from: '2026-10-24T22:00:00.000Z', to: '2026-10-25T23:00:00.000Z' });
    expect(digestWindow('week', new Date('2026-03-30T05:30:00Z'))).toMatchObject({ key: 'week:2026-03-23', from: '2026-03-22T23:00:00.000Z', to: '2026-03-29T22:00:00.000Z' });
  });

  it('carries aggregates only, whatever personal data is fed in', () => {
    const d = buildDigest({
      window: digestWindow('day', NOW),
      generatedAt: NOW,
      bookings: { created: 2, confirmed: 1, cancelled: -4 },
      enquiries: { received: 3, byDivision: { residences: 2, atelier: 1 }, pastDue: 1 },
      editions: [
        { title: 'Evening with guest@example.invalid', startsAt: '2026-12-20T18:00:00Z', capacity: 20, sold: 12, grossCents: 70800 },
        { title: 'Winter evening', startsAt: '2026-12-18T18:00:00Z', capacity: 0, sold: 0, grossCents: 0 },
      ],
      incidents: { opened: 1, resolved: 0, open: { P0: 1 } },
      deliveries: { sent: 4, 'guest@example.invalid': 9, failed: 1 },
      health: 'degraded',
    });
    const text = JSON.stringify(d);
    expect(text).not.toContain('@');
    expect(d.bookings).toEqual({ created: 2, confirmed: 1, cancelled: 0 });
    expect(d.editions!.map((e) => [e.title, e.occupancyPct])).toEqual([
      ['Winter evening', 0],
      ['(title withheld)', 60],
    ]);
    expect(d.incidents!.open).toEqual({ P0: 1, P1: 0, P2: 0, P3: 0 });
    expect(d.deliveries).toEqual({ sent: 4, failed: 1 });
    expect(d.notMeasured).toEqual([]);
    expect(d.basis).toBe('computed');
  });

  it('names every section it could not measure instead of reporting zero', () => {
    const d = buildDigest({ window: digestWindow('day', NOW), generatedAt: NOW, bookings: null, enquiries: null, editions: null, incidents: null, deliveries: null, health: null });
    expect(d.notMeasured).toEqual(['bookings', 'enquiries', 'atelier editions', 'incidents', 'email deliveries', 'health']);
    expect(d.health).toBe('unknown');
  });
});

/* ── Scheduler ────────────────────────────────────────────────────────── */

describe('scheduler', () => {
  const keysAt = (iso: string) => dueJobs(SCHEDULER_CRON, new Date(iso)).map((j) => j.key);

  it('reads the Berlin wall clock (CET and CEST)', () => {
    expect(berlinClock(new Date('2026-12-15T02:00:00Z'))).toEqual({ hour: 3, minute: 0, weekday: 1 });
    expect(berlinClock(new Date('2026-07-15T01:00:00Z'))).toEqual({ hour: 3, minute: 0, weekday: 2 });
  });

  it('runs every-tick jobs each tick and clock jobs on their tick only', () => {
    const at0300 = keysAt('2026-12-15T02:00:00Z'); // 03:00 Berlin
    expect(at0300).toEqual(expect.arrayContaining(['booking.reconcile', 'ops.incidents', 'recon.daily', 'recon.recent', 'beds24.inventory']));
    const at0305 = keysAt('2026-12-15T02:05:00Z');
    expect(at0305).not.toContain('recon.daily');
    expect(at0305).toContain('beds24.import');
    expect(at0305).not.toContain('recon.recent');
    expect(keysAt('2026-12-15T02:15:00Z')).toContain('recon.recent');
  });

  it('runs nothing for an unknown cron expression', () => {
    expect(dueJobs('0 * * * *', NOW)).toEqual([]);
  });

  it('every job has a heartbeat, a cadence and a budget that fits a Worker invocation', () => {
    for (const job of JOBS) {
      expect(job.heartbeat).toMatch(/^[a-z][a-z0-9_]*(\.[a-z0-9_*-]+){0,3}$/);
      expect(job.expectedEverySeconds).toBeGreaterThanOrEqual(300);
      expect(job.timeoutMs).toBeLessThanOrEqual(30_000);
    }
    expect(new Set(JOBS.map((j) => j.key)).size).toBe(JOBS.length);
  });

  it('dispatch isolates a failing job and times out a hung one', async () => {
    vi.useFakeTimers();
    try {
      const invoke = vi.fn(async (job: JobSpec, signal: AbortSignal) => {
        if (job.key === 'booking.reconcile') throw new TypeError('boom guest@example.invalid');
        if (job.key === 'mail.outbox') return new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
        return { status: 'ok' as const };
      });
      const pending = dispatch(SCHEDULER_CRON, new Date('2026-12-15T02:00:00Z'), invoke);
      await vi.advanceTimersByTimeAsync(60_000);
      const result = await pending;
      const byKey = Object.fromEntries(result.ran.map((r) => [r.key, r]));
      expect(byKey['booking.reconcile']).toMatchObject({ status: 'failed', detail: 'TypeError' });
      expect(byKey['mail.outbox'].status).toBe('timeout');
      expect(byKey['ops.incidents'].status).toBe('ok');
      expect(JSON.stringify(result)).not.toContain('@');
    } finally {
      vi.useRealTimers();
    }
  });

  it('the in-process invoker skips without the secret and posts the job to the scheduler route with it', async () => {
    const handler = vi.fn(async () => new Response(JSON.stringify({ status: 'skipped', detail: 'awaiting infrastructure' }), { status: 200 }));
    const job = JOBS[0];
    expect(await inProcessInvoker(handler, {}, {})(job, new AbortController().signal)).toEqual({ status: 'skipped', detail: 'scheduler secret not configured' });
    expect(handler).not.toHaveBeenCalled();
    const secret = ['sched', 'secret', 'for', 'tests', 'only'].join('_');
    expect(await inProcessInvoker(handler, { BOOKING_SYNC_SECRET: secret }, {})(job, new AbortController().signal)).toEqual({ status: 'skipped', detail: 'awaiting infrastructure' });
    const request = (handler.mock.calls[0] as unknown as [Request])[0];
    expect(new URL(request.url).pathname).toBe(SCHEDULER_PATH);
    expect(request.headers.get('x-bolagio-signature')).toBe(secret);
    expect(await request.json()).toEqual({ job: job.key });
    const refused = vi.fn(async () => new Response('', { status: 401 }));
    expect(await inProcessInvoker(refused, { BOOKING_SYNC_SECRET: secret }, {})(job, new AbortController().signal)).toEqual({ status: 'failed', detail: 'scheduler route refused the secret' });
  });
});

/* ── Preview ──────────────────────────────────────────────────────────── */

describe('preview data', () => {
  it('is labelled, never healthy, and marks what awaits infrastructure', () => {
    const cards = previewHealthCards();
    expect(cards.map((c) => c.id)).toEqual([...HEALTH_CARD_IDS]);
    expect(cards.some((c) => c.state === 'healthy')).toBe(false);
    expect(overall(cards)).not.toBe('healthy');
    for (const c of cards) expect(c.summary).toContain(PREVIEW_LABEL.en);
    expect(cards.filter((c) => c.awaitingInfrastructure).map((c) => c.id).sort()).toEqual(['backups', 'email', 'scheduler']);
  });

  it('uses only demonstration identities and labels every row', () => {
    const rows = [...previewHeartbeats(NOW), ...previewIncidents(NOW), ...previewOpsEvents(NOW)];
    const text = JSON.stringify(rows);
    for (const email of Array.from(text.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g))) expect(email[0]).toMatch(/@example\.invalid$/);
    for (const i of previewIncidents(NOW)) expect(i.title).toContain(PREVIEW_LABEL.en);
    for (const h of previewHeartbeats(NOW)) expect(h.details).toMatchObject({ preview: true });
  });

  it('the preview digest measures nothing and says so', () => {
    const d = previewDigest('day', NOW);
    expect(d).toMatchObject({ preview: true, label: PREVIEW_LABEL, bookings: null, health: 'unknown' });
    expect(d.notMeasured).toHaveLength(6);
  });
});
