/**
 * WP-F — Atelier edition economics, TypeScript side (04 §4.8, M-01).
 *
 *   costs     form validation (integer cents, no invented VAT), the ledger
 *             (voided entries stay visible, never count), budget vs actual
 *   fees      Stripe's own balance-transaction figures — never estimated;
 *             the read is a GET (mocked Stripe over a fake fetch); failures
 *             are contained; the retry is bounded; stored fees feed
 *             reconciliation's fee postings
 *   economics contribution = verified payments − confirmed refunds −
 *             verified fees − live actual costs
 *   preview   the demo figures are labelled, at example.invalid, VAT-free
 *
 * The database rules are proven against real Postgres by
 * tests/sql/atelier/economics.sql (./scripts/atelier-db-test.sh).
 */
import Stripe from 'stripe';
import { describe, expect, it, vi } from 'vitest';
import type { AtelierPaymentFeeRow, EditionCostRow } from '@/lib/platform/schema';
import { budgetVsActual, costFromForm, costLedger, liveCosts, voidReasonFrom } from '@/lib/atelier/costs';
import { captureFee, editionFeeSummary, feeFromPaymentIntent, retrievePaymentIntentWithFee, retryPendingFees, withStoredFees, type FeeDeps } from '@/lib/atelier/fees';
import { economicsFrom } from '@/lib/atelier/economics';
import { PREVIEW_FIGURES_LABEL, previewAdminEdition, previewAdminEditions, previewEditionCosts, previewEditionFees } from '@/lib/atelier/preview';
import { loaded } from '@/lib/admin/load-state';
import { feePostings } from '@/lib/reconciliation/fees';
import type { ProviderPayment } from '@/lib/reconciliation/types';
import type { AdminOrder } from '@/lib/atelier/admin-types';

const NOW = new Date('2027-03-01T12:00:00Z');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function cost(over: Partial<EditionCostRow> = {}): EditionCostRow {
  return {
    id: '00000000-0000-4000-8000-00000000c001', edition_id: 'e', category: 'materials', kind: 'actual', amount_cents: 1000, vat_rate_bp: null,
    supplier: null, document_ref: null, entered_by: 'op@example.invalid', entered_at: '2027-02-01T10:00:00Z', note: null,
    voided_at: null, voided_by: null, void_reason: null, corrects_id: null, ...over,
  };
}

function order(over: Partial<AdminOrder> = {}): AdminOrder {
  return {
    id: 'o-1', orderNumber: 'ATL-TEST-0001', status: 'paid', quantity: 2, totalCents: 11800, amountReceivedCents: 11800, refundedCents: 0,
    firstName: 'Demo', lastName: 'Gast', email: 'demo@example.invalid', locale: 'de', marketingConsent: false, paidAt: '2027-02-20T10:00:00Z',
    createdAt: '2027-02-20T09:58:00Z', holdExpiresAt: '2027-02-20T10:33:00Z', reviewReason: null, livemode: false,
    tickets: { total: 2, checkedIn: 0, void: 0 }, refunds: [], ...over,
  };
}

/* ── Costs ────────────────────────────────────────────────────────────── */

describe('cost entry validation', () => {
  const base = { category: 'artist', kind: 'actual', amount: '250,00' };

  it('parses gross euro text to integer cents and keeps VAT empty unless typed', () => {
    expect(costFromForm(base)).toEqual({ ok: true, value: { category: 'artist', kind: 'actual', amountCents: 25000, vatRateBp: null, supplier: null, documentRef: null, note: null } });
    expect(costFromForm({ ...base, amount: '1.190,5', vat: '19', supplier: '  Demo   Studio ', document_ref: 'RE-1', note: 'x' })).toMatchObject({
      ok: true,
      value: { amountCents: 119050, vatRateBp: 1900, supplier: 'Demo Studio', documentRef: 'RE-1', note: 'x' },
    });
  });

  it('refuses what the database would refuse, in words', () => {
    for (const [f, msg] of [
      [{ ...base, category: 'champagne' }, /category/],
      [{ ...base, kind: 'forecast' }, /budget or actual/],
      [{ ...base, amount: '' }, /Enter the amount/],
      [{ ...base, amount: '12.5.0' }, /look like/],
      [{ ...base, amount: '0' }, /above 0/],
      [{ ...base, amount: '-5' }, /look like/],
      [{ ...base, amount: '100000,01' }, /out of range/],
      [{ ...base, vat: 'nineteen' }, /VAT/],
      [{ ...base, supplier: 'x'.repeat(161) }, /Supplier/],
      [{ ...base, document_ref: 'x'.repeat(201) }, /Document/],
    ] as Array<[Record<string, string>, RegExp]>) {
      const r = costFromForm(f);
      expect(r.ok, JSON.stringify(f).slice(0, 80)).toBe(false);
      if (!r.ok) expect(r.error).toMatch(msg);
    }
  });

  it('needs a real reason to void or correct', () => {
    expect(voidReasonFrom('  ')).toMatchObject({ ok: false });
    expect(voidReasonFrom('ab')).toMatchObject({ ok: false });
    expect(voidReasonFrom(' entered   twice ')).toEqual({ ok: true, value: 'entered twice' });
    expect(voidReasonFrom('x'.repeat(481))).toMatchObject({ ok: false });
  });
});

