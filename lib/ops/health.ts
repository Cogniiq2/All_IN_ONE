/**
 * ══════════════════════════════════════════════════════════════════════════
 * HEALTH CARDS (docs/platform-audit/04-target-architecture.md §4.10).
 *
 * Four states, and one rule that matters more than the others:
 *
 *   healthy       measured, and within its limits
 *   degraded      measured, and outside its limits, but working
 *   unavailable   measured, and not working
 *   unknown       NOT measured — not configured, never observed, or the
 *                 measurement itself failed. Grey. Never counts as healthy.
 *
 * "All clear" (`overall() === 'healthy'`) appears only when EVERY card is
 * healthy (fixes O-01). A deployment with half its integrations not yet
 * connected is therefore honestly "unknown", not green.
 *
 * `collectHealth` is pure: it turns measured facts into cards. The facts are
 * gathered by `lib/ops/health-sources.ts` (server only) or supplied by the
 * preview (`lib/ops/preview.ts`). Cards carry counts, ages and states — never
 * a secret, a URL, a guest detail or an environment variable's value.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { judgeHeartbeat, type HeartbeatRow, type HeartbeatVerdict } from './heartbeat';

export type HealthState = 'healthy' | 'degraded' | 'unavailable' | 'unknown';

export const HEALTH_CARD_IDS = [
  'application',
  'supabase_core',
  'supabase_atelier',
  'stripe_residences',
  'stripe_atelier',
  'paypal',
  'beds24',
  'email',
  'n8n',
  'scheduler',
  'webhooks',
  'outbox',
  'payment_discrepancies',
  'backups',
  'environment',
] as const;
export type HealthCardId = (typeof HEALTH_CARD_IDS)[number];

export interface HealthCard {
  id: HealthCardId;
  label: string;
  state: HealthState;
  /** One sentence. Counts and ages, never values. */
  summary: string;
  /** When the underlying fact was observed, if it has a time. */
  observedAt: string | null;
  /** True when the card is unknown because something must still be purchased or connected. */
  awaitingInfrastructure: boolean;
}

/* ── Input: measured facts, each `null` when not measured ─────────────── */

export interface ProbeResult {
  ok: boolean;
  /** Round-trip in milliseconds. */
  latencyMs: number | null;
  /** `timeout` → unknown (the probe could not decide), `error` → unavailable. */
  failure?: 'timeout' | 'error';
}

export interface ProviderSignal {
  configured: boolean;
  /** Last verified webhook (or last successful call) from this provider. */
  lastVerifiedAt: string | null;
  /** Optional read-only API probe (e.g. GET /v1/balance); null when not run. */
  probe?: ProbeResult | null;
}

export interface HealthInput {
  now: Date;
  version: { id: string | null; tag: string | null; deployedAt: string | null } | null;
  supabaseCore: { configured: boolean; probe: ProbeResult | null };
  supabaseAtelier: { configured: boolean; probe: ProbeResult | null };
  stripeResidences: ProviderSignal | null;
  stripeAtelier: ProviderSignal | null;
  paypal: ProviderSignal | null;
  beds24: { configured: boolean; importHeartbeat: HeartbeatRow | null; lastTokenRefreshAt: string | null } | null;
  email: { configured: boolean; sent24h: number; failed24h: number; lastDeliveryEventAt: string | null } | null;
  /** The heartbeat the n8n watchdog (W4) leaves on every poll. */
  n8nHeartbeat: HeartbeatRow | null | undefined;
  /** Scheduler heartbeats by key, with their expected cadence; null when the table could not be read. */
  schedulerHeartbeats: Array<{ key: string; expectedEverySeconds: number; row: HeartbeatRow | null }> | null;
  webhooks: { failed24h: number; unverified24h: number | null; oldestUnprocessedAt: string | null } | null;
  outbox: { backlog: number; oldestPendingAt: string | null; deadLetters: number } | null;
  /** Open P0/P1 reconciliation incidents, and when reconciliation last ran (null = never). */
  reconciliation: { openP0: number; openP1: number; lastRunAt: string | null } | null;
  backups: { manifestAt: string | null; lastRestoreDrillAt: string | null } | null;
  environment: { appEnv: string; directBooking: string; atelierSales: boolean; atelierPreview: boolean; beds24Mode: string; refusals: number } | null;
}

