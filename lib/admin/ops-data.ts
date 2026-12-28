import 'server-only';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * READS FOR THE OPERATIONS SCREENS (WP-C) — one LoadState per screen.
 *
 * Mode decides the source, the same way `rowSource()` does:
 *
 *   fixture / preview   synthetic rows (lib/admin/dev/ops-fixtures.ts),
 *                       labelled; no database client is constructed.
 *   supabase            service-role reads, server-side. A table or function
 *                       that the operations migration has not created yet is
 *                       `awaiting_infrastructure` — never an error page, and
 *                       never an empty list that reads as healthy.
 *   unconfigured        `unknown`.
 *
 * The Atelier has its own database. Its screens read demo rows when the
 * Atelier preview is on, or when Control itself is a demo (a preview
 * deployment never reads a real Atelier database from here), else the Atelier
 * database when it is configured, else (development fixtures) demo rows.
 *
 * Columns are always named. No payload, no raw body, no ticket code, no
 * secret is ever selected; guest e-mail only on a detail screen, masked.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { adminMode } from '@/lib/admin/config';
import { supabaseAdmin } from '@/lib/supabase/server';
import { atelierConfig } from '@/lib/atelier/config';
import { atelierDb, isAtelierDbConfigured } from '@/lib/atelier/db';
import type { AdminOrder } from '@/lib/atelier/admin';
import { formatEuro } from '@/lib/atelier/money';
import { fromFailure, isMissingColumn, isMissingInfrastructure, loaded, unknownState, type LoadState } from '@/lib/admin/load-state';
import { toAtelierMailDto, toCoreMailDto, type AtelierMailRow, type CoreMailRow, type MailDto } from '@/lib/admin/communications';
import {
  OPEN_ENQUIRY_STATUSES,
  enquiryTimeline,
  isEnquiryReference,
  toEnquiryDetail,
  toEnquiryListItem,
  type EnquiryAuditRow,
  type EnquiryDetail,
  type EnquiryListItem,
  type EnquiryNoteRow,
  type EnquiryOpsEventRow,
  type EnquiryRow,
  type TimelineEntry,
} from '@/lib/admin/enquiries';
import {
  fromAtelierStripeEvent,
  fromIntegrationEvent,
  fromMailEvent,
  fromPaymentEvent,
  sortInbound,
  type AtelierStripeEventRow,
  type InboundEventDto,
  type InboundSource,
  type IntegrationEventInboundRow,
  type MailEventInboundRow,
  type PaymentEventInboundRow,
} from '@/lib/admin/inbound';
import {
  editionProfitability,
  isOrderNumber,
  orderTimeline,
  remainderCents,
  ticketSummary,
  toOrderListItem,
  type CheckinRow,
  type EditionCostRow,
  type FeeFigure,
  type OrderAuditRow,
  type OrderListItem,
  type OrderOpsEventRow,
  type OrderRow,
  type OrderTicketSummary,
  type OrderTimelineEntry,
  type Profitability,
  type RefundRow,
  type TicketRow,
} from '@/lib/admin/atelier-orders';
import { jobBoard, type JobBoardRow } from '@/lib/admin/automation-center';
import type { NeedsPersonInput } from '@/lib/admin/needs-person';
import { PRIORITIES, loadOpenIncidents, type IncidentRow, type Priority } from '@/lib/ops/incidents';
import { atelierTarget, coreTarget, type OpsDb } from '@/lib/ops/db';
import { loadHeartbeats, type HeartbeatRow } from '@/lib/ops/heartbeat';
import { JOBS } from '@/lib/ops/scheduler';
import { jobPrerequisite } from '@/lib/ops/jobs';
import type { HealthCard } from '@/lib/ops/health';
import type { Digest } from '@/lib/ops/digest';
import { previewDigest, previewHealthCards, previewHeartbeats } from '@/lib/ops/preview';
import * as demo from '@/lib/admin/dev/ops-fixtures';
import { coreEmailConfig } from '@/lib/email/config';
import { enquirySenderState } from '@/lib/email/enquiry-sender';
import { guestSenderState } from '@/lib/messaging/guest-sender';
import { enquiryNotifyVia } from '@/lib/enquiry/notify-via';
import { stripeConfig } from '@/lib/booking/config';

/* ── Where each side reads from ───────────────────────────────────────── */

export type SourceKind = 'demo' | 'live' | 'unknown';

export function coreSource(): SourceKind {
  const mode = adminMode();
  if (mode === 'fixture' || mode === 'preview') return 'demo';
  if (mode === 'unconfigured') return 'unknown';
  return 'live';
}

export function atelierSource(): SourceKind {
  if (atelierConfig().preview) return 'demo';
  const mode = adminMode();
  if (mode === 'preview') return 'demo';
  if (isAtelierDbConfigured()) return 'live';
  if (mode === 'fixture') return 'demo';
  return 'unknown';
}

const CORE_UNCONFIGURED = 'The operations backend is not configured on this deployment, so this is not measured.';
const ATELIER_UNCONFIGURED = 'The Atelier database is not configured on this deployment, so this is not measured.';

const AWAIT = {
  enquiries: 'the enquiry ledger (bolagio_enquiries, migration 20261217120000)',
  incidents: 'the incident table (bolagio_incidents, migration 20261217120000)',
  mailEventsCore: 'mail delivery events (bolagio_mail_events, migration 20261217120000)',
  mailEventsAtelier: 'Atelier mail delivery events (atelier.email_events, Atelier migration 20261217120000)',
  costs: 'edition costs (atelier.edition_costs, Atelier migration 20261217120000)',
  heartbeats: 'job heartbeats (bolagio_heartbeats / atelier.heartbeats, migration 20261217120000)',
  atelierDead: 'Atelier outbox dead letters (status `dead`, Atelier migration 20261217120000)',
} as const;