describe('the cost ledger', () => {
  const original = cost({ id: 'c1', amount_cents: 10850, voided_at: '2027-02-02T10:00:00Z', voided_by: 'op@example.invalid', void_reason: 'corrected: delivery missing' });
  const replacement = cost({ id: 'c2', amount_cents: 11900, corrects_id: 'c1', entered_at: '2027-02-02T10:00:00Z' });
  const budget = cost({ id: 'c3', kind: 'budget', amount_cents: 12000, entered_at: '2027-01-30T10:00:00Z' });
  const rows = [replacement, original, budget];

  it('keeps voided entries visible, linked to their replacement, oldest first', () => {
    const ledger = costLedger(rows);
    expect(ledger.map((e) => e.id)).toEqual(['c3', 'c1', 'c2']);
    expect(ledger[1]).toMatchObject({ voided: { by: 'op@example.invalid', reason: 'corrected: delivery missing' }, correctedById: 'c2' });
    expect(ledger[2]).toMatchObject({ voided: null, correctsId: 'c1', categoryLabel: 'Materials' });
  });

  it('counts only live entries in budget vs actual', () => {
    expect(liveCosts(rows).map((r) => r.id)).toEqual(['c2', 'c3']);
    expect(budgetVsActual(rows)).toEqual([{ category: 'materials', label: 'Materials', budgetCents: 12000, actualCents: 11900, varianceCents: -100 }]);
    expect(budgetVsActual([cost({ category: 'dj', kind: 'budget', amount_cents: 20000 })])[0].varianceCents).toBeNull();
  });
});

/* ── Fees ─────────────────────────────────────────────────────────────── */

const k = (...p: string[]) => p.join('_');

function paymentIntent(over: { bt?: unknown; chargeStatus?: string; status?: string } = {}) {
  return {
    id: 'pi_test_fee', object: 'payment_intent', status: over.status ?? 'succeeded',
    latest_charge: {
      id: 'ch_test_fee', object: 'charge', status: over.chargeStatus ?? 'succeeded', paid: true,
      balance_transaction: 'bt' in over ? over.bt : { id: 'txn_test_fee', object: 'balance_transaction', amount: 11800, fee: 202, net: 11598, currency: 'eur' },
    },
  };
}

