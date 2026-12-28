import 'server-only';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * THE SCHEDULED JOBS, application side.
 *
 * `lib/ops/scheduler.ts` decides WHEN (in the Worker's `scheduled()`); this
 * module decides WHAT, inside the application, where the database clients,
 * the booking core and the Atelier live. Every job:
 *
 *   - is the EXISTING handler, called in-process with the secret its route
 *     already requires — `POST /api/booking/reconcile`, `/api/booking/holds/sweep`, `/api/booking/sync`,
 *     `/api/booking/reservations/sync`, `/api/atelier/cron/outbox|reminders`.
 *     The manual and pg_cron paths keep working exactly as before;
 *   - runs inside `beat()`, so its heartbeat says when it last succeeded;
 *   - answers `skipped` — and writes NO heartbeat — when what it needs is not
 *     configured. A skipped job never looks healthy.
 *
 * Nothing here moves money or inventory on its own authority: each handler
 * keeps its own guards (provider reads before writes, leases, idempotency).
 * ══════════════════════════════════════════════════════════════════════════
 */

import { NextRequest } from 'next/server';
import { supabaseAdmin, isSupabaseConfigured } from '@/lib/supabase/server';
import { inventorySyncSecret, stripeConfig } from '@/lib/booking/config';
import { coreEmailConfig } from '@/lib/email/config';
import { drainEnquiryDeliveries, enquirySenderState } from '@/lib/email/enquiry-sender';
import { drainGuestMail } from '@/lib/messaging/guest-sender';
import { createLogger } from '@/lib/booking/logger';
import { readStripePaymentFee } from '@/lib/payments/stripe/fees';
import { runFeePass } from '@/lib/reconciliation/fee-store';
import { SITE_URL } from '@/lib/content/brand';
import { atelierConfig } from '@/lib/atelier/config';
import { atelierDb } from '@/lib/atelier/db';
import { adminMode } from '@/lib/admin/config';
import { loadAlerts } from '@/lib/admin/queries';
import { beat, loadHeartbeats, type HeartbeatRow } from './heartbeat';
import { SCHEDULER_TRIGGER_ENABLED } from '@/lib/admin/automation-center';
import { atelierTarget, coreTarget, type OpsDb, type OpsTarget } from './db';
import { recordOpsEvent } from './events';
import { alertToCondition, heartbeatConditions, materialise } from './incidents';
import { JOBS, jobByKey, type JobKey, type JobSpec } from './scheduler';
import { errorCode, sanitiseError } from './sanitise';

import { POST as reconcileRoute } from '@/app/api/booking/reconcile/route';
import { POST as holdSweepRoute } from '@/app/api/booking/holds/sweep/route';
import { POST as inventorySyncRoute } from '@/app/api/booking/sync/route';
import { POST as reservationSyncRoute } from '@/app/api/booking/reservations/sync/route';
import { POST as atelierOutboxRoute } from '@/app/api/atelier/cron/outbox/route';
import { POST as atelierRemindersRoute } from '@/app/api/atelier/cron/reminders/route';

export type JobRunStatus = 'ok' | 'skipped' | 'failed';

export interface JobRunResult {
  job: JobKey;
  status: JobRunStatus;
  /** Sanitised, ≤ 200 chars. Counts or a reason. */
  detail: string;
}

class JobFailure extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = code;
  }
}

const ORIGIN = 'https://scheduler.internal';

/** Why a job cannot run here, or null when it can. Used by the health card to decide which heartbeats are expected. */
export function jobPrerequisite(key: JobKey): string | null {
  const core = isSupabaseConfigured();
  const atelier = atelierConfig();
  switch (key) {
    case 'booking.reconcile':
    case 'booking.holds':
    case 'beds24.inventory':
    case 'beds24.import':
      if (!core) return 'core database not configured';
      if (!inventorySyncSecret()) return 'BOOKING_SYNC_SECRET not set';
      return null;
    case 'ops.incidents':
      if (!core || adminMode() !== 'supabase') return 'core database not configured';
      return null;
    case 'atelier.cron':
    case 'atelier.reminders':
      if (!atelier.database.configured) return 'Atelier database not configured (awaiting infrastructure)';
      if (!atelier.cronSecret || atelier.cronSecret.length < 32) return 'ATELIER_CRON_SECRET not set';
      return null;
    case 'mail.outbox': {
      if (!core) return 'core database not configured';
      const sender = enquirySenderState(coreEmailConfig());
      return sender.state === 'ready' ? null : `core mail sender ${sender.state}: ${sender.reason}`.slice(0, 200);
    }
    case 'payments.fees': {
      if (!core) return 'core database not configured';
      // PayPal's fees need no credential here: they are read from the inbox.
      return null;
    }
    case 'recon.recent':
    case 'recon.daily':
      return 'provider reconciliation fetchers not configured (awaiting infrastructure)';
    case 'retention.daily':
      return 'no retention command implemented yet';
  }
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    return (await response.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Numbers only, so a summary can never carry a reference or a name. */
function counts(body: Record<string, unknown>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(body)) if (typeof v === 'number' && Number.isFinite(v) && /^[a-zA-Z_]{1,40}$/.test(k)) out[k] = v;
  return out;
}

async function callRoute(handler: (request: never) => Promise<Response>, path: string, auth: Record<string, string>): Promise<Record<string, number>> {
  const request = new NextRequest(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...auth },
    body: '{}',
  });
  const response = await handler(request as never);
  const body = await readJson(response);
  if (!response.ok) throw new JobFailure(`HTTP_${response.status}`, `${path} answered ${response.status}${typeof body.error === 'string' ? ` (${body.error})` : ''}`);
  return counts(body);
}

function syncAuth(): Record<string, string> {
  return { 'x-bolagio-signature': inventorySyncSecret() ?? '' };
}