// `any`: the service clients are typed per project; these reads only name tables and await.
type Db = any;
const core = (): Db => supabaseAdmin();
const atelier = (): Db => atelierDb();

/** Throw the PostgREST error (code kept) so `fromFailure` can classify it. */
function must<T>(res: { data: T | null; error: { code?: string } | null }): T {
  if (res.error) throw Object.assign(new Error('read failed'), { code: res.error.code });
  return (res.data ?? ([] as unknown)) as T;
}

/** A read that may legitimately not exist yet: null means "not there", and the caller says so. */
type Optional<T> = { ok: true; data: T } | { ok: false; missing: boolean; code: string | null };

async function optional<T>(read: () => Promise<T>): Promise<Optional<T>> {
  try {
    return { ok: true, data: await read() };
  } catch (cause) {
    const code = cause && typeof cause === 'object' && 'code' in cause ? String((cause as { code: unknown }).code ?? '') || null : null;
    return { ok: false, missing: isMissingInfrastructure(cause), code };
  }
}

/* ── Enquiries ────────────────────────────────────────────────────────── */

const ENQUIRY_LIST_COLUMNS = 'id, reference, division, kind, status, received_at, locale, name, summary, artwork_slug, owner_operator, follow_up_at, outcome_ref, lost_reason, correlation_id, updated_at';
const ENQUIRY_COLUMNS = `${ENQUIRY_LIST_COLUMNS}, email, phone, details`;

export async function loadEnquiryInbox(now: Date = new Date()): Promise<LoadState<EnquiryListItem[]>> {
  const source = coreSource();
  if (source === 'demo') return loaded(demo.demoEnquiries(now).map((r) => toEnquiryListItem(r, now)), true, now);
  if (source === 'unknown') return unknownState(CORE_UNCONFIGURED, now);
  try {
    const rows = must<Array<Omit<EnquiryRow, 'email' | 'phone' | 'details'>>>(await core().from('bolagio_enquiries').select(ENQUIRY_LIST_COLUMNS).order('received_at', { ascending: false }).limit(500));
    return loaded(rows.map((r) => toEnquiryListItem({ ...r, email: '', phone: null, details: null }, now)), false, now);
  } catch (cause) {
    return fromFailure(cause, AWAIT.enquiries, now);
  }
}

export interface EnquiryView {
  detail: EnquiryDetail;
  timeline: TimelineEntry[];
  /** Parts of the record that could not be read (the timeline is partial). */
  gaps: string[];
}

const CORE_MAIL_BASE = 'id, reference, kind, locale, destination_masked, status, retryable, attempts, max_attempts, provider_message_id, last_error, sent_at, created_at';
const CORE_MAIL_EXTENDED = `${CORE_MAIL_BASE}, division, delivery_state, delivered_at, last_event_at`;

/** The delivery columns first; on a database before 20261217 the base columns (state derived). */
async function coreMails(filter: (q: Db) => Db, limit: number): Promise<CoreMailRow[]> {
  const run = (cols: string) => filter(core().from('bolagio_message_deliveries').select(cols)).order('created_at', { ascending: false }).limit(limit);
  const first = await run(CORE_MAIL_EXTENDED);
  if (first.error && isMissingColumn(first.error)) return must<CoreMailRow[]>(await run(CORE_MAIL_BASE));
  return must<CoreMailRow[]>(first);
}

const ATELIER_MAIL_BASE = 'id, kind, order_id, status, attempts, provider_id, last_error, created_at, sent_at, orders(order_number)';
const ATELIER_MAIL_EXTENDED = 'id, kind, order_id, status, attempts, provider_id, last_error, created_at, sent_at, delivery_state, provider_message_id, delivered_at, last_event_at, orders(order_number)';

async function atelierMails(filter: (q: Db) => Db, limit: number): Promise<AtelierMailRow[]> {
  const run = (cols: string) => filter(atelier().from('email_outbox').select(cols)).order('created_at', { ascending: false }).limit(limit);
  let res = await run(ATELIER_MAIL_EXTENDED);
  if (res.error && isMissingColumn(res.error)) res = await run(ATELIER_MAIL_BASE);
  const rows = must<Array<AtelierMailRow & { orders?: { order_number: string } | null }>>(res);
  return rows.map(({ orders, ...r }) => ({ ...r, order_number: orders?.order_number ?? null }));
}

export async function loadEnquiry(reference: string, now: Date = new Date()): Promise<LoadState<EnquiryView | null>> {
  if (!isEnquiryReference(reference)) return loaded(null, coreSource() === 'demo', now);
  const source = coreSource();
  if (source === 'unknown') return unknownState(CORE_UNCONFIGURED, now);
  if (source === 'demo') {
    const row = demo.demoEnquiries(now).find((r) => r.reference === reference);
    if (!row) return loaded(null, true, now);
    const detail = toEnquiryDetail(row, now);
    const mails = demo.demoCoreMails(now).filter((m) => m.reference === reference).map(toCoreMailDto);
    return loaded(
      { detail, timeline: enquiryTimeline({ enquiry: detail, mails, notes: demo.demoEnquiryNotes(now, row), audit: demo.demoEnquiryAudit(now, row), events: demo.demoEnquiryEvents(now, row) }), gaps: [] },
      true,
      now
    );
  }
  try {
    const row = must<EnquiryRow | null>(await core().from('bolagio_enquiries').select(ENQUIRY_COLUMNS).eq('reference', reference).maybeSingle());
    if (!row) return loaded(null, false, now);
    const detail = toEnquiryDetail(row, now);
    const [mails, notes, audit, events] = await Promise.all([
      optional(async () => (await coreMails((q) => q.eq('reference', reference), 50)).map(toCoreMailDto)),
      optional(async () => must<EnquiryNoteRow[]>(await core().from('bolagio_enquiry_notes').select('id, enquiry_id, author, body, created_at').eq('enquiry_id', row.id).order('created_at').limit(200))),
      optional(async () => must<EnquiryAuditRow[]>(await core().from('bolagio_admin_audit_log').select('id, action, outcome, operator_email, detail, created_at').eq('target_type', 'enquiry').eq('target_ref', reference).order('created_at').limit(200))),
      optional(async () => must<EnquiryOpsEventRow[]>(await core().from('bolagio_ops_events').select('id, event_type, origin, status, occurred_at, error_code').eq('subject_ref', reference).order('occurred_at').limit(200))),
    ]);
    const gaps: string[] = [];
    const part = <T,>(r: Optional<T>, label: string): T | null => {
      if (r.ok) return r.data;
      gaps.push(r.missing ? `${label} (awaiting infrastructure)` : `${label} (could not be read${r.code ? `, code ${r.code}` : ''})`);
      return null;
    };
    const timeline = enquiryTimeline({
      enquiry: detail,
      mails: part<MailDto[]>(mails, 'e-mails'),
      notes: part<EnquiryNoteRow[]>(notes, 'notes'),
      audit: part<EnquiryAuditRow[]>(audit, 'operator changes'),
      events: part<EnquiryOpsEventRow[]>(events, 'system events'),
    });
    return loaded({ detail, timeline, gaps }, false, now);
  } catch (cause) {
    return fromFailure(cause, AWAIT.enquiries, now);
  }
}

