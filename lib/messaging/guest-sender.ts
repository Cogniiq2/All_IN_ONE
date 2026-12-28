import 'server-only';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * THE GUEST SENDER — the application writes to booking guests.
 *
 * Runs inside the scheduler job `mail.outbox`, only where
 * BOLAGIO_GUEST_MAIL=app and the core mail transport can send.
 *
 *   claim     the guest events of the outbox, under a lease (SKIP LOCKED);
 *   freshness an event too old to be worth a message is dropped, on record;
 *   prepare   the booking is read again, the message rendered, its ledger
 *             slot claimed (lib/messaging/deliveries.ts);
 *   send      Resend, idempotency key = the delivery id: a retry after a lost
 *             answer returns the first message instead of sending a second;
 *   record    accepted / retry with backoff / given up — then the event is
 *             acknowledged, or put back with the time it is due.
 *
 * Accepted is not delivered: that, a bounce or a complaint is only known from
 * Resend's signed webhook. What was given up is in Control → Automations,
 * where an operator can requeue it.
 *
 * Logs and ops events carry the booking reference, the kind and a code —
 * never an address, a name or a message.
 * ══════════════════════════════════════════════════════════════════════════
 */

import type { BookingLogger } from '@/lib/booking/logger';
import { ackOutboxEvent, completeMessageDelivery, failOutboxEvent, type OutboxEventRow } from '@/lib/booking/commands';
import type { CoreEmailConfig } from '@/lib/email/config';
import { sendViaResend, type OutgoingMail, type ResendTransportConfig, type SendResult } from '@/lib/email/transport';
import type { OpsTarget } from '@/lib/ops/db';
import { recordOpsEvent } from '@/lib/ops/events';
import { supabaseAdmin } from '@/lib/supabase/server';
import { prepareGuestMessage, type PreparedMessage } from './deliveries';
import { guestMailOwner } from './owner';
import type { GuestMailKind } from './templates';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** Which event becomes which message, and how old the event may be. */
export const GUEST_MAIL_EVENTS: Readonly<Record<string, { kind: GuestMailKind; maxAgeMs: number }>> = {
  'booking.confirmed': { kind: 'booking_confirmation', maxAgeMs: 7 * DAY },
  'guest.payment_received': { kind: 'payment_received', maxAgeMs: DAY },
  'guest.payment_failed': { kind: 'payment_failed', maxAgeMs: DAY },
  'guest.hold_expired': { kind: 'hold_expired', maxAgeMs: DAY },
  'guest.cancellation_confirmed': { kind: 'cancellation_confirmed', maxAgeMs: 7 * DAY },
  'guest.refund_completed': { kind: 'refund_completed', maxAgeMs: 7 * DAY },
  // Scheduled: the stay's own dates decide, checked when it is prepared.
  'guest.prearrival_ready': { kind: 'prearrival', maxAgeMs: 14 * DAY },
  'guest.checkin_ready': { kind: 'checkin', maxAgeMs: DAY },
  'guest.checkout_ready': { kind: 'checkout', maxAgeMs: 2 * DAY },
  // Suppressed when prepared until a legal basis is recorded.
  'review.requested': { kind: 'review_request', maxAgeMs: 14 * DAY },
};

const WORKER = 'app.guest-mail';
const LEASE_SECONDS = 180;
const DEFAULT_LIMIT = 20;
/** The job has 20 seconds, shared with the enquiry mail. */
const BUDGET_MS = 9_000;
const IN_PROGRESS_WAIT_MS = 3 * 60_000;

export type GuestSenderState = { state: 'ready' } | { state: 'off' | 'disabled' | 'not_configured' | 'refused'; reason: string };

/** Can it send, and is it meant to? Names variables, never values. */
export function guestSenderState(email: CoreEmailConfig, source: Readonly<Record<string, string | undefined>> = process.env): GuestSenderState {
  if (guestMailOwner(source) !== 'app') return { state: 'off', reason: 'BOLAGIO_GUEST_MAIL is not app' };
  if (email.refusals.length) return { state: 'refused', reason: email.refusals.join('; ').slice(0, 300) };
  if (email.transport.transport !== 'resend') return { state: 'disabled', reason: 'BOLAGIO_MAIL_TRANSPORT is not resend' };
  if (!email.transport.resendApiKey) return { state: 'not_configured', reason: 'RESEND_API_KEY not set' };
  if (!email.transport.from) return { state: 'not_configured', reason: 'BOLAGIO_MAIL_FROM not set' };
  return { state: 'ready' };
}

