/**
 * Provider reconciliation (lib/reconciliation, 04 §4.7): every check on the
 * demonstration fixtures, the provider mappers, fee postings labelled
 * `verified` (never estimated), the windows, the read-only run with injected
 * fetchers, and the Stripe reader issuing GET requests only.
 */

import { describe, expect, it, vi } from 'vitest';
import { findingToCondition, reconcile } from '@/lib/reconciliation/checks';
import { feePostings } from '@/lib/reconciliation/fees';
import {
  fixtureLedgerReader,
  fixtureProviderReader,
  reconciliationWindow,
  runReconciliation,
  stripeReader,
} from '@/lib/reconciliation/fetchers';
import { DEMO_LOCAL_PAYMENTS, DEMO_PROVIDER_PAYMENTS, DEMO_STRIPE_SESSIONS } from '@/lib/reconciliation/fixtures';
import { decimalToCents, fromPayPalCapture, fromStripeCheckoutSession } from '@/lib/reconciliation/providers';
import type { LocalPayment, ProviderPayment } from '@/lib/reconciliation/types';
import { isMoneyIncident } from '@/lib/ops/incidents';

const DAY = reconciliationWindow('daily', new Date('2026-12-16T02:00:00Z')); // 03:00 Berlin

describe('windows', () => {
  it('daily is the previous Berlin calendar day, DST-aware', () => {
    expect(DAY).toEqual({ kind: 'daily', key: 'daily:2026-12-15', from: '2026-12-14T23:00:00.000Z', to: '2026-12-15T23:00:00.000Z' });
    // The night the clocks go back (25-hour day).
    expect(reconciliationWindow('daily', new Date('2026-10-26T02:00:00Z'))).toMatchObject({ key: 'daily:2026-10-25', from: '2026-10-24T22:00:00.000Z', to: '2026-10-25T23:00:00.000Z' });
    // The night the clocks go forward (23-hour day).
    expect(reconciliationWindow('daily', new Date('2026-03-30T01:00:00Z'))).toMatchObject({ key: 'daily:2026-03-29', from: '2026-03-28T23:00:00.000Z', to: '2026-03-29T22:00:00.000Z' });
  });

  it('recent is the last two hours, on a whole minute', () => {
    expect(reconciliationWindow('recent', new Date('2026-12-15T12:15:42.123Z'))).toEqual({
      kind: 'recent',
      key: 'recent:2026-12-15T12:15:00.000Z',
      from: '2026-12-15T10:15:00.000Z',
      to: '2026-12-15T12:15:00.000Z',
    });
  });
});

describe('the checks on the demonstration fixtures', () => {
  const atelier = reconcile({ provider: 'stripe_atelier', window: DAY, providerPayments: DEMO_PROVIDER_PAYMENTS, localPayments: DEMO_LOCAL_PAYMENTS });

  it('finds exactly the planted differences, highest priority first', () => {
    expect(atelier.findings.map((f) => [f.priority, f.check, f.ref])).toEqual([
      ['P0', 'money_without_order', 'cs_demo_orphan'],
      ['P0', 'order_without_payment', 'demo-order-7'],
      ['P0', 'tickets_missing', 'demo-order-6'],
      ['P1', 'amount_mismatch', 'demo-order-4'],
      ['P1', 'duplicate_fulfilment', 'cs_demo_clean_1'],
      ['P1', 'missing_reference', 'demo-order-8'],
      ['P1', 'refund_mismatch', 'demo-order-5'],
      ['P1', 'ticket_valid_after_refund', 'demo-order-5'],
    ]);
    expect(atelier.compared).toEqual({ provider: 7, local: 8 });
  });

  it('describes a difference with amounts and counts only', () => {
    const amount = atelier.findings.find((f) => f.check === 'amount_mismatch')!;
    expect(amount.detail).toBe('provider 59.00 EUR, ledger 49.00 EUR');
    for (const f of atelier.findings) expect(`${f.title} ${f.detail} ${f.ref}`).not.toMatch(/@/);
  });

  it('flags a missing accounting document as P2 and passes a clean PayPal booking', () => {
    const residences = reconcile({ provider: 'stripe_residences', window: DAY, providerPayments: DEMO_PROVIDER_PAYMENTS, localPayments: DEMO_LOCAL_PAYMENTS });
    expect(residences.findings.map((f) => [f.priority, f.check, f.ref])).toEqual([['P2', 'missing_document', 'BLG-DEMO01']]);
    const paypal = reconcile({ provider: 'paypal', window: DAY, providerPayments: DEMO_PROVIDER_PAYMENTS, localPayments: DEMO_LOCAL_PAYMENTS });
    expect(paypal.findings).toEqual([]);
    expect(paypal.fees).toEqual([
      expect.objectContaining({ provider: 'paypal', idempotencyKey: 'fee:paypal:DEMOCAPTURE0001', amountCents: 1079, currency: 'EUR', basis: 'verified' }),
    ]);
  });

  it('becomes money incidents keyed recon:<check>:<ref>, which never auto-resolve', () => {
    const conditions = atelier.findings.map(findingToCondition);
    expect(conditions[0]).toEqual({
      dedupeKey: 'recon:money_without_order:cs_demo_orphan',
      priority: 'P0',
      title: 'Money without an order (stripe_atelier)',
      division: 'atelier',
      subjectRef: 'cs_demo_orphan',
    });
    for (const c of conditions) expect(isMoneyIncident(c.dedupeKey)).toBe(true);
  });

  it('is deterministic: the same inputs give the same report', () => {
    const again = reconcile({ provider: 'stripe_atelier', window: DAY, providerPayments: [...DEMO_PROVIDER_PAYMENTS].reverse(), localPayments: DEMO_LOCAL_PAYMENTS });
    expect(again.findings).toEqual(atelier.findings);
    expect(again.fees).toEqual(atelier.fees);
  });
});

