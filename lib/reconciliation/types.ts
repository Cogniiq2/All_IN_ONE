/**
 * ══════════════════════════════════════════════════════════════════════════
 * PROVIDER RECONCILIATION — the shared vocabulary.
 *
 * docs/platform-audit/04-target-architecture.md §4.7. Reconciliation compares
 * what a payment provider says happened with what our ledger says happened,
 * and reports the differences. It is READ-ONLY: the comparison is pure
 * (lib/reconciliation/checks.ts), the fetchers only read
 * (lib/reconciliation/fetchers.ts), and the only things a run produces are
 * findings (which become incidents, `recon:<check>:<ref>`) and fee postings
 * taken from the provider's own figures (lib/reconciliation/fees.ts).
 *
 * Money is integer cents throughout. A currency is an upper-case ISO code.
 * ══════════════════════════════════════════════════════════════════════════
 */

import type { Priority } from '@/lib/ops/incidents';
import type { Division } from '@/lib/ops/events';

/** The three provider accounts. Atelier has its own Stripe account (lib/atelier). */
export const PROVIDERS = ['stripe_residences', 'stripe_atelier', 'paypal'] as const;
export type Provider = (typeof PROVIDERS)[number];

export const DIVISION_BY_PROVIDER: Readonly<Record<Provider, Division>> = {
  stripe_residences: 'residences',
  stripe_atelier: 'atelier',
  paypal: 'residences',
};

/** A provider's payment state, normalised. Anything not money-moved is `open`. */
export type ProviderPaymentStatus = 'paid' | 'partially_refunded' | 'refunded' | 'open' | 'failed';

/** A provider fee, exactly as the provider reports it (Stripe balance transaction, PayPal capture breakdown). */
export interface ProviderFee {
  amountCents: number;
  currency: string;
  /** The provider object the figure comes from: `txn_…` or the PayPal capture id. */
  sourceRef: string;
}

/** One payment as the PROVIDER reports it. */
export interface ProviderPayment {
  provider: Provider;
  /** The object we store as the payment reference: Checkout Session, PaymentIntent or PayPal capture id. */
  providerRef: string;
  status: ProviderPaymentStatus;
  amountCents: number;
  currency: string;
  refundedCents: number;
  /** Our reference echoed back by the provider (order id, booking reference), when present. */
  localRef: string | null;
  createdAt: string;
  /** Null when the provider has not (yet) reported a fee — never estimated. */
  fee: ProviderFee | null;
}

/** A local paid row's status, normalised. */
export type LocalPaymentStatus = 'paid' | 'partially_refunded' | 'refunded' | 'requires_review' | 'pending' | 'cancelled';

/** One payment as OUR LEDGER records it (an Atelier order, a booking payment). */
export interface LocalPayment {
  provider: Provider;
  kind: 'order' | 'booking';
  /** Order id or booking reference. */
  localRef: string;
  status: LocalPaymentStatus;
  /** The provider object stored on the row, or null when it is missing. */
  providerRef: string | null;
  /** The authoritative price. */
  amountCents: number;
  currency: string;
  refundedCents: number;
  paidAt: string | null;
  /** Orders only: tickets the order should carry, tickets issued, and tickets still valid. */
  tickets?: { expected: number; issued: number; valid: number } | null;
  /** Whether an accounting document exists where one is required (null = not required / not known). */
  documentIssued?: boolean | null;
}

export const CHECKS = [
  'money_without_order',
  'order_without_payment',
  'amount_mismatch',
  'tickets_missing',
  'tickets_excess',
  'duplicate_fulfilment',
  'refund_mismatch',
  'ticket_valid_after_refund',
  'missing_reference',
  'missing_document',
] as const;
export type CheckId = (typeof CHECKS)[number];

/**
 * One difference. `ref` is the provider or local reference it is about —
 * never a name, an email or free text. `detail` is counts and amounts only.
 */
export interface Finding {
  check: CheckId;
  priority: Priority;
  provider: Provider;
  ref: string;
  title: string;
  detail: string;
}

/** A fee posting derived from a provider figure: append-only, idempotent, labelled. */
export interface FeePosting {
  provider: Provider;
  /** `fee:<provider>:<sourceRef>` — a re-run posts nothing new. */
  idempotencyKey: string;
  sourceRef: string;
  providerRef: string;
  localRef: string | null;
  amountCents: number;
  currency: string;
  occurredAt: string;
  /** Always `verified`: only the provider's own reported fee becomes a posting. */
  basis: 'verified';
}

export interface ReconciliationWindow {
  kind: 'recent' | 'daily';
  /** `recent:<iso>` / `daily:<YYYY-MM-DD>`. */
  key: string;
  from: string;
  to: string;
}

export interface ReconciliationReport {
  provider: Provider;
  window: ReconciliationWindow;
  compared: { provider: number; local: number };
  findings: Finding[];
  fees: FeePosting[];
  /** Provider payments whose fee the provider has not reported yet: shown as "fee pending", never estimated. */
  feesPending: number;
}
