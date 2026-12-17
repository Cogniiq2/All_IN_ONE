'use server';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * AUTOMATION CENTER COMMANDS — run a safe job now; requeue dead enquiry mail.
 *
 *   runJobNowAction(job)              lib/admin/run-now.ts: capability
 *                                     `automation.run` (+ run_reconciliation_pass
 *                                     for booking.reconcile), refused in the
 *                                     preview and on demonstration data, once a
 *                                     minute per job, audited, ops event.
 *   requeueDeadDeliveriesAction(kind) every dead enquiry delivery of one kind
 *                                     (at most 50 per click) back to `queued`
 *                                     through the same database function as
 *                                     the single requeue; ONE audit entry with
 *                                     the count. Enquiry kinds only — guest
 *                                     booking messages are requeued one by one.
 *
 * The operator's identity comes from the session, never from the form.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { revalidatePath } from 'next/cache';
import { audit, operatorFor, type Operator } from '@/lib/admin/auth';
import { coreSource } from '@/lib/admin/ops-data';
import { supabaseAdmin } from '@/lib/supabase/server';
import { requeueMessageDelivery } from '@/lib/booking/commands';
import { jobByKey } from '@/lib/ops/scheduler';
import { runScheduledJob } from '@/lib/ops/jobs';
import { coreTarget, type OpsDb } from '@/lib/ops/db';
import { recordOpsEvent } from '@/lib/ops/events';
import { extraCapability, isRunNowJob, runNowWaitSeconds } from '@/lib/admin/run-now';
import { ENQUIRY_DELIVERY_KINDS } from '@/lib/email/enquiry-sender';

export type AutomationActionResult =
  | { ok: true; message: string }
  | { ok: false; reason: 'unauthenticated' | 'forbidden' | 'preview' | 'unconfigured' | 'invalid' | 'rate_limited' | 'failed'; detail?: string };

const PREVIEW: AutomationActionResult = { ok: false, reason: 'preview', detail: 'Preview — read-only. Nothing was changed.' };

/** Per-isolate memory of the last start per job; the heartbeat covers other isolates. */
const lastStart = new Map<string, number>();

// `any`: the service client is untyped for these tables.
const db = (): any => supabaseAdmin();

async function gate(capabilities: Array<'automation.run' | 'run_reconciliation_pass' | 'requeue_automation'>): Promise<{ ok: true; operator: Operator } | { ok: false; refused: AutomationActionResult }> {
  let operator: Operator | null = null;
  for (const capability of capabilities) {
    const g = await operatorFor(capability);
    if (!g.ok) return { ok: false, refused: g.reason === 'preview' ? PREVIEW : { ok: false, reason: g.reason } };
    operator = g.operator;
  }
  const source = coreSource();
  if (source === 'demo') return { ok: false, refused: PREVIEW };
  if (source === 'unknown' || !operator) return { ok: false, refused: { ok: false, reason: 'unconfigured', detail: 'The operations backend is not configured. Nothing was run.' } };
  return { ok: true, operator };
}

export async function runJobNowAction(job: string): Promise<AutomationActionResult> {
  if (!isRunNowJob(job)) return { ok: false, reason: 'invalid', detail: 'This job cannot be started from here.' };
  const extra = extraCapability(job);
  const g = await gate(extra ? ['automation.run', extra] : ['automation.run']);
  if (!g.ok) return g.refused;
  const spec = jobByKey(job);
  if (!spec) return { ok: false, reason: 'invalid' };

  const now = new Date();
  let heartbeatStart: string | null = null;
  try {
    const { data } = await db().from('bolagio_heartbeats').select('last_started_at').eq('key', spec.heartbeat).maybeSingle();
    heartbeatStart = (data as { last_started_at?: string | null } | null)?.last_started_at ?? null;
  } catch {
    heartbeatStart = null;
  }
  const wait = Math.max(runNowWaitSeconds(lastStart.get(job) ?? null, now), runNowWaitSeconds(heartbeatStart, now));
  if (wait > 0) return { ok: false, reason: 'rate_limited', detail: `Ran less than a minute ago. Try again in ${wait} s.` };
  lastStart.set(job, now.getTime());

  const result = await runScheduledJob(job, now);
  await audit({ operator: g.operator, action: 'automation.run_now', targetType: 'scheduled_job', targetRef: job, outcome: result.status, detail: { job, status: result.status, detail: result.detail.slice(0, 200) } });
  await recordOpsEvent(coreTarget(db() as OpsDb), {
    eventType: 'cron.job.run_now',
    division: spec.database === 'atelier' ? 'atelier' : 'platform',
    subjectType: 'system',
    subjectRef: job,
    origin: 'operator',
    component: 'control.automations',
    status: result.status === 'ok' ? 'ok' : result.status === 'skipped' ? 'skipped' : 'failed',
    actor: g.operator.id,
    ...(result.status === 'failed' ? { errorCode: 'JOB_FAILED' } : {}),
  });
  revalidatePath('/admin/automations');
  revalidatePath('/admin/system');
  if (result.status === 'ok') return { ok: true, message: `${job} ran: ${result.detail}` };
  if (result.status === 'skipped') return { ok: false, reason: 'unconfigured', detail: `${job} did not run: ${result.detail}` };
  return { ok: false, reason: 'failed', detail: `${job} failed: ${result.detail}` };
}

const BULK_LIMIT = 50;

export async function requeueDeadDeliveriesAction(kind: string): Promise<AutomationActionResult> {
  if (!(ENQUIRY_DELIVERY_KINDS as readonly string[]).includes(kind)) return { ok: false, reason: 'invalid', detail: 'Only enquiry mail can be requeued in bulk.' };
  const g = await gate(['requeue_automation']);
  if (!g.ok) return g.refused;
  const { data, error } = await db()
    .from('bolagio_message_deliveries')
    .select('id')
    .eq('kind', kind)
    .eq('status', 'failed')
    .eq('retryable', false)
    .order('created_at', { ascending: true })
    .limit(BULK_LIMIT);
  if (error || !Array.isArray(data)) return { ok: false, reason: 'failed' };
  let requeued = 0;
  let refused = 0;
  for (const row of data as Array<{ id: string }>) {
    try {
      if (await requeueMessageDelivery(row.id, g.operator.email)) requeued++;
      else refused++;
    } catch {
      refused++;
    }
  }
  await audit({ operator: g.operator, action: 'delivery.requeue_bulk', targetType: 'message_delivery', targetRef: kind, outcome: refused ? 'partial' : 'ok', detail: { kind, requeued, refused, limit: BULK_LIMIT } });
  revalidatePath('/admin/automations');
  return { ok: true, message: requeued || refused ? `${requeued} requeued${refused ? `, ${refused} not requeueable` : ''}.` : 'Nothing to requeue.' };
}