describe('edge cases', () => {
  const pay = (over: Partial<ProviderPayment> = {}): ProviderPayment => ({
    provider: 'stripe_atelier',
    providerRef: 'cs_x',
    status: 'paid',
    amountCents: 5900,
    currency: 'EUR',
    refundedCents: 0,
    localRef: 'o1',
    createdAt: '2026-12-15T12:00:00.000Z',
    fee: null,
    ...over,
  });
  const row = (over: Partial<LocalPayment> = {}): LocalPayment => ({
    provider: 'stripe_atelier',
    kind: 'order',
    localRef: 'o1',
    status: 'paid',
    providerRef: 'cs_x',
    amountCents: 5900,
    currency: 'EUR',
    refundedCents: 0,
    paidAt: '2026-12-15T12:01:00.000Z',
    ...over,
  });
  const run = (p: ProviderPayment[], l: LocalPayment[]) => reconcile({ provider: 'stripe_atelier', window: DAY, providerPayments: p, localPayments: l }).findings.map((f) => f.check);

  it('a clean pair is clean', () => {
    expect(run([pay()], [row()])).toEqual([]);
  });

  it('a provider payment matched only by our echoed reference is not "money without order"', () => {
    expect(run([pay({ providerRef: 'cs_other' })], [row({ providerRef: null })])).toEqual(['missing_reference']);
  });

  it('a local row whose provider object was not fetched is not declared unpaid', () => {
    expect(run([], [row()])).toEqual([]);
  });

  it('a currency mismatch is an amount mismatch', () => {
    expect(run([pay({ currency: 'USD' })], [row()])).toEqual(['amount_mismatch']);
  });

  it('excess tickets are P1, and a fully refunded order with no tickets is not "missing"', () => {
    expect(run([pay()], [row({ tickets: { expected: 1, issued: 2, valid: 2 } })])).toEqual(['tickets_excess']);
    expect(run([pay({ status: 'refunded', refundedCents: 5900 })], [row({ status: 'refunded', refundedCents: 5900, tickets: { expected: 1, issued: 0, valid: 0 } })])).toEqual([]);
  });

  it('an open or failed provider payment is ignored on the provider side', () => {
    expect(run([pay({ status: 'open', localRef: null, providerRef: 'cs_open' })], [])).toEqual([]);
  });

  it('withholds a reference that is not an identifier', () => {
    const f = reconcile({ provider: 'stripe_atelier', window: DAY, providerPayments: [], localPayments: [row({ localRef: 'guest@example.invalid', providerRef: null })] }).findings;
    expect(f[0].ref).toBe('(withheld)');
    expect(findingToCondition(f[0]).subjectRef).toBeNull();
  });
});

describe('fee postings', () => {
  it('come only from provider-reported fees, labelled verified, once per source', () => {
    const report = reconcile({ provider: 'stripe_atelier', window: DAY, providerPayments: DEMO_PROVIDER_PAYMENTS, localPayments: DEMO_LOCAL_PAYMENTS });
    expect(report.fees.every((f) => f.basis === 'verified')).toBe(true);
    expect(report.fees.map((f) => f.sourceRef)).toEqual(['txn_demo_amount', 'txn_demo_clean_1', 'txn_demo_orphan', 'txn_demo_refund', 'txn_demo_tickets']);
    // cs_demo_clean_2's fee is not reported yet: no posting, counted as pending.
    expect(report.fees.some((f) => f.providerRef === 'cs_demo_clean_2')).toBe(false);
    expect(report.feesPending).toBe(1);
    const dup = feePostings([...DEMO_PROVIDER_PAYMENTS, ...DEMO_PROVIDER_PAYMENTS]);
    expect(new Set(dup.map((f) => f.idempotencyKey)).size).toBe(dup.length);
  });

  it('are integer cents and refuse a malformed figure', () => {
    const p = fromStripeCheckoutSession(DEMO_STRIPE_SESSIONS[0]);
    expect(feePostings([{ ...p, fee: { amountCents: 1.5, currency: 'EUR', sourceRef: 'txn' } }])).toEqual([]);
    expect(feePostings([{ ...p, fee: { amountCents: 10, currency: 'eur', sourceRef: 'txn' } }])).toEqual([]);
    expect(feePostings([{ ...p, status: 'open' }])).toEqual([]);
  });
});