/* ── Incidents ────────────────────────────────────────────────────────── */

const INCIDENT_COLUMNS = 'id, dedupe_key, priority, title, division, subject_ref, opened_at, last_seen_at, occurrences, acknowledged_by, acknowledged_at, resolved_by, resolved_at, resolution_note, verification';

export interface IncidentBoard {
  open: IncidentRow[];
  /** Resolved in the last 14 days, newest first. */
  resolved: IncidentRow[];
}

export async function loadIncidentBoard(now: Date = new Date()): Promise<LoadState<IncidentBoard>> {
  const source = coreSource();
  if (source === 'unknown') return unknownState(CORE_UNCONFIGURED, now);
  if (source === 'demo') {
    const rows = demo.demoIncidents(now);
    return loaded({ open: rows.filter((r) => !r.resolved_at), resolved: rows.filter((r) => r.resolved_at) }, true, now);
  }
  try {
    const since = new Date(now.getTime() - 14 * 86_400_000).toISOString();
    const [open, resolved] = await Promise.all([
      loadOpenIncidents(coreTarget(core() as OpsDb)),
      core().from(`bolagio_incidents`).select(INCIDENT_COLUMNS).not('resolved_at', 'is', null).gte('resolved_at', since).order('resolved_at', { ascending: false }).limit(50),
    ]);
    return loaded({ open, resolved: must<IncidentRow[]>(resolved) }, false, now);
  } catch (cause) {
    return fromFailure(cause, AWAIT.incidents, now);
  }
}

/* ── Inbound provider events ──────────────────────────────────────────── */

export interface InboundBoard {
  events: InboundEventDto[];
  sources: Array<{ source: InboundSource; status: LoadState<number> }>;
}

export async function loadInbound(now: Date = new Date()): Promise<LoadState<InboundBoard>> {
  const coreSide = coreSource();
  const atelierSide = atelierSource();
  const sources: InboundBoard['sources'] = [];
  const events: InboundEventDto[] = [];
  const add = (source: InboundSource, rows: InboundEventDto[] | LoadState<number>) => {
    if (Array.isArray(rows)) {
      events.push(...rows);
      sources.push({ source, status: loaded(rows.length, coreSide === 'demo' || atelierSide === 'demo', now) });
    } else sources.push({ source, status: rows });
  };

  if (coreSide === 'demo' || atelierSide === 'demo') {
    const d = demo.demoInbound(now);
    if (coreSide === 'demo') {
      add('stripe_residences', d.payments.filter((p) => p.provider !== 'paypal').map(fromPaymentEvent));
      add('paypal', d.payments.filter((p) => p.provider === 'paypal').map(fromPaymentEvent));
      add('beds24', d.beds24.map(fromIntegrationEvent));
      add('resend_core', d.mailCore.map((m) => fromMailEvent(m, 'core')));
    }
    if (atelierSide === 'demo') {
      add('stripe_atelier', d.stripeAtelier.map(fromAtelierStripeEvent));
      add('resend_atelier', d.mailAtelier.map((m) => fromMailEvent(m, 'atelier')));
    }
  }

  const read = async (source: InboundSource, what: string, fn: () => Promise<InboundEventDto[]>) => {
    try {
      add(source, await fn());
    } catch (cause) {
      add(source, fromFailure<number>(cause, what, now));
    }
  };

  if (coreSide === 'unknown') {
    for (const s of ['stripe_residences', 'paypal', 'beds24', 'resend_core'] as const) add(s, unknownState(CORE_UNCONFIGURED, now));
  } else if (coreSide === 'live') {
    const payments = read('paypal', 'the payment inbox (bolagio_payment_events)', async () =>
      must<PaymentEventInboundRow[]>(await core().from('bolagio_payment_events').select('id, provider, provider_event_id, event_type, verification, status, attempts, reference, received_at, processed_at').order('received_at', { ascending: false }).limit(100)).map(fromPaymentEvent)
    );
    await Promise.all([
      payments,
      read('beds24', 'the integration inbox (bolagio_integration_events)', async () =>
        must<IntegrationEventInboundRow[]>(await core().from('bolagio_integration_events').select('id, provider, event_type, external_id, status, received_at, processed_at').eq('provider', 'beds24').order('received_at', { ascending: false }).limit(100)).map(fromIntegrationEvent)
      ),
      read('resend_core', AWAIT.mailEventsCore, async () =>
        must<MailEventInboundRow[]>(await core().from('bolagio_mail_events').select('id, type, provider_message_id, received_at, applied').order('received_at', { ascending: false }).limit(100)).map((m) => fromMailEvent(m, 'core'))
      ),
    ]);
    // One table holds both payment providers: split its count by source for the summary.
    const idx = sources.findIndex((s) => s.source === 'paypal');
    if (idx >= 0 && sources[idx].status.state === 'ok') {
      const paypal = events.filter((e) => e.source === 'paypal').length;
      const stripe = events.filter((e) => e.source === 'stripe_residences').length;
      sources[idx] = { source: 'paypal', status: loaded(paypal, false, now) };
      sources.push({ source: 'stripe_residences', status: loaded(stripe, false, now) });
    } else if (idx >= 0) sources.push({ source: 'stripe_residences', status: sources[idx].status });
  }

  if (atelierSide === 'unknown') {
    add('stripe_atelier', unknownState(ATELIER_UNCONFIGURED, now));
    add('resend_atelier', unknownState(ATELIER_UNCONFIGURED, now));
  } else if (atelierSide === 'live') {
    await Promise.all([
      read('stripe_atelier', 'the Atelier Stripe inbox (atelier.stripe_events)', async () =>
        must<AtelierStripeEventRow[]>(await atelier().from('stripe_events').select('event_id, type, livemode, status, attempts, received_at, updated_at').order('received_at', { ascending: false }).limit(100)).map(fromAtelierStripeEvent)
      ),
      read('resend_atelier', AWAIT.mailEventsAtelier, async () =>
        must<MailEventInboundRow[]>(await atelier().from('email_events').select('id, type, provider_message_id, received_at, applied').order('received_at', { ascending: false }).limit(100)).map((m) => fromMailEvent(m, 'atelier'))
      ),
    ]);
  }

  const order: InboundSource[] = ['stripe_residences', 'paypal', 'beds24', 'resend_core', 'stripe_atelier', 'resend_atelier'];
  sources.sort((a, b) => order.indexOf(a.source) - order.indexOf(b.source));
  return loaded({ events: sortInbound(events), sources }, coreSide === 'demo' || atelierSide === 'demo', now);
}