/* ── Thresholds ───────────────────────────────────────────────────────── */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const THRESHOLDS = {
  dbSlowMs: 1_000,
  providerSilentMs: 7 * DAY,
  webhookBacklogMs: 15 * MIN,
  outboxLagMs: 30 * MIN,
  outboxBacklogDegraded: 50,
  emailFailureRateDegraded: 0.05,
  emailFailureRateUnavailable: 0.5,
  backupStaleMs: 26 * HOUR,
  backupUnavailableMs: 72 * HOUR,
  reconciliationStaleMs: 26 * HOUR,
} as const;

function ageMs(iso: string | null | undefined, now: Date): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : now.getTime() - t;
}

function minutes(ms: number): string {
  if (ms < HOUR) return `${Math.max(0, Math.round(ms / MIN))} min`;
  if (ms < 2 * DAY) return `${Math.round(ms / HOUR)} h`;
  return `${Math.round(ms / DAY)} days`;
}

function card(id: HealthCardId, label: string, state: HealthState, summary: string, observedAt: string | null = null, awaitingInfrastructure = false): HealthCard {
  return { id, label, state, summary, observedAt, awaitingInfrastructure };
}

function probeCard(id: HealthCardId, label: string, source: { configured: boolean; probe: ProbeResult | null }, awaiting: boolean): HealthCard {
  if (!source.configured) return card(id, label, 'unknown', 'Not configured on this deployment.', null, awaiting);
  const p = source.probe;
  if (!p) return card(id, label, 'unknown', 'Not probed.');
  if (p.failure === 'timeout') return card(id, label, 'unknown', 'Probe timed out; state could not be determined.');
  if (!p.ok) return card(id, label, 'unavailable', 'Did not answer the probe.');
  if (p.latencyMs !== null && p.latencyMs > THRESHOLDS.dbSlowMs) return card(id, label, 'degraded', `Answered in ${p.latencyMs} ms.`);
  return card(id, label, 'healthy', p.latencyMs !== null ? `Answered in ${p.latencyMs} ms.` : 'Answered.');
}

function providerCard(id: HealthCardId, label: string, signal: ProviderSignal | null, now: Date): HealthCard {
  if (!signal || !signal.configured) return card(id, label, 'unknown', 'Not configured on this deployment.', null, true);
  if (signal.probe && signal.probe.failure !== 'timeout' && !signal.probe.ok) return card(id, label, 'unavailable', 'The read-only API probe failed.', signal.lastVerifiedAt);
  const age = ageMs(signal.lastVerifiedAt, now);
  if (age === null) return card(id, label, 'unknown', 'No verified webhook observed yet.');
  if (age > THRESHOLDS.providerSilentMs) return card(id, label, 'unknown', `No verified webhook for ${minutes(age)}.`, signal.lastVerifiedAt);
  return card(id, label, 'healthy', `Last verified webhook ${minutes(age)} ago.`, signal.lastVerifiedAt);
}

const WORST: Record<HealthState, number> = { unavailable: 3, degraded: 2, unknown: 1, healthy: 0 };

