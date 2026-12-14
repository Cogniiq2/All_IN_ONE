import 'server-only';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * PAYMENT CREDENTIAL CHECK — read-only proof that the configured provider
 * credentials authenticate, without revealing them.
 *
 * What it does, and nothing more:
 *
 *   PayPal  1. POST /v1/oauth2/token (client-credentials grant). Creates no
 *              order, no payment, no webhook; the token is discarded, not
 *              cached, never returned.
 *           2. GET /v1/notifications/webhooks/{PAYPAL_WEBHOOK_ID} with that
 *              token: reads the registered URL and event subscriptions and
 *              compares them with what this deployment expects.
 *
 *   Stripe  1. Classifies STRIPE_SECRET_KEY by its documented PREFIX only
 *              (sk_test_ / rk_test_ / sk_live_ / rk_live_). The key is never
 *              returned, logged or echoed, not even partially.
 *           2. GET /v1/payment_intents/<a non-existent id>. Stripe answers
 *              401 for an invalid key, 403 for a restricted key without
 *              PaymentIntents access, 404 for a valid key with access — and
 *              in no case returns account data.
 *           3. Reports presence and mode of STRIPE_PUBLISHABLE_KEY,
 *              STRIPE_WEBHOOK_SECRET and STRIPE_MODE, and whether they agree.
 *
 * Every result is a code. No response body, header or secret leaves this
 * module. A live-mode credential outside APP_ENV=production is a FAIL.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { appEnvironment } from '@/lib/config/environment';
import { paypalConfig } from '@/lib/booking/config';

export type CheckVerdict = 'pass' | 'fail' | 'not_configured';

/** The PayPal webhook events `lib/payments/paypal/mapper.ts` acts on. */
export const PAYPAL_WEBHOOK_EVENTS = [
  'CHECKOUT.ORDER.APPROVED',
  'PAYMENT.CAPTURE.COMPLETED',
  'PAYMENT.CAPTURE.PENDING',
  'PAYMENT.CAPTURE.DENIED',
  'PAYMENT.CAPTURE.REFUNDED',
  'PAYMENT.CAPTURE.REVERSED',
  'CUSTOMER.DISPUTE.CREATED',
] as const;

export const PAYPAL_WEBHOOK_PATH = '/api/webhooks/paypal';

export interface PayPalCredentialReport {
  verdict: CheckVerdict;
  mode: 'sandbox' | 'live' | null;
  apiHost: string | null;
  clientIdPresent: boolean;
  clientSecretPresent: boolean;
  /** ok | unauthorized (PayPal rejected id/secret) | unavailable | timeout | not_configured */
  oauth: 'ok' | 'unauthorized' | 'unavailable' | 'timeout' | 'not_configured';
  webhook: {
    idPresent: boolean;
    /** Equal to the id the owners named, when one is passed in. */
    idMatchesExpected: boolean | null;
    /** ok | not_found (id unknown to THIS app) | unauthorized | unavailable | skipped */
    lookup: 'ok' | 'not_found' | 'unauthorized' | 'unavailable' | 'skipped';
    urlMatches: boolean | null;
    expectedUrl: string | null;
    /** The registered URL's host and path only (it is public configuration). */
    registeredUrl: string | null;
    missingEvents: string[];
  };
  problems: string[];
}

export type StripeKeyMode = 'test' | 'live' | 'unrecognised' | 'absent';
export type StripeScopeProbe = 'readable' | 'denied' | 'unavailable' | 'timeout' | 'not_checked';

export interface StripeCredentialReport {
  verdict: CheckVerdict;
  stripeMode: string | null;
  secretKey: { mode: StripeKeyMode; kind: 'standard' | 'restricted' | null };
  /** ok (authenticates, has PaymentIntents access) | invalid_key | missing_permission | unavailable | timeout | not_configured */
  auth: 'ok' | 'invalid_key' | 'missing_permission' | 'unavailable' | 'timeout' | 'not_configured';
  /**
   * What the key may READ, probed with GETs of non-existent ids (404 = may read,
   * 403 = denied). Nothing is created or changed, so WRITE access cannot be
   * proven here — it is proven by the first test-mode booking (stripe-configuration.md §7).
   * `unrelated` samples one resource the integration never uses (Customers): a
   * least-privilege key is denied it. One sample, not proof that every other
   * resource is None.
   */
  scope: {
    charges: StripeScopeProbe;
    refunds: StripeScopeProbe;
    unrelated: StripeScopeProbe;
  };
  publishableKey: { mode: StripeKeyMode };
  webhookSecretPresent: boolean;
  modesAgree: boolean;
  problems: string[];
}

export interface CredentialReport {
  checkedAt: string;
  environment: string;
  paypal: PayPalCredentialReport;
  stripe: StripeCredentialReport;
}

const TIMEOUT_MS = 10_000;

function env(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

async function timedFetch(url: string, init: RequestInit): Promise<Response | 'timeout' | 'network'> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal, cache: 'no-store' });
  } catch {
    return controller.signal.aborted ? 'timeout' : 'network';
  } finally {
    clearTimeout(timer);
  }
}

