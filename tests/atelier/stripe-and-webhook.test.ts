import Stripe from 'stripe';
import { describe, expect, it, vi } from 'vitest';
import { checkoutSessionParams, verifyAtelierWebhook } from '@/lib/atelier/stripe';
import { isStripeCheckoutUrl } from '@/lib/atelier/checkout';
import { handleAtelierEvent, UnboundPaymentError, type WebhookDeps } from '@/lib/atelier/webhook';

const SECRET = ['whsec', 'atelier', 'unit'].join('_');
const META = { bolagio_area: 'atelier', atelier_order: 'ATL-7K2M-9QXR', atelier_order_id: 'o-1', atelier_edition: 'x' };

async function signed(type: string, object: Record<string, unknown>, opts: { livemode?: boolean; secret?: string; tamper?: boolean } = {}) {
  const payload = JSON.stringify({ id: `evt_${Math.random().toString(36).slice(2)}`, object: 'event', type, livemode: opts.livemode ?? false, data: { object }, api_version: '2026-11-18.endive', created: Math.floor(Date.now() / 1000) });
  const header = await Stripe.webhooks.generateTestHeaderStringAsync({ payload, secret: opts.secret ?? SECRET });
  return { raw: opts.tamper ? payload.replace('11800', '100') : payload, header };
}

function deps(over: Partial<WebhookDeps> = {}): WebhookDeps & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    livemode: false,
    confirmOrderPaid: vi.fn(async (i) => { calls.push(`confirm:${i.sessionId}:${i.amountTotal}:${i.currency}:${i.paymentIntent}`); return { outcome: 'issued', order_id: 'o-1', order_number: 'ATL-7K2M-9QXR', tickets: 2 } as const; }),
    cancelPendingOrder: vi.fn(async (s, r) => { calls.push(`cancel:${s}:${r}`); return 'released'; }),
    recordRefund: vi.fn(async (i) => { calls.push(`refund:${i.refundId}:${i.status}`); return { outcome: 'recorded', order_status: 'refunded' }; }),
    orderByPaymentIntent: vi.fn(async (pi) => (pi === 'pi_atelier' ? { id: 'o-1' } : null)),
    ...over,
  };
}

const session = (o: Record<string, unknown> = {}) => ({
  id: 'cs_test_abc', object: 'checkout.session', mode: 'payment', payment_status: 'paid', amount_total: 11800, currency: 'eur',
  payment_intent: 'pi_atelier', livemode: false, metadata: META, ...o,
});

describe('Checkout Session parameters', () => {
  const params = checkoutSessionParams({
    orderId: 'o-1', orderNumber: 'ATL-7K2M-9QXR', editionId: 'e-1', editionSlug: 'session-maerz', productName: 'Atelier Session',
    unitAmountCents: 5900, quantity: 2, email: 'guest@example.de', locale: 'de', successUrl: 'https://x/s', cancelUrl: 'https://x/c', expiresAt: 1_900_000_000,
  });
  it('charges the order price in EUR, gross, card only', () => {
    expect(params.mode).toBe('payment');
    expect(params.allowed_payment_method_types).toEqual(['card']);
    expect(params.line_items).toEqual([{ quantity: 2, price_data: { currency: 'eur', unit_amount: 5900, tax_behavior: 'inclusive', product_data: { name: 'Atelier Session' } } }]);
  });
  it('namespaces session and PaymentIntent, and puts no guest data in metadata', () => {
    expect(params.metadata).toMatchObject({ bolagio_area: 'atelier', atelier_order: 'ATL-7K2M-9QXR' });
    expect(params.payment_intent_data?.metadata).toEqual(params.metadata);
    const meta = JSON.stringify([params.metadata, params.payment_intent_data]);
    expect(meta).not.toContain('guest@example.de');
    expect(meta).not.toMatch(/BLG-/);
    expect((params as Record<string, unknown>).payment_method_types).toBeUndefined();
  });
});

describe('Checkout redirect target', () => {
  it('accepts only Stripe-hosted Checkout in a deployment', () => {
    expect(isStripeCheckoutUrl('https://checkout.stripe.com/c/pay/cs_test_a1')).toBe(true);
    for (const bad of [
      'http://checkout.stripe.com/c/pay/cs_test_a1',
      'https://checkout.stripe.com.evil.example/c/pay',
      'https://evil.example/?u=https://checkout.stripe.com',
      'https://user:pw@checkout.stripe.com/c/pay',
      'javascript:alert(1)',
      'not a url',
    ]) expect(isStripeCheckoutUrl(bad), bad).toBe(false);
  });
  it('accepts the simulator page only when the simulator is configured', () => {
    const sim = 'http://127.0.0.1:4555';
    expect(isStripeCheckoutUrl('http://127.0.0.1:4555/__sim/checkout/cs_test_1', sim)).toBe(true);
    expect(isStripeCheckoutUrl('http://127.0.0.1:4556/__sim/checkout/cs_test_1', sim)).toBe(false);
    expect(isStripeCheckoutUrl('http://127.0.0.1:4555/__sim/checkout/cs_test_1')).toBe(false);
    expect(isStripeCheckoutUrl('https://checkout.stripe.com/c/pay/x', sim)).toBe(false);
  });
});