export interface GuestSenderDeps {
  email: CoreEmailConfig;
  logger: BookingLogger;
  ops: OpsTarget | null;
  send?: (config: ResendTransportConfig, mail: OutgoingMail) => Promise<SendResult>;
  now?: () => Date;
  limit?: number;
}

export interface GuestSenderResult {
  guestClaimed: number;
  guestAccepted: number;
  guestRetrying: number;
  guestFailed: number;
  /** Not sent on purpose: no longer true, too old, or outside the allow-list. */
  guestNotSent: number;
  /** Sends whose outcome was never recorded and can no longer be retried safely. */
  guestUnconfirmed: number;
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabaseAdmin().rpc(name, args);
  if (error) throw error;
  return data as T;
}

/** An operator who requeues a message decided that it should still go out. */
async function requeuedByOperator(eventId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin().from('bolagio_message_deliveries').select('id').eq('outbox_event_id', eventId).not('requeued_at', 'is', null).limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

type Verdict = 'accepted' | 'retrying' | 'failed' | 'not_sent';

/**
 * Drain one batch. Throws only when the claim itself fails. One event that
 * throws goes back to the outbox and the next is still tried.
 */
export async function drainGuestMail(deps: GuestSenderDeps): Promise<GuestSenderResult> {
  const result: GuestSenderResult = { guestClaimed: 0, guestAccepted: 0, guestRetrying: 0, guestFailed: 0, guestNotSent: 0, guestUnconfirmed: 0 };
  if (guestSenderState(deps.email).state !== 'ready') return result;
  const now = deps.now ?? (() => new Date());
  const started = Date.now();

  result.guestUnconfirmed = Number(await rpc<number>('bolagio_settle_unconfirmed_deliveries', {})) || 0;
  const events = (await rpc<OutboxEventRow[]>('bolagio_claim_outbox_events_for', {
    p_worker: WORKER,
    p_limit: Math.max(1, Math.min(50, deps.limit ?? DEFAULT_LIMIT)),
    p_lease_seconds: LEASE_SECONDS,
    p_event_types: Object.keys(GUEST_MAIL_EVENTS),
    p_event_families: [],
  })) ?? [];
  result.guestClaimed = events.length;

  for (const event of events) {
    if (Date.now() - started > BUDGET_MS) {
      await defer(event.id, now(), 'time budget used').catch(() => undefined);
      continue;
    }
    let verdict: Verdict;
    try {
      verdict = await handle(event, deps, now());
    } catch (cause) {
      deps.logger.error('message.delivery', cause, { reference: event.reference ?? undefined, eventType: event.event_type, outcome: 'sender_failed' });
      await failOutboxEvent(event.id, WORKER, cause instanceof Error ? cause.name : 'unknown').catch(() => undefined);
      verdict = 'retrying';
    }
    if (verdict === 'accepted') result.guestAccepted += 1;
    else if (verdict === 'retrying') result.guestRetrying += 1;
    else if (verdict === 'failed') result.guestFailed += 1;
    else result.guestNotSent += 1;
  }
  return result;
}

function defer(eventId: string, until: Date, reason: string): Promise<boolean> {
  return rpc<boolean>('bolagio_defer_outbox_event', { p_id: eventId, p_worker: WORKER, p_until: until.toISOString(), p_reason: reason });
}

async function handle(event: OutboxEventRow, deps: GuestSenderDeps, now: Date): Promise<Verdict> {
  const spec = GUEST_MAIL_EVENTS[event.event_type];
  const reference = event.reference;
  if (!spec || !reference) {
    await ackOutboxEvent(event.id, WORKER);
    return 'not_sent';
  }

  if (now.getTime() - Date.parse(event.created_at) > spec.maxAgeMs && !(await requeuedByOperator(event.id))) {
    await report(deps, event, spec.kind, 'skipped', { code: 'TOO_OLD' });
    await ackOutboxEvent(event.id, WORKER);
    return 'not_sent';
  }

  const payload = event.payload ?? {};
  const prepared = await prepareGuestMessage(
    {
      kind: spec.kind,
      reference,
      outboxEventId: event.id,
      ...(typeof payload.sequence === 'number' ? { sequence: payload.sequence } : {}),
      ...(typeof payload.amountCents === 'number' ? { refundCents: payload.amountCents } : {}),
    },
    deps.logger
  );

  switch (prepared.outcome) {
    case 'claimed':
      return send(event, spec.kind, prepared, deps, now);
    case 'in_progress':
      await defer(event.id, new Date(now.getTime() + IN_PROGRESS_WAIT_MS), 'another run is sending it');
      return 'retrying';
    case 'backoff':
      await defer(event.id, new Date(prepared.nextAttemptAt), 'waiting for the next attempt');
      return 'retrying';
    case 'not_retryable':
      await report(deps, event, spec.kind, 'dead', { code: 'NOT_RETRYABLE', deliveryId: prepared.deliveryId });
      await ackOutboxEvent(event.id, WORKER);
      return 'failed';
    case 'suppressed':
      await report(deps, event, spec.kind, 'skipped', { code: 'NO_LONGER_TRUE' });
      await ackOutboxEvent(event.id, WORKER);
      return 'not_sent';
    default: // already_sent, unknown_reference
      await ackOutboxEvent(event.id, WORKER);
      return 'not_sent';
  }
}

async function send(
  event: OutboxEventRow,
  kind: GuestMailKind,
  prepared: { deliveryId: string; message: PreparedMessage },
  deps: GuestSenderDeps,
  now: Date
): Promise<Verdict> {
  const { deliveryId, message } = prepared;
  const transport = deps.send ?? ((config, mail) => sendViaResend(config, mail));
  const sent = await transport(deps.email.transport, {
    to: message.to,
    subject: message.subject,
    html: message.html,
    text: message.text,
    ...(message.replyTo ? { replyTo: message.replyTo } : {}),
    idempotencyKey: deliveryId,
    tags: { division: 'residences', kind },
  });

  // A completion that cannot be written leaves the lease to lapse: the message
  // is asked for again under the same key, which sends nothing twice.
  if (sent.accepted) {
    await completeMessageDelivery({ id: deliveryId, outcome: 'sent', provider: 'resend', providerMessageId: sent.providerMessageId ?? undefined });
    await ackOutboxEvent(event.id, WORKER);
    await report(deps, event, kind, 'ok', { deliveryId, providerRef: sent.providerMessageId });
    return 'accepted';
  }
  if (sent.reason === 'recipient_not_allowed') {
    await completeMessageDelivery({ id: deliveryId, outcome: 'skipped', provider: 'resend', error: 'recipient outside BOLAGIO_MAIL_ALLOWED_RECIPIENTS (not sent)' });
    await ackOutboxEvent(event.id, WORKER);
    await report(deps, event, kind, 'skipped', { code: 'RECIPIENT_NOT_ALLOWED', deliveryId });
    return 'not_sent';
  }
  await completeMessageDelivery({ id: deliveryId, outcome: 'failed', provider: 'resend', error: sent.reason, retryable: sent.retry });
  const code = sent.reason.replace(/[^A-Za-z0-9]+/g, '_').toUpperCase().slice(0, 60) || 'SEND_FAILED';
  if (sent.retry) {
    // The ledger holds the backoff and the attempt limit; the next claim asks it.
    await defer(event.id, now, sent.reason);
    await report(deps, event, kind, 'retrying', { code, deliveryId });
    return 'retrying';
  }
  await ackOutboxEvent(event.id, WORKER);
  await report(deps, event, kind, 'dead', { code, deliveryId });
  return 'failed';
}

type ReportStatus = 'ok' | 'skipped' | 'retrying' | 'dead';
const EVENT_TYPE = { ok: 'mail.accepted', skipped: 'mail.skipped', retrying: 'mail.failed', dead: 'mail.dead' } as const;

async function report(
  deps: GuestSenderDeps,
  event: OutboxEventRow,
  kind: GuestMailKind,
  status: ReportStatus,
  detail: { code?: string; deliveryId?: string; providerRef?: string | null }
): Promise<void> {
  deps.logger.info('message.delivery', { reference: event.reference ?? undefined, eventType: kind, outcome: status, ...(detail.code ? { errorCode: detail.code } : {}) });
  if (!deps.ops) return;
  await recordOpsEvent(deps.ops, {
    eventType: EVENT_TYPE[status],
    division: 'residences',
    subjectType: 'booking',
    subjectRef: event.reference ?? undefined,
    origin: 'app',
    component: 'mail.guest-sender',
    status,
    ...(detail.deliveryId ? { deliveryRef: detail.deliveryId } : {}),
    ...(status === 'ok' ? { providerRef: detail.providerRef } : { errorCode: detail.code }),
  });
}