describe('provider mappers', () => {
  it('parses PayPal decimals without floating point', () => {
    expect(decimalToCents('0.1')).toBe(10);
    expect(decimalToCents('19.99')).toBe(1999);
    expect(decimalToCents('360')).toBe(36000);
    expect(decimalToCents('1.005')).toBeNull();
    expect(decimalToCents('abc')).toBeNull();
  });

  it('maps a PayPal capture with its completed refunds', () => {
    const p = fromPayPalCapture(
      { id: 'CAP', status: 'PARTIALLY_REFUNDED', amount: { value: '100.00', currency_code: 'EUR' }, invoice_id: 'BLG-AAAAAA', create_time: '2026-12-15T10:00:00Z' },
      [
        { id: 'R1', status: 'COMPLETED', amount: { value: '30.00', currency_code: 'EUR' } },
        { id: 'R2', status: 'PENDING', amount: { value: '20.00', currency_code: 'EUR' } },
      ]
    );
    expect(p).toMatchObject({ status: 'partially_refunded', amountCents: 10000, refundedCents: 3000, localRef: 'BLG-AAAAAA', fee: null });
  });

  it('maps a Stripe Checkout Session: unpaid is open, metadata order id wins', () => {
    const open = fromStripeCheckoutSession({ ...DEMO_STRIPE_SESSIONS[0], status: 'open', payment_status: 'unpaid' });
    expect(open).toMatchObject({ status: 'open', fee: null });
    const paid = fromStripeCheckoutSession({ ...DEMO_STRIPE_SESSIONS[0], client_reference_id: 'other' });
    expect(paid).toMatchObject({ status: 'paid', localRef: 'demo-order-1', currency: 'EUR' });
  });
});

describe('the run', () => {
  it('lists the window, retrieves the local rows the list did not cover, and only reads', async () => {
    const early: ProviderPayment = { ...fromStripeCheckoutSession(DEMO_STRIPE_SESSIONS[0]), providerRef: 'cs_demo_early', createdAt: '2026-12-14T20:00:00.000Z' };
    const provider = fixtureProviderReader('stripe_atelier', [...DEMO_PROVIDER_PAYMENTS, early]);
    const retrieve = vi.spyOn(provider, 'retrieve');
    const ledger = fixtureLedgerReader([
      ...DEMO_LOCAL_PAYMENTS,
      { provider: 'stripe_atelier', kind: 'order', localRef: 'demo-order-10', status: 'paid', providerRef: 'cs_demo_early', amountCents: 5900, currency: 'EUR', refundedCents: 0, paidAt: '2026-12-15T08:00:00.000Z' },
    ]);
    const report = await runReconciliation({ provider, ledger, window: DAY });
    expect(retrieve).toHaveBeenCalledWith(['cs_demo_early']);
    expect(report.findings.some((f) => f.ref === 'demo-order-10')).toBe(false);
    expect(report.compared.provider).toBe(8);
  });
});

describe('the Stripe reader', () => {
  const key = ['rk', 'test', 'demo0000000000000000'].join('_');

  it('pages with GET requests only and maps every object', async () => {
    const calls: Array<{ url: string; method?: string; headers?: Record<string, string> }> = [];
    const pages = [
      { data: [DEMO_STRIPE_SESSIONS[0]], has_more: true },
      { data: [DEMO_STRIPE_SESSIONS[1]], has_more: false },
    ];
    const fetchImpl = vi.fn(async (url: string, init?: { method?: string; headers?: Record<string, string> }) => {
      calls.push({ url, ...init });
      return { ok: true, status: 200, json: async () => pages[calls.length - 1] };
    });
    const reader = stripeReader({ account: 'atelier', secretKey: key, fetchImpl });
    const out = await reader.list(DAY);
    expect(out.map((p) => p.providerRef)).toEqual(['cs_demo_clean_1', 'cs_demo_clean_2']);
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
    expect(calls[0].url).toContain('https://api.stripe.com/v1/checkout/sessions?');
    expect(decodeURIComponent(calls[0].url)).toContain('created[gte]=1797289200');
    expect(decodeURIComponent(calls[0].url)).toContain('expand[]=data.payment_intent.latest_charge.balance_transaction');
    expect(calls[1].url).toContain('starting_after=cs_demo_clean_1');
    expect(calls[0].headers?.authorization).toBe(`Bearer ${key}`);
  });

  it('reports an HTTP failure by status only, and skips a reference that is not a Stripe id', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 401, json: async () => ({ error: { message: `Invalid API Key provided: ${key}` } }) }));
    const reader = stripeReader({ account: 'residences', secretKey: key, fetchImpl });
    await expect(reader.list(DAY)).rejects.toThrow(/^STRIPE_HTTP_401$/);
    await expect(reader.retrieve(['../../v1/charges'])).resolves.toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