describe('Stripe fee — only Stripe’s own figures', () => {
  it('reads fee, net, amount, currency and id from the balance transaction', () => {
    expect(feeFromPaymentIntent(paymentIntent())).toEqual({ balanceTransaction: 'txn_test_fee', amountCents: 11800, feeCents: 202, netCents: 11598, currency: 'EUR' });
  });

  it('is pending — null, never an estimate — until Stripe reports it', () => {
    expect(feeFromPaymentIntent(paymentIntent({ bt: null }))).toBeNull();
    expect(feeFromPaymentIntent(paymentIntent({ bt: 'txn_not_expanded' }))).toBeNull();
    expect(feeFromPaymentIntent(paymentIntent({ status: 'processing' }))).toBeNull();
    expect(feeFromPaymentIntent(paymentIntent({ chargeStatus: 'pending' }))).toBeNull();
    expect(feeFromPaymentIntent(paymentIntent({ bt: { id: 'txn_x', amount: 11800, fee: 202, net: 11000, currency: 'eur' } }))).toBeNull();
    expect(feeFromPaymentIntent(paymentIntent({ bt: { id: 'txn_x', amount: 11800, fee: 2.5, net: 11797.5, currency: 'eur' } }))).toBeNull();
    expect(feeFromPaymentIntent(paymentIntent({ bt: { id: 'bt_x', amount: 11800, fee: 202, net: 11598, currency: 'eur' } }))).toBeNull();
    expect(feeFromPaymentIntent({ object: 'checkout.session' })).toBeNull();
    expect(feeFromPaymentIntent(null)).toBeNull();
  });

  it('asks Stripe with one read-only GET (mocked Stripe, fake fetch)', async () => {
    const requests: Array<{ method: string; url: string; body: unknown }> = [];
    const fakeFetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
      requests.push({ method: init?.method ?? 'GET', url: String(url), body: init?.body ?? null });
      return new Response(JSON.stringify(paymentIntent()), { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'req_test' } });
    });
    const stripe = new Stripe(k('rk', 'test', 'feeunit'), {
      httpClient: Stripe.createFetchHttpClient(fakeFetch as unknown as typeof fetch),
      maxNetworkRetries: 0,
      telemetry: false,
    });
    const pi = await retrievePaymentIntentWithFee(stripe, 'pi_test_fee');
    expect(requests).toHaveLength(1);
    expect(requests[0].method).toBe('GET');
    const u = new URL(requests[0].url);
    expect(u.hostname).toBe('api.stripe.com');
    expect(u.pathname).toBe('/v1/payment_intents/pi_test_fee');
    expect(Array.from(u.searchParams.entries())).toEqual([['expand[0]', 'latest_charge.balance_transaction']]);
    expect(requests[0].body ?? null).toBeNull();
    expect(feeFromPaymentIntent(pi)).toMatchObject({ feeCents: 202, balanceTransaction: 'txn_test_fee' });
  });
});

describe('fee capture never gets in the way', () => {
  const deps = (over: Partial<FeeDeps> = {}): FeeDeps & { record: ReturnType<typeof vi.fn> } => ({
    retrieve: vi.fn(async () => paymentIntent()),
    record: vi.fn(async () => ({ outcome: 'recorded' as const })),
    ...over,
  }) as FeeDeps & { record: ReturnType<typeof vi.fn> };

  it('stores the verified fee, labelled with its source', async () => {
    const d = deps();
    expect(await captureFee('pi_test_fee', 'webhook', d)).toBe('recorded');
    expect(d.record).toHaveBeenCalledWith({ balanceTransaction: 'txn_test_fee', amountCents: 11800, feeCents: 202, netCents: 11598, currency: 'EUR', paymentIntent: 'pi_test_fee', source: 'webhook' });
  });

  it('stores nothing while pending, and contains every failure', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const pending = deps({ retrieve: vi.fn(async () => paymentIntent({ bt: null })) });
    expect(await captureFee('pi_test_fee', 'webhook', pending)).toBe('pending');
    expect(pending.record).not.toHaveBeenCalled();
    const down = deps({ retrieve: vi.fn(async () => { throw new Error('ECONNRESET'); }) });
    expect(await captureFee('pi_test_fee', 'webhook', down)).toBe('failed');
    expect(down.record).not.toHaveBeenCalled();
    const dbDown = deps({ record: vi.fn(async () => { throw new Error('db'); }) });
    expect(await captureFee('pi_test_fee', 'retry', dbDown)).toBe('failed');
    expect(await captureFee('cs_test_not_a_pi', 'webhook', deps())).toBe('invalid');
    vi.restoreAllMocks();
  });

  it('retries a bounded number of pending payments, newest first as the database lists them', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const candidates = vi.fn(async (n: number) => Array.from({ length: n }, (_, i) => ({ order_id: `o${i}`, order_number: `ATL-${i}`, payment_intent: `pi_r${i}`, paid_at: null })));
    let call = 0;
    const retrieve = vi.fn(async () => (++call === 2 ? paymentIntent({ bt: null }) : call === 3 ? Promise.reject(new Error('timeout')) : paymentIntent()));
    const r = await retryPendingFees({ candidates, retrieve, record: async () => ({ outcome: 'recorded' }) }, 4);
    expect(candidates).toHaveBeenCalledWith(4);
    expect(r).toEqual({ checked: 4, recorded: 2, pending: 1, failed: 1 });
    expect((await retryPendingFees({ candidates, retrieve, record: async () => ({ outcome: 'recorded' }) }, 500)).checked).toBe(25);
    expect(await retryPendingFees({ candidates: async () => { throw new Error('db'); }, retrieve, record: async () => ({ outcome: 'recorded' }) })).toEqual({ checked: 0, recorded: 0, pending: 0, failed: 1 });
    vi.restoreAllMocks();
  });
});

