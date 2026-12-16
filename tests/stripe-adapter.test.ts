/**
 * ══════════════════════════════════════════════════════════════════════════
 * STRIPE — the pure parts: vocabulary mapping, the persistence allow-list,
 * decline classification, configuration and the environment rules.
 *
 * The network parts (the official SDK against a simulated Stripe, signed
 * webhooks, the capture sequence) are tests/integration/stripe-cases.test.ts.
 * Key-shaped fixtures are assembled at run time, never literal.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { mapIntent, mapRefund, mapStripeEvent, sanitizeStripeEvent, stateFromIntentStatus } from '@/lib/payments/stripe/mapper';
import { stripeAdapter } from '@/lib/payments/stripe/provider';
import { PaymentProviderError } from '@/lib/payments/provider';
import { stripeConfig } from '@/lib/booking/config';
import { refusals, validateEnvironment, type EnvironmentSource } from '@/lib/config/environment';
import { enabledPaymentProviders } from '@/lib/payments';

const key = (...parts: string[]) => parts.join('_');

afterEach(() => vi.unstubAllEnvs());

describe('PaymentIntent status → our payment state', () => {
  it.each([
    ['requires_payment_method', 'order_created'],
    ['requires_confirmation', 'order_created'],
    ['requires_action', 'order_created'],
    ['requires_capture', 'approved'],
    ['processing', 'capture_pending'],
    ['succeeded', 'paid'],
    ['canceled', 'cancelled'],
    ['something_new', 'unknown'],
  ])('%s → %s', (status, state) => {
    expect(stateFromIntentStatus({ status })).toBe(state);
  });

  it('a failed authorisation back at requires_payment_method is denied, not merely created', () => {
    expect(stateFromIntentStatus({ status: 'requires_payment_method', last_payment_error: { code: 'card_declined' } })).toBe('denied');
  });

  it('maps the amount, and the capture only once succeeded — the capture id is the Charge', () => {
    const authorised = mapIntent({ id: 'pi_1', status: 'requires_capture', amount: 42500, currency: 'eur', metadata: { reference: 'BLG-AAAAAA' } });
    expect(authorised).toMatchObject({ orderId: 'pi_1', state: 'approved', amount: { amountCents: 42500, currency: 'EUR' }, reference: 'BLG-AAAAAA' });
    expect(authorised.captureId).toBeUndefined();
    expect(authorised.captured).toBeUndefined();

    const paid = mapIntent({ id: 'pi_1', status: 'succeeded', amount: 42500, amount_received: 42500, currency: 'eur', latest_charge: 'ch_1' });
    expect(paid).toMatchObject({ state: 'paid', captureId: 'ch_1', captured: { amountCents: 42500, currency: 'EUR' } });
  });

  it('reads refunds from an expanded Charge; only succeeded counts as refunded', () => {
    const order = mapIntent({
      id: 'pi_1', status: 'succeeded', amount: 42500, amount_received: 42500, currency: 'eur',
      latest_charge: { id: 'ch_1', refunds: { data: [
        { id: 're_1', status: 'succeeded', amount: 1000, currency: 'eur' },
        { id: 're_2', status: 'pending', amount: 500, currency: 'eur' },
        { id: 're_3', status: 'failed', amount: 200, currency: 'eur' },
      ] } },
    });
    expect(order.captureId).toBe('ch_1');
    expect(order.refunds?.map((r) => r.state)).toEqual(['refunded', 'capture_pending', 'denied']);
  });

  it('never reads a non-integer or negative amount as money', () => {
    expect(mapIntent({ id: 'pi', status: 'requires_capture', amount: 425.5, currency: 'eur' }).amount).toBeUndefined();
    expect(mapIntent({ id: 'pi', status: 'requires_capture', amount: -1, currency: 'eur' }).amount).toBeUndefined();
  });

  it('a refund is refunded only when Stripe says succeeded', () => {
    const requested = { amountCents: 1000, currency: 'EUR' };
    expect(mapRefund({ id: 're', status: 'succeeded', amount: 1000, currency: 'eur' }, requested).state).toBe('refunded');
    expect(mapRefund({ id: 're', status: 'pending', amount: 1000, currency: 'eur' }, requested).state).toBe('unknown');
    expect(mapRefund({ id: 're', status: 'failed', amount: 1000, currency: 'eur' }, requested).state).toBe('denied');
  });
});

describe('Stripe events → our vocabulary', () => {
  const pi = { id: 'pi_1', object: 'payment_intent', amount: 42500, amount_capturable: 42500, amount_received: 0, currency: 'eur', metadata: { reference: 'BLG-AAAAAA' } };

  it.each([
    ['payment_intent.amount_capturable_updated', 'approved'],
    ['payment_intent.processing', 'capture_pending'],
    ['payment_intent.payment_failed', 'denied'],
    ['payment_intent.canceled', 'cancelled'],
    ['payment_intent.created', 'unknown'],
  ])('%s → %s', (type, state) => {
    const e = mapStripeEvent({ id: 'evt_1', type, created: 1_800_000_000, data: { object: pi } });
    expect(e).toMatchObject({ provider: 'stripe', providerEventId: 'evt_1', eventType: type, orderId: 'pi_1', reference: 'BLG-AAAAAA', state });
  });

  it('succeeded carries the Charge as the capture and the RECEIVED amount', () => {
    const e = mapStripeEvent({ id: 'evt', type: 'payment_intent.succeeded', data: { object: { ...pi, status: 'succeeded', amount_received: 42500, latest_charge: 'ch_9' } } });
    expect(e).toMatchObject({ state: 'paid', captureId: 'ch_9', amountCents: 42500, currency: 'EUR' });
  });

  it('a refund event carries the REFUND id (as PayPal refunds do) and counts only when succeeded', () => {
    const ok = mapStripeEvent({ id: 'evt', type: 'refund.updated', data: { object: { id: 're_1', status: 'succeeded', amount: 1000, currency: 'eur', payment_intent: 'pi_1', charge: 'ch_1' } } });
    expect(ok).toMatchObject({ state: 'refunded', captureId: 're_1', orderId: 'pi_1', amountCents: 1000 });
    const pending = mapStripeEvent({ id: 'evt', type: 'refund.created', data: { object: { id: 're_1', status: 'pending', amount: 1000, currency: 'eur', payment_intent: 'pi_1' } } });
    expect(pending!.state).toBe('unknown');
    const failed = mapStripeEvent({ id: 'evt', type: 'refund.failed', data: { object: { id: 're_1', status: 'succeeded', amount: 1000, currency: 'eur', payment_intent: 'pi_1' } } });
    expect(failed!.state).toBe('unknown');
  });

  /*
   * Updated for R-01/R-14 (docs/platform-audit/03-findings.md). This test used
   * to pin funds_withdrawn → 'refunded' (with the CHARGE id as the "refund
   * id") and funds_reinstated / closed → 'unknown'. The first let a dispute
   * complete a refund an operator had decided; the second dropped the end of
   * a dispute on the floor. Every dispute step is now `disputed`, never
   * refund evidence, with the step named.
   */
  it('disputes: every step is a dispute with its phase, never a refund', () => {
    const d = { id: 'dp_1', amount: 42500, currency: 'eur', charge: 'ch_1', payment_intent: 'pi_1', status: 'needs_response' };
    expect(mapStripeEvent({ id: 'e1', type: 'charge.dispute.created', data: { object: d } }))
      .toMatchObject({ state: 'disputed', captureId: 'ch_1', orderId: 'pi_1', amountCents: 42500, dispute: { phase: 'created', status: 'needs_response' } });
    const withdrawn = mapStripeEvent({ id: 'e2', type: 'charge.dispute.funds_withdrawn', data: { object: d } })!;
    expect(withdrawn).toMatchObject({ state: 'disputed', captureId: 'ch_1', dispute: { phase: 'funds_withdrawn' } });
    expect(withdrawn.state).not.toBe('refunded');
    expect(mapStripeEvent({ id: 'e3', type: 'charge.dispute.funds_reinstated', data: { object: d } }))
      .toMatchObject({ state: 'disputed', dispute: { phase: 'funds_reinstated' } });
    expect(mapStripeEvent({ id: 'e4', type: 'charge.dispute.closed', data: { object: { ...d, status: 'won' } } }))
      .toMatchObject({ state: 'disputed', dispute: { phase: 'closed', status: 'won' } });
    // A dispute event type Stripe adds later is stored and ignored, not guessed.
    expect(mapStripeEvent({ id: 'e5', type: 'charge.dispute.updated', data: { object: d } })).toMatchObject({ state: 'unknown' });
  });

  it('no id or no type is not an event', () => {
    expect(mapStripeEvent({ type: 'payment_intent.succeeded' })).toBeNull();
    expect(mapStripeEvent({ id: 'evt' })).toBeNull();
  });
});

