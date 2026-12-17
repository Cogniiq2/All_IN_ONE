/**
 * ══════════════════════════════════════════════════════════════════════════
 * The Atelier outbox drain — the decisions, without the database.
 *
 * lib/atelier/email/outbox.ts supplies the store (Supabase) and `prepare`
 * (render from the database); this module decides what happens to each row.
 * Pure apart from the injected functions, so every branch is unit-tested
 * (tests/atelier/email-outbox.test.ts).
 *
 *   prepare → 'send'     → transport → accepted   → sent / delivery_state accepted
 *                                     → retryable  → failed_retryable + backoff … dead
 *                                     → permanent  → dead (operator decides a resend)
 *                                     → disabled   → waits (queued), no attempt counted
 *                                     → not allowed (staging allowlist) → suppressed
 *           → 'nothing'  → suppressed, with the reason   (a genuine "nothing to send")
 *           → 'blocked'  → failed_retryable + backoff     (visible: e.g. no notify address)
 *           → throws     → failed_retryable + backoff     (A-03: a transient error is
 *                                                          NEVER a suppression)
 *
 * The provider is only ever asked once per claim; the claim is a
 * compare-and-set in the store, so two drains never send the same row.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { MAX_SEND_ATTEMPTS, nextAttemptAt, type DeliveryState } from '@/lib/email/delivery';
import type { OutgoingMail, SendResult } from '@/lib/email/transport';

export const OUTBOX_KINDS = [
  'order_confirmation',
  'payment_received_pending',
  'reminder',
  'schedule_change',
  'event_cancelled',
  'cancellation_accepted',
  'refund_pending',
  'refund_confirmation',
  'waitlist_joined',
  'waitlist_opening',
  'waitlist_next_evening',
  'enquiry_receipt',
  'enquiry_notification',
  'order_review',
  'internal_alert',
  'thank_you',
] as const;
export type OutboxKind = (typeof OUTBOX_KINDS)[number];

export interface OutboxRow {
  id: string;
  kind: string;
  status: string;
  attempts: number;
  order_id: string | null;
  ref_id: string | null;
  note: string | null;
  created_at: string;
  claimed_at: string | null;
  next_attempt_at?: string | null;
  delivery_state?: DeliveryState | null;
}

export type Prepared =
  | { outcome: 'send'; mail: OutgoingMail }
  /** A genuine "nothing to send" (order no longer paid, stale, …): suppressed with this reason. */
  | { outcome: 'nothing'; reason: string }
  /** Cannot be sent until someone acts (missing notify address, malformed note): visible failure. */
  | { outcome: 'blocked'; reason: string };

export interface OutboxStore {
  candidates(now: Date, limit: number): Promise<OutboxRow[]>;
  /** Compare-and-set claim; null when another drain was first. */
  claim(row: OutboxRow, now: Date): Promise<OutboxRow | null>;
  /** Throws when the write fails. */
  update(id: string, patch: Record<string, unknown>): Promise<void>;
}

export interface OutboxDeps {
  prepare(row: OutboxRow): Promise<Prepared>;
  send(mail: OutgoingMail): Promise<SendResult>;
  now(): Date;
}

export interface DrainResult {
  sent: number;
  deferred: number;
  failed: number;
  suppressed: number;
  dead: number;
  /** Rows whose outcome could not be written back (they will be reclaimed). */
  errors: number;
}

