/**
 * ══════════════════════════════════════════════════════════════════════════
 * THE SCHEDULER — one Cron Trigger, one dispatcher (D-4; 04 §4.4.3).
 *
 * Cloudflare calls the Worker's `scheduled()` handler on ONE cron expression
 * (`*\/5 * * * *`). This module decides, from the Berlin wall clock, which jobs
 * are due on this tick and runs each one:
 *
 *   isolated     a job that throws, times out or answers 5xx is recorded and
 *                the next job still runs;
 *   time-boxed   every job has its own budget and is aborted at it;
 *   heart-beaten every job runs inside `beat()` on the application side, so a
 *                job that stops running shows up as a stale heartbeat;
 *   in-process   a job is the EXISTING handler logic, invoked through the
 *                application's own fetch handler (no network hop, no second
 *                copy of the booking code in the Worker bundle).
 *
 * This file is deliberately import-free (no `server-only`, no Supabase, no
 * booking code) so the Worker entry stays a thin wrapper around OpenNext's
 * generated worker and the bundle does not grow.
 *
 * NOT ENABLED. `wrangler.jsonc` carries no `triggers.crons` until the owners
 * approve it and Workers Paid exists (D-4/D-5). The exact block to add is in
 * `worker-entry.ts` and `docs/platform-audit/07-implementation-spec.md`.
 * ══════════════════════════════════════════════════════════════════════════
 */

/** The one cron expression the Worker is meant to be triggered with. */
export const SCHEDULER_CRON = '*/5 * * * *';
/** Minutes between ticks; cadences below are expressed against it. */
export const TICK_MINUTES = 5;

export type JobKey =
  | 'mail.outbox'
  | 'atelier.cron'
  | 'atelier.reminders'
  | 'booking.reconcile'
  | 'booking.holds'
  | 'beds24.inventory'
  | 'beds24.import'
  | 'recon.recent'
  | 'recon.daily'
  | 'ops.incidents'
  | 'retention.daily'
  | 'payments.fees';

export interface BerlinClock {
  /** 0–59 */
  minute: number;
  /** 0–23 */
  hour: number;
  /** 0 = Monday … 6 = Sunday */
  weekday: number;
}

export interface JobSpec {
  key: JobKey;
  /** The heartbeat key it writes (04 §4.4.3). */
  heartbeat: string;
  /** Which database the heartbeat lives in. */
  database: 'core' | 'atelier';
  /** Expected cadence, for the heartbeat judgement. */
  expectedEverySeconds: number;
  /** Hard budget for one run. */
  timeoutMs: number;
  /** Is it due on the tick at this Berlin wall-clock time? */
  due: (clock: BerlinClock) => boolean;
  description: string;
}

/** True on the one tick whose 5-minute bucket contains `minute`. */
const atMinute = (minute: number) => (c: BerlinClock) => Math.floor(c.minute / TICK_MINUTES) === Math.floor(minute / TICK_MINUTES);
const at = (hour: number, minute: number) => (c: BerlinClock) => c.hour === hour && atMinute(minute)(c);
const every = () => true;