/* ── Communications: both mail ledgers ────────────────────────────────── */

export interface CommunicationsBoard {
  mails: MailDto[];
  ledgers: { core: LoadState<number>; atelier: LoadState<number> };
}

export async function loadCommunications(now: Date = new Date()): Promise<LoadState<CommunicationsBoard>> {
  const coreSide = coreSource();
  const atelierSide = atelierSource();
  const mails: MailDto[] = [];

  let coreState: LoadState<number>;
  if (coreSide === 'demo') {
    const rows = demo.demoCoreMails(now).map(toCoreMailDto);
    mails.push(...rows);
    coreState = loaded(rows.length, true, now);
  } else if (coreSide === 'unknown') coreState = unknownState(CORE_UNCONFIGURED, now);
  else {
    try {
      const rows = (await coreMails((q) => q, 150)).map(toCoreMailDto);
      mails.push(...rows);
      coreState = loaded(rows.length, false, now);
    } catch (cause) {
      coreState = fromFailure(cause, 'the guest message ledger (bolagio_message_deliveries)', now);
    }
  }

  let atelierState: LoadState<number>;
  if (atelierSide === 'demo') {
    const rows = demo.demoAtelierMails(now).map(toAtelierMailDto);
    mails.push(...rows);
    atelierState = loaded(rows.length, true, now);
  } else if (atelierSide === 'unknown') atelierState = unknownState(ATELIER_UNCONFIGURED, now);
  else {
    try {
      const rows = (await atelierMails((q) => q, 150)).map(toAtelierMailDto);
      mails.push(...rows);
      atelierState = loaded(rows.length, false, now);
    } catch (cause) {
      atelierState = fromFailure(cause, 'the Atelier outbox (atelier.email_outbox)', now);
    }
  }

  mails.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return loaded({ mails, ledgers: { core: coreState, atelier: atelierState } }, coreSide === 'demo' || atelierSide === 'demo', now);
}

/* ── Health ───────────────────────────────────────────────────────────── */

export async function loadHealthCards(now: Date = new Date()): Promise<LoadState<HealthCard[]>> {
  if (coreSource() === 'demo') return loaded(previewHealthCards(), true, now);
  try {
    // collectLiveHealth reports an unconfigured side as `unknown` itself; it never invents green.
    const { collectLiveHealth } = await import('@/lib/ops/health-sources');
    return loaded(await collectLiveHealth(now), false, now);
  } catch (cause) {
    return fromFailure(cause, 'the health probes', now);
  }
}

/* ── Automation Center ────────────────────────────────────────────────── */

export interface BacklogFigures {
  pending: number;
  retrying: number;
  dead: number;
  oldestPendingAt: string | null;
}

/** The application enquiry sender (lib/email/enquiry-sender.ts) and its two delivery kinds. */
export interface MailSenderFigures {
  /** BOLAGIO_ENQUIRY_NOTIFY_VIA: who mails the team about a website enquiry. */
  via: 'app' | 'n8n';
  sender: 'ready' | 'disabled' | 'not_configured' | 'refused';
  /** Why the sender cannot send — variable names only. */
  reason: string | null;
  /** BOLAGIO_MAIL_NOTIFY unset: only guest acknowledgements are sent. */
  ackOnly: boolean;
  /** Booking guests (BOLAGIO_GUEST_MAIL): null when the application writes to them, else why not. */
  guestMailOff: string | null;
  queued: number;
  retrying: number;
  dead: number;
  accepted24h: number;
  lastAcceptedAt: string | null;
}

/** Residences Stripe fees read from the balance transaction (lib/reconciliation/fee-store.ts). */
export interface FeeFigures {
  stripeConfigured: boolean;
  verified: number;
  pending: number;
  gaveUp: number;
  lastVerifiedAt: string | null;
}