/** The scheduler card: the worst of its heartbeats, with `unknown` only when nothing is known at all. */
function schedulerCard(input: HealthInput): HealthCard {
  const label = 'Scheduler';
  if (!input.schedulerHeartbeats) return card('scheduler', label, 'unknown', 'Heartbeats could not be read.');
  const verdicts: HeartbeatVerdict[] = input.schedulerHeartbeats.map((h) => judgeHeartbeat(h.row, h.key, h.expectedEverySeconds, input.now));
  if (verdicts.length === 0 || verdicts.every((v) => v.state === 'unknown')) {
    return card('scheduler', label, 'unknown', 'No scheduled job has reported yet (cron not enabled).', null, true);
  }
  const known = verdicts.filter((v) => v.state !== 'unknown');
  const worst = known.reduce((a, b) => (WORST[b.state] > WORST[a.state] ? b : a));
  const unknown = verdicts.length - known.length;
  const late = verdicts.filter((v) => v.state === 'degraded' || v.state === 'unavailable').map((v) => v.key);
  // A job that never reported while others do is a gap, not a pass (and not merely "unknown").
  const state: HealthState = worst.state === 'healthy' && unknown > 0 ? 'degraded' : worst.state;
  const parts = [`${verdicts.length - unknown}/${verdicts.length} jobs reporting`];
  if (late.length) parts.push(`late or failing: ${late.join(', ')}`);
  if (unknown) parts.push(`${unknown} never reported`);
  return card('scheduler', label, state, `${parts.join('; ')}.`);
}