/** Host + path of a URL, dropping query and fragment. Null when unparseable. */
function hostAndPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const u = new URL(raw);
    return `${u.protocol}//${u.host}${u.pathname}`;
  } catch {
    return null;
  }
}

export async function checkPayPalCredentials(expectedWebhookId?: string): Promise<PayPalCredentialReport> {
  const { mode, baseUrl, clientId, clientSecret, webhookId } = paypalConfig();
  const origin = env('PUBLIC_ORIGIN');
  const expectedUrl = origin ? `${origin.replace(/\/+$/, '')}${PAYPAL_WEBHOOK_PATH}` : null;
  const report: PayPalCredentialReport = {
    verdict: 'not_configured',
    mode,
    apiHost: mode ? new URL(baseUrl).host : null,
    clientIdPresent: Boolean(clientId),
    clientSecretPresent: Boolean(clientSecret),
    oauth: 'not_configured',
    webhook: {
      idPresent: Boolean(webhookId),
      idMatchesExpected: expectedWebhookId ? webhookId === expectedWebhookId : null,
      lookup: 'skipped',
      urlMatches: null,
      expectedUrl,
      registeredUrl: null,
      missingEvents: [],
    },
    problems: [],
  };

  if (!mode) report.problems.push('PAYPAL_MODE is not exactly "sandbox" or "live"');
  if (!clientId) report.problems.push('PAYPAL_CLIENT_ID is missing');
  if (!clientSecret) report.problems.push('PAYPAL_CLIENT_SECRET is missing');
  if (!webhookId) report.problems.push('PAYPAL_WEBHOOK_ID is missing');
  if (mode === 'live' && appEnvironment() !== 'production') {
    report.problems.push('PAYPAL_MODE=live outside production');
  }
  if (!mode || !clientId || !clientSecret) return report;

  const tokenResponse = await timedFetch(`${baseUrl}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
    },
    body: 'grant_type=client_credentials',
  });
  let token: string | undefined;
  if (tokenResponse === 'timeout') report.oauth = 'timeout';
  else if (tokenResponse === 'network') report.oauth = 'unavailable';
  else if (tokenResponse.status === 401 || tokenResponse.status === 403) report.oauth = 'unauthorized';
  else if (!tokenResponse.ok) report.oauth = 'unavailable';
  else {
    const body = (await tokenResponse.json().catch(() => ({}))) as { access_token?: unknown };
    if (typeof body.access_token === 'string' && body.access_token) {
      token = body.access_token;
      report.oauth = 'ok';
    } else report.oauth = 'unavailable';
  }
  if (report.oauth !== 'ok') report.problems.push(`PayPal OAuth: ${report.oauth}`);

  if (token && webhookId) {
    const hook = await timedFetch(`${baseUrl}/v1/notifications/webhooks/${encodeURIComponent(webhookId)}`, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
    });
    if (hook === 'timeout' || hook === 'network') report.webhook.lookup = 'unavailable';
    else if (hook.status === 404) report.webhook.lookup = 'not_found';
    else if (hook.status === 401 || hook.status === 403) report.webhook.lookup = 'unauthorized';
    else if (!hook.ok) report.webhook.lookup = 'unavailable';
    else {
      const body = (await hook.json().catch(() => ({}))) as { url?: unknown; event_types?: Array<{ name?: unknown }> };
      report.webhook.lookup = 'ok';
      report.webhook.registeredUrl = hostAndPath(body.url);
      report.webhook.urlMatches = expectedUrl !== null && report.webhook.registeredUrl === expectedUrl;
      const names = new Set((body.event_types ?? []).map((e) => (typeof e?.name === 'string' ? e.name : '')));
      report.webhook.missingEvents = names.has('*') ? [] : PAYPAL_WEBHOOK_EVENTS.filter((e) => !names.has(e));
    }
    if (report.webhook.lookup !== 'ok') report.problems.push(`PayPal webhook lookup: ${report.webhook.lookup}`);
    if (report.webhook.urlMatches === false) report.problems.push('PayPal webhook URL does not match PUBLIC_ORIGIN + /api/webhooks/paypal');
    if (report.webhook.missingEvents.length) report.problems.push('PayPal webhook is missing event subscriptions');
  }
  if (report.webhook.idMatchesExpected === false) report.problems.push('PAYPAL_WEBHOOK_ID differs from the expected id');
  token = undefined;

  report.verdict = report.problems.length === 0 ? 'pass' : 'fail';
  return report;
}

/** Mode of a Stripe key from its documented prefix. Reads the prefix only. */
export function stripeKeyMode(key: string | undefined, kinds: readonly string[]): StripeKeyMode {
  if (!key) return 'absent';
  for (const kind of kinds) {
    if (key.startsWith(`${kind}_test_`)) return 'test';
    if (key.startsWith(`${kind}_live_`)) return 'live';
  }
  return 'unrecognised';
}

/** GET of a non-existent object: 404 means the key may read that resource, 403 that it may not. */
async function stripeReadProbe(secret: string, path: string): Promise<StripeScopeProbe> {
  const probe = await timedFetch(`https://api.stripe.com/v1/${path}`, {
    method: 'GET',
    headers: { authorization: `Bearer ${secret}` },
  });
  if (probe === 'timeout') return 'timeout';
  if (probe === 'network') return 'unavailable';
  if (probe.status === 404) return 'readable';
  if (probe.status === 403) return 'denied';
  return 'unavailable';
}

