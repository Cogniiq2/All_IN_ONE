/**
 * ══════════════════════════════════════════════════════════════════════════
 * Cloudflare Turnstile — server-side verification (A-05, E-14).
 *
 * The widget in the browser only produces a token; the token proves nothing
 * until the server has asked Cloudflare's Siteverify API about it. This
 * helper is that question. It FAILS CLOSED: no secret, no token, a network
 * error, a timeout, a non-JSON answer, a hostname or action that does not
 * match — every one of them is `ok: false`. A caller that wants Turnstile
 * optional must decide that itself and say so; this module never does.
 *
 * Variable (server-side only; the site key is the public half):
 *   TURNSTILE_SECRET_KEY            the widget's secret key
 *   NEXT_PUBLIC_TURNSTILE_SITE_KEY  the widget's site key (used by the form)
 *
 * Cloudflare's documented TEST keys (no account needed; use them in local
 * and preview; https://developers.cloudflare.com/turnstile/troubleshooting/testing/):
 *   site key   1x00000000000000000000AA          always passes (visible)
 *              2x00000000000000000000AB          always blocks (visible)
 *              3x00000000000000000000FF          forces an interactive challenge
 *   secret     1x0000000000000000000000000000000AA   always passes
 *              2x0000000000000000000000000000000AA   always fails
 *              3x0000000000000000000000000000000AA   yields "token already spent"
 *   Test secrets accept the dummy token `XXXX.DUMMY.TOKEN.XXXX` only.
 * A test secret is refused when APP_ENV=production (`turnstileConfig`).
 *
 * Privacy (DSGVO/TDDDG): Turnstile runs a Cloudflare script in the visitor's
 * browser. Whether it needs consent, and how the privacy notice names it, is
 * an owner/legal decision — flagged, not assumed. The remote IP is sent to
 * Siteverify only when the caller passes it.
 * ══════════════════════════════════════════════════════════════════════════
 */

export const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TIMEOUT_MS = 5_000;
const TOKEN_MAX = 2048;

/** The Cloudflare test secrets: a leading digit, `x`, zeros, and `AA`. */
const TEST_SECRET = /^[123]x0{31}AA$/;

export type TurnstileEnv = Readonly<Record<string, string | undefined>>;

export interface TurnstileConfig {
  secret?: string;
  /** True when the secret is one of Cloudflare's test secrets. */
  testMode: boolean;
  /** Names a variable, never a value. Present ⇒ `secret` is undefined. */
  problem?: string;
}

export function turnstileConfig(env: TurnstileEnv = process.env): TurnstileConfig {
  const secret = env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) return { testMode: false, problem: 'TURNSTILE_SECRET_KEY is not set' };
  const testMode = TEST_SECRET.test(secret);
  const raw = env.APP_ENV?.trim();
  const production = raw !== 'local' && raw !== 'preview' && raw !== 'staging';
  if (testMode && production) return { testMode, problem: 'TURNSTILE_SECRET_KEY is a Cloudflare test secret in production' };
  return { secret, testMode };
}

export type TurnstileResult =
  | { ok: true; hostname: string | null; action: string | null }
  | { ok: false; reason: 'not_configured' | 'missing_token' | 'unavailable' | 'rejected' | 'mismatch'; codes?: string[] };

export interface VerifyOptions {
  /** The visitor's IP, if the caller chooses to send it. */
  remoteIp?: string | null;
  /** When set, the token's `action` must equal it. Ignored for test secrets. */
  expectedAction?: string;
  /** When set, the token's `hostname` must be one of these. Ignored for test secrets (Cloudflare answers `example.com`). */
  expectedHostnames?: readonly string[];
  /** Idempotency key Cloudflare uses to allow a retry of the same verification. */
  idempotencyKey?: string;
  fetchImpl?: typeof fetch;
  config?: TurnstileConfig;
  timeoutMs?: number;
}

interface SiteverifyAnswer {
  success?: unknown;
  hostname?: unknown;
  action?: unknown;
  'error-codes'?: unknown;
}

