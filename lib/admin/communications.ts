/**
 * ══════════════════════════════════════════════════════════════════════════
 * COMMUNICATIONS — one mail ledger view over two databases.
 *
 * Core: `bolagio_message_deliveries` (guest messages, enquiry
 * acknowledgements and notifications). Atelier: `atelier.email_outbox`.
 * Both gain the same `delivery_state` vocabulary in the 20261217 migrations
 * (lib/email/delivery.ts). Before those migrations a row has only its send
 * `status`; the state shown is then DERIVED from it and labelled so:
 * `sent` means the provider ACCEPTED the message — never "delivered".
 *
 * Pure. No address is ever carried: the core ledger stores a masked
 * destination, the Atelier outbox none at all.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { isDeliveryState, type DeliveryState } from '@/lib/email/delivery';

export type MailDivision = 'residences' | 'galerie' | 'atelier' | 'control';

export interface MailDto {
  id: string;
  ledger: 'core' | 'atelier';
  division: MailDivision | null;
  kind: string;
  /** BLG-…, ENQ-…, ATL-…, or null. */
  reference: string | null;
  locale: string | null;
  destinationMasked: string | null;
  /** The send status as the ledger records it. */
  status: string;
  state: DeliveryState | null;
  /** `provider`: from delivery events / the state column. `derived`: inferred from `status` (no delivery tracking yet). */
  stateSource: 'provider' | 'derived';
  attempts: number;
  createdAt: string;
  sentAt: string | null;
  deliveredAt: string | null;
  lastEventAt: string | null;
  /** Shortened provider message id (`re_…9c`), never a full id. */
  providerRef: string | null;
  lastError: string | null;
}

/** Core row: base columns always; the delivery columns only after 20261217. */
export interface CoreMailRow {
  id: string;
  reference: string;
  kind: string;
  locale: string;
  destination_masked: string | null;
  status: string;
  retryable: boolean;
  attempts: number;
  max_attempts: number;
  provider_message_id: string | null;
  last_error: string | null;
  sent_at: string | null;
  created_at: string;
  division?: string | null;
  delivery_state?: string | null;
  delivered_at?: string | null;
  last_event_at?: string | null;
}

/** Atelier row: base columns always; the delivery columns only after 20261217. */
export interface AtelierMailRow {
  id: string;
  kind: string;
  order_id: string | null;
  status: string;
  attempts: number;
  provider_id: string | null;
  last_error: string | null;
  created_at: string;
  sent_at: string | null;
  delivery_state?: string | null;
  provider_message_id?: string | null;
  delivered_at?: string | null;
  last_event_at?: string | null;
  /** Joined for display. */
  order_number?: string | null;
}

/**
 * The state a send status implies, before any provider event. Conservative:
 * `sent` → `accepted` (the provider took it; delivery unknown), a failed row
 * that will not be retried → `dead`. `skipped` has no delivery state: the
 * message was never sent (returned as null and shown by its status).
 */
export function deriveDeliveryState(status: string, retryable = true, attempts = 0, maxAttempts = Infinity): DeliveryState | null {
  switch (status) {
    case 'pending':
      return 'queued';
    case 'sending':
      return 'processing';
    case 'sent':
      return 'accepted';
    case 'suppressed':
      return 'suppressed';
    case 'dead':
      return 'dead';
    case 'failed':
      return retryable && attempts < maxAttempts ? 'failed_retryable' : 'dead';
    default:
      return null;
  }
}

/** `re_abcdef123` → `re_…f123`. Provider ids are references, not secrets, but a list needs no full id. */
export function shortRef(ref: string | null | undefined): string | null {
  if (!ref) return null;
  const clean = String(ref).trim();
  if (clean.length <= 10) return clean;
  const prefix = clean.match(/^[a-z]{1,8}_/i)?.[0] ?? '';
  return `${prefix}…${clean.slice(-4)}`;
}

