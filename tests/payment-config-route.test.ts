/**
 * GET /api/booking/payment/config — what the payment step may offer.
 * The launch gate itself is covered by direct-booking-gate.test.ts; here it is open.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/booking/tester', () => ({ directBookingFor: async () => true }));

import { GET } from '@/app/api/booking/payment/config/route';

const STRIPE = {
  STRIPE_MODE: 'test',
  STRIPE_SECRET_KEY: ['rk', 'test', 'fixture'].join('_'),
  STRIPE_PUBLISHABLE_KEY: ['pk', 'test', 'fixture'].join('_'),
  STRIPE_WEBHOOK_SECRET: ['whsec', 'fixture'].join('_'),
};

async function config() {
  const response = await GET(new Request('http://local/api/booking/payment/config') as never);
  return { status: response.status, body: await response.json() };
}

beforeEach(() => {
  vi.stubEnv('APP_ENV', 'staging');
  vi.stubEnv('PAYPAL_MODE', 'sandbox');
  vi.stubEnv('PAYPAL_CLIENT_ID', 'public-paypal-id');
});
afterEach(() => vi.unstubAllEnvs());

describe('payment config route', () => {
  it('offers PayPal alone without a complete Stripe configuration, in the shape older pages read', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', STRIPE.STRIPE_SECRET_KEY); // half a configuration is no Stripe
    const { status, body } = await config();
    expect(status).toBe(200);
    expect(body).toEqual({
      providers: ['paypal'], currency: 'EUR',
      paypal: { clientId: 'public-paypal-id', mode: 'sandbox' },
      provider: 'paypal', clientId: 'public-paypal-id', mode: 'sandbox',
    });
  });

  it('adds Stripe with its publishable key only — never the secret or the webhook secret', async () => {
    for (const [k, v] of Object.entries(STRIPE)) vi.stubEnv(k, v);
    const { body } = await config();
    expect(body.providers).toEqual(['paypal', 'stripe']);
    expect(body.stripe).toEqual({ publishableKey: STRIPE.STRIPE_PUBLISHABLE_KEY, mode: 'test' });
    const text = JSON.stringify(body);
    expect(text).not.toContain(STRIPE.STRIPE_SECRET_KEY);
    expect(text).not.toContain(STRIPE.STRIPE_WEBHOOK_SECRET);
  });

  it('refuses a live Stripe key outside production rather than offering it', async () => {
    for (const [k, v] of Object.entries(STRIPE)) vi.stubEnv(k, v);
    vi.stubEnv('STRIPE_MODE', 'live');
    vi.stubEnv('STRIPE_SECRET_KEY', ['rk', 'live', 'fixture'].join('_'));
    vi.stubEnv('STRIPE_PUBLISHABLE_KEY', ['pk', 'live', 'fixture'].join('_'));
    const { body } = await config();
    expect(body.providers).toEqual(['paypal']);
    expect(body.stripe).toBeUndefined();
  });

  it('fails closed when no provider can execute', async () => {
    vi.stubEnv('PAYPAL_MODE', '');
    const { status, body } = await config();
    expect(status).toBeGreaterThanOrEqual(400);
    expect(body.providers).toBeUndefined();
  });
});
