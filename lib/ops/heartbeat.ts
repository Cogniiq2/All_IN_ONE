/**
 * ══════════════════════════════════════════════════════════════════════════
 * HEARTBEATS — "did the scheduled thing run, and did it work?"
 *
 * Every scheduled job is wrapped in `beat()`. It records the start before the
 * job runs and the outcome after, in `bolagio_heartbeats` (core) or
 * `atelier.heartbeats` (Atelier), keyed by a stable job key. The table holds
 * one row per key: this is the latest state, not a history (history is the
 * job's own ledger and the ops events).
 *
 * A heartbeat that stops moving is itself an alert. The health card and the
 * n8n watchdog both compare `last_ok_at` with `expected_every_seconds`; a key
 * that has never been seen is `unknown`, never healthy.
 *
 * ── Never in the way ─────────────────────────────────────────────────────
 * A failing heartbeat write does not stop the job and does not change its
 * result. The job's own error is recorded (sanitised) and re-thrown, so the
 * scheduler's isolation decides what happens next, not this module.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { TABLES, type OpsTarget } from './db';
import { errorCode, sanitiseError } from './sanitise';

export interface HeartbeatRow {
  key: string;
  expected_every_seconds: number;
  last_started_at: string | null;
  last_ok_at: string | null;
  last_error_at: string | null;
  last_error_code: string | null;
  details: Record<string, unknown> | null;
}

const KEY = /^[a-z][a-z0-9_]*(\.[a-z0-9_*-]+){0,3}$/;

export function isHeartbeatKey(key: string): boolean {
  return KEY.test(key);
}

async function write(target: OpsTarget, row: Partial<HeartbeatRow> & { key: string }): Promise<boolean> {
  try {
    const { error } = await target.db.from(TABLES[target.database].heartbeats).upsert(row, { onConflict: 'key' });
    if (error) {
      // eslint-disable-next-line no-console -- the heartbeat itself could not be written.
      console.warn(JSON.stringify({ scope: 'ops', event: 'heartbeat.write', key: row.key, outcome: 'failed', code: error.code ?? null }));
      return false;
    }
    return true;
  } catch (cause) {
    // eslint-disable-next-line no-console -- see above.
    console.warn(JSON.stringify({ scope: 'ops', event: 'heartbeat.write', key: row.key, outcome: 'failed', code: errorCode(cause) }));
    return false;
  }
}

export interface BeatOptions {
  now?: () => Date;
  /** Counts or a short summary of what the run did. Aggregates only; sanitised keys/values are the caller's responsibility. */
  summarise?: (value: unknown) => Record<string, unknown> | null;
}

/**
 * Run `fn` under heartbeat `key`. Returns what `fn` returns; re-throws what
 * `fn` throws, after recording it.
 */
export async function beat<T>(
  target: OpsTarget,
  key: string,
  expectedEverySeconds: number,
  fn: () => Promise<T>,
  options: BeatOptions = {}
): Promise<T> {
  if (!isHeartbeatKey(key)) throw new Error(`heartbeat: invalid key ${JSON.stringify(key)}`);
  const clock = options.now ?? (() => new Date());
  const expected = Math.max(60, Math.trunc(expectedEverySeconds));
  await write(target, { key, expected_every_seconds: expected, last_started_at: clock().toISOString() });
  try {
    const value = await fn();
    const summary = options.summarise ? options.summarise(value) : null;
    await write(target, { key, expected_every_seconds: expected, last_ok_at: clock().toISOString(), details: summary ?? { outcome: 'ok' } });
    return value;
  } catch (cause) {
    await write(target, {
      key,
      expected_every_seconds: expected,
      last_error_at: clock().toISOString(),
      last_error_code: errorCode(cause, 'JOB_FAILED'),
      details: { outcome: 'failed', error: sanitiseError(cause, 300) },
    });
    throw cause;
  }
}

/* ── Reading ──────────────────────────────────────────────────────────── */

export type HeartbeatState = 'healthy' | 'degraded' | 'unavailable' | 'unknown';

export interface HeartbeatVerdict {
  key: string;
  state: HeartbeatState;
  /** Seconds since the last successful run, or null if there never was one. */
  okAgeSeconds: number | null;
  expectedEverySeconds: number;
  reason: string;
}

/**
 * Judge one heartbeat. A run is allowed to be one full cadence late before it
 * is degraded (cron jitter, a slow pass), and three cadences before the job is
 * considered not running at all.
 */
export function judgeHeartbeat(row: HeartbeatRow | null | undefined, key: string, expectedEverySeconds: number, now: Date): HeartbeatVerdict {
  const expected = row?.expected_every_seconds ?? expectedEverySeconds;
  if (!row || (!row.last_ok_at && !row.last_error_at && !row.last_started_at)) {
    return { key, state: 'unknown', okAgeSeconds: null, expectedEverySeconds: expected, reason: 'never observed' };
  }
  const okAt = row.last_ok_at ? Date.parse(row.last_ok_at) : null;
  const errorAt = row.last_error_at ? Date.parse(row.last_error_at) : null;
  const okAge = okAt === null ? null : Math.max(0, Math.round((now.getTime() - okAt) / 1000));
  if (okAge === null) {
    return { key, state: errorAt ? 'unavailable' : 'unknown', okAgeSeconds: null, expectedEverySeconds: expected, reason: errorAt ? `never succeeded (last error ${row.last_error_code ?? 'unknown'})` : 'started, never finished' };
  }
  if (okAge > expected * 3) {
    return { key, state: 'unavailable', okAgeSeconds: okAge, expectedEverySeconds: expected, reason: `no successful run for ${Math.round(okAge / 60)} min` };
  }
  if (errorAt !== null && okAt !== null && errorAt > okAt) {
    return { key, state: 'degraded', okAgeSeconds: okAge, expectedEverySeconds: expected, reason: `last run failed (${row.last_error_code ?? 'unknown'})` };
  }
  if (okAge > expected * 2) {
    return { key, state: 'degraded', okAgeSeconds: okAge, expectedEverySeconds: expected, reason: `late: last success ${Math.round(okAge / 60)} min ago` };
  }
  return { key, state: 'healthy', okAgeSeconds: okAge, expectedEverySeconds: expected, reason: 'on schedule' };
}

/**
 * Record that something outside the scheduler was heard from — the n8n
 * watchdog polling the health endpoint, for instance. One upsert, never
 * throws.
 */
export async function touchHeartbeat(target: OpsTarget, key: string, expectedEverySeconds: number, now: Date = new Date()): Promise<boolean> {
  if (!isHeartbeatKey(key)) return false;
  const stamp = now.toISOString();
  return write(target, { key, expected_every_seconds: Math.max(60, Math.trunc(expectedEverySeconds)), last_started_at: stamp, last_ok_at: stamp });
}

const HEARTBEAT_COLUMNS = 'key, expected_every_seconds, last_started_at, last_ok_at, last_error_at, last_error_code, details';

/** Every heartbeat row in one database, by key. Throws on a read failure (the caller decides it is `unknown`). */
export async function loadHeartbeats(target: OpsTarget): Promise<Map<string, HeartbeatRow>> {
  const { data, error } = await target.db.from(TABLES[target.database].heartbeats).select(HEARTBEAT_COLUMNS).limit(200);
  if (error) throw Object.assign(new Error('heartbeats read failed'), { code: error.code });
  return new Map(((data ?? []) as HeartbeatRow[]).map((row) => [row.key, row]));
}
