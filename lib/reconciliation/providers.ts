/**
 * Provider objects → `ProviderPayment`. Pure mappers over the providers' JSON
 * (structural types, no SDK), so fixtures exercise exactly what a fetcher
 * would hand over.
 *
 *   Stripe Atelier     Checkout Session (expanded payment_intent.latest_charge.balance_transaction)
 *                      local ref: metadata.atelier_order_id, else client_reference_id
 *   Stripe Residences  PaymentIntent (expanded latest_charge.balance_transaction)
 *                      local ref: metadata.reference
 *   PayPal             Capture (+ its refunds); local ref: custom_id, else invoice_id
 *                      fee: seller_receivable_breakdown.paypal_fee
 */

import type { ProviderFee, ProviderPayment, ProviderPaymentStatus } from './types';

/* ── Money ────────────────────────────────────────────────────────────── */

/** A provider decimal string ("12.34", "12", "12.3") → integer cents, without floating point. */
export function decimalToCents(value: string): number | null {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? '').trim());
  if (!m) return null;
  const cents = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0') || '0');
  return m[1] === '-' ? -cents : cents;
}

const currencyOf = (c: unknown): string => String(c ?? '').toUpperCase();
const iso = (unixSeconds: unknown): string => new Date(Number(unixSeconds) * 1000).toISOString();
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

function statusFrom(amountCents: number, refundedCents: number, paid: boolean): ProviderPaymentStatus {
  if (!paid) return 'open';
  if (refundedCents <= 0) return 'paid';
  return refundedCents >= amountCents ? 'refunded' : 'partially_refunded';
}

/* ── Stripe ───────────────────────────────────────────────────────────── */

export interface StripeBalanceTransaction {
  id: string;
  fee: number;
  currency: string;
}
export interface StripeCharge {
  id: string;
  amount_refunded: number;
  balance_transaction?: StripeBalanceTransaction | string | null;
}
export interface StripePaymentIntent {
  id: string;
  status: string;
  amount: number;
  amount_received?: number;
  currency: string;
  created: number;
  metadata?: Record<string, string> | null;
  latest_charge?: StripeCharge | string | null;
}
export interface StripeCheckoutSession {
  id: string;
  status: string | null;
  payment_status: string;
  amount_total: number | null;
  currency: string | null;
  created: number;
  client_reference_id?: string | null;
  metadata?: Record<string, string> | null;
  payment_intent?: StripePaymentIntent | string | null;
}

function stripeFee(charge: StripeCharge | string | null | undefined): ProviderFee | null {
  if (!charge || typeof charge === 'string') return null;
  const txn = charge.balance_transaction;
  if (!txn || typeof txn === 'string' || !Number.isInteger(txn.fee)) return null;
  return { amountCents: txn.fee, currency: currencyOf(txn.currency), sourceRef: txn.id };
}

function stripeRefunded(charge: StripeCharge | string | null | undefined): number {
  return charge && typeof charge !== 'string' && Number.isInteger(charge.amount_refunded) ? charge.amount_refunded : 0;
}

export function fromStripePaymentIntent(intent: StripePaymentIntent): ProviderPayment {
  const amountCents = Number.isInteger(intent.amount_received) && intent.amount_received! > 0 ? intent.amount_received! : intent.amount;
  const refundedCents = stripeRefunded(intent.latest_charge);
  return {
    provider: 'stripe_residences',
    providerRef: intent.id,
    status: intent.status === 'canceled' ? 'failed' : statusFrom(amountCents, refundedCents, intent.status === 'succeeded'),
    amountCents,
    currency: currencyOf(intent.currency),
    refundedCents,
    localRef: str(intent.metadata?.reference),
    createdAt: iso(intent.created),
    fee: intent.status === 'succeeded' ? stripeFee(intent.latest_charge) : null,
  };
}

export function fromStripeCheckoutSession(session: StripeCheckoutSession): ProviderPayment {
  const intent = session.payment_intent && typeof session.payment_intent !== 'string' ? session.payment_intent : null;
  const amountCents = session.amount_total ?? 0;
  const refundedCents = stripeRefunded(intent?.latest_charge);
  const paid = session.status === 'complete' && session.payment_status === 'paid';
  return {
    provider: 'stripe_atelier',
    providerRef: session.id,
    status: session.status === 'expired' ? 'failed' : statusFrom(amountCents, refundedCents, paid),
    amountCents,
    currency: currencyOf(session.currency),
    refundedCents,
    localRef: str(session.metadata?.atelier_order_id) ?? str(session.client_reference_id),
    createdAt: iso(session.created),
    fee: paid ? stripeFee(intent?.latest_charge) : null,
  };
}

/* ── PayPal ───────────────────────────────────────────────────────────── */

interface PayPalMoney {
  value: string;
  currency_code: string;
}
export interface PayPalCapture {
  id: string;
  status: string;
  amount: PayPalMoney;
  custom_id?: string;
  invoice_id?: string;
  create_time: string;
  seller_receivable_breakdown?: { paypal_fee?: PayPalMoney } | null;
}
export interface PayPalRefund {
  id: string;
  status: string;
  amount: PayPalMoney;
}

export function fromPayPalCapture(capture: PayPalCapture, refunds: PayPalRefund[] = []): ProviderPayment {
  const amountCents = decimalToCents(capture.amount?.value) ?? 0;
  const refundedCents = refunds.filter((r) => r.status === 'COMPLETED').reduce((sum, r) => sum + (decimalToCents(r.amount?.value) ?? 0), 0);
  const moved = ['COMPLETED', 'REFUNDED', 'PARTIALLY_REFUNDED'].includes(capture.status);
  const fee = capture.seller_receivable_breakdown?.paypal_fee;
  const feeCents = fee ? decimalToCents(fee.value) : null;
  return {
    provider: 'paypal',
    providerRef: capture.id,
    status: capture.status === 'DECLINED' || capture.status === 'FAILED' ? 'failed' : statusFrom(amountCents, refundedCents, moved),
    amountCents,
    currency: currencyOf(capture.amount?.currency_code),
    refundedCents,
    localRef: str(capture.custom_id) ?? str(capture.invoice_id),
    createdAt: new Date(capture.create_time).toISOString(),
    fee: moved && feeCents !== null && fee ? { amountCents: feeCents, currency: currencyOf(fee.currency_code), sourceRef: capture.id } : null,
  };
}
