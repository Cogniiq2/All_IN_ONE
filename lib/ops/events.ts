/**
 * ══════════════════════════════════════════════════════════════════════════
 * OPERATIONAL EVENTS — the thin, append-only history behind the Control
 * timeline (docs/platform-audit/04-target-architecture.md §4.3).
 *
 * One envelope, one table per database: `bolagio_ops_events` in the core
 * project, `atelier.ops_events` in the Atelier's. An event REFERENCES a
 * ledger row (a booking reference, an order number, a provider id); it never
 * carries an amount, a name, an address or a raw provider body.
 *
 * ── Never in the critical path ───────────────────────────────────────────
 * `recordOpsEvent` never throws and never blocks the caller on a retry. An
 * observability write that fails must not fail a payment, a ticket issue or
 * an email; it increments a counter (surfaced on the health card) and logs a
 * structured line without the event's content. The ledgers stay the truth.
 *
 * ── Hygiene at write time ────────────────────────────────────────────────
 * `error_detail` passes through `sanitiseError` (≤ 500 chars, no PII, no
 * secrets). References are validated against a narrow pattern; anything that
 * does not look like a reference is dropped rather than stored.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { TABLES, type OpsTarget } from './db';
import { errorCode as toErrorCode, sanitiseError } from './sanitise';

export const DIVISIONS = ['residences', 'galerie', 'atelier', 'platform', 'cafe'] as const;
export type Division = (typeof DIVISIONS)[number];

export const OPS_STATUSES = ['ok', 'pending', 'retrying', 'failed', 'dead', 'skipped'] as const;
export type OpsStatus = (typeof OPS_STATUSES)[number];

export const ORIGINS = ['stripe', 'paypal', 'beds24', 'resend', 'app', 'cron', 'n8n', 'operator'] as const;
export type OpsOrigin = (typeof ORIGINS)[number];

export const SUBJECT_TYPES = ['booking', 'order', 'enquiry', 'edition', 'incident', 'delivery', 'system'] as const;
export type SubjectType = (typeof SUBJECT_TYPES)[number];

export interface OpsEventInput {
  /** Dotted, versioned vocabulary: `payment.verified`, `cron.reconcile.ran`, `incident.opened`. */
  eventType: string;
  schemaVersion?: number;
  division: Division;
  occurredAt?: Date | string;
  /** One per business transaction. Generated when absent (a system event is its own transaction). */
  correlationId?: string;
  causationId?: string;
  subjectType: SubjectType;
  /** A human reference: BLG-…, ATL-…, ENQ-…, a job key. Never an email. */
  subjectRef?: string | null;
  origin: OpsOrigin;
  /** `webhook.stripe`, `mail.sender`, `cron.reconcile`, … */
  component: string;
  status: OpsStatus;
  attempt?: number;
  lastAttemptAt?: Date | string | null;
  nextAttemptAt?: Date | string | null;
  /** Stable code (`RESEND_429`). Derived from `error` when absent. */
  errorCode?: string | null;
  /** Anything a catch block holds. Sanitised before it is stored. */
  error?: unknown;
  providerRef?: string | null;
  workflowRef?: string | null;
  deliveryRef?: string | null;
  /** Operator id for a manual intervention. */
  actor?: string | null;
  incidentId?: string | null;
}

/** The row, exactly as the table stores it (snake_case). */
export interface OpsEventRow {
  id: string;
  event_type: string;
  schema_version: number;
  division: Division;
  environment: string;
  occurred_at: string;
  correlation_id: string;
  causation_id: string | null;
  subject_type: SubjectType;
  subject_ref: string | null;
  origin: OpsOrigin;
  component: string;
  status: OpsStatus;
  attempt: number;
  last_attempt_at: string | null;
  next_attempt_at: string | null;
  error_code: string | null;
  error_detail: string | null;
  provider_ref: string | null;
  workflow_ref: string | null;
  delivery_ref: string | null;
  actor: string | null;
  incident_id: string | null;
}

const EVENT_TYPE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+){1,4}$/;
const COMPONENT = /^[a-z][a-z0-9_]*(\.[a-z0-9_-]+){0,4}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** References, provider ids, execution ids: letters, digits and a few separators. No `@`, no spaces. */
const REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;

export class OpsEventShapeError extends Error {
  constructor(readonly field: string) {
    super(`ops event: invalid ${field}`);
    this.name = 'OpsEventShapeError';
  }
}

function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function reference(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null;
  return REFERENCE.test(value) ? value : null;
}

function uuidOrNull(value: string | null | undefined, field: string): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (!UUID.test(value)) throw new OpsEventShapeError(field);
  return value.toLowerCase();
}

export interface RowContext {
  environment: string;
  now: Date;
  newId: () => string;
}

/**
 * Input → row. Pure and strict: an event that does not fit the vocabulary is
 * a programming error, thrown here so a test finds it, and swallowed (and
 * counted) by `recordOpsEvent` so production never fails because of it.
 */
