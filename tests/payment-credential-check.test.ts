/**
 * The payment credential check: read-only, verdicts only, never a secret.
 * `fetch` is replaced; nothing here reaches PayPal or Stripe.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { checkPaymentCredentials, stripeKeyMode } from '@/lib/payments/credential-check';
import { GET } from '@/app/api/internal/payment-credentials/route';

const PAYPAL_SECRET = 'paypal-client-secret-value-123';
// Assembled at runtime so no key-shaped literal exists in the source.
const STRIPE_SECRET = ['rk', 'test', 'fixture'].join('_');
const OPS = 'ops-check-token-0123456789abcdef0123456789';
const BASE_ENV: Record<string, string> = {
  APP_ENV: 'staging',
  PUBLIC_ORIGIN: 'https://bolagio-staging.example.dev',
  PAYPAL_MODE: 'sandbox',
  PAYPAL_CLIENT_ID: 'paypal-client-id',
  PAYPAL_CLIENT_SECRET: PAYPAL_SECRET,
  PAYPAL_WEBHOOK_ID: '4UX42701S6729963H',
  STRIPE_SECRET_KEY: STRIPE_SECRET,
  STRIPE_PUBLISHABLE_KEY: ['pk', 'test', 'fixture'].join('_'),
  STRIPE_WEBHOOK_SECRET: ['whsec', 'fixture'].join('_'),
  STRIPE_MODE: 'test',
};
const ALL_EVENTS = [
  'CHECKOUT.ORDER.APPROVED', 'PAYMENT.CAPTURE.COMPLETED', 'PAYMENT.CAPTURE.PENDING', 'PAYMENT.CAPTURE.DENIED',
  'PAYMENT.CAPTURE.DECLINED', 'CUSTOMER.DISPUTE.UPDATED', 'CUSTOMER.DISPUTE.RESOLVED',
  'PAYMENT.CAPTURE.REFUNDED', 'PAYMENT.CAPTURE.REVERSED', 'CUSTOMER.DISPUTE.CREATED',
].map((name) => ({ name }));

interface Answers {
  token?: number; webhook?: number; webhookUrl?: string; events?: { name: string }[];
  /** Status for every Stripe probe, or per resource (payment_intents, charges, refunds, customers). */
  stripe?: number | Record<string, number>;
}
// A least-privilege key: the three resources the integration uses are readable, Customers is not.
const LEAST_PRIVILEGE: Record<string, number> = { payment_intents: 404, charges: 404, refunds: 404, customers: 403 };
let calls: { url: string; method: string }[] = [];

function install(a: Answers = {}) {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method ?? 'GET' });
    if (url.endsWith('/v1/oauth2/token')) {
      const s = a.token ?? 200;
      return new Response(JSON.stringify(s === 200 ? { access_token: 'A21-token', expires_in: 3200 } : { error: 'invalid_client' }), { status: s });
    }
    if (url.includes('/v1/notifications/webhooks/')) {
      const s = a.webhook ?? 200;
      return new Response(JSON.stringify({ url: a.webhookUrl ?? 'https://bolagio-staging.example.dev/api/webhooks/paypal', event_types: a.events ?? ALL_EVENTS }), { status: s });
    }
    if (url.startsWith('https://api.stripe.com/')) {
      const resource = new URL(url).pathname.split('/')[2];
      const status = typeof a.stripe === 'number' ? a.stripe : { ...LEAST_PRIVILEGE, ...a.stripe }[resource];
      return new Response('{}', { status: status ?? 500 });
    }
    throw new Error(`unexpected ${url}`);
  }));
}

