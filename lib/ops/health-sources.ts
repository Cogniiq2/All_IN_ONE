import 'server-only';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * HEALTH FACTS — gathered, never assumed.
 *
 * Each source is read independently with a short timeout; a source that
 * fails or is not configured becomes `null` (or `configured: false`), which
 * `collectHealth` turns into `unknown`. Nothing here returns a default that
 * could read as healthy.
 *
 * Every query is non-mutating and bounded. The core probe reads a table that
 * has existed since the booking foundation (so a missing operations table
 * cannot be mistaken for an outage); the operations tables added by the
 * 20261217 migration are read where present and reported unknown otherwise.
 *
 * In `fixture` and `preview` modes this module is not used: the preview cards
 * come from `lib/ops/preview.ts`, labelled as such.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { supabaseAdmin, isSupabaseConfigured } from '@/lib/supabase/server';
import { atelierConfig } from '@/lib/atelier/config';
import { atelierDb } from '@/lib/atelier/db';
import { adminPosture } from '@/lib/admin/config';
import { loadIntegrationSignals, loadQueues } from '@/lib/admin/queries';
import { beds24Config, beds24Mode, paypalConfig, stripeConfig } from '@/lib/booking/config';
import { atelierTarget, coreTarget, type OpsDb } from './db';
import { loadHeartbeats, type HeartbeatRow } from './heartbeat';
import { collectHealth, type HealthCard, type HealthInput, type ProbeResult } from './health';
import { JOBS } from './scheduler';
import { jobPrerequisite } from './jobs';
import { deployedVersion } from './version';
import { coreEmailConfig } from '@/lib/email/config';
import { enquirySenderState } from '@/lib/email/enquiry-sender';

const PROBE_TIMEOUT_MS = 2_000;