describe('what is persisted — an allow list', () => {
  it('keeps the facts the finance view and reconciliation read, and no personal or card data', () => {
    const payload = sanitizeStripeEvent({
      id: 'evt_1', type: 'payment_intent.succeeded', created: 1, livemode: false, api_version: '2026-11-18.endive',
      data: { object: {
        id: 'pi_1', object: 'payment_intent', status: 'succeeded', amount: 42500, amount_received: 42500, currency: 'eur',
        latest_charge: { id: 'ch_1', billing_details: { name: 'Ada Lovelace', email: 'ada@example.com' }, payment_method_details: { card: { last4: '4242', fingerprint: 'fp' } } },
        metadata: { reference: 'BLG-AAAAAA', attempt_id: 'att', quote_hash: 'h', environment: 'staging', guest_email: 'ada@example.com' },
        receipt_email: 'ada@example.com', shipping: { name: 'Ada Lovelace' }, client_secret: 'pi_1_secret_x',
        last_payment_error: { type: 'card_error', code: 'card_declined', decline_code: 'insufficient_funds', message: 'Your card…', payment_method: { billing_details: { name: 'Ada' } } },
      } },
    });
    const text = JSON.stringify(payload);
    for (const leaked of ['Ada', 'Lovelace', 'ada@example.com', '4242', 'fingerprint', 'secret', 'billing', 'shipping', 'Your card']) {
      expect(text, leaked).not.toContain(leaked);
    }
    expect(payload).toMatchObject({
      id: 'evt_1', type: 'payment_intent.succeeded',
      data: { object: { id: 'pi_1', status: 'succeeded', amount_received: 42500, latest_charge: 'ch_1', metadata: { reference: 'BLG-AAAAAA', environment: 'staging' } } },
    });
    expect((payload.data as any).object.metadata.guest_email).toBeUndefined();
  });
});