export function toOpsEventRow(input: OpsEventInput, context: RowContext): OpsEventRow {
  if (!EVENT_TYPE.test(input.eventType)) throw new OpsEventShapeError('eventType');
  if (!COMPONENT.test(input.component)) throw new OpsEventShapeError('component');
  if (!(DIVISIONS as readonly string[]).includes(input.division)) throw new OpsEventShapeError('division');
  if (!(OPS_STATUSES as readonly string[]).includes(input.status)) throw new OpsEventShapeError('status');
  if (!(ORIGINS as readonly string[]).includes(input.origin)) throw new OpsEventShapeError('origin');
  if (!(SUBJECT_TYPES as readonly string[]).includes(input.subjectType)) throw new OpsEventShapeError('subjectType');

  const hasError = input.error !== undefined && input.error !== null;
  const detail = hasError ? sanitiseError(input.error) : null;
  const code = input.errorCode ? toErrorCode(input.errorCode) : hasError ? toErrorCode(input.error) : null;

  return {
    id: context.newId(),
    event_type: input.eventType,
    schema_version: input.schemaVersion ?? 1,
    division: input.division,
    environment: context.environment,
    occurred_at: iso(input.occurredAt) ?? context.now.toISOString(),
    correlation_id: uuidOrNull(input.correlationId, 'correlationId') ?? context.newId(),
    causation_id: uuidOrNull(input.causationId, 'causationId'),
    subject_type: input.subjectType,
    subject_ref: reference(input.subjectRef),
    origin: input.origin,
    component: input.component,
    status: input.status,
    attempt: Math.max(0, Math.min(32767, Math.trunc(input.attempt ?? 0))),
    last_attempt_at: iso(input.lastAttemptAt),
    next_attempt_at: iso(input.nextAttemptAt),
    error_code: code,
    error_detail: detail || null,
    provider_ref: reference(input.providerRef),
    workflow_ref: reference(input.workflowRef),
    delivery_ref: uuidOrNull(input.deliveryRef, 'deliveryRef'),
    actor: reference(input.actor),
    incident_id: uuidOrNull(input.incidentId, 'incidentId'),
  };
}

/* ── Writing ──────────────────────────────────────────────────────────── */

const failures = { count: 0, lastAt: null as string | null, lastCode: null as string | null };

/** Per-isolate count of events that could not be written. Shown on the health card; reset only by a new isolate. */
export function opsEventWriteFailures(): { count: number; lastAt: string | null; lastCode: string | null } {
  return { ...failures };
}

/** Test hook. */
export function resetOpsEventWriteFailures(): void {
  failures.count = 0;
  failures.lastAt = null;
  failures.lastCode = null;
}

export type RecordResult = { ok: true; id: string } | { ok: false; reason: 'invalid' | 'write_failed' };

export interface RecordOptions {
  /** `APP_ENV` as declared; injected so the function stays pure under test. */
  environment?: string;
  now?: Date;
  newId?: () => string;
}

/**
 * Append one operational event to the database the target names. Never
 * throws, never retries. Returns whether it was written, for callers (tests,
 * the scheduler summary) that care; most callers should not.
 */
export async function recordOpsEvent(target: OpsTarget, input: OpsEventInput, options: RecordOptions = {}): Promise<RecordResult> {
  const now = options.now ?? new Date();
  let row: OpsEventRow;
  try {
    row = toOpsEventRow(input, {
      environment: options.environment ?? declaredEnvironment(),
      now,
      newId: options.newId ?? (() => crypto.randomUUID()),
    });
  } catch (cause) {
    note(now, cause instanceof OpsEventShapeError ? `INVALID_${cause.field.toUpperCase()}` : 'INVALID');
    return { ok: false, reason: 'invalid' };
  }
  try {
    const { error } = await target.db.from(TABLES[target.database].events).insert(row);
    if (error) {
      note(now, toErrorCode(error.code ?? 'WRITE_FAILED'));
      return { ok: false, reason: 'write_failed' };
    }
    return { ok: true, id: row.id };
  } catch (cause) {
    note(now, toErrorCode(cause, 'WRITE_FAILED'));
    return { ok: false, reason: 'write_failed' };
  }
}

function note(now: Date, code: string): void {
  failures.count += 1;
  failures.lastAt = now.toISOString();
  failures.lastCode = code;
  // The line carries the code only — never the event, which may name a reference.
  // eslint-disable-next-line no-console -- the observability write itself failed; a log line is all that is left.
  console.warn(JSON.stringify({ scope: 'ops', event: 'ops_event.write', outcome: 'failed', code }));
}

/** `APP_ENV` exactly as declared, read at call time. Unknown values are reported as `production`, like lib/config/environment.ts. */
function declaredEnvironment(): string {
  const raw = (typeof process !== 'undefined' ? process.env.APP_ENV : undefined)?.trim();
  return raw === 'local' || raw === 'preview' || raw === 'staging' || raw === 'production' ? raw : 'production';
}