/** Pages n8n W3 reported delivered (POST /api/internal/ops/ack). Delivered is not acknowledged. */
export interface PageFigures {
  lastPagedAt: string | null;
  /** Open P0/P1 incidents, and how many of them have had a page delivered. */
  openUrgent: number;
  openUrgentPaged: number;
}

export interface AutomationCenter {
  jobs: JobBoardRow[];
  heartbeats: { core: LoadState<number>; atelier: LoadState<number> };
  backlog: { core: LoadState<BacklogFigures>; atelier: LoadState<BacklogFigures> };
  digest: LoadState<Digest>;
  mailSender: LoadState<MailSenderFigures>;
  fees: LoadState<FeeFigures>;
  pages: LoadState<PageFigures>;
}

const ENQUIRY_KINDS = ['enquiry_ack', 'enquiry_notify'];

async function mailSenderFigures(now: Date): Promise<MailSenderFigures> {
  const config = coreEmailConfig();
  const sender = enquirySenderState(config);
  const guest = guestSenderState(config);
  const since = new Date(now.getTime() - 24 * 60 * 60_000).toISOString();
  const t = () => core().from('bolagio_message_deliveries');
  const [queued, retrying, dead, accepted, last] = await Promise.all([
    count(t().select('id', { count: 'exact' }).in('kind', ENQUIRY_KINDS).in('status', ['pending', 'sending']).limit(1)),
    count(t().select('id', { count: 'exact' }).in('kind', ENQUIRY_KINDS).eq('status', 'failed').eq('retryable', true).limit(1)),
    count(t().select('id', { count: 'exact' }).in('kind', ENQUIRY_KINDS).eq('status', 'failed').eq('retryable', false).limit(1)),
    count(t().select('id', { count: 'exact' }).in('kind', ENQUIRY_KINDS).eq('status', 'sent').gte('sent_at', since).limit(1)),
    t().select('sent_at').in('kind', ENQUIRY_KINDS).eq('status', 'sent').order('sent_at', { ascending: false }).limit(1),
  ]);
  return {
    via: enquiryNotifyVia(),
    sender: sender.state,
    reason: sender.state === 'ready' ? null : sender.reason,
    ackOnly: sender.ackOnly,
    guestMailOff: guest.state === 'ready' ? null : guest.reason,
    queued,
    retrying,
    dead,
    accepted24h: accepted,
    lastAcceptedAt: must<Array<{ sent_at: string | null }>>(last)[0]?.sent_at ?? null,
  };
}

async function feeFigures(): Promise<FeeFigures> {
  const r = () => core().from('bolagio_payment_fee_requests');
  const [pending, gaveUp, verified, last] = await Promise.all([
    count(r().select('payment_ref', { count: 'exact' }).in('state', ['pending', 'fetching']).limit(1)),
    count(r().select('payment_ref', { count: 'exact' }).eq('state', 'gave_up').limit(1)),
    count(core().from('bolagio_payment_fees').select('id', { count: 'exact' }).eq('provider', 'stripe_residences').limit(1)),
    core().from('bolagio_payment_fees').select('recorded_at').order('recorded_at', { ascending: false }).limit(1),
  ]);
  return { stripeConfigured: !stripeConfig().problem, verified, pending, gaveUp, lastVerifiedAt: must<Array<{ recorded_at: string }>>(last)[0]?.recorded_at ?? null };
}

async function pageFigures(): Promise<PageFigures> {
  const i = () => core().from('bolagio_incidents');
  const [rows, last] = await Promise.all([
    i().select('id, last_paged_at').is('resolved_at', null).in('priority', ['P0', 'P1']).limit(500),
    i().select('last_paged_at').not('last_paged_at', 'is', null).order('last_paged_at', { ascending: false }).limit(1),
  ]);
  const open = must<Array<{ id: string; last_paged_at: string | null }>>(rows);
  return { lastPagedAt: must<Array<{ last_paged_at: string }>>(last)[0]?.last_paged_at ?? null, openUrgent: open.length, openUrgentPaged: open.filter((r) => r.last_paged_at).length };
}

async function count(query: Db): Promise<number> {
  const res = await query;
  if (res.error) throw Object.assign(new Error('count failed'), { code: res.error.code });
  return res.count ?? 0;
}

async function coreBacklog(): Promise<BacklogFigures> {
  const t = () => core().from('bolagio_outbox_events');
  const [pending, retrying, dead, oldest] = await Promise.all([
    count(t().select('id', { count: 'exact' }).in('status', ['pending', 'claimed']).limit(1)),
    count(t().select('id', { count: 'exact' }).eq('status', 'failed').limit(1)),
    count(t().select('id', { count: 'exact' }).eq('status', 'exhausted').limit(1)),
    t().select('created_at').in('status', ['pending', 'claimed']).order('created_at').limit(1),
  ]);
  return { pending, retrying, dead, oldestPendingAt: must<Array<{ created_at: string }>>(oldest)[0]?.created_at ?? null };
}

async function atelierBacklog(): Promise<BacklogFigures> {
  const t = () => atelier().from('email_outbox');
  // `next_attempt_at` is named so a database before the operations migration
  // (no `dead` status yet) reads as awaiting infrastructure, not as "0 dead".
  const [pending, retrying, dead, oldest] = await Promise.all([
    count(t().select('id', { count: 'exact' }).in('status', ['pending', 'sending']).limit(1)),
    count(t().select('id', { count: 'exact' }).eq('status', 'failed').limit(1)),
    count(t().select('id, next_attempt_at', { count: 'exact' }).eq('status', 'dead').limit(1)),
    t().select('created_at').in('status', ['pending', 'sending']).order('created_at').limit(1),
  ]);
  return { pending, retrying, dead, oldestPendingAt: must<Array<{ created_at: string }>>(oldest)[0]?.created_at ?? null };
}

