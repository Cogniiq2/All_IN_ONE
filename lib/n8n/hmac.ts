/**
 * The HMAC primitives behind the internal-API signature, with no secret and
 * no configuration in them: Web Crypto only, no `server-only`, no imports.
 * `lib/n8n/signing.ts` (server) builds on these; tests sign with them exactly
 * as n8n does.
 *
 * ── Version 2 (current) ──────────────────────────────────────────────────
 *
 *     canonical = "v2:" + timestamp + ":" + nonce + ":" + METHOD + ":" + pathAndQuery + ":" + hex(sha256(rawBody))
 *     signature = hex(HMAC-SHA256(secret, canonical))
 *
 *     x-bolagio-timestamp: <unix seconds>
 *     x-bolagio-nonce:     <16–64 chars of [A-Za-z0-9_-], unique per request>
 *     x-bolagio-signature: v2=<signature>
 *
 * METHOD is upper case; pathAndQuery is the request path exactly as sent,
 * with its query string (`/api/internal/booking?ref=BLG-ABC123`), no host.
 * A GET hashes the empty string.
 *
 * ── Version 1 (legacy) ───────────────────────────────────────────────────
 *
 *     canonical = "v1:" + timestamp + ":" + rawBody
 *
 * Still used for OUTBOUND notifications the app sends to n8n webhooks (the
 * gallery enquiry), and accepted INBOUND only during a dated transition
 * (N8N_SIGNATURE_V1_UNTIL). It binds neither method nor path, which is why it
 * was replaced (E-11).
 */

const encoder = new TextEncoder();

function hex(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = '';
  for (let i = 0; i < view.length; i += 1) out += view[i].toString(16).padStart(2, '0');
  return out;
}

export async function sha256Hex(text: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(message)));
}

export interface V2Parts {
  timestamp: string;
  nonce: string;
  method: string;
  pathAndQuery: string;
  body: string;
}

export async function canonicalV2(parts: V2Parts): Promise<string> {
  return `v2:${parts.timestamp}:${parts.nonce}:${parts.method.toUpperCase()}:${parts.pathAndQuery}:${await sha256Hex(parts.body)}`;
}

export async function signV2(secret: string, parts: V2Parts): Promise<string> {
  return hmacSha256Hex(secret, await canonicalV2(parts));
}

export async function signV1(secret: string, timestamp: string, rawBody: string): Promise<string> {
  return hmacSha256Hex(secret, `v1:${timestamp}:${rawBody}`);
}

/** A fresh nonce: 16 random bytes, base64url. */
export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The three headers of a v2-signed request. */
export async function v2Headers(secret: string, method: string, pathAndQuery: string, body: string, now: Date = new Date(), nonce: string = newNonce()): Promise<Record<string, string>> {
  const timestamp = String(Math.floor(now.getTime() / 1000));
  return {
    'x-bolagio-timestamp': timestamp,
    'x-bolagio-nonce': nonce,
    'x-bolagio-signature': `v2=${await signV2(secret, { timestamp, nonce, method, pathAndQuery, body })}`,
  };
}