export async function checkStripeCredentials(): Promise<StripeCredentialReport> {
  const secret = env('STRIPE_SECRET_KEY');
  const stripeMode = env('STRIPE_MODE') ?? null;
  const secretMode = stripeKeyMode(secret, ['sk', 'rk']);
  const kind = !secret ? null : secret.startsWith('rk_') ? 'restricted' : secret.startsWith('sk_') ? 'standard' : null;
  const publishableMode = stripeKeyMode(env('STRIPE_PUBLISHABLE_KEY'), ['pk']);
  const webhookSecretPresent = Boolean(env('STRIPE_WEBHOOK_SECRET')?.startsWith('whsec_'));

  const modes = [secretMode, publishableMode].filter((m) => m === 'test' || m === 'live');
  const expectedMode = stripeMode === 'test' || stripeMode === 'live' ? stripeMode : null;
  const modesAgree =
    secretMode !== 'absent' && publishableMode !== 'absent' && expectedMode !== null &&
    modes.length === 2 && modes.every((m) => m === expectedMode);

  const report: StripeCredentialReport = {
    verdict: 'not_configured',
    stripeMode,
    secretKey: { mode: secretMode, kind },
    auth: 'not_configured',
    scope: { charges: 'not_checked', refunds: 'not_checked', unrelated: 'not_checked' },
    publishableKey: { mode: publishableMode },
    webhookSecretPresent,
    modesAgree,
    problems: [],
  };

  if (secretMode === 'absent') report.problems.push('STRIPE_SECRET_KEY is missing');
  if (secretMode === 'unrecognised') report.problems.push('STRIPE_SECRET_KEY has no recognised sk_/rk_ test/live prefix');
  if (kind === 'standard') report.problems.push('STRIPE_SECRET_KEY is an unrestricted secret key; use a restricted key (rk_)');
  if (publishableMode === 'absent') report.problems.push('STRIPE_PUBLISHABLE_KEY is missing');
  if (publishableMode === 'unrecognised') report.problems.push('STRIPE_PUBLISHABLE_KEY has no recognised pk_ prefix');
  if (!webhookSecretPresent) report.problems.push('STRIPE_WEBHOOK_SECRET is missing or not a whsec_ secret');
  if (!expectedMode) report.problems.push('STRIPE_MODE is not exactly "test" or "live"');
  if (!modesAgree && secretMode !== 'absent') report.problems.push('Stripe key modes and STRIPE_MODE do not agree');
  if ((secretMode === 'live' || publishableMode === 'live' || stripeMode === 'live') && appEnvironment() !== 'production') {
    report.problems.push('Stripe live-mode credential outside production');
  }

  if (secret && (secretMode === 'test' || secretMode === 'live')) {
    const probe = await timedFetch('https://api.stripe.com/v1/payment_intents/pi_bolagio_credential_probe', {
      method: 'GET',
      headers: { authorization: `Bearer ${secret}` },
    });
    if (probe === 'timeout') report.auth = 'timeout';
    else if (probe === 'network') report.auth = 'unavailable';
    else if (probe.status === 401) report.auth = 'invalid_key';
    else if (probe.status === 403) report.auth = 'missing_permission';
    else if (probe.status === 404) report.auth = 'ok';
    else report.auth = 'unavailable';
    if (report.auth !== 'ok') report.problems.push(`Stripe authentication: ${report.auth}`);

    if (report.auth === 'ok') {
      const [charges, refunds, unrelated] = await Promise.all([
        stripeReadProbe(secret, 'charges/ch_bolagio_credential_probe'),
        stripeReadProbe(secret, 'refunds/re_bolagio_credential_probe'),
        stripeReadProbe(secret, 'customers/cus_bolagio_credential_probe'),
      ]);
      report.scope = { charges, refunds, unrelated };
      if (charges !== 'readable') report.problems.push(`Stripe key cannot read Charges: ${charges}`);
      if (refunds !== 'readable') report.problems.push(`Stripe key cannot read Refunds: ${refunds}`);
      if (unrelated === 'readable' && kind === 'restricted') {
        report.problems.push('Stripe restricted key can read Customers; the integration needs no access beyond PaymentIntents, Charges and Refunds');
      }
    }
  }

  report.verdict = report.problems.length === 0 ? 'pass' : secretMode === 'absent' ? 'not_configured' : 'fail';
  return report;
}

export async function checkPaymentCredentials(options: { expectedPayPalWebhookId?: string } = {}): Promise<CredentialReport> {
  const [paypal, stripe] = await Promise.all([
    checkPayPalCredentials(options.expectedPayPalWebhookId),
    checkStripeCredentials(),
  ]);
  return { checkedAt: new Date().toISOString(), environment: appEnvironment(), paypal, stripe };
}