describe('stored fees feed reconciliation', () => {
  const provider = (over: Partial<ProviderPayment> = {}): ProviderPayment => ({
    provider: 'stripe_atelier', providerRef: 'cs_test_1', status: 'paid', amountCents: 11800, currency: 'EUR', refundedCents: 0, localRef: 'o-1', createdAt: '2027-02-20T10:00:00Z', fee: null, ...over,
  });
  const stored = [{ fee: { fee_cents: 202, currency: 'EUR', balance_transaction_id: 'txn_1', payment_intent: 'pi_1' }, stripeSessionId: 'cs_test_1' }];

  it('becomes ProviderPayment.fee and a verified, idempotent fee posting', () => {
    const payments = withStoredFees([provider(), provider({ providerRef: 'cs_test_2', localRef: 'o-2' })], stored);
    expect(payments[0].fee).toEqual({ amountCents: 202, currency: 'EUR', sourceRef: 'txn_1' });
    expect(payments[1].fee).toBeNull();
    expect(feePostings(payments)).toEqual([
      { provider: 'stripe_atelier', idempotencyKey: 'fee:stripe_atelier:txn_1', sourceRef: 'txn_1', providerRef: 'cs_test_1', localRef: 'o-1', amountCents: 202, currency: 'EUR', occurredAt: '2027-02-20T10:00:00Z', basis: 'verified' },
    ]);
  });

  it('never replaces a fee the provider reported, and touches no other provider', () => {
    const own = { amountCents: 199, currency: 'EUR', sourceRef: 'txn_own' };
    expect(withStoredFees([provider({ fee: own })], stored)[0].fee).toBe(own);
    expect(withStoredFees([provider({ provider: 'stripe_residences' })], stored)[0].fee).toBeNull();
    expect(withStoredFees([provider({ providerRef: 'pi_1' })], stored)[0].fee?.sourceRef).toBe('txn_1');
  });
});

/* ── Economics ────────────────────────────────────────────────────────── */

describe('edition economics', () => {
  const fee = (order_id: string, fee_cents: number, currency = 'EUR'): AtelierPaymentFeeRow => ({
    id: `f-${order_id}`, order_id, payment_intent: 'pi_1', balance_transaction_id: `txn_${order_id}`, amount_cents: 11800, fee_cents, net_cents: 11800 - fee_cents,
    currency, basis: 'verified', source: 'webhook', recorded_at: '2027-02-20T10:01:00Z',
  });
  const costs = [
    cost({ id: 'a', category: 'artist', amount_cents: 25000 }),
    cost({ id: 'v', category: 'materials', amount_cents: 99999, voided_at: '2027-02-02T00:00:00Z', voided_by: 'op@example.invalid', void_reason: 'twice' }),
    cost({ id: 'b', category: 'artist', kind: 'budget', amount_cents: 30000 }),
  ];

  it('subtracts confirmed refunds, verified fees and live actual costs — nothing else', () => {
    const orders = [
      order({ id: 'o-1' }),
      order({ id: 'o-2', status: 'partially_refunded', refunds: [{ id: 'r', status: 'succeeded', amountCents: 5900, stripeRefundId: 're_1', requestedBy: 'op', createdAt: '' }] }),
      order({ id: 'o-3', status: 'paid', refunds: [{ id: 'r2', status: 'pending', amountCents: 1000, stripeRefundId: null, requestedBy: 'op', createdAt: '' }] }),
    ];
    const e = economicsFrom(orders, loaded(costs, false, NOW), loaded([fee('o-1', 202), fee('o-2', 202)], false, NOW), null, NOW);
    expect(e.figures.revenueCents).toBe(3 * 11800);
    expect(e.figures.refundsCents).toBe(5900);
    expect(e.figures.feesVerifiedCents).toBe(404);
    expect(e.figures.costsActualCents).toBe(25000);
    expect(e.figures.costsBudgetCents).toBe(30000);
    expect(e.figures.contributionCents).toBe(3 * 11800 - 5900 - 404 - 25000);
    expect(e.figures.incomplete).toEqual(expect.arrayContaining(['refunds in flight', 'Stripe fee pending for 1 payment(s)']));
    expect(e.fees).toMatchObject({ state: 'ok', data: { verifiedPayments: 2, pendingPayments: 1, verifiedCents: 404 } });
    expect(e.entries.state === 'ok' && e.entries.data.find((x) => x.id === 'v')?.voided).toBeTruthy();
  });

  it('shows fees as not verified — and subtracts none — until Stripe reported one', () => {
    const e = economicsFrom([order()], loaded(costs, false, NOW), loaded([], false, NOW), null, NOW);
    expect(e.figures.feesVerifiedCents).toBeNull();
    expect(e.figures.contributionCents).toBe(11800 - 25000);
    expect(e.figures.incomplete).toContain('payment fees not verified yet');
  });

  it('never adds a fee in another currency, and says when fees or costs could not be read', () => {
    const other = economicsFrom([order()], loaded(costs, false, NOW), loaded([fee('o-1', 300, 'USD')], false, NOW), null, NOW);
    expect(other.figures.feesVerifiedCents).toBeNull();
    expect(other.figures.incomplete).toContain('1 fee(s) in another currency, not added');
    const unread = economicsFrom([order()], { state: 'error', error: 'x', loadedAt: '' }, { state: 'awaiting_infrastructure', what: 'payment fees', loadedAt: '' }, null, NOW);
    expect(unread.figures.incomplete).toEqual(expect.arrayContaining(['costs could not be read', 'payment fees could not be read']));
    expect(unread.entries.state).toBe('error');
    expect(unread.fees.state).toBe('awaiting_infrastructure');
  });

  it('counts a payment for its fee only when it was verified', () => {
    const s = editionFeeSummary(
      [order({ id: 'a' }), order({ id: 'b', status: 'pending', paidAt: null, amountReceivedCents: null }), order({ id: 'c', status: 'expired', paidAt: null })],
      [],
    );
    expect(s).toEqual({ verifiedCents: 0, verifiedPayments: 0, pendingPayments: 1, otherCurrency: 0 });
  });
});