/** A failed row is retried after backoff; after the last attempt it is dead (P1 for an operator). */
export function failurePatch(row: OutboxRow, reason: string, now: Date, countsAsAttempt = true): Record<string, unknown> {
  const attempts = row.attempts + (countsAsAttempt ? 1 : 0);
  if (attempts >= MAX_SEND_ATTEMPTS) {
    return { status: 'dead', delivery_state: 'dead', attempts, last_error: reason, next_attempt_at: null, claimed_at: null };
  }
  return { status: 'failed', delivery_state: 'failed_retryable', attempts, last_error: reason, next_attempt_at: nextAttemptAt(attempts, now), claimed_at: null };
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * A-28 — mail that is no longer worth sending. With the transport disabled
 * and no cron, rows queue up; when sending is switched on they must not go
 * out as a stale backlog ("Morgen Abend…" a week after the evening).
 * Returns the suppression reason, or null when the row is still timely.
 */
export function staleReason(kind: string, t: { createdAt: string; startsAt?: string | null; endsAt?: string | null }, now: Date): string | null {
  const age = now.getTime() - Date.parse(t.createdAt);
  const started = t.startsAt ? now.getTime() >= Date.parse(t.startsAt) : false;
  const sinceEnd = t.endsAt ? now.getTime() - Date.parse(t.endsAt) : null;
  switch (kind) {
    case 'reminder':
      return started ? 'stale:event_started' : null;
    case 'schedule_change':
      return started ? 'stale:event_started' : null;
    case 'waitlist_opening':
    case 'waitlist_next_evening':
      if (started) return 'stale:event_started';
      return age > DAY ? 'stale:offer_window_passed' : null;
    case 'waitlist_joined':
    case 'enquiry_receipt':
      return age > 7 * DAY ? 'stale:acknowledgement_too_late' : null;
    case 'thank_you':
      if (sinceEnd !== null && sinceEnd > 3 * DAY) return 'stale:thank_you_too_late';
      return age > 3 * DAY ? 'stale:thank_you_too_late' : null;
    case 'refund_pending':
      return age > 14 * DAY ? 'stale:refund_pending_notice' : null;
    default:
      // Confirmations, cancellations, refunds and internal mail never expire.
      return null;
  }
}

export async function drainOutbox(store: OutboxStore, deps: OutboxDeps, opts: { limit?: number } = {}): Promise<DrainResult> {
  const result: DrainResult = { sent: 0, deferred: 0, failed: 0, suppressed: 0, dead: 0, errors: 0 };
  const candidates = await store.candidates(deps.now(), opts.limit ?? 20);

  for (const candidate of candidates) {
    const claimed = await store.claim(candidate, deps.now());
    if (!claimed) continue;

    let patch: Record<string, unknown>;
    let prepared: Prepared;
    try {
      prepared = await deps.prepare(claimed);
    } catch (cause) {
      prepared = { outcome: 'blocked', reason: `transient:${cause instanceof Error ? cause.message.slice(0, 120) : 'unknown'}` };
    }

    if (prepared.outcome === 'nothing') {
      patch = { status: 'suppressed', delivery_state: 'suppressed', last_error: prepared.reason, next_attempt_at: null, claimed_at: null };
      result.suppressed += 1;
    } else if (prepared.outcome === 'blocked') {
      patch = failurePatch(claimed, prepared.reason, deps.now());
      if (patch.status === 'dead') result.dead += 1;
      else result.failed += 1;
    } else {
      const sent = await deps.send(prepared.mail);
      const now = deps.now();
      if (sent.accepted) {
        patch = {
          status: 'sent',
          delivery_state: 'accepted',
          sent_at: now.toISOString(),
          provider_id: sent.providerMessageId,
          provider_message_id: sent.providerMessageId,
          attempts: claimed.attempts + 1,
          last_error: null,
          next_attempt_at: null,
        };
        result.sent += 1;
      } else if (sent.reason === 'transport_disabled' || sent.reason === 'transport_not_configured') {
        // Not an attempt: nothing left this server. The row waits, visibly.
        patch = { status: 'pending', delivery_state: 'queued', last_error: sent.reason, claimed_at: null, next_attempt_at: new Date(now.getTime() + 15 * 60_000).toISOString() };
        result.deferred += 1;
      } else if (sent.reason === 'recipient_not_allowed') {
        // Staging allowlist: a deliberate refusal, never retried.
        patch = { status: 'suppressed', delivery_state: 'suppressed', last_error: sent.reason, attempts: claimed.attempts, next_attempt_at: null, claimed_at: null };
        result.suppressed += 1;
      } else if (sent.retry) {
        patch = failurePatch(claimed, sent.reason, now);
        if (patch.status === 'dead') result.dead += 1;
        else result.failed += 1;
      } else {
        // A permanent refusal (400/422): retrying the same message cannot help.
        patch = { status: 'dead', delivery_state: 'dead', attempts: claimed.attempts + 1, last_error: sent.reason, next_attempt_at: null, claimed_at: null };
        result.dead += 1;
      }
    }

    try {
      await store.update(claimed.id, patch);
    } catch {
      // The row stays `sending` and is reclaimed after the lease; a re-send
      // carries the same Idempotency-Key, so the provider returns the first id.
      result.errors += 1;
    }
  }
  return result;
}