export async function loadAutomationCenter(now: Date = new Date()): Promise<AutomationCenter> {
  const coreSide = coreSource();
  const atelierSide = atelierSource();

  let heartbeats: Map<string, HeartbeatRow> | null = new Map();
  const hb: AutomationCenter['heartbeats'] = { core: unknownState(CORE_UNCONFIGURED, now), atelier: unknownState(ATELIER_UNCONFIGURED, now) };
  if (coreSide === 'demo') {
    for (const r of previewHeartbeats(now)) heartbeats.set(r.key, r);
    hb.core = loaded(heartbeats.size, true, now);
    hb.atelier = loaded(0, true, now);
  } else {
    if (coreSide === 'live') {
      try {
        const m = await loadHeartbeats(coreTarget(core() as OpsDb));
        m.forEach((v, k) => heartbeats!.set(k, v));
        hb.core = loaded(m.size, false, now);
      } catch (cause) {
        hb.core = fromFailure(cause, AWAIT.heartbeats, now);
        heartbeats = null;
      }
    } else heartbeats = null;
    if (atelierSide === 'live') {
      try {
        const m = await loadHeartbeats(atelierTarget(atelier() as OpsDb));
        if (heartbeats) m.forEach((v, k) => heartbeats!.set(k, v));
        hb.atelier = loaded(m.size, false, now);
      } catch (cause) {
        hb.atelier = fromFailure(cause, AWAIT.heartbeats, now);
      }
    } else if (atelierSide === 'demo') hb.atelier = loaded(0, true, now);
  }

  // Demo: no prerequisite is checked (nothing runs); live: the same check the scheduler makes.
  const prerequisites: Record<string, string | null> = {};
  if (coreSide !== 'demo') for (const job of JOBS) prerequisites[job.key] = jobPrerequisite(job.key);
  const jobs = jobBoard(JOBS, heartbeats, now, { prerequisites });

  const backlog: AutomationCenter['backlog'] = { core: unknownState(CORE_UNCONFIGURED, now), atelier: unknownState(ATELIER_UNCONFIGURED, now) };
  if (coreSide === 'demo') backlog.core = loaded({ pending: 3, retrying: 1, dead: 1, oldestPendingAt: new Date(now.getTime() - 9 * 60_000).toISOString() }, true, now);
  else if (coreSide === 'live') {
    try {
      backlog.core = loaded(await coreBacklog(), false, now);
    } catch (cause) {
      backlog.core = fromFailure(cause, 'the automation outbox (bolagio_outbox_events)', now);
    }
  }
  if (atelierSide === 'demo') {
    const rows = demo.demoAtelierMails(now);
    const pending = rows.filter((r) => r.status === 'pending' || r.status === 'sending');
    backlog.atelier = loaded({ pending: pending.length, retrying: rows.filter((r) => r.status === 'failed' && r.delivery_state !== 'dead').length, dead: rows.filter((r) => r.delivery_state === 'dead' || r.status === 'dead').length, oldestPendingAt: pending.map((r) => r.created_at).sort()[0] ?? null }, true, now);
  } else if (atelierSide === 'live') {
    try {
      backlog.atelier = loaded(await atelierBacklog(), false, now);
    } catch (cause) {
      backlog.atelier = fromFailure(cause, AWAIT.atelierDead, now);
    }
  }

  let digest: LoadState<Digest>;
  if (coreSide === 'demo') digest = loaded(previewDigest('day', now), true, now);
  else if (coreSide === 'unknown') digest = unknownState(CORE_UNCONFIGURED, now);
  else {
    try {
      const { gatherDigest } = await import('@/lib/ops/digest-sources');
      digest = loaded(await gatherDigest('day', now), false, now);
    } catch (cause) {
      digest = fromFailure(cause, 'the digest sources', now);
    }
  }

  let mailSender: LoadState<MailSenderFigures>;
  let fees: LoadState<FeeFigures>;
  let pages: LoadState<PageFigures>;
  if (coreSide === 'demo') {
    const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
    mailSender = loaded({ via: 'app', sender: 'ready', reason: null, ackOnly: false, guestMailOff: 'BOLAGIO_GUEST_MAIL is not app', queued: 2, retrying: 1, dead: 1, accepted24h: 14, lastAcceptedAt: ago(12) }, true, now);
    fees = loaded({ stripeConfigured: true, verified: 9, pending: 1, gaveUp: 0, lastVerifiedAt: ago(40) }, true, now);
    pages = loaded({ lastPagedAt: ago(25), openUrgent: 1, openUrgentPaged: 1 }, true, now);
  } else if (coreSide === 'unknown') {
    mailSender = unknownState(CORE_UNCONFIGURED, now);
    fees = unknownState(CORE_UNCONFIGURED, now);
    pages = unknownState(CORE_UNCONFIGURED, now);
  } else {
    const settle = async <T,>(work: () => Promise<T>, what: string): Promise<LoadState<T>> => {
      try {
        return loaded(await work(), false, now);
      } catch (cause) {
        return fromFailure(cause, what, now);
      }
    };
    [mailSender, fees, pages] = await Promise.all([
      settle(() => mailSenderFigures(now), 'the enquiry mail ledger (bolagio_message_deliveries)'),
      settle(() => feeFigures(), 'the provider fee store (bolagio_payment_fees, operations migration)'),
      settle(() => pageFigures(), 'incident page delivery (bolagio_incidents.last_paged_at, operations migration)'),
    ]);
  }

  return { jobs, heartbeats: hb, backlog, digest, mailSender, fees, pages };
}

/* ── "Needs a person now" (overview) ──────────────────────────────────── */