export function collectHealth(input: HealthInput): HealthCard[] {
  const { now } = input;
  const cards: HealthCard[] = [];

  // Application: this code ran, so the application answered. The version is informational.
  const v = input.version;
  cards.push(
    card(
      'application',
      'Application',
      'healthy',
      v?.id ? `Serving version ${v.tag ?? v.id.slice(0, 8)}${v.deployedAt ? ` deployed ${v.deployedAt.slice(0, 16).replace('T', ' ')} UTC` : ''}.` : 'Serving; version metadata not bound.',
      now.toISOString()
    )
  );

  cards.push(probeCard('supabase_core', 'Supabase · core', input.supabaseCore, false));
  cards.push(probeCard('supabase_atelier', 'Supabase · Atelier', input.supabaseAtelier, true));
  cards.push(providerCard('stripe_residences', 'Stripe · Residences', input.stripeResidences, now));
  cards.push(providerCard('stripe_atelier', 'Stripe · Atelier', input.stripeAtelier, now));
  cards.push(providerCard('paypal', 'PayPal', input.paypal, now));

  // Beds24: the import heartbeat is the signal; the token refresh age is context.
  const b = input.beds24;
  if (!b || !b.configured) cards.push(card('beds24', 'Beds24', 'unknown', 'Not configured on this deployment.'));
  else {
    const verdict = judgeHeartbeat(b.importHeartbeat, 'beds24.import', 3600, now);
    cards.push(card('beds24', 'Beds24', verdict.state, `Reservation import: ${verdict.reason}.`, b.importHeartbeat?.last_ok_at ?? null, verdict.state === 'unknown'));
  }

  // Email: no sends in 24 h is unknown, not healthy.
  const e = input.email;
  if (!e || !e.configured) cards.push(card('email', 'Email provider', 'unknown', 'Not configured on this deployment.', null, true));
  else if (e.sent24h === 0) cards.push(card('email', 'Email provider', 'unknown', 'No email sent in the last 24 h.', e.lastDeliveryEventAt));
  else {
    const rate = e.failed24h / e.sent24h;
    const state: HealthState = rate >= THRESHOLDS.emailFailureRateUnavailable ? 'unavailable' : rate >= THRESHOLDS.emailFailureRateDegraded ? 'degraded' : 'healthy';
    cards.push(card('email', 'Email provider', state, `${e.sent24h} sent, ${e.failed24h} failed in 24 h.`, e.lastDeliveryEventAt));
  }

  // n8n: alive only if its watchdog has been heard from.
  if (input.n8nHeartbeat === undefined) cards.push(card('n8n', 'n8n', 'unknown', 'Heartbeat could not be read.'));
  else {
    const verdict = judgeHeartbeat(input.n8nHeartbeat, 'n8n.watchdog', 300, now);
    cards.push(card('n8n', 'n8n', verdict.state, `Watchdog: ${verdict.reason}.`, input.n8nHeartbeat?.last_ok_at ?? null, verdict.state === 'unknown'));
  }

  cards.push(schedulerCard(input));

  const w = input.webhooks;
  if (!w) cards.push(card('webhooks', 'Inbound webhooks', 'unknown', 'Webhook ledgers could not be read.'));
  else {
    const oldest = ageMs(w.oldestUnprocessedAt, now);
    const backlog = oldest !== null && oldest > THRESHOLDS.webhookBacklogMs;
    const unverified = w.unverified24h ?? 0;
    const state: HealthState = w.failed24h > 0 || unverified > 0 || backlog ? 'degraded' : 'healthy';
    const verification = w.unverified24h === null ? 'signature failures not measured' : `${w.unverified24h} failed verification`;
    cards.push(card('webhooks', 'Inbound webhooks', state, `${w.failed24h} failed processing, ${verification} in 24 h${oldest !== null ? `; oldest unprocessed ${minutes(oldest)}` : ''}.`));
  }

  const o = input.outbox;
  if (!o) cards.push(card('outbox', 'Outbox', 'unknown', 'Outbox counts could not be read.'));
  else {
    const oldest = ageMs(o.oldestPendingAt, now);
    const lagging = oldest !== null && oldest > THRESHOLDS.outboxLagMs;
    const state: HealthState = o.deadLetters > 0 || lagging || o.backlog > THRESHOLDS.outboxBacklogDegraded ? 'degraded' : 'healthy';
    cards.push(card('outbox', 'Outbox', state, `${o.backlog} waiting, ${o.deadLetters} dead-lettered${oldest !== null ? `; oldest ${minutes(oldest)}` : ''}.`));
  }

  const r = input.reconciliation;
  if (!r || r.lastRunAt === null) cards.push(card('payment_discrepancies', 'Payment discrepancies', 'unknown', 'Provider reconciliation has never run.', null, true));
  else {
    const age = ageMs(r.lastRunAt, now) ?? Infinity;
    const state: HealthState = r.openP0 > 0 ? 'unavailable' : r.openP1 > 0 || age > THRESHOLDS.reconciliationStaleMs ? 'degraded' : 'healthy';
    cards.push(card('payment_discrepancies', 'Payment discrepancies', state, `${r.openP0} P0 and ${r.openP1} P1 open; last run ${minutes(age)} ago.`, r.lastRunAt));
  }

  const bk = input.backups;
  if (!bk || !bk.manifestAt) cards.push(card('backups', 'Backups', 'unknown', 'No off-site backup manifest found.', null, true));
  else {
    const age = ageMs(bk.manifestAt, now) ?? Infinity;
    const state: HealthState = age > THRESHOLDS.backupUnavailableMs ? 'unavailable' : age > THRESHOLDS.backupStaleMs ? 'degraded' : 'healthy';
    cards.push(card('backups', 'Backups', state, `Last off-site dump ${minutes(age)} ago${bk.lastRestoreDrillAt ? `; restore drill ${bk.lastRestoreDrillAt.slice(0, 10)}` : '; no restore drill recorded'}.`, bk.manifestAt));
  }

  const env = input.environment;
  if (!env) cards.push(card('environment', 'Environment', 'unknown', 'Environment could not be read.'));
  else {
    const summary = `APP_ENV=${env.appEnv}; direct booking ${env.directBooking}; Atelier sales ${env.atelierSales ? 'on' : 'off'}${env.atelierPreview ? ' (preview)' : ''}; Beds24 ${env.beds24Mode}.`;
    cards.push(card('environment', 'Environment', env.refusals > 0 ? 'degraded' : 'healthy', env.refusals > 0 ? `${summary} ${env.refusals} configuration refusal(s).` : summary));
  }

  return cards;
}

/**
 * The single verdict. Healthy ONLY when every card is healthy; otherwise the
 * worst state present, with `unknown` ranking above `healthy` and below
 * `degraded`.
 */
export function overall(cards: HealthCard[]): HealthState {
  if (cards.length === 0) return 'unknown';
  return cards.reduce<HealthState>((worst, c) => (WORST[c.state] > WORST[worst] ? c.state : worst), 'healthy');
}

/** True when the HTTP health endpoint must answer 503 (O-06). */
export function healthHttpStatus(cards: HealthCard[]): 200 | 503 {
  return cards.some((c) => c.state === 'unavailable') ? 503 : 200;
}
