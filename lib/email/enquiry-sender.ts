/**
 * ══════════════════════════════════════════════════════════════════════════
 * THE ENQUIRY SENDER — the application drains the enquiry deliveries.
 *
 * `bolagio_enquiry_record` queues two deliveries per website enquiry: the
 * guest acknowledgement (`enquiry_ack`) and the team notification
 * (`enquiry_notify`). With BOLAGIO_ENQUIRY_NOTIFY_VIA=app this module sends
 * them; with the default (n8n) they are recorded `skipped` and n8n mails the
 * team as before (lib/enquiry/notify-via.ts). Run by the scheduler job
 * `mail.outbox` (lib/ops/jobs.ts).
 *
 *   claim     bolagio_claim_enquiry_deliveries: a lease + FOR UPDATE SKIP
 *             LOCKED, so two runs never send the same row; only rows of
 *             enquiries routed to the application;
 *   render    lib/email/templates/enquiry.ts, from the ledger row (the
 *             guest's free-text message never leaves the database);
 *   send      lib/email/transport.ts, idempotency key = the delivery id, so
 *             a retry after a lost response cannot send twice;
 *   record    bolagio_complete_message_delivery: accepted, failed_retryable
 *             with backoff, dead after max_attempts (the database decides).
 *
 * Nothing is claimed while the transport cannot send (disabled, not
 * configured, refused): the rows wait as `queued` and Control says why. With
 * no team address (BOLAGIO_MAIL_NOTIFY) only acknowledgements are claimed.
 * Outside production the allow-list applies; an address outside it is
 * recorded `skipped` ("not sent"), never retried.
 *
 * The team notification's Reply-To is the enquirer; the acknowledgement's is
 * the configured default. Logs and ops events carry the ENQ- reference, the
 * kind and a code — never an address, a name or a message.
 * ══════════════════════════════════════════════════════════════════════════
 */

import type { OpsTarget } from '@/lib/ops/db';
import { recordOpsEvent } from '@/lib/ops/events';
import type { CoreEmailConfig } from './config';
import {
  enquiryAcknowledgement,
  enquiryNotification,
  GALLERY_ENQUIRY_KINDS,
  RESIDENCE_ENQUIRY_KINDS,
  type EnquiryEmailInput,
  type RenderedEnquiryEmail,
} from './templates/enquiry';
import { sendViaResend, type OutgoingMail, type ResendTransportConfig, type SendResult } from './transport';

export const ENQUIRY_DELIVERY_KINDS = ['enquiry_ack', 'enquiry_notify'] as const;
export type EnquiryDeliveryKind = (typeof ENQUIRY_DELIVERY_KINDS)[number];

/** The one method used: `supabase.rpc(name, args)`. */
export interface SenderDb {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
}

export type SenderState =
  | { state: 'ready'; ackOnly: boolean }
  | { state: 'disabled' | 'not_configured' | 'refused'; ackOnly: boolean; reason: string };

/** Can the sender send at all? Names variables, never values. */
export function enquirySenderState(email: CoreEmailConfig): SenderState {
  const ackOnly = !email.notify;
  if (email.refusals.length) return { state: 'refused', ackOnly, reason: email.refusals.join('; ').slice(0, 300) };
  if (email.transport.transport !== 'resend') return { state: 'disabled', ackOnly, reason: 'BOLAGIO_MAIL_TRANSPORT is not resend' };
  if (!email.transport.resendApiKey || !email.transport.from) {
    return { state: 'not_configured', ackOnly, reason: !email.transport.resendApiKey ? 'RESEND_API_KEY not set' : 'BOLAGIO_MAIL_FROM not set' };
  }
  return { state: 'ready', ackOnly };
}

export interface ClaimedDelivery {
  delivery_id: string;
  kind: string;
  attempt: number;
  max_attempts: number;
  reference: string;
  locale: string | null;
  enquiry: Record<string, unknown> | null;
}

export interface EnquirySenderDeps {
  db: SenderDb;
  email: CoreEmailConfig;
  /** Where ops events go; null in tests that do not care. */
  ops: OpsTarget | null;
  send?: (config: ResendTransportConfig, mail: OutgoingMail) => Promise<SendResult>;
  worker?: string;
  limit?: number;
  leaseSeconds?: number;
  siteUrl?: string;
}

export interface EnquirySenderResult {
  state: SenderState['state'];
  claimed: number;
  accepted: number;
  retrying: number;
  failed: number;
  notSent: number;
}

class SenderFailure extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = code;
  }
}

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

const KINDS = [...RESIDENCE_ENQUIRY_KINDS, ...GALLERY_ENQUIRY_KINDS] as readonly string[];
const INTENTS = ['purchase', 'interest', 'question', 'general'] as const;