async function timed<T>(work: () => PromiseLike<T>, timeoutMs = PROBE_TIMEOUT_MS): Promise<{ value: T | null; ms: number; timedOut: boolean; failed: boolean }> {
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const value = await Promise.race([
      Promise.resolve(work()),
      new Promise<'__timeout__'>((resolve) => {
        timer = setTimeout(() => resolve('__timeout__'), timeoutMs);
      }),
    ]);
    if (value === '__timeout__') return { value: null, ms: Date.now() - started, timedOut: true, failed: false };
    return { value: value as T, ms: Date.now() - started, timedOut: false, failed: false };
  } catch {
    return { value: null, ms: Date.now() - started, timedOut: false, failed: true };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function probe(run: () => PromiseLike<{ error: unknown }>): Promise<ProbeResult> {
  const r = await timed(run);
  if (r.timedOut) return { ok: false, latencyMs: null, failure: 'timeout' };
  if (r.failed || !r.value || r.value.error) return { ok: false, latencyMs: r.ms, failure: 'error' };
  return { ok: true, latencyMs: r.ms };
}

async function safe<T>(work: () => Promise<T>): Promise<T | null> {
  const r = await timed(work);
  return r.timedOut || r.failed ? null : r.value;
}

async function lastVerifiedPayment(provider: 'stripe' | 'paypal'): Promise<string | null> {
  return safe(async () => {
    const { data, error } = await supabaseAdmin()
      .from('bolagio_payment_events')
      .select('received_at')
      .eq('provider', provider)
      .eq('verification', 'verified')
      .order('received_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return (data as { received_at?: string } | null)?.received_at ?? null;
  });
}

async function failedVerifications(since: string): Promise<number | null> {
  return safe(async () => {
    const { count, error } = await supabaseAdmin().from('bolagio_payment_events').select('id', { count: 'exact', head: true }).eq('verification', 'failed').gte('received_at', since);
    if (error) throw error;
    return count ?? 0;
  });
}

/**
 * The core email sender (lib/email/enquiry-sender.ts): configured only when the
 * transport can send; counts from the delivery ledger, last 24 h. A ledger that
 * cannot be read is null → `unknown`, never green.
 */
async function emailHealth(since: string): Promise<{ configured: boolean; sent24h: number; failed24h: number; lastDeliveryEventAt: string | null } | null> {
  if (enquirySenderState(coreEmailConfig()).state !== 'ready') return { configured: false, sent24h: 0, failed24h: 0, lastDeliveryEventAt: null };
  return safe(async () => {
    const t = () => supabaseAdmin().from('bolagio_message_deliveries');
    const [sent, failed, last] = await Promise.all([
      t().select('id', { count: 'exact', head: true }).eq('status', 'sent').gte('sent_at', since),
      t().select('id', { count: 'exact', head: true }).eq('status', 'failed').gte('failed_at', since),
      t().select('last_event_at').not('last_event_at', 'is', null).order('last_event_at', { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (sent.error || failed.error || last.error) throw sent.error ?? failed.error ?? last.error;
    return { configured: true, sent24h: sent.count ?? 0, failed24h: failed.count ?? 0, lastDeliveryEventAt: (last.data as { last_event_at?: string } | null)?.last_event_at ?? null };
  });
}

async function reconciliationIncidents(): Promise<{ openP0: number; openP1: number } | null> {
  return safe(async () => {
    const { data, error } = await supabaseAdmin().from('bolagio_incidents').select('priority').like('dedupe_key', 'recon:%').is('resolved_at', null).limit(500);
    if (error) throw error;
    const rows = (data ?? []) as Array<{ priority: string }>;
    return { openP0: rows.filter((r) => r.priority === 'P0').length, openP1: rows.filter((r) => r.priority === 'P1').length };
  });
}

function sum(queues: Array<{ queue: string; state: string; items: number }>, queue: string, states: string[]): number {
  return queues.filter((q) => q.queue === queue && states.includes(q.state)).reduce((n, q) => n + q.items, 0);
}

function oldest(queues: Array<{ queue: string; state: string; oldest: string | null }>, queue: string, states: string[]): string | null {
  return queues.filter((q) => q.queue === queue && states.includes(q.state) && q.oldest).reduce<string | null>((o, q) => (!o || (q.oldest as string) < o ? (q.oldest as string) : o), null);
}

export async function gatherHealthInput(now: Date = new Date()): Promise<HealthInput> {
  const posture = adminPosture();
  const atelier = atelierConfig();
  const coreConfigured = isSupabaseConfigured() && posture.mode === 'supabase';
  const since24h = new Date(now.getTime() - 24 * 60 * 60_000).toISOString();

  const coreHeartbeatsP: Promise<Map<string, HeartbeatRow> | null> = coreConfigured ? safe(() => loadHeartbeats(coreTarget(supabaseAdmin() as unknown as OpsDb))) : Promise.resolve(null);
  const atelierHeartbeatsP: Promise<Map<string, HeartbeatRow> | null> = atelier.database.configured ? safe(() => loadHeartbeats(atelierTarget(atelierDb() as unknown as OpsDb))) : Promise.resolve(null);

  const [coreProbe, atelierProbe, coreHeartbeats, atelierHeartbeats, queues, signals, stripeLast, paypalLast, failedVerif, recon, email] = await Promise.all([
    coreConfigured ? probe(() => supabaseAdmin().from('bolagio_units').select('id', { head: true, count: 'exact' }).limit(1)) : Promise.resolve(null),
    atelier.database.configured ? probe(() => atelierDb().from('editions').select('id', { head: true, count: 'exact' }).limit(1)) : Promise.resolve(null),
    coreHeartbeatsP,
    atelierHeartbeatsP,
    coreConfigured ? safe(() => loadQueues()) : Promise.resolve(null),
    coreConfigured ? safe(() => loadIntegrationSignals()) : Promise.resolve(null),
    coreConfigured ? lastVerifiedPayment('stripe') : Promise.resolve(null),
    coreConfigured ? lastVerifiedPayment('paypal') : Promise.resolve(null),
    coreConfigured ? failedVerifications(since24h) : Promise.resolve(null),
    coreConfigured ? reconciliationIncidents() : Promise.resolve(null),
    coreConfigured ? emailHealth(since24h) : Promise.resolve(null),
  ]);

  const queueRows = queues && queues.ok ? queues.data : null;
  const heartbeat = (key: string, database: 'core' | 'atelier'): HeartbeatRow | null => (database === 'core' ? coreHeartbeats : atelierHeartbeats)?.get(key) ?? null;
  const expectedJobs = JOBS.filter((j) => jobPrerequisite(j.key) === null);
  const heartbeatsReadable = coreHeartbeats !== null || expectedJobs.every((j) => j.database === 'atelier');

  const reconLast = [heartbeat('recon.recent', 'core'), heartbeat('recon.daily', 'core')].map((h) => h?.last_ok_at ?? null).filter((x): x is string => Boolean(x)).sort().pop() ?? null;
  const stripe = stripeConfig();
  const paypal = paypalConfig();
  const beds24 = beds24Config();
  const paypalSignal = signals && signals.ok ? signals.data.find((s) => s.provider === 'paypal' && s.signal === 'last_verified_webhook')?.observedAt ?? null : null;

  return {
    now,
    version: deployedVersion(),
    supabaseCore: { configured: coreConfigured, probe: coreProbe },
    supabaseAtelier: { configured: atelier.database.configured, probe: atelierProbe },
    stripeResidences: { configured: Boolean(stripe.secretKey), lastVerifiedAt: stripeLast },
    stripeAtelier: { configured: atelier.stripe.configured, lastVerifiedAt: null },
    paypal: { configured: Boolean(paypal.clientId && paypal.clientSecret), lastVerifiedAt: paypalLast ?? paypalSignal },
    beds24: { configured: beds24Mode() === 'live' && Boolean(beds24.refreshToken), importHeartbeat: heartbeat('beds24.import', 'core'), lastTokenRefreshAt: null },
    // The core sender (enquiry mail). Not configured → unknown; nothing sent in 24 h → unknown.
    email,
    n8nHeartbeat: coreConfigured ? (coreHeartbeats ? coreHeartbeats.get('n8n.watchdog') ?? null : undefined) : null,
    schedulerHeartbeats: heartbeatsReadable ? expectedJobs.map((j) => ({ key: j.heartbeat, expectedEverySeconds: j.expectedEverySeconds, row: heartbeat(j.heartbeat, j.database) })) : null,
    webhooks: queueRows
      ? {
          failed24h: sum(queueRows, 'payment_events', ['failed', 'exhausted']),
          unverified24h: failedVerif,
          oldestUnprocessedAt: oldest(queueRows, 'payment_events', ['pending', 'claimed']),
        }
      : null,
    outbox: queueRows
      ? {
          backlog: sum(queueRows, 'outbox', ['pending', 'claimed']),
          oldestPendingAt: oldest(queueRows, 'outbox', ['pending', 'claimed']),
          deadLetters: sum(queueRows, 'outbox', ['exhausted']),
        }
      : null,
    reconciliation: recon ? { ...recon, lastRunAt: reconLast } : reconLast ? { openP0: 0, openP1: 0, lastRunAt: reconLast } : null,
    // No off-site dump manifest source exists yet (awaiting infrastructure).
    backups: null,
    environment: {
      appEnv: posture.environment,
      directBooking: posture.directBookingEnabled ? (posture.directBookingPermitted ? 'enabled' : 'refused') : 'disabled',
      atelierSales: atelier.salesPermitted,
      atelierPreview: atelier.preview,
      beds24Mode: posture.beds24Mode,
      refusals: posture.configFindings.filter((f) => f.severity === 'refuse').length + atelier.refusals.length,
    },
  };
}

export async function collectLiveHealth(now: Date = new Date()): Promise<HealthCard[]> {
  return collectHealth(await gatherHealthInput(now));
}
