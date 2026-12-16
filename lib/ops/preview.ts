/**
 * ══════════════════════════════════════════════════════════════════════════
 * OPERATIONS — PREVIEW DATA. Demonstration only.
 *
 * For the `fixture` and `preview` admin modes (lib/admin/config.ts), where
 * there is no database to read. Follows lib/admin/dev/fixtures.ts and
 * lib/atelier/preview.ts:
 *
 *   - every card summary, incident title and digest is labelled
 *     "Vorschau · Beispieldaten" / "Preview · demo data";
 *   - no card claims a live state: the preview cards are `unknown` or
 *     `degraded`, never `healthy`, so a screenshot of the preview can never
 *     be mistaken for a green production board;
 *   - people are "Demo" operators at example.invalid, a reserved domain;
 *   - times are generated relative to `now`, so nothing goes stale and
 *     nothing reads as a real schedule;
 *   - no money figure is invented — the digest's revenue fields are zero.
 *
 * Import-free apart from types, so the preview never pulls a client in.
 * tests/ops/preview.test.ts proves the label and the "never healthy" rule.
 * ══════════════════════════════════════════════════════════════════════════
 */

import type { HealthCard, HealthCardId } from './health';
import { HEALTH_CARD_IDS } from './health';
import type { HeartbeatRow } from './heartbeat';
import type { IncidentRow } from './incidents';
import type { OpsEventRow } from './events';
import type { Digest } from './digest';
import { digestWindow } from './digest';
import { JOBS } from './scheduler';

export const PREVIEW_LABEL = { de: 'Vorschau · Beispieldaten', en: 'Preview · demo data' } as const;
const TAG = `${PREVIEW_LABEL.de} / ${PREVIEW_LABEL.en}`;

const MIN = 60_000;

const CARD_LABEL: Record<HealthCardId, string> = {
  application: 'Application',
  supabase_core: 'Database (residences)',
  supabase_atelier: 'Database (Atelier)',
  stripe_residences: 'Stripe (residences)',
  stripe_atelier: 'Stripe (Atelier)',
  paypal: 'PayPal',
  beds24: 'Beds24',
  email: 'Email',
  n8n: 'n8n',
  scheduler: 'Scheduler',
  webhooks: 'Webhooks',
  outbox: 'Outbox',
  payment_discrepancies: 'Payment discrepancies',
  backups: 'Backups',
  environment: 'Environment',
};

/** Two cards are shown degraded so the preview demonstrates the state; every other card is unknown. */
const PREVIEW_DEGRADED: ReadonlySet<HealthCardId> = new Set<HealthCardId>(['outbox', 'beds24']);
const AWAITING: ReadonlySet<HealthCardId> = new Set<HealthCardId>(['email', 'backups', 'scheduler']);

export function previewHealthCards(): HealthCard[] {
  return HEALTH_CARD_IDS.map((id) => ({
    id,
    label: CARD_LABEL[id],
    state: PREVIEW_DEGRADED.has(id) ? 'degraded' : 'unknown',
    summary: `${TAG} — not a measurement.`,
    observedAt: null,
    awaitingInfrastructure: AWAITING.has(id),
  }));
}

export function previewHeartbeats(now: Date): HeartbeatRow[] {
  return JOBS.slice(0, 4).map((job, i) => ({
    key: job.heartbeat,
    expected_every_seconds: job.expectedEverySeconds,
    last_started_at: new Date(now.getTime() - (i + 1) * 5 * MIN).toISOString(),
    last_ok_at: i === 2 ? null : new Date(now.getTime() - (i + 1) * 5 * MIN + 2_000).toISOString(),
    last_error_at: i === 2 ? new Date(now.getTime() - 3 * 5 * MIN + 2_000).toISOString() : null,
    last_error_code: i === 2 ? 'PREVIEW_DEMO_ERROR' : null,
    details: { preview: true, label: TAG },
  }));
}

export function previewIncidents(now: Date): IncidentRow[] {
  const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * MIN).toISOString();
  return [
    {
      id: '00000000-0000-4000-8000-0000000000a1',
      dedupe_key: 'alert:PREVIEW_OUTBOX_BACKLOG',
      priority: 'P2',
      title: `${TAG}: outbox backlog`,
      division: 'platform',
      subject_ref: null,
      opened_at: at(90),
      last_seen_at: at(5),
      occurrences: 18,
      acknowledged_by: null,
      acknowledged_at: null,
      resolved_by: null,
      resolved_at: null,
      resolution_note: null,
      verification: null,
    },
    {
      id: '00000000-0000-4000-8000-0000000000a2',
      dedupe_key: 'alert:PREVIEW_INVENTORY_STALE',
      priority: 'P1',
      title: `${TAG}: inventory sync stale`,
      division: 'residences',
      subject_ref: null,
      opened_at: at(300),
      last_seen_at: at(10),
      occurrences: 58,
      acknowledged_by: 'demo.operator@example.invalid',
      acknowledged_at: at(240),
      resolved_by: null,
      resolved_at: null,
      resolution_note: 'ack: Vorschau — demo note',
      verification: null,
    },
  ];
}

export function previewOpsEvents(now: Date): OpsEventRow[] {
  const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * MIN).toISOString();
  const base = {
    schema_version: 1,
    environment: 'preview',
    causation_id: null,
    subject_type: 'system' as const,
    subject_ref: null,
    attempt: 1,
    last_attempt_at: null,
    next_attempt_at: null,
    error_code: null,
    error_detail: null,
    provider_ref: null,
    workflow_ref: null,
    delivery_ref: null,
    actor: null,
    incident_id: null,
    division: 'platform' as const,
  };
  return [
    { ...base, id: '00000000-0000-4000-8000-0000000000b1', correlation_id: '00000000-0000-4000-8000-0000000000c1', occurred_at: at(5), event_type: 'cron.tick.completed', origin: 'cron', component: 'scheduler', status: 'ok' },
    { ...base, id: '00000000-0000-4000-8000-0000000000b2', correlation_id: '00000000-0000-4000-8000-0000000000c2', occurred_at: at(15), event_type: 'cron.job.failed', origin: 'cron', component: 'cron.beds24.inventory', status: 'failed', error_code: 'PREVIEW_DEMO_ERROR', error_detail: TAG },
    { ...base, id: '00000000-0000-4000-8000-0000000000b3', correlation_id: '00000000-0000-4000-8000-0000000000c3', occurred_at: at(40), event_type: 'n8n.watchdog.polled', origin: 'n8n', component: 'n8n.watchdog', status: 'ok' },
  ];
}

/** A digest with every count zero and every section marked not measured — a layout sample, not a report. */
export function previewDigest(period: 'day' | 'week', now: Date): Digest & { preview: true; label: typeof PREVIEW_LABEL } {
  const w = digestWindow(period, now);
  return {
    key: w.key,
    period,
    window: { from: w.from, to: w.to },
    generatedAt: now.toISOString(),
    basis: 'computed',
    bookings: null,
    enquiries: null,
    editions: null,
    incidents: null,
    deliveries: null,
    health: 'unknown',
    notMeasured: ['bookings', 'enquiries', 'atelier editions', 'incidents', 'email deliveries', 'health'],
    preview: true,
    label: PREVIEW_LABEL,
  };
}