/**
 * The claimed ledger row → the template input. Throws SenderFailure on a row
 * the templates cannot render (an unknown kind): that is not worth retrying.
 */
export function emailInputFromLedger(enquiry: Record<string, unknown>, siteUrl?: string): { input: EnquiryEmailInput; test: boolean; environment: string } {
  const division = enquiry.division === 'galerie' ? 'galerie' : enquiry.division === 'residences' ? 'residences' : null;
  const kind = str(enquiry.kind);
  const reference = str(enquiry.reference);
  if (!division || !kind || !KINDS.includes(kind) || !reference) throw new SenderFailure('UNRENDERABLE_ENQUIRY');
  const details = rec(enquiry.details) ?? {};
  const environment = str(details.environment) ?? 'unknown';
  const test = details.test !== false;

  const residence = rec(details.residence);
  const stay = rec(details.stay);
  const tenancy = rec(details.tenancy);
  const payment = rec(details.payment);
  const artwork = rec(details.artwork);
  const intent = str(details.intent);

  const input: EnquiryEmailInput = {
    reference,
    division,
    kind: kind as EnquiryEmailInput['kind'],
    locale: enquiry.locale === 'en' ? 'en' : 'de',
    name: str(enquiry.name) ?? '',
    email: str(enquiry.email) ?? undefined,
    receivedAt: str(enquiry.received_at) ?? new Date().toISOString(),
    residence: residence && str(residence.name) ? { name: str(residence.name) as string, kind: residence.kind === 'commercial' ? 'commercial' : 'apartment' } : null,
    stay: stay
      ? { arrival: str(stay.arrival), departure: str(stay.departure), nights: num(stay.nights), guests: num(stay.guests), bedroomPackage: str(stay.bedroomPackage) }
      : null,
    tenancy: tenancy
      ? {
          interest: str(tenancy.interest),
          partyType: str(tenancy.partyType),
          company: str(tenancy.company),
          desiredStart: str(tenancy.desiredStart),
          timing: str(tenancy.timing),
          expectedDuration: str(tenancy.expectedDuration),
          request: str(tenancy.request),
        }
      : null,
    preferredPayment: payment ? str(payment.preferredMethod) : null,
    intent: intent && (INTENTS as readonly string[]).includes(intent) ? (intent as EnquiryEmailInput['intent']) : null,
    artwork: artwork && str(artwork.title) ? { title: str(artwork.title) as string, artist: str(artwork.artist) } : null,
    hasMessage: enquiry.has_message === true,
    ...(siteUrl ? { siteUrl } : {}),
  };
  return { input, test, environment };
}