beforeEach(() => { for (const [k, v] of Object.entries(BASE_ENV)) vi.stubEnv(k, v); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('payment credential check', () => {
  it('passes a consistent sandbox/test configuration, using only read-only calls', async () => {
    install();
    const r = await checkPaymentCredentials({ expectedPayPalWebhookId: '4UX42701S6729963H' });
    expect(r.paypal).toMatchObject({ verdict: 'pass', mode: 'sandbox', apiHost: 'api-m.sandbox.paypal.com', oauth: 'ok' });
    expect(r.paypal.webhook).toMatchObject({ lookup: 'ok', urlMatches: true, idMatchesExpected: true, missingEvents: [] });
    expect(r.stripe).toMatchObject({
      verdict: 'pass', auth: 'ok', modesAgree: true, secretKey: { mode: 'test', kind: 'restricted' },
      scope: { charges: 'readable', refunds: 'readable', unrelated: 'denied' },
    });
    // Token grant, webhook READ, Stripe READs of non-existent objects. Nothing else.
    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`).sort()).toEqual([
      'GET /v1/charges/ch_bolagio_credential_probe',
      'GET /v1/customers/cus_bolagio_credential_probe',
      'GET /v1/notifications/webhooks/4UX42701S6729963H',
      'GET /v1/payment_intents/pi_bolagio_credential_probe',
      'GET /v1/refunds/re_bolagio_credential_probe',
      'POST /v1/oauth2/token',
    ]);
  });

  it('never returns a secret, the token or a key prefix beyond its mode', async () => {
    install();
    const text = JSON.stringify(await checkPaymentCredentials());
    for (const s of [PAYPAL_SECRET, 'A21-token', STRIPE_SECRET, 'rk_test', 'whsec_fixture', 'paypal-client-id']) {
      expect(text).not.toContain(s);
    }
  });

  it('distinguishes rejected PayPal credentials from an unreachable PayPal', async () => {
    install({ token: 401 });
    expect((await checkPaymentCredentials()).paypal).toMatchObject({ verdict: 'fail', oauth: 'unauthorized' });
    install({ token: 503 });
    expect((await checkPaymentCredentials()).paypal).toMatchObject({ verdict: 'fail', oauth: 'unavailable' });
  });

  it('reports a webhook id unknown to the app, a wrong URL and missing events', async () => {
    install({ webhook: 404 });
    expect((await checkPaymentCredentials()).paypal.webhook.lookup).toBe('not_found');
    install({ webhookUrl: 'https://elsewhere.example/api/webhooks/paypal', events: [{ name: 'PAYMENT.CAPTURE.COMPLETED' }] });
    const r = (await checkPaymentCredentials()).paypal;
    expect(r.verdict).toBe('fail');
    expect(r.webhook.urlMatches).toBe(false);
    expect(r.webhook.missingEvents).toContain('CHECKOUT.ORDER.APPROVED');
  });

  it('classifies Stripe keys by prefix and refuses live keys outside production', async () => {
    expect(stripeKeyMode('sk_live_x', ['sk', 'rk'])).toBe('live');
    expect(stripeKeyMode('rk_test_x', ['sk', 'rk'])).toBe('test');
    expect(stripeKeyMode('pk_live_x', ['pk'])).toBe('live');
    expect(stripeKeyMode('mk_x', ['sk', 'rk'])).toBe('unrecognised');
    expect(stripeKeyMode(undefined, ['sk'])).toBe('absent');
    install();
    vi.stubEnv('STRIPE_SECRET_KEY', ['rk', 'live', 'fixture'].join('_'));
    const r = (await checkPaymentCredentials()).stripe;
    expect(r.verdict).toBe('fail');
    expect(r.problems).toContain('Stripe live-mode credential outside production');
  });

  it('reports what is missing from a partial Stripe configuration, and a key without PaymentIntents access', async () => {
    install({ stripe: 403 });
    vi.stubEnv('STRIPE_SECRET_KEY', ['sk', 'test', 'fixture'].join('_'));
    vi.stubEnv('STRIPE_PUBLISHABLE_KEY', '');
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', '');
    vi.stubEnv('STRIPE_MODE', '');
    const r = (await checkPaymentCredentials()).stripe;
    expect(r).toMatchObject({ verdict: 'fail', auth: 'missing_permission', secretKey: { mode: 'test', kind: 'standard' } });
    expect(r.problems).toEqual(expect.arrayContaining([
      'STRIPE_PUBLISHABLE_KEY is missing',
      'STRIPE_WEBHOOK_SECRET is missing or not a whsec_ secret',
      'STRIPE_MODE is not exactly "test" or "live"',
      'STRIPE_SECRET_KEY is an unrestricted secret key; use a restricted key (rk_)',
    ]));
    install({ stripe: 401 });
    expect((await checkPaymentCredentials()).stripe.auth).toBe('invalid_key');
  });

  it('probes the key scope only after it authenticates, and flags a key that is too narrow or too broad', async () => {
    install({ stripe: 401 });
    const rejected = (await checkPaymentCredentials()).stripe;
    expect(rejected.scope).toEqual({ charges: 'not_checked', refunds: 'not_checked', unrelated: 'not_checked' });
    expect(calls.filter((c) => c.url.startsWith('https://api.stripe.com/'))).toHaveLength(1);

    install({ stripe: { refunds: 403 } });
    const narrow = (await checkPaymentCredentials()).stripe;
    expect(narrow).toMatchObject({ verdict: 'fail', scope: { charges: 'readable', refunds: 'denied', unrelated: 'denied' } });
    expect(narrow.problems).toContain('Stripe key cannot read Refunds: denied');

    install({ stripe: { customers: 404 } });
    const broad = (await checkPaymentCredentials()).stripe;
    expect(broad).toMatchObject({ verdict: 'fail', scope: { unrelated: 'readable' } });
    expect(broad.problems.join(' ')).toContain('can read Customers');
  });

  it('the route refuses without a credential and accepts the operator token', async () => {
    install();
    const url = 'https://x.example/api/internal/payment-credentials';
    expect((await GET(new NextRequest(url))).status).toBe(401);
    expect((await GET(new NextRequest(url, { headers: { authorization: `Bearer ${OPS}` } }))).status).toBe(401);
    vi.stubEnv('OPS_CHECK_TOKEN', 'too-short');
    expect((await GET(new NextRequest(url, { headers: { authorization: 'Bearer too-short' } }))).status).toBe(401);
    vi.stubEnv('OPS_CHECK_TOKEN', OPS);
    const res = await GET(new NextRequest(url, { headers: { authorization: `Bearer ${OPS}` } }));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect((await res.json()).paypal.verdict).toBe('pass');
  });
});
