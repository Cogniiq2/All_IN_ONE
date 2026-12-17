/**
 * ══════════════════════════════════════════════════════════════════════════
 * INCIDENTS — the only "resolution" state in the operations layer
 * (docs/platform-audit/04-target-architecture.md §4.3.3, §4.9).
 *
 * The derived alerts in `lib/ops/alerts.ts` keep their logic. What this
 * module adds is memory: a scheduled pass MATERIALISES the current alerts
 * (and reconciliation findings) into `bolagio_incidents`:
 *
 *   condition present, no open incident   → open one
 *   condition present, open incident      → bump occurrences + last_seen_at
 *   condition absent,  open incident      → auto-resolve ONLY if the
 *                                            condition is re-checkable
 *
 * Money incidents (a payment, a refund, a reconciliation mismatch) are NEVER
 * auto-resolved: the absence of today's alert does not prove the money is
 * right. They need an operator, a note and a verification reference.
 *
 * Acknowledge and resolve are commands that require an operator and a note.
 * There is no unauthenticated path to either — acknowledgement happens in
 * Control, never by clicking a link in an email.
 *
 * The planning functions are pure (and tested); `materialise` applies a plan
 * to the core database through the narrow `OpsDb` surface.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { TABLES, type OpsTarget } from './db';
import type { Alert, AlertLevel } from './alerts';
import { recordOpsEvent } from './events';
import { judgeHeartbeat, type HeartbeatRow } from './heartbeat';
import type { Division } from './events';
import { sanitiseError } from './sanitise';

export const PRIORITIES = ['P0', 'P1', 'P2', 'P3'] as const;
export type Priority = (typeof PRIORITIES)[number];

export interface IncidentRow {
  id: string;
  dedupe_key: string;
  priority: Priority;
  title: string;
  division: Division;
  subject_ref: string | null;
  opened_at: string;
  last_seen_at: string;
  occurrences: number;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  resolution_note: string | null;
  verification: string | null;
}

export type IncidentStatus = 'open' | 'acknowledged' | 'resolved';

export function incidentStatus(row: Pick<IncidentRow, 'acknowledged_at' | 'resolved_at'>): IncidentStatus {
  if (row.resolved_at) return 'resolved';
  if (row.acknowledged_at) return 'acknowledged';
  return 'open';
}

/** A condition the system currently observes. One per dedupe key. */
export interface Condition {
  /** `alert:<CODE>` for a derived alert, `recon:<check>:<ref>` for a reconciliation finding. */
  dedupeKey: string;
  priority: Priority;
  title: string;
  division: Division;
  subjectRef?: string | null;
}

/* ── Classification ───────────────────────────────────────────────────── */

/**
 * Alert codes whose subject is money. Their incidents are never auto-resolved,
 * and resolving one needs a verification reference (a provider id, a
 * reconciliation run, a ledger correction).
 */
export const MONEY_ALERT_CODES: ReadonlySet<string> = new Set([
  'PAID_UNFINALIZED',
  'EXTERNAL_OUTCOME_UNKNOWN',
  'PAYMENT_EVENT_UNPROCESSABLE',
  'REFUND_ATTENTION',
  'REFUND_DECIDED_NOT_EXECUTED',
  'FINANCE_PAYMENT_MISMATCH',
  'FINANCE_REFUND_UNRECONCILED',
]);

export function isMoneyIncident(dedupeKey: string): boolean {
  if (dedupeKey.startsWith('recon:')) return true;
  // A stale scheduled job is re-checkable: its next successful run clears it.
  if (dedupeKey.startsWith('heartbeat:')) return false;
  if (dedupeKey.startsWith('alert:')) return MONEY_ALERT_CODES.has(dedupeKey.slice('alert:'.length));
  // Unknown families are treated as money: the safe side is "needs a person".
  return true;
}

/**
 * Derived alert → incident priority (04 §4.9). Level decides by default;
 * the exceptions are explicit so the mapping can be read in one place.
 */