function render(kind: EnquiryDeliveryKind, enquiry: Record<string, unknown>, siteUrl?: string): RenderedEnquiryEmail {
  const { input, test, environment } = emailInputFromLedger(enquiry, siteUrl);
  if (kind === 'enquiry_notify') return enquiryNotification(input, { environment, test });
  return enquiryAcknowledgement(test ? { ...input, banner: `TEST · ${environment}` } : input);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseRows(data: unknown): ClaimedDelivery[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((raw) => {
    const r = rec(raw);
    if (!r || typeof r.delivery_id !== 'string' || !UUID.test(r.delivery_id) || typeof r.kind !== 'string' || typeof r.reference !== 'string') return [];
    return [
      {
        delivery_id: r.delivery_id,
        kind: r.kind,
        attempt: num(r.attempt) ?? 1,
        max_attempts: num(r.max_attempts) ?? 5,
        reference: r.reference,
        locale: str(r.locale),
        enquiry: rec(r.enquiry),
      },
    ];
  });
}

/** `code` is what an ops event and Control show: letters, digits, underscores. */
type Completion =
  | { outcome: 'sent'; providerMessageId: string | null }
  | { outcome: 'skipped'; error: string; code: string }
  | { outcome: 'failed'; error: string; code: string; retry: boolean };

async function complete(db: SenderDb, id: string, c: Completion): Promise<void> {
  const { error } = await db.rpc('bolagio_complete_message_delivery', {
    p_id: id,
    p_outcome: c.outcome,
    p_provider: 'resend',
    p_provider_message_id: c.outcome === 'sent' ? c.providerMessageId : null,
    p_error: c.outcome === 'sent' ? null : c.error,
    p_retryable: c.outcome === 'failed' ? c.retry : false,
  });
  // The lease lapses and the row is claimed again (same idempotency key: no second mail).
  if (error) throw new SenderFailure('COMPLETE_FAILED');
}

async function deliverOne(
  row: ClaimedDelivery,
  deps: EnquirySenderDeps,
  send: (config: ResendTransportConfig, mail: OutgoingMail) => Promise<SendResult>,
): Promise<Completion> {
  const kind = row.kind as EnquiryDeliveryKind;
  let rendered: RenderedEnquiryEmail;
  try {
    if (!(ENQUIRY_DELIVERY_KINDS as readonly string[]).includes(kind) || !row.enquiry) throw new SenderFailure('UNRENDERABLE_ENQUIRY');
    rendered = render(kind, row.enquiry, deps.siteUrl);
  } catch (cause) {
    // A row the templates cannot render will not render on a retry either.
    const code = cause instanceof SenderFailure ? cause.code : 'RENDER_FAILED';
    return { outcome: 'failed', error: code, code, retry: false };
  }

  const to = kind === 'enquiry_ack' ? str(row.enquiry.email) : (deps.email.notify ?? null);
  if (!to) return kind === 'enquiry_ack' ? { outcome: 'skipped', error: 'no recipient', code: 'NO_RECIPIENT' } : { outcome: 'skipped', error: 'BOLAGIO_MAIL_NOTIFY not set', code: 'NOTIFY_NOT_SET' };

  const correlation = str(row.enquiry.correlation_id);
  const division = str(row.enquiry.division);
  const sent = await send(deps.email.transport, {
    to,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    // Team notification: "Reply" writes to the enquirer. Acknowledgement: the configured default.
    ...(kind === 'enquiry_notify' && rendered.replyTo ? { replyTo: rendered.replyTo } : {}),
    idempotencyKey: row.delivery_id,
    tags: { ...(division ? { division } : {}), kind },
    ...(correlation && UUID.test(correlation) ? { correlationId: correlation } : {}),
  });
  if (sent.accepted) return { outcome: 'sent', providerMessageId: sent.providerMessageId };
  if (sent.reason === 'recipient_not_allowed') {
    return { outcome: 'skipped', error: 'recipient outside BOLAGIO_MAIL_ALLOWED_RECIPIENTS (not sent)', code: 'RECIPIENT_NOT_ALLOWED' };
  }
  const code = sent.reason.replace(/[^A-Za-z0-9]+/g, '_').toUpperCase().slice(0, 60) || 'SEND_FAILED';
  return { outcome: 'failed', error: sent.reason, code, retry: sent.retry };
}

/**
 * Drain one batch. Throws only when the claim itself fails (the job then
 * fails and its heartbeat says so); a failing message is recorded on its row.
 */
export async function drainEnquiryDeliveries(deps: EnquirySenderDeps): Promise<EnquirySenderResult> {
  const sender = enquirySenderState(deps.email);
  const result: EnquirySenderResult = { state: sender.state, claimed: 0, accepted: 0, retrying: 0, failed: 0, notSent: 0 };
  if (sender.state !== 'ready') return result;

  const kinds: EnquiryDeliveryKind[] = sender.ackOnly ? ['enquiry_ack'] : ['enquiry_ack', 'enquiry_notify'];
  const { data, error } = await deps.db.rpc('bolagio_claim_enquiry_deliveries', {
    p_worker: (deps.worker ?? 'app.mail.outbox').slice(0, 60),
    p_limit: Math.max(1, Math.min(50, deps.limit ?? 20)),
    p_lease_seconds: deps.leaseSeconds ?? 120,
    p_kinds: kinds,
  });
  if (error) throw new SenderFailure('CLAIM_FAILED');
  const rows = parseRows(data);
  result.claimed = rows.length;
  const send = deps.send ?? ((config, mail) => sendViaResend(config, mail));

  for (const row of rows) {
    const completion = await deliverOne(row, deps, send);
    await complete(deps.db, row.delivery_id, completion);
    const dead = completion.outcome === 'failed' && (!completion.retry || row.attempt >= row.max_attempts);
    if (completion.outcome === 'sent') result.accepted++;
    else if (completion.outcome === 'skipped') result.notSent++;
    else if (dead) result.failed++;
    else result.retrying++;

    if (deps.ops) {
      const correlation = str(row.enquiry?.correlation_id);
      await recordOpsEvent(deps.ops, {
        eventType: completion.outcome === 'sent' ? 'mail.accepted' : completion.outcome === 'skipped' ? 'mail.skipped' : dead ? 'mail.dead' : 'mail.failed',
        division: row.enquiry?.division === 'galerie' ? 'galerie' : 'residences',
        subjectType: 'enquiry',
        subjectRef: row.reference,
        origin: 'app',
        component: 'mail.enquiry-sender',
        status: completion.outcome === 'sent' ? 'ok' : completion.outcome === 'skipped' ? 'skipped' : dead ? 'dead' : 'retrying',
        attempt: row.attempt,
        deliveryRef: row.delivery_id,
        ...(correlation && UUID.test(correlation) ? { correlationId: correlation } : {}),
        ...(completion.outcome === 'sent' ? { providerRef: completion.providerMessageId } : { errorCode: completion.code }),
      });
    }
  }
  return result;
}