export async function loadNeedsPerson(now: Date = new Date()): Promise<NeedsPersonInput> {
  const coreSide = coreSource();
  const atelierSide = atelierSource();
  const zero = (): Record<Priority, number> => ({ P0: 0, P1: 0, P2: 0, P3: 0 });
  const tally = (rows: IncidentRow[]) => rows.reduce((acc, r) => ((acc[r.priority] = (acc[r.priority] ?? 0) + 1), acc), zero());

  const incidents = async (): Promise<NeedsPersonInput['incidents']> => {
    if (coreSide === 'demo') return loaded(tally(demo.demoIncidents(now).filter((r) => !r.resolved_at)), true, now);
    if (coreSide === 'unknown') return unknownState(CORE_UNCONFIGURED, now);
    try {
      return loaded(tally((await loadOpenIncidents(coreTarget(core() as OpsDb))).filter((r) => (PRIORITIES as readonly string[]).includes(r.priority))), false, now);
    } catch (cause) {
      return fromFailure(cause, AWAIT.incidents, now);
    }
  };

  const enquiries = async (): Promise<NeedsPersonInput['enquiriesOverdue']> => {
    if (coreSide === 'demo') return loaded(demo.demoEnquiries(now).filter((r) => toEnquiryListItem(r, now).overdue).length, true, now);
    if (coreSide === 'unknown') return unknownState(CORE_UNCONFIGURED, now);
    try {
      return loaded(await count(core().from('bolagio_enquiries').select('id', { count: 'exact' }).in('status', OPEN_ENQUIRY_STATUSES as string[]).lt('follow_up_at', now.toISOString()).limit(1)), false, now);
    } catch (cause) {
      return fromFailure(cause, AWAIT.enquiries, now);
    }
  };

  const orders = async (): Promise<{ review: NeedsPersonInput['ordersInReview']; partial: NeedsPersonInput['partialRefunds'] }> => {
    const summarise = (rows: Array<Pick<OrderRow, 'status' | 'amount_received_cents' | 'refunded_cents'>>, isDemo: boolean) => {
      const partial = rows.filter((r) => r.status === 'partially_refunded' && remainderCents(r) > 0);
      return {
        review: loaded(rows.filter((r) => r.status === 'requires_review').length, isDemo, now),
        partial: loaded({ orders: partial.length, remainderCents: partial.reduce((n, r) => n + remainderCents(r), 0) }, isDemo, now),
      };
    };
    if (atelierSide === 'demo') return summarise(demo.demoOrders(now), true);
    if (atelierSide === 'unknown') return { review: unknownState(ATELIER_UNCONFIGURED, now), partial: unknownState(ATELIER_UNCONFIGURED, now) };
    try {
      const rows = must<Array<Pick<OrderRow, 'status' | 'amount_received_cents' | 'refunded_cents'>>>(await atelier().from('orders').select('status, amount_received_cents, refunded_cents').in('status', ['requires_review', 'partially_refunded']).limit(1000));
      return summarise(rows, false);
    } catch (cause) {
      const s = fromFailure<never>(cause, 'Atelier orders', now);
      return { review: s, partial: s };
    }
  };

  const deadLetters = async (): Promise<NeedsPersonInput['deadLetters']> => {
    const isDemo = coreSide === 'demo' || atelierSide === 'demo';
    let coreDead: number | null = null;
    let atelierDead: number | null = null;
    if (coreSide === 'demo') coreDead = 1;
    else if (coreSide === 'live') coreDead = await count(core().from('bolagio_outbox_events').select('id', { count: 'exact' }).eq('status', 'exhausted').limit(1)).catch(() => null);
    if (atelierSide === 'demo') atelierDead = demo.demoAtelierMails(now).filter((r) => r.delivery_state === 'dead').length;
    else if (atelierSide === 'live') atelierDead = await count(atelier().from('email_outbox').select('id, next_attempt_at', { count: 'exact' }).eq('status', 'dead').limit(1)).catch(() => null);
    if (coreDead === null && atelierDead === null) {
      return coreSide === 'unknown' && atelierSide === 'unknown' ? unknownState(CORE_UNCONFIGURED, now) : unknownState('Neither outbox could be read.', now);
    }
    return loaded({ core: coreDead, atelier: atelierDead }, isDemo, now);
  };

  const [inc, enq, ord, dl] = await Promise.all([incidents(), enquiries(), orders(), deadLetters()]);
  return { incidents: inc, enquiriesOverdue: enq, ordersInReview: ord.review, partialRefunds: ord.partial, deadLetters: dl };
}

/* ── Atelier orders ───────────────────────────────────────────────────── */

const ORDER_LIST_COLUMNS = 'id, order_number, edition_id, quantity, unit_price_cents, total_cents, currency, vat_rate_bp, status, review_reason, hold_expires_at, livemode, first_name, last_name, locale, amount_received_cents, refunded_cents, paid_at, cancelled_at, reminder_sent_at, created_at, updated_at, editions(title_de, starts_at)';
const ORDER_COLUMNS = `${ORDER_LIST_COLUMNS}, email, stripe_session_id, stripe_payment_intent`;

type JoinedOrder = Omit<OrderRow, 'edition_title' | 'edition_starts_at'> & { editions?: { title_de: string; starts_at: string } | null };
const unjoin = ({ editions, ...o }: JoinedOrder): OrderRow => ({ ...o, edition_title: editions?.title_de ?? null, edition_starts_at: editions?.starts_at ?? null });

export async function loadAtelierOrders(now: Date = new Date()): Promise<LoadState<OrderListItem[]>> {
  const source = atelierSource();
  if (source === 'demo') return loaded(demo.demoOrders(now).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(toOrderListItem), true, now);
  if (source === 'unknown') return unknownState(ATELIER_UNCONFIGURED, now);
  try {
    const rows = must<JoinedOrder[]>(await atelier().from('orders').select(ORDER_LIST_COLUMNS).order('created_at', { ascending: false }).limit(500));
    return loaded(rows.map((r) => toOrderListItem(unjoin({ ...r, email: '', stripe_session_id: null, stripe_payment_intent: null }))), false, now);
  } catch (cause) {
    return fromFailure(cause, 'Atelier orders', now);
  }
}