const PRIORITY_BY_CODE: Readonly<Record<string, Priority>> = {
  // P0: production unavailable, money moved without the system knowing what happened.
  DATABASE_UNAVAILABLE: 'P0',
  PAID_UNFINALIZED: 'P0',
  EXTERNAL_OUTCOME_UNKNOWN: 'P0',
  // CRITICAL in the alert list, P1 here: a person must act today, but nothing is moving unseen.
  MANUAL_REVIEW: 'P1',
  RELEASE_FAILED_PERSISTENT: 'P1',
  PAYMENT_EVENT_UNPROCESSABLE: 'P1',
  REFUND_ATTENTION: 'P1',
  FINANCE_PAYMENT_MISMATCH: 'P1',
  TAX_DEADLINE_OVERDUE: 'P1',
};

const PRIORITY_BY_LEVEL: Readonly<Record<AlertLevel, Priority>> = { CRITICAL: 'P0', HIGH: 'P1', MEDIUM: 'P2' };

const DIVISION_BY_PREFIX: ReadonlyArray<readonly [RegExp, Division]> = [
  [/^(FINANCE_|TAX_)/, 'platform'],
  [/^(DATABASE_|CONFIGURATION_|SCHEDULER_|N8N_|AUTOMATION_)/, 'platform'],
];

export function alertToCondition(alert: Alert): Condition {
  const priority = PRIORITY_BY_CODE[alert.code] ?? PRIORITY_BY_LEVEL[alert.level];
  const division = DIVISION_BY_PREFIX.find(([re]) => re.test(alert.code))?.[1] ?? 'residences';
  return {
    dedupeKey: `alert:${alert.code}`,
    priority,
    title: alert.title.slice(0, 200),
    division,
    subjectRef: alert.references && alert.references.length === 1 ? alert.references[0] : null,
  };
}

/* ── Stale scheduled jobs (pure) ──────────────────────────────────────── */

export interface ScheduledJobLike {
  key: string;
  heartbeat: string;
  database: 'core' | 'atelier';
  expectedEverySeconds: number;
}

/**
 * Scheduled jobs whose heartbeat says they stopped → `heartbeat:<job>`
 * conditions (P1 unavailable, P2 degraded). Only when the scheduler trigger
 * is enabled and the job's prerequisites are met: a job that is not meant to
 * run is "not enabled", never "late". A job never observed is unknown and
 * raises nothing (the health card shows it as unknown, not green).
 */
export function heartbeatConditions(
  jobs: readonly ScheduledJobLike[],
  heartbeats: ReadonlyMap<string, HeartbeatRow> | null,
  now: Date,
  options: { triggerEnabled: boolean; prerequisites: Readonly<Record<string, string | null>> },
): Condition[] {
  if (!options.triggerEnabled || !heartbeats) return [];
  const out: Condition[] = [];
  for (const job of jobs) {
    if (options.prerequisites[job.key]) continue;
    const verdict = judgeHeartbeat(heartbeats.get(job.heartbeat), job.heartbeat, job.expectedEverySeconds, now);
    if (verdict.state !== 'unavailable' && verdict.state !== 'degraded') continue;
    out.push({
      dedupeKey: `heartbeat:${job.key}`,
      priority: verdict.state === 'unavailable' ? 'P1' : 'P2',
      title: `Scheduled job ${job.key}: ${verdict.reason}`.slice(0, 200),
      division: job.database === 'atelier' ? 'atelier' : 'platform',
      subjectRef: job.key,
    });
  }
  return out;
}

/* ── Planning (pure) ──────────────────────────────────────────────────── */

export interface MaterialisationPlan {
  open: Condition[];
  bump: Array<{ id: string; occurrences: number; lastSeenAt: string; priority: Priority }>;
  autoResolve: Array<{ id: string; verification: string }>;
  /** Open incidents whose condition is gone but which need a person (money). Left open, counted. */
  heldForOperator: string[];
}

/** Escalation by age (04 §4.9): an unresolved P2 becomes P1 after 48 h. */
export const P2_ESCALATION_MS = 48 * 60 * 60_000;

function higher(a: Priority, b: Priority): Priority {
  return PRIORITIES.indexOf(a) <= PRIORITIES.indexOf(b) ? a : b;
}

