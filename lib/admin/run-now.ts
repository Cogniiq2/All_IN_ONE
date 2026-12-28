/**
 * ══════════════════════════════════════════════════════════════════════════
 * "Run now" — the scheduled jobs an operator may start from Control.
 *
 * Only jobs that are safe to run at any moment: each one is idempotent, holds
 * its own leases and guards, and is exactly what the scheduler would run on
 * its next tick (lib/ops/jobs.ts `runScheduledJob`, inside `beat()`, so the
 * heartbeat records the run). Nothing on this list moves money on its own
 * authority. `booking.reconcile` additionally needs `run_reconciliation_pass`
 * — the same capability as the System page's reconciliation button.
 *
 * Rules (lib/admin/automation-actions.ts applies them):
 *   - capability `automation.run`; refused in the preview demo and on
 *     demonstration data ("Preview — read-only");
 *   - at most once a minute per job: per isolate, and across isolates by the
 *     heartbeat's `last_started_at`;
 *   - audited (`automation.run_now`) and recorded as an ops event.
 *
 * Pure; import-safe in client components.
 * ══════════════════════════════════════════════════════════════════════════
 */

export const RUN_NOW_JOBS = ['mail.outbox', 'recon.recent', 'ops.incidents', 'beds24.inventory', 'booking.holds', 'booking.reconcile', 'payments.fees'] as const;
export type RunNowJob = (typeof RUN_NOW_JOBS)[number];

export const RUN_NOW_MIN_INTERVAL_MS = 60_000;

export function isRunNowJob(key: unknown): key is RunNowJob {
  return typeof key === 'string' && (RUN_NOW_JOBS as readonly string[]).includes(key);
}

/** The extra capability a job needs beyond `automation.run`, if any. */
export function extraCapability(job: RunNowJob): 'run_reconciliation_pass' | null {
  return job === 'booking.reconcile' ? 'run_reconciliation_pass' : null;
}

/**
 * Seconds until the job may be started again, or 0. `lastStartedAt` is the
 * later of this isolate's own start and the heartbeat's `last_started_at`.
 */
export function runNowWaitSeconds(lastStartedAt: string | number | null | undefined, now: Date): number {
  if (lastStartedAt === null || lastStartedAt === undefined) return 0;
  const at = typeof lastStartedAt === 'number' ? lastStartedAt : Date.parse(lastStartedAt);
  if (!Number.isFinite(at)) return 0;
  const left = at + RUN_NOW_MIN_INTERVAL_MS - now.getTime();
  return left > 0 ? Math.ceil(left / 1000) : 0;
}