describe('Atelier webhook — signature', () => {
  it('accepts Stripe-signed raw bodies and rejects tampering or the wrong secret', async () => {
    const ok = await signed('checkout.session.completed', session());
    await expect(verifyAtelierWebhook(ok.raw, ok.header, SECRET)).resolves.toMatchObject({ type: 'checkout.session.completed' });
    const tampered = await signed('checkout.session.completed', session(), { tamper: true });
    await expect(verifyAtelierWebhook(tampered.raw, tampered.header, SECRET)).rejects.toThrow();
    const accommodation = await signed('checkout.session.completed', session(), { secret: ['whsec', 'accommodation'].join('_') });
    await expect(verifyAtelierWebhook(accommodation.raw, accommodation.header, SECRET)).rejects.toThrow();
    await expect(verifyAtelierWebhook(ok.raw, null, SECRET)).rejects.toThrow();
  });
});

describe('Atelier webhook — handling', () => {
  async function run(type: string, object: Record<string, unknown>, d = deps(), livemode = false) {
    const { raw, header } = await signed(type, object, { livemode });
    const event = await verifyAtelierWebhook(raw, header, SECRET);
    return { result: await handleAtelierEvent(event, d), d };
  }

  it('issues on a paid Atelier session, passing Stripe facts for the SQL to re-check', async () => {
    const { result, d } = await run('checkout.session.completed', session());
    expect(result).toMatchObject({ status: 'processed', detail: 'issued' });
    expect(d.calls).toEqual(['confirm:cs_test_abc:11800:eur:pi_atelier']);
  });

  it('ignores accommodation events and anything without the Atelier namespace', async () => {
    for (const [type, object] of [
      ['payment_intent.succeeded', { id: 'pi_x', object: 'payment_intent', metadata: { reference: 'BLG-ABC123', environment: 'staging' } }],
      ['payment_intent.amount_capturable_updated', { id: 'pi_x', object: 'payment_intent', metadata: META }],
      ['checkout.session.completed', session({ metadata: { reference: 'BLG-ABC123' } })],
      ['checkout.session.completed', session({ metadata: {} })],
      ['refund.created', { id: 're_x', object: 'refund', amount: 100, currency: 'eur', status: 'succeeded', payment_intent: 'pi_accommodation', metadata: {} }],
      ['charge.dispute.created', { id: 'dp_x', object: 'dispute' }],
    ] as const) {
      const { result, d } = await run(type, object as Record<string, unknown>);
      expect(result.status, `${type}`).toBe('ignored');
      expect(d.calls, type).toEqual([]);
    }
  });

  it('never issues for unpaid, setup-mode or other-mode sessions', async () => {
    expect((await run('checkout.session.completed', session({ payment_status: 'unpaid' }))).result.status).toBe('ignored');
    expect((await run('checkout.session.completed', session({ mode: 'setup' }))).result.status).toBe('ignored');
    // A live event reaching a test deployment.
    const { result, d } = await run('checkout.session.completed', session({ livemode: true }), deps(), true);
    expect(result).toEqual({ status: 'ignored', detail: 'other_mode' });
    expect(d.calls).toEqual([]);
  });

  it('escalates money for an unbound session instead of ignoring it', async () => {
    const d = deps({ confirmOrderPaid: vi.fn(async () => ({ outcome: 'unknown_order' } as const)) });
    await expect(run('checkout.session.completed', session(), d)).rejects.toBeInstanceOf(UnboundPaymentError);
  });

  it('reports a review outcome without claiming success', async () => {
    const d = deps({ confirmOrderPaid: vi.fn(async () => ({ outcome: 'requires_review', order_id: 'o', order_number: 'ATL-AAAA-BBBB', reason: 'amount_mismatch' } as const)) });
    expect((await run('checkout.session.completed', session(), d)).result).toMatchObject({ detail: 'requires_review:amount_mismatch' });
  });

  it('releases holds on expiry and failure', async () => {
    const a = await run('checkout.session.expired', session({ payment_status: 'unpaid' }));
    expect(a.d.calls).toEqual(['cancel:cs_test_abc:expired']);
    const b = await run('checkout.session.async_payment_failed', session({ payment_status: 'unpaid' }));
    expect(b.d.calls).toEqual(['cancel:cs_test_abc:failed']);
  });

  it('records refunds by namespace, or by an Atelier PaymentIntent for dashboard refunds', async () => {
    const tagged = await run('refund.updated', { id: 're_1', object: 'refund', amount: 11800, currency: 'eur', status: 'succeeded', payment_intent: 'pi_other', metadata: META });
    expect(tagged.d.calls).toEqual(['refund:re_1:succeeded']);
    const dashboard = await run('refund.created', { id: 're_2', object: 'refund', amount: 2000, currency: 'eur', status: 'succeeded', payment_intent: 'pi_atelier', metadata: {} });
    expect(dashboard.d.calls).toEqual(['refund:re_2:succeeded']);
  });
});