export function planMaterialisation(openIncidents: IncidentRow[], conditions: Condition[], now: Date): MaterialisationPlan {
  const byKey = new Map<string, IncidentRow>();
  for (const row of openIncidents) if (!row.resolved_at) byKey.set(row.dedupe_key, row);
  const seen = new Set<string>();
  const plan: MaterialisationPlan = { open: [], bump: [], autoResolve: [], heldForOperator: [] };
  const stamp = now.toISOString();

  for (const condition of conditions) {
    if (seen.has(condition.dedupeKey)) continue;
    seen.add(condition.dedupeKey);
    const existing = byKey.get(condition.dedupeKey);
    if (!existing) {
      plan.open.push(condition);
      continue;
    }
    let priority = higher(existing.priority, condition.priority);
    if (priority === 'P2' && now.getTime() - Date.parse(existing.opened_at) > P2_ESCALATION_MS) priority = 'P1';
    plan.bump.push({ id: existing.id, occurrences: existing.occurrences + 1, lastSeenAt: stamp, priority });
  }

  for (const [key, row] of Array.from(byKey.entries())) {
    if (seen.has(key)) continue;
    if (isMoneyIncident(key)) plan.heldForOperator.push(row.id);
    else plan.autoResolve.push({ id: row.id, verification: `auto: condition clear at ${stamp}` });
  }
  return plan;
}

/* ── Notification policy (pure) ───────────────────────────────────────── */

export const P0_REPEAT_MS = 15 * 60_000;
export const P1_REPEAT_AFTER_MS = 4 * 60 * 60_000;

export interface NotificationDue {
  kind: 'incident.opened' | 'incident.repeat';
  /** The 15-minute slot since opening; W3 de-duplicates on (incident id, slot). */
  slot: number;
}

/**
 * Whether the run at `now` should page about this incident. Stateless: the
 * scheduler runs every `intervalMs`, so exactly one run falls into each
 * 15-minute slot after opening. P2 and P3 never page — they are digest-only.
 */
export function notificationDue(row: IncidentRow, now: Date, intervalMs = 5 * 60_000): NotificationDue | null {
  if (row.resolved_at || row.acknowledged_at) return null;
  if (row.priority !== 'P0' && row.priority !== 'P1') return null;
  const age = now.getTime() - Date.parse(row.opened_at);
  if (age < 0) return null;
  if (age < intervalMs) return { kind: 'incident.opened', slot: 0 };
  const repeating = row.priority === 'P0' || age >= P1_REPEAT_AFTER_MS;
  if (!repeating) return null;
  const slot = Math.floor(age / P0_REPEAT_MS);
  return age - slot * P0_REPEAT_MS < intervalMs && slot > 0 ? { kind: 'incident.repeat', slot } : null;
}

/** What W3 receives. A reference, a priority and a deep link into Control — nothing else. */
export function notificationPayload(row: IncidentRow, due: NotificationDue): Record<string, unknown> {
  return {
    incidentId: row.id,
    priority: row.priority,
    title: row.title,
    code: row.dedupe_key.startsWith('alert:') ? row.dedupe_key.slice(6) : row.dedupe_key.split(':')[0],
    reference: row.subject_ref,
    division: row.division,
    occurrences: row.occurrences,
    slot: due.slot,
    controlPath: `/admin/system?tab=incidents&incident=${row.id}`,
  };
}

/* ── Applying (core database) ─────────────────────────────────────────── */

export interface MaterialiseResult {
  opened: number;
  bumped: number;
  autoResolved: number;
  heldForOperator: number;
  notified: number;
  errors: number;
}

const INCIDENT_COLUMNS =
  'id, dedupe_key, priority, title, division, subject_ref, opened_at, last_seen_at, occurrences, acknowledged_by, acknowledged_at, resolved_by, resolved_at, resolution_note, verification';

export async function loadOpenIncidents(target: OpsTarget): Promise<IncidentRow[]> {
  const table = TABLES[target.database].incidents;
  if (!table) throw new Error('incidents live in the core database only');
  const { data, error } = await target.db.from(table).select(INCIDENT_COLUMNS).is('resolved_at', null).order('opened_at', { ascending: true }).limit(500);
  if (error) throw Object.assign(new Error('incidents read failed'), { code: error.code });
  return (data ?? []) as IncidentRow[];
}

/**
 * Materialise `conditions` into the incidents table and enqueue the pages
 * that are due. Each write is independent: one failure is counted and the
 * rest still apply. Read failures throw (the scheduler's heartbeat records
 * them) — planning against an unknown table state would re-open everything.
 */
