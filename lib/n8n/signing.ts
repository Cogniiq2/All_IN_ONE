import 'server-only';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * THE n8n INTERNAL API SIGNATURE — version 2 (E-11).
 *
 * ── Why not a bearer secret in a header ──────────────────────────────────
 * Because a bearer secret is a replayable password. Anything that ever sees
 * one request — a proxy log, an n8n execution history, a screenshot in a
 * support ticket — can repeat that request forever.
 *
 * ── Why v2 ───────────────────────────────────────────────────────────────
 * v1 signed `v1:<timestamp>:<body>` only. A signed empty-body GET (the health
 * poll, every five minutes) was therefore a valid signature for EVERY empty-
 * body GET for five minutes — including `/api/internal/booking?ref=…`, which
 * returns a guest's contact details. v2 binds the method, the path and query,
 * a hash of the body and a per-request nonce:
 *
 *     v2:<timestamp>:<nonce>:<METHOD>:<path?query>:<hex sha256(body)>
 *
 * exact algorithm and headers: lib/n8n/hmac.ts and docs/n8n-booking-contract.md.
 *
 * ── Replay ───────────────────────────────────────────────────────────────
 *   1. the window is 120 seconds, symmetric;
 *   2. the method and path are inside the signature, so a captured request
 *      can only ever be replayed against the SAME endpoint with the same
 *      query and body;
 *   3. each nonce is accepted once per isolate (an LRU of recent nonces).
 *
 * (3) is defence in depth, not a global guarantee: Cloudflare runs many
 * isolates and this cache is per isolate. What remains after (1) and (2) is
 * "the same request again, within two minutes" — and every internal endpoint
 * is idempotent (claim is a lease, ack/fail check the claiming worker,
 * prepare/complete are exactly-once in the ledger, reads are reads).
 *
 * ── v1 ───────────────────────────────────────────────────────────────────
 * Refused, unless `N8N_SIGNATURE_V1_UNTIL` is an ISO date in the future and
 * no more than 30 days away: a dated, self-expiring transition while the n8n
 * workflows are re-imported. Default: refused.
 *
 * ── Verification order, which is not arbitrary ───────────────────────────
 *   secret configured → headers present → timestamp fresh → HMAC (constant
 *   time) → nonce unseen. Cheap checks first; the nonce is remembered only
 *   for a request that proved it holds the secret, so garbage cannot flush
 *   the cache.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { n8nInternalSecret, n8nReplayWindowSeconds } from '@/lib/booking/config';
import { timingSafeEqual } from '@/lib/booking/reference';
import { signV1, signV2 } from './hmac';

export type SignatureFailure =
  | 'not_configured'
  | 'missing_headers'
  | 'bad_timestamp'
  | 'expired'
  | 'bad_nonce'
  | 'bad_signature'
  | 'replayed'
  | 'v1_disabled';

export type SignatureResult = { ok: true; version: 1 | 2 } | { ok: false; reason: SignatureFailure };

/** The v2 replay window. A configured N8N_REPLAY_WINDOW_SECONDS can only shorten it. */
export const V2_WINDOW_SECONDS = 120;
/** The furthest ahead a v1 transition date may be set. */
export const V1_TRANSITION_MAX_DAYS = 30;

const NONCE = /^[A-Za-z0-9_-]{16,64}$/;

/* ── Nonce cache (per isolate) ────────────────────────────────────────── */

const NONCE_CAPACITY = 10_000;
const seen = new Map<string, number>();

function remember(nonce: string, expiresAt: number, now: number): boolean {
  const existing = seen.get(nonce);
  if (existing !== undefined && existing > now) return false;
  if (seen.size >= NONCE_CAPACITY) {
    // Map iterates in insertion order: drop expired entries, then the oldest.
    seen.forEach((exp, key) => {
      if (exp <= now) seen.delete(key);
    });
    while (seen.size >= NONCE_CAPACITY) {
      const oldest = seen.keys().next().value;
      if (oldest === undefined) break;
      seen.delete(oldest);
    }
  }
  seen.set(nonce, expiresAt);
  return true;
}

