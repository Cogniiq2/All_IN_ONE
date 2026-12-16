/**
 * ══════════════════════════════════════════════════════════════════════════
 * Ticket page links — an opaque, signed token per order.
 *
 *   token = base64url( order uuid (16 bytes) ‖ first 16 bytes of
 *                      HMAC-SHA256(ATELIER_TICKET_LINK_SECRET,
 *                                  "atelier-ticket:v1:" + order id) )
 *
 * No schema: the token is derived, never stored (docs/platform-audit/07 §7.3).
 * 32 bytes → 43 base64url characters. Verification recomputes the MAC and
 * compares in constant time; the ticket page then reads the LIVE order and
 * ticket status, so a refunded order shows as refunded from an old email.
 * Rotating the secret revokes every link at once.
 *
 * Web Crypto only (Workers and Node 18+). Pure apart from crypto.subtle.
 * ══════════════════════════════════════════════════════════════════════════
 */

const PREFIX = 'atelier-ticket:v1:';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** A shorter secret is refused: the MAC is only as strong as its key. */
export const MIN_TICKET_SECRET_LENGTH = 32;

function uuidToBytes(uuid: string): Uint8Array {
  const hex = uuid.replace(/-/g, '');
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToUuid(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) hex += bytes[i].toString(16).padStart(2, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function base64url(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = bytes[i] << 16;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
  } else if (rest === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63];
  }
  return out;
}

function fromBase64url(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) return null;
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < s.length; i += 1) {
    buffer = (buffer << 6) | B64.indexOf(s[i]);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  // Non-canonical trailing bits would let two strings decode to one token.
  if (bits > 0 && (buffer & ((1 << bits) - 1)) !== 0) return null;
  return new Uint8Array(bytes);
}

async function mac(orderId: string, secret: string): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(PREFIX + orderId)));
  return sig.slice(0, 16);
}

/** Constant time for equal lengths; lengths are fixed (16) by construction. */
function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

function usableSecret(secret: string | null | undefined): secret is string {
  return typeof secret === 'string' && secret.length >= MIN_TICKET_SECRET_LENGTH;
}

export async function createTicketToken(orderId: string, secret: string): Promise<string> {
  const id = orderId.toLowerCase();
  if (!UUID.test(id)) throw new Error('createTicketToken: order id must be a uuid');
  if (!usableSecret(secret)) throw new Error('createTicketToken: secret too short');
  const raw = new Uint8Array(32);
  raw.set(uuidToBytes(id), 0);
  raw.set(await mac(id, secret), 16);
  return base64url(raw);
}

/** The order id for a valid token, else null. Never throws on hostile input. */
export async function verifyTicketToken(token: string, secret: string | null | undefined): Promise<string | null> {
  if (!usableSecret(secret) || typeof token !== 'string' || !TOKEN.test(token)) return null;
  const raw = fromBase64url(token);
  if (!raw || raw.length !== 32) return null;
  const orderId = bytesToUuid(raw.slice(0, 16));
  const expected = await mac(orderId, secret);
  return equalBytes(raw.slice(16), expected) ? orderId : null;
}

export function ticketPageUrl(siteUrl: string, token: string): string {
  return `${siteUrl.replace(/\/+$/, '')}/atelier/tickets/${token}`;
}

export function calendarUrl(siteUrl: string, token: string): string {
  return `${ticketPageUrl(siteUrl, token)}/calendar.ics`;
}

/** Every answer under /atelier/tickets/ — page, calendar file, not-found alike (middleware.ts). */
export const TICKET_PAGE_PREFIX = '/atelier/tickets/';

/**
 * Never cached (the page is live: a refund must show from an old email),
 * never indexed, and never a Referer carrying the token to another site.
 */
export const TICKET_PAGE_HEADERS = {
  'Cache-Control': 'private, no-store, max-age=0',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
} as const;
