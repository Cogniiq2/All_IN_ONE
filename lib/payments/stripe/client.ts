import 'server-only';

/**
 * The one place a Stripe client is built.
 *
 * ── Fail closed ──────────────────────────────────────────────────────────
 * `stripeConfig().problem` is non-null unless STRIPE_MODE is exactly
 * test|live, every key is present, and every key's documented prefix agrees
 * with the mode. A deployment in that state cannot build a client, so it
 * cannot reach Stripe at all — and `enabledPaymentProviders()` does not
 * offer Stripe to a guest in the first place.
 *
 * ── The official SDK, with three deliberate settings ─────────────────────
 *  • `createFetchHttpClient()` — the platform fetch, on a Worker and on Node.
 *  • `maxNetworkRetries: 0` — retries belong to the operation ledger
 *    (`trackedCall`), which records an unanswered mutation as
 *    `outcome_unknown` and lets reconciliation READ before anything is tried
 *    again. A silent SDK retry would hide exactly that uncertainty.
 *  • a pinned `apiVersion`, so a dashboard upgrade cannot change a response
 *    shape under the mapper.
 *
 * The simulator host is honoured only under APP_ENV=local in test mode
 * (`stripeConfig()` enforces both); there is no other way to point this
 * client anywhere but api.stripe.com.
 *
 * ── What is never logged ─────────────────────────────────────────────────
 * Keys, client secrets, request bodies and Stripe's error messages (which
 * can echo parameters). Errors carry Stripe's closed-vocabulary `code` /
 * `decline_code` only.
 */

import Stripe from 'stripe';
import { providerTimeoutMs, stripeConfig } from '@/lib/booking/config';
import { observeIntegration } from '@/lib/booking/commands';
import { PaymentProviderError } from '@/lib/payments/provider';

/** Pinned. Changing it is a reviewed change to the mapper, never a dashboard click. */
export const STRIPE_API_VERSION = '2026-11-18.endive' as const;

let cached: { key: string; sim: string | undefined; client: Stripe } | null = null;

export function resetStripeClient(): void {
  cached = null;
}

export function stripeClient(): Stripe {
  const config = stripeConfig();
  if (config.problem || !config.secretKey) {
    throw new PaymentProviderError('not_configured', `Stripe is not configured: ${config.problem ?? 'no key'}`);
  }
  if (cached && cached.key === config.secretKey && cached.sim === config.simulatorUrl) return cached.client;

  const sim = config.simulatorUrl ? new URL(config.simulatorUrl) : null;
  const client = new Stripe(config.secretKey, {
    apiVersion: STRIPE_API_VERSION as Stripe.StripeConfig['apiVersion'],
    httpClient: Stripe.createFetchHttpClient(),
    maxNetworkRetries: 0,
    timeout: providerTimeoutMs('stripe'),
    telemetry: false,
    appInfo: { name: 'BoLaGio direct booking' },
    ...(sim
      ? {
          host: sim.hostname,
          port: sim.port || (sim.protocol === 'https:' ? 443 : 80),
          protocol: sim.protocol === 'https:' ? ('https' as const) : ('http' as const),
        }
      : {}),
  });
  cached = { key: config.secretKey, sim: config.simulatorUrl, client };
  return client;
}

/** Web Crypto, for webhook signature verification on a Worker and on Node alike. */
export const stripeCrypto = Stripe.createSubtleCryptoProvider();

/**
 * Run one Stripe call and translate its failure into the system's two
 * categories — the distinction the whole recovery model rests on:
 *
 *   ANSWERED (a stable fact)  → PaymentProviderError
 *     401 authentication, 403 permission     → unauthorized
 *     404 resource_missing                    → not_found
 *     402 card error                          → rejected, issue `card:<decline_code|code>`
 *     400 invalid request / idempotency       → rejected, issue `<code>`
 *     429 rate limited (nothing executed)     → unavailable
 *
 *   NOT ANSWERED (the call may have executed) → a plain Error, which
 *     `trackedCall` records as `outcome_unknown`:
 *     connection failure, timeout, any 5xx (StripeAPIError).
 */
export async function stripeCall<T>(label: string, call: () => Promise<T>): Promise<T> {
  try {
    const result = await call();
    observeIntegration('stripe', 'last_success', label);
    return result;
  } catch (cause) {
    const translated = translate(cause);
    observeIntegration('stripe', 'last_failure', `${label}: ${translated.message.slice(0, 100)}`);
    throw translated;
  }
}

const CODE_RE = /^[a-z0-9_]{2,80}$/;

function safeCode(value: unknown): string | undefined {
  return typeof value === 'string' && CODE_RE.test(value) ? value : undefined;
}

function translate(cause: unknown): Error {
  if (!(cause instanceof Stripe.errors.StripeError)) {
    return new Error('stripe_request_failed');
  }
  const code = safeCode(cause.code);
  const status = typeof cause.statusCode === 'number' ? cause.statusCode : undefined;

  if (cause instanceof Stripe.errors.StripeAuthenticationError) {
    return new PaymentProviderError('unauthorized', 'Stripe rejected the API key');
  }
  if (cause instanceof Stripe.errors.StripePermissionError) {
    return new PaymentProviderError('unauthorized', 'the Stripe key lacks a required permission', code);
  }
  if (cause instanceof Stripe.errors.StripeRateLimitError) {
    return new PaymentProviderError('unavailable', 'Stripe rate limited the request');
  }
  if (cause instanceof Stripe.errors.StripeCardError) {
    const reason = safeCode(cause.decline_code) ?? code ?? 'card_declined';
    return new PaymentProviderError('rejected', 'the card was declined', `card:${reason}`);
  }
  if (cause instanceof Stripe.errors.StripeConnectionError) {
    return new Error('stripe_request_failed');
  }
  if (cause instanceof Stripe.errors.StripeAPIError || (status !== undefined && status >= 500)) {
    return new Error(`stripe_server_error_${status ?? 'unknown'}`);
  }
  if (status === 404 || code === 'resource_missing') {
    return new PaymentProviderError('not_found', 'Stripe resource not found', code);
  }
  if (cause instanceof Stripe.errors.StripeIdempotencyError) {
    return new PaymentProviderError('rejected', 'Stripe refused a reused idempotency key', code ?? 'idempotency_error');
  }
  if (status !== undefined && status >= 400 && status < 500) {
    return new PaymentProviderError('rejected', `Stripe refused the request (${code ?? status})`, code);
  }
  return new Error('stripe_request_failed');
}
