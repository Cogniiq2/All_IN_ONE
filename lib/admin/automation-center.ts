/**
 * ══════════════════════════════════════════════════════════════════════════
 * AUTOMATION CENTER — the scheduler's ten jobs and the six n8n workflows, as
 * an operator reads them (04 §4.4).
 *
 * The scheduler (lib/ops/scheduler.ts) is built and tested but NOT ENABLED:
 * `wrangler.jsonc` carries no `triggers.crons` until the owners approve it
 * and Cloudflare Workers Paid exists (D-4/D-5). While that is so, a job with
 * no recent heartbeat is not "late" — nothing is calling it. The board says
 * exactly that: "Scheduler not enabled — awaiting infrastructure".
 *
 * `SCHEDULER_TRIGGER_ENABLED` is the one switch this file reads; a test
 * pins it to wrangler.jsonc, so enabling the cron without updating it fails CI.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { judgeHeartbeat, type HeartbeatRow, type HeartbeatState } from '@/lib/ops/heartbeat';
import type { JobSpec } from '@/lib/ops/scheduler';

/** Mirrors wrangler.jsonc `triggers.crons` (tests/admin-ops-model.test.ts keeps them equal). */
export const SCHEDULER_TRIGGER_ENABLED = false;

export const SCHEDULER_NOT_ENABLED = 'Scheduler not enabled — awaiting infrastructure (Cloudflare Workers Paid)';

export type JobBoardState = HeartbeatState | 'not_enabled' | 'not_configured';

export interface JobBoardRow {
  key: string;
  description: string;
  database: 'core' | 'atelier';
  expectedEverySeconds: number;
  cadence: string;
  state: JobBoardState;
  /** One sentence: the heartbeat verdict, or why there is none. */
  reason: string;
  lastOkAt: string | null;
  lastErrorAt: string | null;
  lastErrorCode: string | null;
}

export function cadenceLabel(seconds: number): string {
  if (seconds % 86_400 === 0) return seconds === 86_400 ? 'daily' : `every ${seconds / 86_400} days`;
  if (seconds % 3_600 === 0) return seconds === 3_600 ? 'hourly' : `every ${seconds / 3_600} h`;
  return `every ${Math.round(seconds / 60)} min`;
}

/**
 * One row per job. `heartbeats` is null when the heartbeat table could not be
 * read (then every row is `unknown`, never green). `prerequisites` names the
 * jobs that cannot run on this deployment and why.
 */
export function jobBoard(
  jobs: readonly JobSpec[],
  heartbeats: Map<string, HeartbeatRow> | null,
  now: Date,
  options: { triggerEnabled?: boolean; prerequisites?: Record<string, string | null> } = {}
): JobBoardRow[] {
  const enabled = options.triggerEnabled ?? SCHEDULER_TRIGGER_ENABLED;
  return jobs.map((job) => {
    const row = heartbeats?.get(job.heartbeat) ?? null;
    const base = {
      key: job.key,
      description: job.description,
      database: job.database,
      expectedEverySeconds: job.expectedEverySeconds,
      cadence: cadenceLabel(job.expectedEverySeconds),
      lastOkAt: row?.last_ok_at ?? null,
      lastErrorAt: row?.last_error_at ?? null,
      lastErrorCode: row?.last_error_code ?? null,
    };
    const missing = options.prerequisites?.[job.key] ?? null;
    if (missing) return { ...base, state: 'not_configured' as const, reason: `Not configured: ${missing}.` };
    if (!enabled) {
      return {
        ...base,
        state: 'not_enabled' as const,
        reason: row?.last_ok_at ? `${SCHEDULER_NOT_ENABLED}. Last successful run was started by hand or by another caller.` : `${SCHEDULER_NOT_ENABLED}.`,
      };
    }
    if (heartbeats === null) return { ...base, state: 'unknown' as const, reason: 'Heartbeats could not be read.' };
    const verdict = judgeHeartbeat(row, job.heartbeat, job.expectedEverySeconds, now);
    return { ...base, state: verdict.state, reason: `${verdict.reason[0].toUpperCase()}${verdict.reason.slice(1)}.` };
  });
}