describe('decline or refusal', () => {
  it('a card error is a decline; a request-shaped refusal is not; an unknown 4xx is read as a decline', () => {
    const e = (issue?: string) => new PaymentProviderError('rejected', 'x', issue);
    expect(stripeAdapter.isPaymentDecline(e('card:insufficient_funds'))).toBe(true);
    expect(stripeAdapter.isPaymentDecline(e('payment_intent_unexpected_state'))).toBe(false);
    expect(stripeAdapter.isPaymentDecline(e('idempotency_error'))).toBe(false);
    expect(stripeAdapter.isPaymentDecline(e('something_new'))).toBe(true);
    expect(stripeAdapter.isPaymentDecline(e())).toBe(true);
    expect(stripeAdapter.isPaymentDecline(new PaymentProviderError('unauthorized', 'x'))).toBe(false);
  });
});

describe('configuration — complete and self-consistent, or not at all', () => {
  const complete = {
    APP_ENV: 'staging', STRIPE_MODE: 'test',
    STRIPE_SECRET_KEY: key('rk', 'test', 'abc'), STRIPE_PUBLISHABLE_KEY: key('pk', 'test', 'abc'), STRIPE_WEBHOOK_SECRET: key('whsec', 'abc'),
  };
  const withEnv = (vars: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries({ ...complete, ...vars })) vi.stubEnv(k, v as string);
  };

  it('is usable only when every piece agrees', () => {
    withEnv({});
    expect(stripeConfig().problem).toBeNull();
    expect(enabledPaymentProviders()).toEqual(['paypal', 'stripe']);
  });

  it.each([
    [{ STRIPE_MODE: '' }, /STRIPE_MODE/],
    [{ STRIPE_MODE: 'TEST' }, /STRIPE_MODE/],
    [{ STRIPE_SECRET_KEY: '' }, /STRIPE_SECRET_KEY is missing/],
    [{ STRIPE_SECRET_KEY: key('rk', 'live', 'abc') }, /does not match/],
    [{ STRIPE_SECRET_KEY: key('pk', 'test', 'abc') }, /does not match/],
    [{ STRIPE_PUBLISHABLE_KEY: '' }, /PUBLISHABLE_KEY is missing/],
    [{ STRIPE_PUBLISHABLE_KEY: key('pk', 'live', 'abc') }, /PUBLISHABLE_KEY does not match/],
    [{ STRIPE_WEBHOOK_SECRET: 'abc' }, /WEBHOOK_SECRET/],
    [{ STRIPE_MODE: 'live', STRIPE_SECRET_KEY: key('rk', 'live', 'a'), STRIPE_PUBLISHABLE_KEY: key('pk', 'live', 'a') }, /live outside production/],
  ])('%o → refused, and Stripe is not offered', (vars, problem) => {
    withEnv(vars as Record<string, string>);
    expect(stripeConfig().problem).toMatch(problem);
    expect(enabledPaymentProviders()).toEqual(['paypal']);
  });

  it('the simulator URL is honoured only on local, test mode', () => {
    withEnv({ STRIPE_SIMULATOR_URL: 'http://127.0.0.1:9' });
    expect(stripeConfig().simulatorUrl).toBeUndefined();
    withEnv({ APP_ENV: 'local', STRIPE_SIMULATOR_URL: 'http://127.0.0.1:9' });
    expect(stripeConfig().simulatorUrl).toBe('http://127.0.0.1:9');
  });

  it('the adapter fails closed without a usable configuration', async () => {
    withEnv({ STRIPE_SECRET_KEY: '' });
    await expect(stripeAdapter.getOrder('pi_1')).rejects.toMatchObject({ code: 'not_configured' });
  });
});

