/**
 * ══════════════════════════════════════════════════════════════════════════
 * DELIVERY STATES — one vocabulary for every mail ledger.
 *
 * Shared by `bolagio_message_deliveries.delivery_state` (core) and
 * `atelier.email_outbox.delivery_state` (Atelier); the database check
 * constraints use exactly these values (docs/platform-audit/07 §7.3).
 *
 *   queued → processing → accepted ─→ delivered
 *                │            ├─→ delayed (open; re-evaluated)
 *                │            ├─→ bounced     (terminal)
 *                │            ├─→ complained  (terminal)
 *                │            └─→ unconfirmed (no webhook in 48 h; operator)
 *                └─→ failed_retryable → (backoff) … → dead (terminal)
 *   queued → suppressed (terminal; nothing to send / suppression list)
 *
 * "accepted" is the ONLY state a provider's 2xx yields. Delivery is known
 * only from a delivery event. Provider events are applied monotonically:
 * a late `email.sent` never moves a delivered message back to accepted,
 * and a terminal state absorbs everything after it.
 *
 * Pure; import-safe anywhere.
 * ══════════════════════════════════════════════════════════════════════════
 */

export const DELIVERY_STATES = [
  'queued',
  'processing',
  'accepted',
  'delivered',
  'delayed',
  'bounced',
  'complained',
  'suppressed',
  'failed_retryable',
  'dead',
  'unconfirmed',
] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];

export function isDeliveryState(value: unknown): value is DeliveryState {
  return typeof value === 'string' && (DELIVERY_STATES as readonly string[]).includes(value);
}

const TERMINAL: readonly DeliveryState[] = ['bounced', 'complained', 'suppressed', 'dead'];

/** A terminal state never changes again (a resend is a NEW delivery row, `resend_of`). */
export function isTerminal(state: DeliveryState | null | undefined): boolean {
  return state != null && TERMINAL.includes(state);
}

/**
 * Progress rank of the non-terminal states. A provider event applies when it
 * moves the row forward. `unconfirmed` sits between accepted and delayed: it
 * is our own guess ("no news for 48 h"), and any provider news beats it.
 */
const RANK: Record<Exclude<DeliveryState, 'bounced' | 'complained' | 'suppressed' | 'dead'>, number> = {
  queued: 0,
  processing: 1,
  failed_retryable: 1,
  accepted: 2,
  unconfirmed: 2.5,
  delayed: 3,
  delivered: 4,
};

export interface AppliedState {
  state: DeliveryState | null;
  /** True when the incoming state changed the row. */
  applied: boolean;
  /** Why an event was not applied — for the event row, never shown to guests. */
  reason?: 'terminal' | 'not_forward' | 'same';
}

/**
 * Apply a provider-derived state to the current one, monotonically.
 *
 *   - current terminal          → unchanged (terminal absorbs)
 *   - incoming terminal         → applied (bounce/complaint/failure end the row)
 *   - incoming ranks higher     → applied (delivered beats delayed beats accepted)
 *   - otherwise                 → unchanged (out-of-order or duplicate)
 *
 * `current` may be null for a row written before delivery states existed.
 */
export function applyProviderEvent(current: DeliveryState | null | undefined, incoming: DeliveryState): AppliedState {
  const now = current ?? null;
  if (now !== null && isTerminal(now)) return { state: now, applied: false, reason: 'terminal' };
  if (now === incoming) return { state: now, applied: false, reason: 'same' };
  if (isTerminal(incoming)) return { state: incoming, applied: true };
  const from = now === null ? -1 : RANK[now as keyof typeof RANK];
  const to = RANK[incoming as keyof typeof RANK];
  if (to > from) return { state: incoming, applied: true };
  return { state: now, applied: false, reason: 'not_forward' };
}

/* ── Resend ──────────────────────────────────────────────────────────────── */

/**
 * Resend webhook event types → delivery states.
 *
 * Names per Resend's webhook documentation (Svix-delivered): email.sent,
 * email.delivered, email.delivery_delayed, email.bounced, email.complained,
 * email.failed. Resend also documents email.opened / email.clicked (tracking —
 * kept OFF for every BoLaGio domain, so they are ignored if they ever arrive),
 * email.scheduled, email.received (inbound) and email.suppressed.
 *
 * UNCERTAIN (verify against the live dashboard when the account exists):
 *   - `email.failed`: documented as "the email failed to send" (e.g. invalid
 *     recipient, quota) after the API accepted it → mapped to `dead`: the
 *     provider will not retry it, an operator decides on a resend.
 *   - `email.suppressed`: Resend refused because the address is on its
 *     suppression list → `suppressed`.
 * Unknown types are stored and acknowledged, never applied.
 */
export const RESEND_EVENT_STATES: Readonly<Record<string, DeliveryState | null>> = {
  'email.sent': 'accepted',
  'email.delivered': 'delivered',
  'email.delivery_delayed': 'delayed',
  'email.bounced': 'bounced',
  'email.complained': 'complained',
  'email.failed': 'dead',
  'email.suppressed': 'suppressed',
  // Known, deliberately not applied:
  'email.opened': null,
  'email.clicked': null,
  'email.scheduled': null,
  'email.received': null,
};

export function mapResendEvent(type: string): DeliveryState | null {
  return Object.prototype.hasOwnProperty.call(RESEND_EVENT_STATES, type) ? RESEND_EVENT_STATES[type] : null;
}

/* ── Retry policy (outboxes) ─────────────────────────────────────────────── */

export const MAX_SEND_ATTEMPTS = 8;

/**
 * Exponential backoff after the n-th failed attempt (1-based):
 * 1 min, 2, 4, 8, 16, 32, 64 min … capped at 6 h. Deterministic (no jitter):
 * the drains are already serialised by the claim, and tests can assert it.
 */
export function backoffMs(attempt: number): number {
  const n = Math.max(1, Math.floor(attempt));
  return Math.min(60_000 * Math.pow(2, n - 1), 6 * 3_600_000);
}

export function nextAttemptAt(attempt: number, now: Date): string {
  return new Date(now.getTime() + backoffMs(attempt)).toISOString();
}