export async function materialise(target: OpsTarget, conditions: Condition[], now: Date, options: { newId?: () => string; intervalMs?: number } = {}): Promise<MaterialiseResult> {
  if (target.database !== 'core') throw new Error('incidents live in the core database only');
  const table = TABLES.core.incidents;
  const newId = options.newId ?? (() => crypto.randomUUID());
  const open = await loadOpenIncidents(target);
  const plan = planMaterialisation(open, conditions, now);
  const result: MaterialiseResult = { opened: 0, bumped: 0, autoResolved: 0, heldForOperator: plan.heldForOperator.length, notified: 0, errors: 0 };
  const stamp = now.toISOString();
  const opened: IncidentRow[] = [];

  for (const c of plan.open) {
    const row: IncidentRow = {
      id: newId(),
      dedupe_key: c.dedupeKey,
      priority: c.priority,
      title: c.title,
      division: c.division,
      subject_ref: c.subjectRef ?? null,
      opened_at: stamp,
      last_seen_at: stamp,
      occurrences: 1,
      acknowledged_by: null,
      acknowledged_at: null,
      resolved_by: null,
      resolved_at: null,
      resolution_note: null,
      verification: null,
    };
    const { error } = await target.db.from(table).insert(row);
    if (error) result.errors += 1;
    else {
      result.opened += 1;
      opened.push(row);
    }
  }
  for (const b of plan.bump) {
    const { error } = await target.db.from(table).update({ occurrences: b.occurrences, last_seen_at: b.lastSeenAt, priority: b.priority }).eq('id', b.id).is('resolved_at', null);
    if (error) result.errors += 1;
    else result.bumped += 1;
  }
  for (const r of plan.autoResolve) {
    const { error } = await target.db.from(table).update({ resolved_at: stamp, resolved_by: 'system', resolution_note: 'Condition no longer observed.', verification: r.verification }).eq('id', r.id).is('resolved_at', null);
    if (error) result.errors += 1;
    else result.autoResolved += 1;
  }

  // Pages: newly opened plus every still-open incident whose repeat slot is due.
  const stillOpen = open.filter((row) => !plan.autoResolve.some((r) => r.id === row.id));
  const bumpedPriority = new Map(plan.bump.map((b) => [b.id, b.priority]));
  for (const row of [...opened, ...stillOpen.map((r) => ({ ...r, priority: bumpedPriority.get(r.id) ?? r.priority }))]) {
    const due = notificationDue(row, now, options.intervalMs);
    if (!due) continue;
    const { error } = await target.db.from('bolagio_outbox_events').insert({
      event_type: due.kind,
      aggregate_type: 'incident',
      aggregate_id: row.id,
      reference: row.subject_ref,
      payload: notificationPayload(row, due),
    });
    if (error) result.errors += 1;
    else result.notified += 1;
  }
  return result;
}

/* ── Operator commands ────────────────────────────────────────────────── */

export type CommandResult = { ok: true } | { ok: false; reason: 'operator_required' | 'note_required' | 'verification_required' | 'not_found' | 'already_resolved' | 'failed' };

export interface OperatorCommand {
  incidentId: string;
  /** The operator id from `requireOperator` — never a value from the request body. */
  operatorId: string;
  note: string;
}

const NOTE_MIN = 3;

function cleanNote(note: string): string {
  return sanitiseError(note, 1000);
}

export async function acknowledgeIncident(target: OpsTarget, command: OperatorCommand, now: Date = new Date()): Promise<CommandResult> {
  if (!command.operatorId) return { ok: false, reason: 'operator_required' };
  const note = cleanNote(command.note ?? '');
  if (note.length < NOTE_MIN) return { ok: false, reason: 'note_required' };
  const table = TABLES.core.incidents;
  const { data, error } = await target.db.from(table).select('id, resolved_at, acknowledged_at').eq('id', command.incidentId).maybeSingle();
  if (error) return { ok: false, reason: 'failed' };
  if (!data) return { ok: false, reason: 'not_found' };
  if ((data as IncidentRow).resolved_at) return { ok: false, reason: 'already_resolved' };
  const update = await target.db
    .from(table)
    .update({ acknowledged_by: command.operatorId, acknowledged_at: now.toISOString(), resolution_note: `ack: ${note}` })
    .eq('id', command.incidentId)
    .is('resolved_at', null);
  return update.error ? { ok: false, reason: 'failed' } : { ok: true };
}