describe('environment rules', () => {
  const codes = (source: EnvironmentSource) => refusals(validateEnvironment(source)).map((f) => f.code);

  it('refuses live Stripe and live Stripe keys outside production', () => {
    expect(codes({ APP_ENV: 'staging', STRIPE_MODE: 'live' })).toContain('LIVE_STRIPE_OUTSIDE_PRODUCTION');
    expect(codes({ APP_ENV: 'staging', STRIPE_MODE: 'test', STRIPE_SECRET_KEY: key('sk', 'live', 'x') })).toContain('LIVE_STRIPE_KEY_OUTSIDE_PRODUCTION');
    expect(codes({ APP_ENV: 'staging', STRIPE_MODE: 'test', STRIPE_SECRET_KEY: key('rk', 'test', 'x') })).not.toContain('LIVE_STRIPE_KEY_OUTSIDE_PRODUCTION');
  });

  it('refuses the simulator anywhere but local', () => {
    expect(codes({ APP_ENV: 'staging', STRIPE_SIMULATOR_URL: 'http://x' })).toContain('PROVIDER_OVERRIDE_OUTSIDE_LOCAL');
    expect(codes({ APP_ENV: 'local', STRIPE_SIMULATOR_URL: 'http://x' })).not.toContain('PROVIDER_OVERRIDE_OUTSIDE_LOCAL');
  });

  it('refuses test-mode Stripe on production with direct booking on', () => {
    expect(codes({ APP_ENV: 'production', DIRECT_BOOKING_ENABLED: 'true', STRIPE_MODE: 'test' })).toContain('TEST_STRIPE_ON_PRODUCTION');
    expect(codes({ APP_ENV: 'production', DIRECT_BOOKING_ENABLED: 'false', STRIPE_MODE: 'test' })).not.toContain('TEST_STRIPE_ON_PRODUCTION');
  });
});
