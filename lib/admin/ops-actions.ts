'use server';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * OPERATOR COMMANDS FOR ENQUIRIES AND INCIDENTS.
 *
 * Every command, in this order:
 *   1. `operatorFor(capability)` — a structured refusal, never a redirect;
 *      a preview-demo session is refused here (`previewAllows` holds only reads);
 *   2. demo data (fixture / preview) is read-only — "Preview — read-only",
 *      and nothing is written anywhere;
 *   3. input validation (pure functions in lib/admin/enquiries.ts);
 *   4. one conditional write (optimistic: the row must still be what the
 *      operator saw), then an audit entry and, best effort, an ops event.
 *
 * The operator's identity always comes from the session (`gate.operator`),
 * never from the form.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { revalidatePath } from 'next/cache';
import { audit, operatorFor, type Operator } from '@/lib/admin/auth';
import { supabaseAdmin } from '@/lib/supabase/server';
import { isMissingInfrastructure } from '@/lib/admin/load-state';
import { coreSource } from '@/lib/admin/ops-data';
import {
  berlinLocalToIso,
  isEnquiryReference,
  validateFollowUp,
  validateNote,
  validateOwner,
  validateStatusChange,
  type EnquiryDivision,
} from '@/lib/admin/enquiries';
import { acknowledgeIncident, resolveIncident } from '@/lib/ops/incidents';
import { coreTarget, type OpsDb } from '@/lib/ops/db';
import { recordOpsEvent } from '@/lib/ops/events';

export type OpsActionResult =
  | { ok: true; message: string }
  | { ok: false; reason: 'unauthenticated' | 'forbidden' | 'preview' | 'unconfigured' | 'invalid' | 'not_found' | 'conflict' | 'awaiting_infrastructure' | 'failed'; detail?: string };