export const JOB_STATE_LABEL: Readonly<Record<JobBoardState, { label: string; tone: string }>> = {
  healthy: { label: 'On schedule', tone: 'positive' },
  degraded: { label: 'Late or failing', tone: 'caution' },
  unavailable: { label: 'Not running', tone: 'critical' },
  unknown: { label: 'Unknown', tone: 'neutral' },
  not_enabled: { label: 'Not enabled', tone: 'muted' },
  not_configured: { label: 'Not configured', tone: 'muted' },
};

/* ── n8n: what each workflow is for, and what it may never do ──────────── */

export interface WorkflowSpec {
  id: 'W1' | 'W2' | 'W3' | 'W4' | 'W5' | 'W6';
  name: string;
  purpose: string;
  trigger: string;
  may: string;
  mayNot: string;
  /** Where Control sees it alive. */
  signal: string;
}

/** From 04 §4.4.2 and n8n/build.mjs. n8n is never the authority for payment, booking, inventory or ticket state. */
export const N8N_WORKFLOWS: readonly WorkflowSpec[] = [
  {
    id: 'W1',
    name: 'Ops Event Pump',
    purpose: 'Claims staff-facing ("ops" audience) outbox events and hands them to W2/W3.',
    trigger: 'Schedule, every 60 s',
    may: 'Claim, acknowledge or fail ops-audience rows (turnover.*, incident.*, enquiry.sla_due, staff alerts) through the signed outbox API.',
    mayNot: 'See guest-message events, change a booking, payment, inventory or ticket. The claim filter runs in the database.',
    signal: 'n8n · last outbox claim / acknowledgement',
  },
  {
    id: 'W2',
    name: 'Cleaning Routing',
    purpose: 'Sends the cleaner the turnover work item: unit, date, time window.',
    trigger: 'Called by W1',
    may: 'Notify the cleaning channel.',
    mayNot: 'Carry a guest name, change a turnover status (that happens in Control).',
    signal: 'via W1 acknowledgements',
  },
  {
    id: 'W3',
    name: 'Alert Router',
    purpose: 'Routes incidents and staff alerts; repeats P0 every 15 min until acknowledged.',
    trigger: 'Called by W1 (incident.*) and W4',
    may: 'Notify staff and record its execution id through the signed ack endpoint.',
    mayNot: 'Acknowledge or resolve an incident — that happens only in Control, signed in. Never by a link in an email.',
    signal: 'incident pages enqueued by the incidents job',
  },
  {
    id: 'W4',
    name: 'Watchdog',
    purpose: 'An observer outside the Worker: signed health poll every 5 min; two failures in a row = down.',
    trigger: 'Schedule, every 5 min',
    may: 'Read /api/internal/health and the heartbeats; raise P0 alerts through W3.',
    mayNot: 'Write anything except its own heartbeat (n8n.watchdog).',
    signal: 'heartbeat n8n.watchdog',
  },
  {
    id: 'W5',
    name: 'Digest',
    purpose: 'The daily (07:30 Berlin) and weekly (Monday) summary for staff.',
    trigger: 'Cron 07:30 Europe/Berlin; Mondays weekly',
    may: 'Read /api/internal/digest (aggregates only) and send it to staff.',
    mayNot: 'Receive a guest name, email, phone or booking reference — the digest has none.',
    signal: 'digest requests (no heartbeat yet)',
  },
  {
    id: 'W6',
    name: 'Error Handler',
    purpose: 'Reports n8n’s own failures (W1–W5) to the owner.',
    trigger: 'n8n error trigger',
    may: 'Notify the owner with the failed execution’s metadata.',
    mayNot: 'Retry a business action or call another workflow.',
    signal: 'none in Control (n8n-side)',
  },
];
