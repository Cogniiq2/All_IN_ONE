/**
 * lib/ops: error sanitising, the ops event row, heartbeats.
 * Key-shaped fixtures are assembled with join('_') so no scanner mistakes
 * this file for a leaked credential.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorCode, MAX_ERROR_DETAIL, sanitiseError } from '@/lib/ops/sanitise';
import { OpsEventShapeError, opsEventWriteFailures, recordOpsEvent, resetOpsEventWriteFailures, toOpsEventRow } from '@/lib/ops/events';
import { beat, isHeartbeatKey, judgeHeartbeat, loadHeartbeats, touchHeartbeat, type HeartbeatRow } from '@/lib/ops/heartbeat';
import { coreTarget, atelierTarget } from '@/lib/ops/db';
import { fakeDb } from './fake-db';

const NOW = new Date('2026-12-15T12:00:00.000Z');

describe('sanitiseError', () => {
  it('removes secrets, tokens, emails, phone and card numbers, IBANs and query strings', () => {
    const stripeKey = ['sk', 'live', 'abcdefghijklmnop'].join('_');
    const hook = ['whsec', 'abcdefghijklmnop'].join('_');
    const resend = ['re', 'abcdefghijklmnop'].join('_');
    const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'c2lnbmF0dXJlc2lnbmF0dXJl'].join('.');
    const text = sanitiseError(
      `Bearer abcdefghij ${stripeKey} ${hook} ${resend} ${jwt} guest@example.invalid +49 921 1234567 4111 1111 1111 1111 DE89 3704 0044 0532 0130 00 https://api.example.invalid/v1/x?token=abc&email=a@b.c password=hunter22`
    );
    for (const leaked of ['abcdefghij', stripeKey, hook, resend, jwt, 'guest@example.invalid', '1234567', '4111', 'DE89', 'token=abc', 'hunter22']) {
      expect(text).not.toContain(leaked);
    }
    expect(text).toContain('Bearer [redacted]');
    expect(text).toContain('https://api.example.invalid/v1/x?[query]');
  });

  it('keeps dates, short numbers and the error name; drops stacks and control characters; is bounded', () => {
    const err = new TypeError('failed on 2026-12-15 12:00 after 3 tries\n\tat secret()');
    const text = sanitiseError(err);
    expect(text).toBe('TypeError: failed on 2026-12-15 12:00 after 3 tries at secret()');
    expect(sanitiseError('x'.repeat(2000))).toHaveLength(MAX_ERROR_DETAIL);
    expect(sanitiseError({ code: 'PGRST301', message: 'JWT expired' })).toBe('PGRST301: JWT expired');
    expect(sanitiseError(null)).toBe('');
  });

  it('derives a stable upper-snake error code', () => {
    expect(errorCode('resend 429')).toBe('RESEND_429');
    expect(errorCode({ code: 'PGRST116' })).toBe('PGRST116');
    expect(errorCode(new RangeError('x'))).toBe('RANGEERROR');
    expect(errorCode('?', 'FALLBACK')).toBe('FALLBACK');
  });
});

describe('ops events', () => {
  const ctx = { environment: 'staging', now: NOW, newId: () => '11111111-1111-4111-8111-111111111111' };
  const base = { eventType: 'payment.verified', division: 'atelier' as const, subjectType: 'order' as const, origin: 'stripe' as const, component: 'webhook.stripe', status: 'ok' as const };

  afterEach(() => {
    resetOpsEventWriteFailures();
    vi.restoreAllMocks();
  });

  it('builds the row, sanitising the error and refusing a reference that is not one', () => {
    const row = toOpsEventRow({ ...base, status: 'failed', subjectRef: 'guest@example.invalid', providerRef: 'cs_test_1', error: new Error('mail to guest@example.invalid failed') }, ctx);
    expect(row).toMatchObject({
      event_type: 'payment.verified',
      environment: 'staging',
      occurred_at: NOW.toISOString(),
      subject_ref: null,
      provider_ref: 'cs_test_1',
      error_code: 'ERROR',
      status: 'failed',
      schema_version: 1,
      attempt: 0,
    });
    expect(row.error_detail).toBe('Error: mail to [email] failed');
  });

  it('throws on a vocabulary violation', () => {
    expect(() => toOpsEventRow({ ...base, eventType: 'Payment Verified' }, ctx)).toThrow(OpsEventShapeError);
    expect(() => toOpsEventRow({ ...base, division: 'unknown' as never }, ctx)).toThrow(/division/);
    expect(() => toOpsEventRow({ ...base, correlationId: 'not-a-uuid' }, ctx)).toThrow(/correlationId/);
  });

  it('recordOpsEvent never throws: an invalid event and a failed write are counted', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { db, writes } = fakeDb({ failOn: ['ops_events'] });
    expect(await recordOpsEvent(coreTarget(db), base, { environment: 'local', now: NOW })).toMatchObject({ ok: true });
    expect(writes[0].table).toBe('bolagio_ops_events');
    expect(await recordOpsEvent(coreTarget(db), { ...base, eventType: 'bad type' }, { now: NOW })).toEqual({ ok: false, reason: 'invalid' });
    expect(await recordOpsEvent(atelierTarget(db), base, { now: NOW })).toEqual({ ok: false, reason: 'write_failed' });
    expect(opsEventWriteFailures()).toMatchObject({ count: 2, lastCode: 'XX000' });
  });
});

describe('heartbeats', () => {
  const row = (over: Partial<HeartbeatRow>): HeartbeatRow => ({
    key: 'booking.reconcile',
    expected_every_seconds: 300,
    last_started_at: null,
    last_ok_at: null,
    last_error_at: null,
    last_error_code: null,
    details: null,
    ...over,
  });
  const ago = (s: number) => new Date(NOW.getTime() - s * 1000).toISOString();

  it('judges: never observed is unknown, not healthy', () => {
    expect(judgeHeartbeat(null, 'k', 300, NOW).state).toBe('unknown');
    expect(judgeHeartbeat(row({ last_started_at: ago(10) }), 'k', 300, NOW).state).toBe('unknown');
  });

  it('judges: on time, late, stale, failing, never succeeded', () => {
    expect(judgeHeartbeat(row({ last_ok_at: ago(200) }), 'k', 300, NOW).state).toBe('healthy');
    expect(judgeHeartbeat(row({ last_ok_at: ago(700) }), 'k', 300, NOW).state).toBe('degraded');
    expect(judgeHeartbeat(row({ last_ok_at: ago(1000) }), 'k', 300, NOW).state).toBe('unavailable');
    expect(judgeHeartbeat(row({ last_ok_at: ago(200), last_error_at: ago(100), last_error_code: 'HTTP_500' }), 'k', 300, NOW)).toMatchObject({ state: 'degraded', reason: 'last run failed (HTTP_500)' });
    expect(judgeHeartbeat(row({ last_error_at: ago(100) }), 'k', 300, NOW).state).toBe('unavailable');
  });

  it('beat records start and success, or start and a sanitised failure, and rethrows', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { db, writes } = fakeDb();
    const target = coreTarget(db);
    expect(await beat(target, 'booking.reconcile', 300, async () => 7, { now: () => NOW, summarise: (n) => ({ processed: n }) })).toBe(7);
    expect(writes.map((w) => Object.keys(w.values as object).filter((k) => k.startsWith('last_')))).toEqual([['last_started_at'], ['last_ok_at']]);
    expect((writes[1].values as HeartbeatRow).details).toEqual({ processed: 7 });

    await expect(beat(target, 'booking.reconcile', 300, async () => Promise.reject(new Error('to guest@example.invalid')), { now: () => NOW })).rejects.toThrow();
    const failed = writes[3].values as HeartbeatRow;
    expect(failed.last_error_code).toBe('ERROR'); // the error's name; JOB_FAILED only when nothing usable is thrown
    expect(JSON.stringify(failed.details)).not.toContain('guest@example.invalid');
    await expect(beat(target, 'booking.reconcile', 300, async () => Promise.reject('?'), { now: () => NOW })).rejects.toBe('?');
    expect((writes[5].values as HeartbeatRow).last_error_code).toBe('JOB_FAILED');
    await expect(beat(target, 'Bad Key', 300, async () => 1)).rejects.toThrow(/invalid key/);
  });

  it('touch never throws and validates the key; load fails loudly', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { db } = fakeDb({ failOn: ['bolagio_heartbeats'], readError: ['heartbeats'] });
    expect(isHeartbeatKey('n8n.watchdog')).toBe(true);
    expect(await touchHeartbeat(coreTarget(db), 'no spaces allowed', 300)).toBe(false);
    expect(await touchHeartbeat(coreTarget(db), 'n8n.watchdog', 300)).toBe(false);
    await expect(loadHeartbeats(atelierTarget(db))).rejects.toThrow(/heartbeats read failed/);
  });
});