const PREVIEW: OpsActionResult = { ok: false, reason: 'preview', detail: 'Preview — read-only. Nothing was changed.' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function text(fd: FormData, key: string): string {
  const v = fd.get(key);
  return typeof v === 'string' ? v : '';
}

/** Steps 1 and 2: the gate, then the demo refusal. */
async function gate(capability: 'enquiries.edit' | 'ops.resolve'): Promise<{ ok: true; operator: Operator } | { ok: false; refused: OpsActionResult }> {
  const g = await operatorFor(capability);
  if (!g.ok) return { ok: false, refused: g.reason === 'preview' ? PREVIEW : { ok: false, reason: g.reason } };
  const source = coreSource();
  if (source === 'demo') return { ok: false, refused: PREVIEW };
  if (source === 'unknown') return { ok: false, refused: { ok: false, reason: 'unconfigured', detail: 'The operations backend is not configured. Nothing was changed.' } };
  return { ok: true, operator: g.operator };
}

// `any`: the service client is untyped for these tables.
const db = (): any => supabaseAdmin();

interface Current {
  id: string;
  status: string;
  division: EnquiryDivision;
  owner_operator: string | null;
  follow_up_at: string | null;
  correlation_id: string;
}

async function current(reference: string): Promise<{ row: Current } | { refused: OpsActionResult }> {
  const { data, error } = await db().from('bolagio_enquiries').select('id, status, division, owner_operator, follow_up_at, correlation_id').eq('reference', reference).maybeSingle();
  if (error) return { refused: isMissingInfrastructure(error) ? { ok: false, reason: 'awaiting_infrastructure', detail: 'The enquiry ledger is not installed yet. Nothing was changed.' } : { ok: false, reason: 'failed' } };
  if (!data) return { refused: { ok: false, reason: 'not_found' } };
  return { row: data as Current };
}

function refresh(reference: string): void {
  revalidatePath('/admin');
  revalidatePath('/admin/enquiries');
  revalidatePath(`/admin/enquiries/${reference}`);
}

async function event(row: Current, reference: string, eventType: string, actor: string): Promise<void> {
  await recordOpsEvent(coreTarget(db() as OpsDb), {
    eventType,
    division: row.division,
    correlationId: row.correlation_id,
    subjectType: 'enquiry',
    subjectRef: reference,
    origin: 'operator',
    component: 'control.enquiries',
    status: 'ok',
    actor,
  });
}

/* ── Enquiries ────────────────────────────────────────────────────────── */

export async function setEnquiryStatusAction(reference: string, fd: FormData): Promise<OpsActionResult> {
  const g = await gate('enquiries.edit');
  if (!g.ok) return g.refused;
  if (!isEnquiryReference(reference)) return { ok: false, reason: 'invalid', detail: 'Unknown reference.' };
  const c = await current(reference);
  if ('refused' in c) return c.refused;
  const v = validateStatusChange({ status: text(fd, 'status'), lostReason: text(fd, 'lost_reason'), outcomeRef: text(fd, 'outcome_ref'), current: c.row.status });
  if (!v.ok) return { ok: false, reason: 'invalid', detail: v.detail };
  const { data, error } = await db()
    .from('bolagio_enquiries')
    .update({ status: v.value.status, lost_reason: v.value.lostReason, ...(v.value.status === 'won' ? { outcome_ref: v.value.outcomeRef } : {}) })
    .eq('reference', reference)
    .eq('status', c.row.status)
    .select('id');
  if (error || !Array.isArray(data)) {
    await audit({ operator: g.operator, action: 'enquiry.status', targetType: 'enquiry', targetRef: reference, outcome: 'error', detail: { from: c.row.status, to: v.value.status } });
    return { ok: false, reason: 'failed' };
  }
  if (data.length === 0) return { ok: false, reason: 'conflict', detail: 'Someone else changed this enquiry. Reload and try again.' };
  await audit({ operator: g.operator, action: 'enquiry.status', targetType: 'enquiry', targetRef: reference, outcome: 'ok', detail: { from: c.row.status, to: v.value.status, lost_reason: v.value.lostReason, outcome_ref: v.value.outcomeRef } });
  await event(c.row, reference, `enquiry.status.${v.value.status}`, g.operator.id);
  refresh(reference);
  return { ok: true, message: 'Status saved.' };
}

export async function assignEnquiryAction(reference: string, fd: FormData): Promise<OpsActionResult> {
  const g = await gate('enquiries.edit');
  if (!g.ok) return g.refused;
  if (!isEnquiryReference(reference)) return { ok: false, reason: 'invalid', detail: 'Unknown reference.' };
  const c = await current(reference);
  if ('refused' in c) return c.refused;
  const raw = text(fd, 'owner');
  const v = validateOwner(raw === 'me' ? g.operator.email : raw);
  if (!v.ok) return { ok: false, reason: 'invalid', detail: v.detail };
  if ((v.value ?? null) === (c.row.owner_operator ?? null)) return { ok: false, reason: 'invalid', detail: 'The enquiry already has this owner.' };
  let q = db().from('bolagio_enquiries').update({ owner_operator: v.value }).eq('reference', reference);
  q = c.row.owner_operator === null ? q.is('owner_operator', null) : q.eq('owner_operator', c.row.owner_operator);
  const { data, error } = await q.select('id');
  if (error || !Array.isArray(data)) return { ok: false, reason: 'failed' };
  if (data.length === 0) return { ok: false, reason: 'conflict', detail: 'Someone else changed the owner. Reload and try again.' };
  await audit({ operator: g.operator, action: 'enquiry.assign', targetType: 'enquiry', targetRef: reference, outcome: 'ok', detail: { from: c.row.owner_operator, to: v.value } });
  await event(c.row, reference, 'enquiry.assigned', g.operator.id);
  refresh(reference);
  return { ok: true, message: v.value ? `Assigned to ${v.value}.` : 'Owner removed.' };
}

export async function setEnquiryFollowUpAction(reference: string, fd: FormData): Promise<OpsActionResult> {
  const g = await gate('enquiries.edit');
  if (!g.ok) return g.refused;
  if (!isEnquiryReference(reference)) return { ok: false, reason: 'invalid', detail: 'Unknown reference.' };
  const c = await current(reference);
  if ('refused' in c) return c.refused;
  const v = validateFollowUp(text(fd, 'follow_up_at'), berlinLocalToIso);
  if (!v.ok) return { ok: false, reason: 'invalid', detail: v.detail };
  const { error } = await db().from('bolagio_enquiries').update({ follow_up_at: v.value }).eq('reference', reference);
  if (error) return { ok: false, reason: 'failed' };
  await audit({ operator: g.operator, action: 'enquiry.follow_up', targetType: 'enquiry', targetRef: reference, outcome: 'ok', detail: { from: c.row.follow_up_at, to: v.value } });
  await event(c.row, reference, 'enquiry.follow_up_set', g.operator.id);
  refresh(reference);
  return { ok: true, message: v.value ? 'Follow-up date saved.' : 'Follow-up date cleared.' };
}

export async function addEnquiryNoteAction(reference: string, fd: FormData): Promise<OpsActionResult> {
  const g = await gate('enquiries.edit');
  if (!g.ok) return g.refused;
  if (!isEnquiryReference(reference)) return { ok: false, reason: 'invalid', detail: 'Unknown reference.' };
  const c = await current(reference);
  if ('refused' in c) return c.refused;
  const v = validateNote(text(fd, 'body'));
  if (!v.ok) return { ok: false, reason: 'invalid', detail: v.detail };
  const { error } = await db().from('bolagio_enquiry_notes').insert({ enquiry_id: c.row.id, author: g.operator.email.slice(0, 200), body: v.value });
  if (error) {
    if (isMissingInfrastructure(error)) return { ok: false, reason: 'awaiting_infrastructure', detail: 'Enquiry notes are not installed yet. Nothing was saved.' };
    return { ok: false, reason: 'failed' };
  }
  // The note text is not repeated into the audit log: it is in the append-only notes table.
  await audit({ operator: g.operator, action: 'enquiry.note', targetType: 'enquiry', targetRef: reference, outcome: 'ok', detail: { length: v.value.length } });
  refresh(reference);
  return { ok: true, message: 'Note added.' };
}

/* ── Incidents ────────────────────────────────────────────────────────── */

const INCIDENT_REASON: Record<string, string> = {
  note_required: 'Write a short note (at least 3 characters).',
  verification_required: 'A money incident needs the verification you made (for example the provider dashboard reference).',
  not_found: 'The incident no longer exists.',
  already_resolved: 'The incident is already resolved.',
  operator_required: 'No operator.',
};

async function incidentCommand(kind: 'acknowledge' | 'resolve', fd: FormData): Promise<OpsActionResult> {
  const g = await gate('ops.resolve');
  if (!g.ok) return g.refused;
  const incidentId = text(fd, 'incident_id');
  if (!UUID.test(incidentId)) return { ok: false, reason: 'invalid', detail: 'Unknown incident.' };
  const target = coreTarget(db() as OpsDb);
  const command = { incidentId, operatorId: g.operator.id, note: text(fd, 'note'), verification: text(fd, 'verification') };
  const result = kind === 'acknowledge' ? await acknowledgeIncident(target, command) : await resolveIncident(target, command);
  await audit({ operator: g.operator, action: `incident.${kind}`, targetType: 'incident', targetRef: incidentId, outcome: result.ok ? 'ok' : result.reason });
  if (!result.ok) {
    if (result.reason === 'failed') return { ok: false, reason: 'failed' };
    return { ok: false, reason: result.reason === 'not_found' ? 'not_found' : result.reason === 'already_resolved' ? 'conflict' : 'invalid', detail: INCIDENT_REASON[result.reason] };
  }
  revalidatePath('/admin');
  revalidatePath('/admin/system/incidents');
  return { ok: true, message: kind === 'acknowledge' ? 'Acknowledged.' : 'Resolved.' };
}

export async function acknowledgeIncidentAction(fd: FormData): Promise<OpsActionResult> {
  return incidentCommand('acknowledge', fd);
}

export async function resolveIncidentAction(fd: FormData): Promise<OpsActionResult> {
  return incidentCommand('resolve', fd);
}
