/**
 * ══════════════════════════════════════════════════════════════════════════
 * THE PENDING SECOND FACTOR (C-01) — sealed, short-lived, HttpOnly.
 *
 * Between the password step and the TOTP step the server must remember who
 * passed the first factor and hold the Supabase session that the second
 * factor will be verified against. That state lives in one cookie,
 * `bolagio_control_mfa`, encrypted and authenticated with AES-256-GCM under
 * a key DERIVED from `ADMIN_SESSION_SECRET` (SHA-256 of a fixed label and the
 * secret), so
 *   - the browser cannot read the Supabase tokens or the enrolment secret it
 *     carries, nor change a byte of it;
 *   - it is never a session: `verifySession` cannot parse it, the middleware
 *     does not honour it, and `currentOperator` never reads it;
 *   - it expires after ten minutes, by its own `exp` and by the cookie's age.
 *
 * Web Crypto only, no `server-only` and no I/O, so tests run it directly.
 * ══════════════════════════════════════════════════════════════════════════
 */

export const MFA_PENDING_COOKIE = 'bolagio_control_mfa';
export const MFA_PENDING_TTL_SECONDS = 10 * 60;
const LABEL = 'bolagio-control-mfa-pending:v1:';

export interface PendingMfa {
  v: 1;
  /** Supabase Auth user id. */
  sub: string;
  email: string;
  /** The allowlist row the password step resolved. Re-read before the session is issued. */
  operatorId: string;
  /** The aal1 Supabase session, needed to challenge and verify the factor. */
  accessToken: string;
  refreshToken: string;
  /** `enrol`: no verified TOTP factor yet; `verify`: one exists. */
  step: 'enrol' | 'verify';
  factorId: string;
  /** Enrolment only: what the operator types or opens in an authenticator app. */
  otpauthUri?: string;
  totpSecret?: string;
  /** Where to go afterwards; always under /admin. */
  next: string;
  /** Expiry, seconds. */
  exp: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function key(secret: string): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest('SHA-256', encoder.encode(LABEL + secret));
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

function usable(secret: string | undefined): secret is string {
  return typeof secret === 'string' && secret.trim().length >= 32;
}

export function safeNext(raw: string | null | undefined): string {
  const next = String(raw ?? '');
  return next.startsWith('/admin') && !next.startsWith('//') && !next.includes('\\') ? next.slice(0, 512) : '/admin';
}

export async function sealPending(state: Omit<PendingMfa, 'v' | 'exp'>, secret: string, now: Date = new Date()): Promise<string> {
  if (!usable(secret)) throw new Error('Session secret is not configured');
  const payload: PendingMfa = { ...state, next: safeNext(state.next), v: 1, exp: Math.floor(now.getTime() / 1000) + MFA_PENDING_TTL_SECONDS };
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(secret), encoder.encode(JSON.stringify(payload))));
  const out = new Uint8Array(iv.length + sealed.length);
  out.set(iv, 0);
  out.set(sealed, iv.length);
  return base64url(out);
}

/** The pending state, or null for anything missing, tampered with, malformed or expired. Never throws. */
export async function openPending(token: string | null | undefined, secret: string | undefined, now: Date = new Date()): Promise<PendingMfa | null> {
  if (!token || !usable(secret) || token.length > 8192) return null;
  const bytes = fromBase64url(token);
  if (!bytes || bytes.length < 13 + 16) return null;
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, await key(secret), bytes.slice(12));
    const state = JSON.parse(decoder.decode(plain)) as PendingMfa;
    if (
      state?.v !== 1 ||
      typeof state.sub !== 'string' ||
      typeof state.email !== 'string' ||
      typeof state.operatorId !== 'string' ||
      typeof state.accessToken !== 'string' ||
      typeof state.refreshToken !== 'string' ||
      (state.step !== 'enrol' && state.step !== 'verify') ||
      typeof state.factorId !== 'string' ||
      typeof state.exp !== 'number'
    ) {
      return null;
    }
    if (state.exp * 1000 <= now.getTime()) return null;
    return { ...state, next: safeNext(state.next) };
  } catch {
    return null;
  }
}

export function pendingCookieOptions(secure: boolean) {
  return { httpOnly: true, secure, sameSite: 'lax' as const, path: '/admin', maxAge: MFA_PENDING_TTL_SECONDS };
}

/** A TOTP code as an authenticator shows it: six digits, spaces tolerated. */
export function normaliseTotp(raw: unknown): string | null {
  const code = String(raw ?? '').replace(/\s+/g, '');
  return /^\d{6}$/.test(code) ? code : null;
}
