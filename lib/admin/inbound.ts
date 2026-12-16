/**
 * ══════════════════════════════════════════════════════════════════════════
 * INBOUND EVENTS — the provider webhook inbox, one list (04 §4.5).
 *
 * Five ledgers, two databases:
 *   core     bolagio_payment_events     Stripe (Residences) + PayPal
 *            bolagio_integration_events Beds24 webhooks
 *            bolagio_mail_events        Resend (20261217)
 *   atelier  stripe_events              Stripe (Atelier account)
 *            email_events               Resend (Atelier; 20261217)
 *
 * What is shown: provider, event id (shortened), type, when received,
 * whether the signature verified, whether it was applied, attempts and the
 * business reference. What is NEVER shown — and never even mapped here — is
 * a raw body: the mappers take explicit fields and drop everything else, so a
 * row that arrives with a `payload` column carries nothing of it onward
 * (tests/admin-ops-model.test.ts proves it).
 * ══════════════════════════════════════════════════════════════════════════
 */

import { shortRef } from '@/lib/admin/communications';

export type InboundSource = 'stripe_residences' | 'paypal' | 'beds24' | 'resend_core' | 'stripe_atelier' | 'resend_atelier';

export const INBOUND_SOURCE_LABEL: Readonly<Record<InboundSource, string>> = {
  stripe_residences: 'Stripe · Residences',
  paypal: 'PayPal',
  beds24: 'Beds24',
  resend_core: 'Resend · core',
  stripe_atelier: 'Stripe · Atelier',
  resend_atelier: 'Resend · Atelier',
};

/** `verified`, `failed`, or `on_receipt`: the endpoint stores only requests that passed its check, so a stored row is verified by construction. */
export type Verification = 'verified' | 'failed' | 'unverified' | 'on_receipt' | 'unknown';
export type Applied = 'applied' | 'pending' | 'failed' | 'ignored' | 'unknown';

export interface InboundEventDto {
  source: InboundSource;
  id: string;
  eventId: string;
  type: string;
  receivedAt: string;
  verification: Verification;
  applied: Applied;
  attempts: number | null;
  reference: string | null;
  processedAt: string | null;
}

export interface PaymentEventInboundRow {
  id: string;
  provider: string;
  provider_event_id: string;
  event_type: string;
  verification: string;
  status: string;
  attempts: number;
  reference: string | null;
  received_at: string;
  processed_at: string | null;
}

export interface IntegrationEventInboundRow {
  id: string;
  provider: string;
  event_type: string;
  external_id: string | null;
  status: string;
  received_at: string;
  processed_at: string | null;
}

export interface MailEventInboundRow {
  id: string;
  type: string;
  provider_message_id: string | null;
  received_at: string;
  applied: boolean;
}

export interface AtelierStripeEventRow {
  event_id: string;
  type: string;
  livemode: boolean;
  status: string;
  attempts: number;
  received_at: string;
  updated_at: string | null;
}

function verification(value: string): Verification {
  if (value === 'verified') return 'verified';
  if (value === 'failed') return 'failed';
  // Stored, but the signature was not (yet) verified: the processor never acts on it.
  if (value === 'unverified' || value === 'skipped') return 'unverified';
  return 'unknown';
}

function paymentApplied(status: string): Applied {
  if (status === 'processed') return 'applied';
  if (status === 'pending' || status === 'claimed' || status === 'received') return 'pending';
  if (status === 'failed' || status === 'exhausted') return 'failed';
  if (status === 'ignored' || status === 'duplicate') return 'ignored';
  return 'unknown';
}

export function fromPaymentEvent(row: PaymentEventInboundRow): InboundEventDto {
  return {
    source: row.provider === 'paypal' ? 'paypal' : 'stripe_residences',
    id: row.id,
    eventId: shortRef(row.provider_event_id) ?? '—',
    type: row.event_type,
    receivedAt: row.received_at,
    verification: verification(row.verification),
    applied: paymentApplied(row.status),
    attempts: row.attempts ?? null,
    reference: row.reference ?? null,
    processedAt: row.processed_at ?? null,
  };
}

export function fromIntegrationEvent(row: IntegrationEventInboundRow): InboundEventDto {
  return {
    source: 'beds24',
    id: row.id,
    eventId: shortRef(row.external_id) ?? shortRef(row.id) ?? '—',
    type: row.event_type,
    receivedAt: row.received_at,
    // The Beds24 endpoint checks its shared secret before it stores anything.
    verification: 'on_receipt',
    applied: row.status === 'processed' ? 'applied' : row.status === 'received' ? 'pending' : row.status === 'failed' ? 'failed' : row.status === 'ignored' ? 'ignored' : 'unknown',
    attempts: null,
    reference: null,
    processedAt: row.processed_at ?? null,
  };
}

export function fromMailEvent(row: MailEventInboundRow, ledger: 'core' | 'atelier'): InboundEventDto {
  return {
    source: ledger === 'core' ? 'resend_core' : 'resend_atelier',
    id: row.id,
    eventId: shortRef(row.id) ?? '—',
    type: row.type,
    receivedAt: row.received_at,
    // Stored only after the Svix signature verified (lib/email/resend-webhook.ts).
    verification: 'on_receipt',
    applied: row.applied ? 'applied' : 'ignored',
    attempts: null,
    reference: shortRef(row.provider_message_id),
    processedAt: null,
  };
}

export function fromAtelierStripeEvent(row: AtelierStripeEventRow): InboundEventDto {
  return {
    source: 'stripe_atelier',
    id: row.event_id,
    eventId: shortRef(row.event_id) ?? '—',
    type: `${row.type}${row.livemode ? '' : ' (test)'}`,
    receivedAt: row.received_at,
    // The Atelier webhook verifies the Stripe signature before it inserts.
    verification: 'on_receipt',
    applied: row.status === 'processed' ? 'applied' : row.status === 'processing' ? 'pending' : row.status === 'failed' ? 'failed' : row.status === 'ignored' ? 'ignored' : 'unknown',
    attempts: row.attempts ?? null,
    reference: null,
    processedAt: row.status === 'processed' ? row.updated_at : null,
  };
}

export function sortInbound(events: InboundEventDto[]): InboundEventDto[] {
  return events.slice().sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
}

export interface InboundSummary {
  total: number;
  failedVerification: number;
  failedProcessing: number;
  pending: number;
}

export function summariseInbound(events: InboundEventDto[]): InboundSummary {
  return {
    total: events.length,
    failedVerification: events.filter((e) => e.verification === 'failed').length,
    failedProcessing: events.filter((e) => e.applied === 'failed').length,
    pending: events.filter((e) => e.applied === 'pending').length,
  };
}

export const VERIFICATION_LABEL: Readonly<Record<Verification, { label: string; tone: string }>> = {
  verified: { label: 'Verified', tone: 'positive' },
  failed: { label: 'Failed verification', tone: 'critical' },
  unverified: { label: 'Not verified', tone: 'caution' },
  on_receipt: { label: 'Authenticated on receipt', tone: 'positive' },
  unknown: { label: 'Unknown', tone: 'neutral' },
};

export const APPLIED_LABEL: Readonly<Record<Applied, { label: string; tone: string }>> = {
  applied: { label: 'Applied', tone: 'positive' },
  pending: { label: 'Not yet applied', tone: 'progress' },
  failed: { label: 'Failed', tone: 'critical' },
  ignored: { label: 'Ignored', tone: 'muted' },
  unknown: { label: 'Unknown', tone: 'neutral' },
};