export function clip(text: string | null | undefined, n = 200): string | null {
  if (!text) return null;
  // An error string can quote an address; strip anything address-shaped before display.
  return String(text).replace(/[^\s@<>"']+@[^\s@<>"']+/g, '[address]').slice(0, n);
}

function division(value: string | null | undefined): MailDivision | null {
  return value === 'residences' || value === 'galerie' || value === 'atelier' || value === 'control' ? value : null;
}

export function toCoreMailDto(row: CoreMailRow): MailDto {
  const stored = isDeliveryState(row.delivery_state) ? row.delivery_state : null;
  return {
    id: row.id,
    ledger: 'core',
    division: division(row.division) ?? (row.reference?.startsWith('BLG-') ? 'residences' : null),
    kind: row.kind,
    reference: row.reference ?? null,
    locale: row.locale ?? null,
    destinationMasked: row.destination_masked ?? null,
    status: row.status,
    state: stored ?? deriveDeliveryState(row.status, row.retryable, row.attempts, row.max_attempts),
    stateSource: stored ? 'provider' : 'derived',
    attempts: row.attempts ?? 0,
    createdAt: row.created_at,
    sentAt: row.sent_at ?? null,
    deliveredAt: row.delivered_at ?? null,
    lastEventAt: row.last_event_at ?? null,
    providerRef: shortRef(row.provider_message_id),
    lastError: clip(row.last_error),
  };
}

export function toAtelierMailDto(row: AtelierMailRow): MailDto {
  const stored = isDeliveryState(row.delivery_state) ? row.delivery_state : null;
  return {
    id: row.id,
    ledger: 'atelier',
    division: 'atelier',
    kind: row.kind,
    reference: row.order_number ?? null,
    locale: null,
    destinationMasked: null,
    status: row.status,
    state: stored ?? deriveDeliveryState(row.status, row.status !== 'dead'),
    stateSource: stored ? 'provider' : 'derived',
    attempts: row.attempts ?? 0,
    createdAt: row.created_at,
    sentAt: row.sent_at ?? null,
    deliveredAt: row.delivered_at ?? null,
    lastEventAt: row.last_event_at ?? null,
    providerRef: shortRef(row.provider_message_id ?? row.provider_id),
    lastError: clip(row.last_error),
  };
}

export interface DeliveryStatePresentation {
  label: string;
  tone: 'positive' | 'progress' | 'caution' | 'critical' | 'neutral' | 'muted';
  /** One sentence for a tooltip. */
  meaning: string;
}

const STATE: Record<DeliveryState, DeliveryStatePresentation> = {
  queued: { label: 'Queued', tone: 'neutral', meaning: 'Waiting for the sender.' },
  processing: { label: 'Sending', tone: 'progress', meaning: 'Claimed by the sender; no provider answer yet.' },
  accepted: { label: 'Accepted', tone: 'progress', meaning: 'The provider accepted it. Delivery is not confirmed until a delivery event arrives.' },
  delivered: { label: 'Delivered', tone: 'positive', meaning: 'The provider reported delivery to the recipient’s server.' },
  delayed: { label: 'Delayed', tone: 'caution', meaning: 'The provider reported a delivery delay; it keeps trying.' },
  bounced: { label: 'Bounced', tone: 'critical', meaning: 'The recipient’s server refused it. Final.' },
  complained: { label: 'Complained', tone: 'critical', meaning: 'The recipient marked it as spam. Final.' },
  suppressed: { label: 'Suppressed', tone: 'muted', meaning: 'Not sent: suppressed by policy or by the provider. Final.' },
  failed_retryable: { label: 'Failed, retrying', tone: 'caution', meaning: 'The send failed; it will be retried with backoff.' },
  dead: { label: 'Dead letter', tone: 'critical', meaning: 'Retries exhausted or refused permanently. Needs a person.' },
  unconfirmed: { label: 'Unconfirmed', tone: 'caution', meaning: 'Accepted, but no delivery event within 48 h.' },
};

export function deliveryStatePresentation(state: DeliveryState | null | undefined, status?: string): DeliveryStatePresentation {
  if (state && STATE[state]) return STATE[state];
  if (status === 'skipped') return { label: 'Skipped', tone: 'muted', meaning: 'Never sent (the transport was off or nothing was due).' };
  return { label: 'Unknown', tone: 'neutral', meaning: 'No delivery state recorded.' };
}

/** Counts by state, for the ledger header. */
export function countByState(mails: MailDto[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of mails) {
    const key = m.state ?? m.status;
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

export const KIND_LABEL: Readonly<Record<string, string>> = {
  booking_confirmation: 'Booking confirmation',
  prearrival: 'Pre-arrival',
  checkin: 'Check-in details',
  checkout: 'Check-out',
  review_request: 'Review request',
  enquiry_ack: 'Enquiry acknowledgement',
  enquiry_notify: 'Enquiry notification (team)',
  order_confirmation: 'Order confirmation',
  reminder: 'Reminder',
  schedule_change: 'Schedule change',
  event_cancelled: 'Evening cancelled',
  refund_confirmation: 'Refund confirmation',
  waitlist_joined: 'Waitlist joined',
  waitlist_opening: 'Waitlist opening',
  enquiry_receipt: 'Private enquiry receipt',
  enquiry_notification: 'Private enquiry (team)',
  order_review: 'Order in review (team)',
  thank_you: 'Thank you',
  payment_received_pending: 'Payment received, pending',
  cancellation_accepted: 'Cancellation accepted',
  refund_pending: 'Refund pending',
  internal_alert: 'Internal alert',
};

export function kindLabel(kind: string): string {
  return KIND_LABEL[kind] ?? kind.replace(/_/g, ' ');
}