export const JOBS: readonly JobSpec[] = [
  {
    key: 'booking.reconcile',
    heartbeat: 'booking.reconcile',
    database: 'core',
    expectedEverySeconds: 5 * 60,
    timeoutMs: 25_000,
    due: every,
    description: 'Residences: payment inbox, stuck reservations, reconciliation queue, operations pass (POST /api/booking/reconcile).',
  },
  {
    // After reconcile on purpose: a payment event that arrived is processed
    // first, so the sweep never even has to refuse that hold.
    key: 'booking.holds',
    heartbeat: 'booking.holds',
    database: 'core',
    expectedEverySeconds: 5 * 60,
    timeoutMs: 25_000,
    due: every,
    description: 'Release unpaid holds whose lease and grace period ran out; refuses while any payment evidence exists (POST /api/booking/holds/sweep). No Beds24 inventory refresh.',
  },
  {
    key: 'mail.outbox',
    heartbeat: 'mail.outbox',
    database: 'core',
    expectedEverySeconds: 5 * 60,
    timeoutMs: 20_000,
    due: every,
    description: 'Core transactional mail: website enquiry acknowledgements and team notifications (lib/email/enquiry-sender.ts) and, with BOLAGIO_GUEST_MAIL=app, every message to a booking guest (lib/messaging/guest-sender.ts). Skipped until the core mail transport is configured.',
  },
  {
    key: 'atelier.cron',
    heartbeat: 'atelier.cron',
    database: 'atelier',
    expectedEverySeconds: 5 * 60,
    timeoutMs: 20_000,
    due: every,
    description: 'Atelier: expire stale holds and drain the Atelier email outbox (POST /api/atelier/cron/outbox).',
  },
  {
    key: 'atelier.reminders',
    heartbeat: 'atelier.reminders',
    database: 'atelier',
    expectedEverySeconds: 60 * 60,
    timeoutMs: 20_000,
    due: atMinute(10),
    description: 'Atelier: queue next-day reminders, hourly (POST /api/atelier/cron/reminders).',
  },
  {
    key: 'beds24.inventory',
    heartbeat: 'beds24.inventory',
    database: 'core',
    expectedEverySeconds: 30 * 60,
    timeoutMs: 25_000,
    due: (c) => atMinute(0)(c) || atMinute(30)(c),
    description: 'Beds24 availability cache refresh, every 30 minutes (POST /api/booking/sync).',
  },
  {
    key: 'beds24.import',
    heartbeat: 'beds24.import',
    database: 'core',
    expectedEverySeconds: 60 * 60,
    timeoutMs: 25_000,
    due: atMinute(5),
    description: 'Beds24 reservations import, hourly (POST /api/booking/reservations/sync).',
  },
  {
    key: 'recon.recent',
    heartbeat: 'recon.recent',
    database: 'core',
    expectedEverySeconds: 15 * 60,
    timeoutMs: 25_000,
    due: (c) => c.minute % 15 < TICK_MINUTES,
    description: 'Provider reconciliation, last 2 hours (Stripe both accounts, PayPal). Skipped until configured.',
  },
  {
    key: 'recon.daily',
    heartbeat: 'recon.daily',
    database: 'core',
    expectedEverySeconds: 24 * 60 * 60,
    timeoutMs: 25_000,
    due: at(3, 0),
    description: 'Provider reconciliation, previous Berlin day, at 03:00. Skipped until configured.',
  },
  {
    key: 'ops.incidents',
    heartbeat: 'ops.incidents',
    database: 'core',
    expectedEverySeconds: 5 * 60,
    timeoutMs: 15_000,
    due: every,
    description: 'Materialise derived alerts into incidents; enqueue due P0/P1 pages for n8n W3.',
  },
  {
    key: 'retention.daily',
    heartbeat: 'retention.daily',
    database: 'core',
    expectedEverySeconds: 24 * 60 * 60,
    timeoutMs: 25_000,
    due: at(3, 30),
    description: 'Retention jobs, daily at 03:30. Skipped until the retention commands exist.',
  },
  {
    key: 'payments.fees',
    heartbeat: 'payments.fees',
    database: 'core',
    expectedEverySeconds: 15 * 60,
    timeoutMs: 20_000,
    // Offset from recon.recent (minutes 0–4 of each quarter hour), so the two never share a tick.
    due: (c) => c.minute % 15 >= TICK_MINUTES && c.minute % 15 < 2 * TICK_MINUTES,
    description: 'Residences Stripe fees: read the balance transaction of each verified payment (read-only) and store the fee (lib/reconciliation/fee-store.ts).',
  },
];

export function jobByKey(key: string): JobSpec | undefined {
  return JOBS.find((j) => j.key === key);
}

/** The Berlin wall clock for an instant. `Intl` is available in Workers and Node alike. */
export function berlinClock(now: Date): BerlinClock {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return { hour: Number(get('hour')), minute: Number(get('minute')), weekday: Math.max(0, weekdays.indexOf(get('weekday'))) };
}

/**
 * The jobs due on this tick. An unknown cron expression runs NOTHING: a
 * second trigger added by mistake must not double every job.
 */
export function dueJobs(cron: string, now: Date): JobSpec[] {
  if (cron.trim() !== SCHEDULER_CRON) return [];
  const clock = berlinClock(now);
  return JOBS.filter((j) => j.due(clock));
}

/* ── Dispatch ─────────────────────────────────────────────────────────── */

export type JobStatus = 'ok' | 'skipped' | 'failed' | 'timeout';

export interface JobOutcome {
  status: JobStatus;
  /** A short, sanitised reason or summary. */
  detail?: string;
}

/** Runs one job. In the Worker: an in-process request to the application. In tests: a fake. */
export type JobInvoker = (job: JobSpec, signal: AbortSignal) => Promise<JobOutcome>;

export interface DispatchResult {
  cron: string;
  at: string;
  ran: Array<{ key: JobKey; status: JobStatus; ms: number; detail?: string }>;
  /** True when the cron expression was not the one the dispatcher knows. */
  unknownCron: boolean;
}