/** Test hook: forget every nonce (a new isolate). */
export function resetNonceCache(): void {
  seen.clear();
}

/* ── v1 transition ────────────────────────────────────────────────────── */

export function v1AcceptedUntil(now: Date = new Date()): Date | null {
  const raw = process.env.N8N_SIGNATURE_V1_UNTIL?.trim();
  if (!raw || !/^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/.test(raw)) return null;
  const until = new Date(raw);
  if (Number.isNaN(until.getTime())) return null;
  if (until.getTime() <= now.getTime()) return null;
  if (until.getTime() - now.getTime() > V1_TRANSITION_MAX_DAYS * 86_400_000) return null;
  return until;
}

/* ── Verification ─────────────────────────────────────────────────────── */

/** The canonical `path?query` of a request, exactly as received. */
export function pathAndQuery(request: Request): string {
  const url = new URL(request.url);
  return url.pathname + url.search;
}

/**
 * Verify a signed internal request.
 *
 * `rawBody` must be the exact string read from the request (a GET passes
 * ''). The request supplies the method, the path and the query.
 */
export async function verifyN8nSignature(request: Request, rawBody: string, now: Date = new Date()): Promise<SignatureResult> {
  const secret = n8nInternalSecret();
  // Fail closed: an endpoint that accepts anything when its secret is unset is
  // how a staging misconfiguration becomes a production incident.
  if (!secret) return { ok: false, reason: 'not_configured' };

  const headers = request.headers;
  const timestamp = headers.get('x-bolagio-timestamp');
  const signature = headers.get('x-bolagio-signature');
  if (!timestamp || !signature) return { ok: false, reason: 'missing_headers' };

  const seconds = Number.parseInt(timestamp, 10);
  if (!Number.isFinite(seconds) || String(seconds) !== timestamp.trim()) return { ok: false, reason: 'bad_timestamp' };
  const skew = Math.abs(Math.floor(now.getTime() / 1000) - seconds);

  if (signature.startsWith('v2=')) {
    // Symmetric: a request timestamped ahead of us is a skewed clock or an attempt to mint a long-lived signature.
    const window = Math.min(V2_WINDOW_SECONDS, n8nReplayWindowSeconds());
    if (skew > window) return { ok: false, reason: 'expired' };
    const nonce = headers.get('x-bolagio-nonce');
    if (!nonce) return { ok: false, reason: 'missing_headers' };
    if (!NONCE.test(nonce)) return { ok: false, reason: 'bad_nonce' };
    const expected = await signV2(secret, { timestamp, nonce, method: request.method, pathAndQuery: pathAndQuery(request), body: rawBody });
    if (!timingSafeEqual(signature.slice(3).toLowerCase(), expected)) return { ok: false, reason: 'bad_signature' };
    // Remembered for twice the window, so a request cannot be replayed at either edge.
    if (!remember(nonce, now.getTime() + 2 * window * 1000, now.getTime())) return { ok: false, reason: 'replayed' };
    return { ok: true, version: 2 };
  }

  if (signature.startsWith('v1=')) {
    if (!v1AcceptedUntil(now)) return { ok: false, reason: 'v1_disabled' };
    if (skew > n8nReplayWindowSeconds()) return { ok: false, reason: 'expired' };
    const expected = await signV1(secret, timestamp, rawBody);
    return timingSafeEqual(signature.slice(3).toLowerCase(), expected) ? { ok: true, version: 1 } : { ok: false, reason: 'bad_signature' };
  }

  return { ok: false, reason: 'bad_signature' };
}

/**
 * The v1 canonical signature (HMAC over `v1:<timestamp>:<body>`).
 *
 * Kept for OUTBOUND notifications the application sends to an n8n webhook
 * (app/api/gallery/enquiry), whose receiving workflow verifies v1, and for
 * the dated inbound transition. New inbound callers sign v2 (lib/n8n/hmac.ts).
 */
export async function sign(secret: string, timestamp: string, rawBody: string): Promise<string> {
  return signV1(secret, timestamp, rawBody);
}