export async function resolveIncident(
  target: OpsTarget,
  command: OperatorCommand & { verification?: string },
  now: Date = new Date()
): Promise<CommandResult> {
  if (!command.operatorId) return { ok: false, reason: 'operator_required' };
  const note = cleanNote(command.note ?? '');
  if (note.length < NOTE_MIN) return { ok: false, reason: 'note_required' };
  const table = TABLES.core.incidents;
  const { data, error } = await target.db.from(table).select('id, dedupe_key, resolved_at, resolution_note').eq('id', command.incidentId).maybeSingle();
  if (error) return { ok: false, reason: 'failed' };
  if (!data) return { ok: false, reason: 'not_found' };
  const row = data as Pick<IncidentRow, 'id' | 'dedupe_key' | 'resolved_at' | 'resolution_note'>;
  if (row.resolved_at) return { ok: false, reason: 'already_resolved' };
  const verification = (command.verification ?? '').trim();
  if (isMoneyIncident(row.dedupe_key) && verification.length < NOTE_MIN) return { ok: false, reason: 'verification_required' };
  const update = await target.db
    .from(table)
    .update({ resolved_by: command.operatorId, resolved_at: now.toISOString(), resolution_note: row.resolution_note?.startsWith('ack: ') ? `${row.resolution_note}\n${note}` : note, verification: verification ? sanitiseError(verification, 300) : `operator: ${command.operatorId}` })
    .eq('id', command.incidentId)
    .is('resolved_at', null);
  return update.error ? { ok: false, reason: 'failed' } : { ok: true };
}

/* ── Page delivery (n8n W3 → POST /api/internal/ops/ack) ──────────────── */

export interface PageDelivery {
  incidentId: string;
  /** The 15-minute slot the page was for (notificationPayload). */
  slot: number;
  outcome: 'delivered' | 'failed';
  /** `email`, `telegram`, … — a short token, never an address. */
  channel: string;
  /** The n8n execution id, when given. */
  workflowRef?: string | null;
}

export type PageDeliveryResult = { ok: true; recorded: boolean; incident: 'open' | 'acknowledged' | 'resolved' } | { ok: false; reason: 'not_found' | 'failed' };

/**
 * Record that a page reached (or failed to reach) its channel. Moves ONLY
 * `last_paged_at` / `pages_delivered` of an incident that is not resolved,
 * plus one ops event. Never acknowledges or resolves: those stay signed-in
 * Control commands. n8n is a messenger here, not an authority.
 */
export async function recordPageDelivery(target: OpsTarget, page: PageDelivery, now: Date = new Date()): Promise<PageDeliveryResult> {
  if (target.database !== 'core') return { ok: false, reason: 'failed' };
  const table = TABLES.core.incidents;
  const { data, error } = await target.db.from(table).select('id, division, resolved_at, acknowledged_at, pages_delivered').eq('id', page.incidentId).maybeSingle();
  if (error) return { ok: false, reason: 'failed' };
  if (!data) return { ok: false, reason: 'not_found' };
  const row = data as Pick<IncidentRow, 'id' | 'division' | 'resolved_at' | 'acknowledged_at'> & { pages_delivered?: number | null };
  const state = incidentStatus(row);
  let recorded = false;
  if (page.outcome === 'delivered' && state !== 'resolved') {
    const update = await target.db
      .from(table)
      .update({ last_paged_at: now.toISOString(), pages_delivered: Math.max(0, row.pages_delivered ?? 0) + 1 })
      .eq('id', page.incidentId)
      .is('resolved_at', null);
    if (update.error) return { ok: false, reason: 'failed' };
    recorded = true;
  }
  await recordOpsEvent(target, {
    eventType: page.outcome === 'delivered' ? 'incident.page.delivered' : 'incident.page.failed',
    division: row.division,
    subjectType: 'system',
    subjectRef: `page-${page.channel}-${page.slot}`,
    origin: 'n8n',
    component: 'n8n.w3',
    status: page.outcome === 'delivered' ? 'ok' : 'failed',
    attempt: page.slot,
    incidentId: page.incidentId,
    workflowRef: page.workflowRef ?? null,
    ...(page.outcome === 'failed' ? { errorCode: 'PAGE_NOT_DELIVERED' } : {}),
  }, { now });
  return { ok: true, recorded, incident: state };
}