export async function verifyTurnstile(token: string | null | undefined, options: VerifyOptions = {}): Promise<TurnstileResult> {
  const config = options.config ?? turnstileConfig();
  if (!config.secret) return { ok: false, reason: 'not_configured' };
  if (typeof token !== 'string' || token.length === 0 || token.length > TOKEN_MAX) return { ok: false, reason: 'missing_token' };

  const body = new URLSearchParams({ secret: config.secret, response: token });
  if (options.remoteIp) body.set('remoteip', options.remoteIp);
  if (options.idempotencyKey) body.set('idempotency_key', options.idempotencyKey);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? TIMEOUT_MS);
  let answer: SiteverifyAnswer;
  try {
    const response = await (options.fetchImpl ?? fetch)(SITEVERIFY_URL, {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      signal: controller.signal,
    });
    if (!response.ok) return { ok: false, reason: 'unavailable' };
    answer = (await response.json()) as SiteverifyAnswer;
  } catch {
    return { ok: false, reason: 'unavailable' };
  } finally {
    clearTimeout(timer);
  }

  const codes = Array.isArray(answer['error-codes']) ? answer['error-codes'].filter((c): c is string => typeof c === 'string').slice(0, 5) : [];
  if (answer.success !== true) return { ok: false, reason: 'rejected', codes };

  const hostname = typeof answer.hostname === 'string' ? answer.hostname : null;
  const action = typeof answer.action === 'string' ? answer.action : null;
  if (!config.testMode && options.expectedAction !== undefined && action !== options.expectedAction) return { ok: false, reason: 'mismatch' };
  if (!config.testMode && options.expectedHostnames && (!hostname || !options.expectedHostnames.includes(hostname))) {
    return { ok: false, reason: 'mismatch' };
  }
  return { ok: true, hostname, action };
}

/* ── The public forms' gate ─────────────────────────────────────────────── */

/** Turnstile `action` per public form (≤ 32 chars, [a-z0-9_-]); the widget sends the same value. */
export const TURNSTILE_ACTIONS = {
  enquiry: 'enquiry',
  gallery: 'gallery-enquiry',
  atelierEnquiry: 'atelier-enquiry',
  atelierWaitlist: 'atelier-waitlist',
} as const;
export type TurnstileAction = (typeof TURNSTILE_ACTIONS)[keyof typeof TURNSTILE_ACTIONS];

export type TurnstileGate = { ok: true; checked: boolean } | { ok: false; reason: Extract<TurnstileResult, { ok: false }>['reason'] };

/** The hosts this request may have come from (the page's hostname is what Siteverify reports). */
export function requestHostnames(request: Request): string[] {
  const hosts = [request.headers.get('host'), request.headers.get('x-forwarded-host')];
  try {
    hosts.push(new URL(request.url).host);
  } catch {
    /* no URL host */
  }
  return Array.from(new Set(hosts.filter((h): h is string => Boolean(h)).map((h) => h.trim().toLowerCase().replace(/:\d+$/, ''))));
}

/**
 * Turnstile for the public enquiry/waitlist forms, OPTIONAL BY DEPLOYMENT:
 *   TURNSTILE_SECRET_KEY unset            → not checked ({ ok: true, checked: false }): exactly today's behaviour
 *   set, but refused by turnstileConfig   → fail closed (a test secret in production is a misconfiguration)
 *   set                                   → verifyTurnstile(), fail closed, with the form's action and this host
 * The decision to make it optional is taken here, once, for these forms only.
 * The visitor's IP is never sent (data minimisation).
 */
export async function turnstileGate(
  token: unknown,
  options: { action: TurnstileAction; request?: Request; env?: TurnstileEnv; fetchImpl?: typeof fetch },
): Promise<TurnstileGate> {
  const env = options.env ?? process.env;
  if (!env.TURNSTILE_SECRET_KEY?.trim()) return { ok: true, checked: false };
  const config = turnstileConfig(env);
  if (!config.secret) return { ok: false, reason: 'not_configured' };
  const result = await verifyTurnstile(typeof token === 'string' ? token : null, {
    config,
    expectedAction: options.action,
    ...(options.request ? { expectedHostnames: requestHostnames(options.request) } : {}),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });
  return result.ok ? { ok: true, checked: true } : { ok: false, reason: result.reason };
}