function atelierAuth(): Record<string, string> {
  return { authorization: `Bearer ${atelierConfig().cronSecret ?? ''}` };
}

async function work(job: JobSpec, now: Date): Promise<Record<string, number>> {
  switch (job.key) {
    case 'booking.reconcile':
      return callRoute(reconcileRoute as never, '/api/booking/reconcile', syncAuth());
    case 'booking.holds':
      return callRoute(holdSweepRoute as never, '/api/booking/holds/sweep', syncAuth());
    case 'beds24.inventory':
      return callRoute(inventorySyncRoute as never, '/api/booking/sync', syncAuth());
    case 'beds24.import':
      return callRoute(reservationSyncRoute as never, '/api/booking/reservations/sync', syncAuth());
    case 'atelier.cron':
      return callRoute(atelierOutboxRoute as never, '/api/atelier/cron/outbox', atelierAuth());
    case 'atelier.reminders':
      return callRoute(atelierRemindersRoute as never, '/api/atelier/cron/reminders', atelierAuth());
    case 'ops.incidents': {
      const report = await loadAlerts(now);
      if (!report.ok) throw new JobFailure('ALERTS_UNAVAILABLE', 'the alert inputs could not be read');
      const target = coreTarget(supabaseAdmin() as unknown as OpsDb);
      // Stale scheduled jobs become incidents too — only while the trigger is enabled
      // (a job that is not meant to run is "not enabled", never "late").
      let heartbeats: Map<string, HeartbeatRow> | null = null;
      try {
        heartbeats = await loadHeartbeats(target);
      } catch {
        heartbeats = null;
      }
      const prerequisites: Record<string, string | null> = {};
      for (const j of JOBS) if (j.database === 'core') prerequisites[j.key] = jobPrerequisite(j.key);
      const stale = heartbeatConditions(JOBS.filter((j) => j.database === 'core'), heartbeats, now, { triggerEnabled: SCHEDULER_TRIGGER_ENABLED, prerequisites });
      const result = await materialise(target, [...report.data.alerts.map(alertToCondition), ...stale], now);
      return { ...result, staleJobs: stale.length };
    }
    case 'mail.outbox': {
      const db = supabaseAdmin();
      const email = coreEmailConfig();
      const ops = coreTarget(db as unknown as OpsDb);
      // Two queues, one transport. A queue that cannot be claimed fails the
      // job, but only after the other one had its turn.
      const [guest, enquiries] = [
        await settled(() => drainGuestMail({ email, ops, logger: createLogger() })),
        await settled(() => drainEnquiryDeliveries({ db, email, ops, siteUrl: SITE_URL })),
      ];
      if ('error' in guest) throw guest.error;
      if ('error' in enquiries) throw enquiries.error;
      const { state: _state, ...numbers } = enquiries.value;
      return { ...numbers, ...guest.value };
    }
    case 'payments.fees': {
      // PayPal reports its fee inside the capture webhook, already stored and
      // verified; Stripe has to be asked. Neither waits for the other.
      const { data, error } = await supabaseAdmin().rpc('bolagio_store_paypal_fees', { p_limit: 200 });
      if (error) throw new JobFailure('PAYPAL_FEES_FAILED', 'the PayPal fees could not be stored');
      const paypalFees = typeof data === 'number' ? data : 0;
      if (stripeConfig().problem) return { paypalFees };
      const result = await runFeePass({ db: supabaseAdmin(), read: readStripePaymentFee });
      return { paypalFees, ...result };
    }
    default:
      throw new JobFailure('NOT_IMPLEMENTED', `${job.key} has no implementation`);
  }
}

async function settled<T>(run: () => Promise<T>): Promise<{ value: T } | { error: unknown }> {
  try {
    return { value: await run() };
  } catch (error) {
    return { error };
  }
}

function targetFor(job: JobSpec): OpsTarget {
  return job.database === 'atelier' ? atelierTarget(atelierDb() as unknown as OpsDb) : coreTarget(supabaseAdmin() as unknown as OpsDb);
}

function summarise(value: Record<string, number>): string {
  const parts = Object.entries(value).slice(0, 12).map(([k, v]) => `${k}=${v}`);
  return parts.length ? parts.join(' ') : 'ok';
}

/**
 * Run one job now. Never throws: the answer is a status the scheduler logs
 * and the route returns.
 */
export async function runScheduledJob(key: string, now: Date = new Date()): Promise<JobRunResult> {
  const job = jobByKey(key);
  if (!job) return { job: key as JobKey, status: 'failed', detail: 'unknown job' };
  const missing = jobPrerequisite(job.key);
  if (missing) return { job: job.key, status: 'skipped', detail: missing };

  let target: OpsTarget;
  try {
    target = targetFor(job);
  } catch (cause) {
    return { job: job.key, status: 'skipped', detail: sanitiseError(cause, 200) };
  }

  try {
    const value = await beat(target, job.heartbeat, job.expectedEverySeconds, () => work(job, now), { summarise: (v) => ({ outcome: 'ok', ...(v as Record<string, number>) }) });
    return { job: job.key, status: 'ok', detail: summarise(value).slice(0, 200) };
  } catch (cause) {
    const detail = sanitiseError(cause, 200);
    // The heartbeat holds the latest state; the ops event keeps the history of failures.
    await recordOpsEvent(target, {
      eventType: 'cron.job.failed',
      division: job.database === 'atelier' ? 'atelier' : 'platform',
      subjectType: 'system',
      subjectRef: job.key,
      origin: 'cron',
      component: `cron.${job.key}`,
      status: 'failed',
      errorCode: errorCode(cause, 'JOB_FAILED'),
      error: cause,
    });
    return { job: job.key, status: 'failed', detail };
  }
}