/* ── Preview figures ──────────────────────────────────────────────────── */

describe('preview economics are labelled demonstration figures', () => {
  const editions = previewAdminEditions(NOW).sort((a, b) => a.startsAt.localeCompare(b.startsAt));

  it('labels every cost, invents no VAT, names only example.invalid operators', () => {
    const all = editions.flatMap((e) => previewEditionCosts(e.id, NOW));
    expect(all.length).toBeGreaterThan(5);
    for (const c of all) {
      expect(c.note).toBe(PREVIEW_FIGURES_LABEL);
      expect(c.vat_rate_bp).toBeNull();
      expect(c.entered_by).toMatch(/@example\.invalid$/);
      if (c.voided_by) expect(c.voided_by).toMatch(/@example\.invalid$/);
      if (c.supplier) expect(c.supplier).toMatch(/Beispiel/);
      expect(c.id).toMatch(UUID);
    }
    expect(new Set(all.map((c) => c.id)).size).toBe(all.length);
  });

  it('demonstrates a void and a correction that the ledger links', () => {
    const first = previewEditionCosts(editions[0].id, NOW);
    const ledger = costLedger(first);
    expect(ledger.filter((e) => e.voided)).toHaveLength(2);
    const corrected = ledger.find((e) => e.correctsId);
    expect(corrected && ledger.find((e) => e.id === corrected.correctsId)?.voided?.reason).toMatch(/^corrected:/);
  });

  it('demonstrates verified and pending fees, consistent with the demo orders', () => {
    const first = previewAdminEdition(editions[0].id, NOW)!;
    const fees = previewEditionFees(editions[0].id, NOW);
    expect(fees.length).toBeGreaterThan(0);
    for (const f of fees) {
      expect(f.net_cents).toBe(f.amount_cents - f.fee_cents);
      expect(f.basis).toBe('verified');
      expect(first.orders.some((o) => o.id === f.order_id && o.amountReceivedCents === f.amount_cents)).toBe(true);
    }
    const second = previewAdminEdition(editions[1].id, NOW)!;
    const e = economicsFrom(second.orders, loaded(previewEditionCosts(editions[1].id, NOW), true, NOW), loaded(previewEditionFees(editions[1].id, NOW), true, NOW), PREVIEW_FIGURES_LABEL, NOW);
    expect(e.figures.feesVerifiedCents).toBeNull();
    expect(e.fees).toMatchObject({ data: { pendingPayments: 1 } });
  });
});