/**
 * Run every due job, one after another, each isolated and time-boxed.
 * Sequential on purpose: the jobs share one database and one CPU budget, and
 * a predictable order (reconcile before incidents) keeps a tick explainable.
 */
export async function dispatch(cron: string, now: Date, invoke: JobInvoker, clock: () => number = () => Date.now()): Promise<DispatchResult> {
  const due = dueJobs(cron, now);
  const result: DispatchResult = { cron, at: now.toISOString(), ran: [], unknownCron: cron.trim() !== SCHEDULER_CRON };
  for (const job of due) {
    const started = clock();
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<JobOutcome>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve({ status: 'timeout', detail: `exceeded ${job.timeoutMs} ms` });
      }, job.timeoutMs);
    });
    let outcome: JobOutcome;
    try {
      outcome = await Promise.race([invoke(job, controller.signal), timeout]);
    } catch (cause) {
      outcome = { status: 'failed', detail: cause instanceof Error ? cause.name : 'error' };
    } finally {
      if (timer) clearTimeout(timer);
    }
    result.ran.push({ key: job.key, status: outcome.status, ms: Math.max(0, clock() - started), ...(outcome.detail ? { detail: outcome.detail.slice(0, 200) } : {}) });
  }
  return result;
}

/* ── The Worker side ──────────────────────────────────────────────────── */

/** The slice of the Worker `env` the scheduler reads. Secrets stay in `env`; nothing is logged. */
export interface SchedulerEnv {
  BOOKING_SYNC_SECRET?: string;
  [name: string]: unknown;
}

/** OpenNext's generated handler, as far as the scheduler needs it. */
export type FetchHandler = (request: Request, env: never, ctx: never) => Promise<Response>;

/** Where the application-side runner lives (app/api/internal/scheduler/route.ts). */
export const SCHEDULER_PATH = '/api/internal/scheduler';

/**
 * An invoker that runs a job inside the application, through its own fetch
 * handler, authenticated with the scheduler secret (BOOKING_SYNC_SECRET, the
 * same secret the existing cron routes use). Without that secret nothing is
 * invoked: each job is reported `skipped`.
 */
export function inProcessInvoker(fetchHandler: FetchHandler, env: SchedulerEnv, ctx: unknown, origin = 'https://scheduler.internal'): JobInvoker {
  return async (job, signal) => {
    const secret = typeof env.BOOKING_SYNC_SECRET === 'string' ? env.BOOKING_SYNC_SECRET.trim() : '';
    if (!secret) return { status: 'skipped', detail: 'scheduler secret not configured' };
    const request = new Request(`${origin}${SCHEDULER_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-bolagio-signature': secret, 'x-bolagio-scheduler': '1' },
      body: JSON.stringify({ job: job.key }),
      signal,
    });
    const response = await fetchHandler(request, env as never, ctx as never);
    let body: { status?: unknown; detail?: unknown } = {};
    try {
      body = (await response.json()) as typeof body;
    } catch {
      // A non-JSON answer is reported by status code alone.
    }
    const detail = typeof body.detail === 'string' ? body.detail : undefined;
    if (response.status === 401) return { status: 'failed', detail: 'scheduler route refused the secret' };
    if (!response.ok) return { status: 'failed', detail: detail ?? `HTTP ${response.status}` };
    const status = body.status === 'ok' || body.status === 'skipped' || body.status === 'failed' ? body.status : 'ok';
    return { status, detail };
  };
}

/**
 * The `scheduled` export for `worker-entry.ts`. Logs one structured line per
 * tick (job keys, statuses, durations — nothing else) and never throws, so a
 * bad tick cannot mark the Worker as erroring for Cloudflare's retry logic.
 */
export function createScheduledHandler(fetchHandler: FetchHandler) {
  return async function scheduled(controller: { cron: string; scheduledTime: number }, env: SchedulerEnv, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<void> {
    const now = new Date(controller.scheduledTime || Date.now());
    const work = dispatch(controller.cron, now, inProcessInvoker(fetchHandler, env, ctx))
      .then((result) => {
        // eslint-disable-next-line no-console -- the scheduler's own trace in Workers Logs.
        console.log(JSON.stringify({ scope: 'scheduler', event: 'tick', ...result }));
      })
      .catch((cause) => {
        // eslint-disable-next-line no-console -- see above.
        console.error(JSON.stringify({ scope: 'scheduler', event: 'tick', outcome: 'failed', error: cause instanceof Error ? cause.name : 'unknown' }));
      });
    ctx.waitUntil(work);
    await work;
  };
}
