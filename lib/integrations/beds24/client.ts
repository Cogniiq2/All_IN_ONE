import 'server-only';

/**
 * The one place an HTTP request is made to Beds24.
 *
 * Everything above it — availability, offers, bookings — describes WHAT it
 * wants; this file owns authentication, timeouts, the single 401 retry and
 * the translation of a transport failure into a `ProviderError`.
 *
 * ── Timeouts ─────────────────────────────────────────────────────────────
 * A guest is waiting behind every one of these calls. A channel manager that
 * has stopped answering must fail in seconds with "live availability is
 * temporarily unavailable", not hang until the platform kills the request.
 *
 * ── What is never done here ──────────────────────────────────────────────
 * No response body is ever logged or attached to an error that reaches a
 * browser. Beds24 error text can echo request parameters, and a provider
 * message in a guest-facing dialog is both a leak and a break in the brand.
 */

import { beds24Config, providerTimeoutMs } from '@/lib/booking/config';
import { observeIntegration } from '@/lib/booking/commands';
import { getAccessToken, invalidateAccessToken, type Beds24Credential } from '@/lib/integrations/beds24/auth';
import { ProviderError } from '@/lib/integrations/provider';


export interface Beds24RequestInit {
  path: string;
  method?: 'GET' | 'POST';
  /**
   * An array value is sent as a REPEATED parameter (`status=a&status=b`):
   * the form Beds24 accepts for multi-valued filters. A comma-joined value is
   * refused with HTTP 400 (verified live, 2026-10-13).
   */
  query?: Record<string, string | number | readonly string[] | undefined>;
  body?: unknown;
  /** Set on write calls so a retried request cannot create a second booking. */
  idempotencyKey?: string;
  /**
   * Skip the per-request heartbeat. For a batch caller (the reservation sync)
   * that records ONE heartbeat for the whole pass itself: a heartbeat per
   * request is a database write per request, and on Cloudflare every one of
   * them spends a subrequest the pass may need for data.
   */
  quiet?: boolean;
  /** Which credential to use. Default `main`. Channel messaging uses `messaging` only. */
  credential?: Beds24Credential;
}

export async function beds24Request<T>(init: Beds24RequestInit): Promise<T> {
  try {
    const result = await attempt<T>(init, false);
    // Reads count as a heartbeat too: "last heard from Beds24" is answered by
    // a calendar read as well as by a hold.
    if (!init.quiet) observeIntegration('beds24', 'last_success', `${init.method ?? 'GET'} ${init.path}`);
    return result;
  } catch (cause) {
    if (!init.quiet) observeIntegration('beds24', 'last_failure', `${init.method ?? 'GET'} ${init.path}: ${cause instanceof Error ? cause.message.slice(0, 100) : 'error'}`);
    throw cause;
  }
}

async function attempt<T>(init: Beds24RequestInit, isRetry: boolean): Promise<T> {
  const { baseUrl } = beds24Config();
  const token = await getAccessToken(init.credential ?? 'main');

  const url = new URL(`${baseUrl}${init.path}`);
  for (const [key, value] of Object.entries(init.query ?? {})) {
    if (value === undefined) continue;
    if (Array.isArray(value)) for (const v of value) url.searchParams.append(key, String(v));
    else url.searchParams.set(key, String(value));
  }

  const headers: Record<string, string> = {
    accept: 'application/json',
    token,
  };
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  // Beds24 honours this on writes; harmless where it does not. It is the
  // provider-side half of the idempotency guarantee, the database unique
  // index being the half we control.
  if (init.idempotencyKey) headers['idempotency-key'] = init.idempotencyKey;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), providerTimeoutMs('beds24'));

  let response: Response;
  try {
    response = await fetch(url, {
      method: init.method ?? 'GET',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: controller.signal,
      cache: 'no-store',
    });
  } catch (cause) {
    throw new ProviderError(
      'unavailable',
      controller.signal.aborted ? 'Beds24 request timed out' : `Beds24 request failed: ${String(cause)}`,
      { transport: controller.signal.aborted ? 'timeout' : 'network' }
    );
  } finally {
    clearTimeout(timer);
  }

  // Exactly one re-authentication. A token can expire between the cache check
  // and the call; a loop on a genuinely invalid refresh token would hammer
  // Beds24 and get the account rate-limited. Beds24 answers a token it no
  // longer accepts with 403 as well as 401 (its documentation: 403 = token
  // missing, expired or without the scope) — and the per-isolate cache can
  // hold such a token for up to a day. Nothing was processed on either, so
  // the retry is safe for writes too.
  if ((response.status === 401 || response.status === 403) && !isRetry) {
    invalidateAccessToken(init.credential ?? 'main');
    return attempt<T>(init, true);
  }

  // Still refused with a FRESH token: the credential or its scope is wrong.
  // That is an integration fault for an operator — never "the dates are
  // gone" for a guest, so it is not a `rejected` refusal.
  if (response.status === 401 || response.status === 403) {
    throw new ProviderError('unavailable', `Beds24 refused the credentials (${response.status}) after a fresh token`, { status: response.status });
  }

  if (response.status === 429) {
    throw new ProviderError('unavailable', 'Beds24 rate limit reached', { status: 429 });
  }

  // A 4xx (other than a timeout or the rate limit above) is Beds24 ANSWERING
  // "no": the request was read and refused, and nothing was created. It is a
  // definite refusal — the lock can be released and the guest offered other
  // dates — not an uncertain outcome that needs a person. 5xx stays uncertain:
  // the server may have acted before failing. 409 stays uncertain too: on a
  // retried write it can mean "already done under this idempotency key".
  if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 409) {
    throw new ProviderError('rejected', `Beds24 refused the request (${response.status})`, { status: response.status });
  }

  if (!response.ok) {
    // Status only. The body is not read into the error — see the note above.
    throw new ProviderError('unavailable', `Beds24 responded ${response.status}`, { status: response.status });
  }

  try {
    return (await response.json()) as T;
  } catch {
    throw new ProviderError('unavailable', 'Beds24 returned a body that is not JSON', { status: response.status, body: 'not_json' });
  }
}
