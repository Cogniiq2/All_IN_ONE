/**
 * DEMONSTRATION data for reconciliation — tests and the Control preview.
 *
 * Every object is invented: ids carry `demo`, orders and bookings are fake,
 * nothing here was ever a real payment. One window (the Berlin day
 * 2026-12-15) holds one example of every finding the checks produce, plus
 * clean payments, so a reader sees what each check looks like. A surface
 * showing this must carry the preview label (lib/ops/preview.ts).
 */

import type { PayPalCapture, StripeCheckoutSession, StripePaymentIntent } from './providers';
import { fromPayPalCapture, fromStripeCheckoutSession, fromStripePaymentIntent } from './providers';
import type { LocalPayment, ProviderPayment } from './types';

export const FIXTURE_DAY = '2026-12-15';
/** Noon UTC on the fixture day, as unix seconds. */
const T = Date.UTC(2026, 11, 15, 12, 0, 0) / 1000;
const at = (minutes: number) => new Date((T + minutes * 60) * 1000).toISOString();

const session = (id: string, order: string | null, amount: number, opts: { refunded?: number; fee?: number | null; status?: string; minutes?: number } = {}): StripeCheckoutSession => ({
  id,
  status: opts.status ?? 'complete',
  payment_status: opts.status && opts.status !== 'complete' ? 'unpaid' : 'paid',
  amount_total: amount,
  currency: 'eur',
  created: T + (opts.minutes ?? 0) * 60,
  client_reference_id: order,
  metadata: order ? { bolagio_area: 'atelier', atelier_order_id: order } : { bolagio_area: 'atelier' },
  payment_intent: {
    id: id.replace('cs_', 'pi_'),
    status: 'succeeded',
    amount,
    currency: 'eur',
    created: T,
    latest_charge: {
      id: id.replace('cs_', 'ch_'),
      amount_refunded: opts.refunded ?? 0,
      balance_transaction: opts.fee === null ? null : { id: id.replace('cs_', 'txn_'), fee: opts.fee ?? Math.round(amount * 0.015) + 25, currency: 'eur' },
    },
  },
});

/** Stripe Atelier, as the provider reports it. */
export const DEMO_STRIPE_SESSIONS: StripeCheckoutSession[] = [
  session('cs_demo_clean_1', 'demo-order-1', 5900),
  session('cs_demo_clean_2', 'demo-order-2', 11800, { fee: null }), // fee not reported yet → pending, not estimated
  session('cs_demo_orphan', null, 5900, { minutes: 10 }), // money without order
  session('cs_demo_amount', 'demo-order-4', 5900), // ledger says 4900
  session('cs_demo_refund', 'demo-order-5', 5900, { refunded: 5900 }), // full refund, ledger not updated, ticket still valid
  session('cs_demo_tickets', 'demo-order-6', 11800), // 1 of 2 tickets issued
  session('cs_demo_unpaid', 'demo-order-7', 5900, { status: 'open' }), // ledger says paid
];

/** Stripe Residences PaymentIntents. */
export const DEMO_STRIPE_INTENTS: StripePaymentIntent[] = [
  {
    id: 'pi_demo_residence_1',
    status: 'succeeded',
    amount: 48000,
    amount_received: 48000,
    currency: 'eur',
    created: T + 30 * 60,
    metadata: { reference: 'BLG-DEMO01' },
    latest_charge: { id: 'ch_demo_residence_1', amount_refunded: 0, balance_transaction: { id: 'txn_demo_residence_1', fee: 745, currency: 'eur' } },
  },
];

/** PayPal captures. */
export const DEMO_PAYPAL_CAPTURES: PayPalCapture[] = [
  {
    id: 'DEMOCAPTURE0001',
    status: 'COMPLETED',
    amount: { value: '360.00', currency_code: 'EUR' },
    custom_id: 'BLG-DEMO02',
    create_time: at(45),
    seller_receivable_breakdown: { paypal_fee: { value: '10.79', currency_code: 'EUR' } },
  },
];

export const DEMO_PROVIDER_PAYMENTS: ProviderPayment[] = [
  ...DEMO_STRIPE_SESSIONS.map(fromStripeCheckoutSession),
  ...DEMO_STRIPE_INTENTS.map(fromStripePaymentIntent),
  ...DEMO_PAYPAL_CAPTURES.map((c) => fromPayPalCapture(c)),
];

const order = (localRef: string, providerRef: string | null, amountCents: number, extra: Partial<LocalPayment> = {}): LocalPayment => ({
  provider: 'stripe_atelier',
  kind: 'order',
  localRef,
  status: 'paid',
  providerRef,
  amountCents,
  currency: 'EUR',
  refundedCents: 0,
  paidAt: at(5),
  tickets: { expected: amountCents / 5900, issued: amountCents / 5900, valid: amountCents / 5900 },
  ...extra,
});

/** Our ledger, as the application records it. */
export const DEMO_LOCAL_PAYMENTS: LocalPayment[] = [
  order('demo-order-1', 'cs_demo_clean_1', 5900),
  order('demo-order-2', 'cs_demo_clean_2', 11800),
  order('demo-order-4', 'cs_demo_amount', 4900, { tickets: { expected: 1, issued: 1, valid: 1 } }),
  order('demo-order-5', 'cs_demo_refund', 5900),
  order('demo-order-6', 'cs_demo_tickets', 11800, { tickets: { expected: 2, issued: 1, valid: 1 } }),
  order('demo-order-7', 'cs_demo_unpaid', 5900),
  order('demo-order-8', null, 5900), // paid with no reference
  order('demo-order-9', 'cs_demo_clean_1', 5900), // second fulfilment of the same session
  {
    provider: 'stripe_residences',
    kind: 'booking',
    localRef: 'BLG-DEMO01',
    status: 'paid',
    providerRef: 'pi_demo_residence_1',
    amountCents: 48000,
    currency: 'EUR',
    refundedCents: 0,
    paidAt: at(31),
    documentIssued: false,
  },
  {
    provider: 'paypal',
    kind: 'booking',
    localRef: 'BLG-DEMO02',
    status: 'paid',
    providerRef: 'DEMOCAPTURE0001',
    amountCents: 36000,
    currency: 'EUR',
    refundedCents: 0,
    paidAt: at(46),
    documentIssued: true,
  },
];