export interface OrderView {
  order: OrderRow;
  item: OrderListItem;
  tickets: OrderTicketSummary;
  refunds: RefundRow[];
  timeline: OrderTimelineEntry[];
  gaps: string[];
}

const euro = (cents: number) => formatEuro(cents, 'de');

export async function loadAtelierOrder(orderNumber: string, now: Date = new Date()): Promise<LoadState<OrderView | null>> {
  const source = atelierSource();
  if (!isOrderNumber(orderNumber)) return loaded(null, source === 'demo', now);
  if (source === 'unknown') return unknownState(ATELIER_UNCONFIGURED, now);
  if (source === 'demo') {
    const d = demo.demoOrderDetail(now, orderNumber);
    if (!d) return loaded(null, true, now);
    const mails = d.mails.map(toAtelierMailDto);
    return loaded(
      {
        order: d.order,
        item: toOrderListItem(d.order),
        tickets: ticketSummary(d.tickets),
        refunds: d.refunds,
        timeline: orderTimeline({ order: d.order, tickets: d.tickets, refunds: d.refunds, checkins: d.checkins, mails, audit: d.audit, events: d.events, formatCents: euro }),
        gaps: [],
      },
      true,
      now
    );
  }
  try {
    const joined = must<JoinedOrder | null>(await atelier().from('orders').select(ORDER_COLUMNS).eq('order_number', orderNumber).maybeSingle());
    if (!joined) return loaded(null, false, now);
    const order = unjoin(joined);
    const [tickets, refunds, mails, audit, events] = await Promise.all([
      atelier().from('tickets').select('id, seq, status, checked_in_at, checked_in_by, voided_at, void_reason, created_at').eq('order_id', order.id).order('seq'),
      atelier().from('refunds').select('id, stripe_refund_id, amount_cents, status, reason, requested_by, created_at, updated_at').eq('order_id', order.id).order('created_at'),
      optional(async () => (await atelierMails((q) => q.eq('order_id', order.id), 50)).map(toAtelierMailDto)),
      optional(async () => must<OrderAuditRow[]>(await atelier().from('audit_log').select('at, actor, action, detail').eq('entity_id', order.id).order('at').limit(200))),
      optional(async () => must<OrderOpsEventRow[]>(await atelier().from('ops_events').select('id, event_type, origin, status, occurred_at, error_code, provider_ref').eq('subject_ref', orderNumber).order('occurred_at').limit(200))),
    ]);
    const ticketRows = must<TicketRow[]>(tickets);
    const refundRows = must<RefundRow[]>(refunds);
    const ticketIds = ticketRows.map((t) => t.id);
    const checkins = ticketIds.length
      ? await optional(async () => must<CheckinRow[]>(await atelier().from('checkins').select('id, ticket_id, result, operator, at').in('ticket_id', ticketIds).order('at').limit(200)))
      : ({ ok: true, data: [] } as Optional<CheckinRow[]>);
    const gaps: string[] = [];
    const part = <T,>(r: Optional<T>, label: string): T | null => {
      if (r.ok) return r.data;
      gaps.push(r.missing ? `${label} (awaiting infrastructure)` : `${label} (could not be read${r.code ? `, code ${r.code}` : ''})`);
      return null;
    };
    const timeline = orderTimeline({
      order,
      tickets: ticketRows,
      refunds: refundRows,
      checkins: part<CheckinRow[]>(checkins, 'check-ins') ?? [],
      mails: part<MailDto[]>(mails, 'e-mails'),
      audit: part<OrderAuditRow[]>(audit, 'audit log'),
      events: part<OrderOpsEventRow[]>(events, 'system events'),
      formatCents: euro,
    });
    return loaded({ order, item: toOrderListItem(order), tickets: ticketSummary(ticketRows), refunds: refundRows, timeline, gaps }, false, now);
  } catch (cause) {
    return fromFailure(cause, 'Atelier orders', now);
  }
}

/* ── Edition profitability ────────────────────────────────────────────── */

export interface ProfitabilityView {
  figures: Profitability;
  costs: LoadState<EditionCostRow[]>;
  fees: FeeFigure | null;
}

export async function loadEditionProfitability(editionId: string, orders: AdminOrder[], now: Date = new Date()): Promise<LoadState<ProfitabilityView>> {
  const source = atelierSource();
  if (source === 'unknown') return unknownState(ATELIER_UNCONFIGURED, now);
  const input = orders.map((o) => ({ status: o.status, paidAt: o.paidAt, amountReceivedCents: o.amountReceivedCents, refunds: o.refunds.map((r) => ({ status: r.status, amountCents: r.amountCents })) }));
  if (source === 'demo') {
    const costs = demo.demoEditionCosts(now, editionId);
    const fees = demo.demoEditionFees(now, editionId);
    return loaded({ figures: editionProfitability({ orders: input, costs, fees }), costs: loaded(costs, true, now), fees }, true, now);
  }
  let costs: LoadState<EditionCostRow[]>;
  try {
    costs = loaded(must<EditionCostRow[]>(await atelier().from('edition_costs').select('id, category, kind, amount_cents, supplier, document_ref, entered_by, entered_at, note').eq('edition_id', editionId).order('entered_at').limit(500)), false, now);
  } catch (cause) {
    costs = fromFailure(cause, AWAIT.costs, now);
  }
  // No stored, reconciled Stripe fee exists for an edition yet: fees stay "not verified".
  const fees: FeeFigure | null = null;
  return loaded({ figures: editionProfitability({ orders: input, costs: costs.state === 'ok' ? costs.data : null, fees }), costs, fees }, false, now);
}

