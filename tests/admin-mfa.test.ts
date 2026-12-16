/**
 * C-01 — the second factor, and the session claims that carry it.
 *
 * Pure parts run directly (session claims, the sealed pending cookie, code
 * normalisation). The Supabase MFA flow runs against a fake client with the
 * same shape as `SupabaseClient['auth']`; it is NOT a test against a live
 * Supabase project (docs/admin-control.md says what remains to verify).
 */

import { describe, expect, it, vi } from 'vitest';
import { signSession, verifySession } from '@/lib/admin/session';
import { MFA_PENDING_TTL_SECONDS, normaliseTotp, openPending, safeNext, sealPending, type PendingMfa } from '@/lib/admin/mfa-seal';
import { beginMfa, completeMfa, type MfaAuthClient } from '@/lib/admin/mfa';

const SECRET = 's'.repeat(48);
const NOW = new Date('2026-12-16T08:00:00Z');

const PENDING: Omit<PendingMfa, 'v' | 'exp'> = {
  sub: 'auth-user-1',
  email: 'ops@example.invalid',
  operatorId: 'op-row-1',
  accessToken: ['header', 'payload', 'sig'].join('.'),
  refreshToken: 'refresh-token-value',
  step: 'verify',
  factorId: 'factor-1',
  next: '/admin/finance',
};

describe('session claims (C-01, C-04)', () => {
  it('carries mfa and sid only when given, and round-trips them', async () => {
    const plain = await signSession({ sub: 'u', email: 'a@example.invalid' }, SECRET, NOW);
    const v1 = await verifySession(plain, SECRET, NOW);
    expect(v1.ok && v1.claims.mfa).toBeUndefined();
    expect(v1.ok && v1.claims.sid).toBeUndefined();

    const strong = await signSession({ sub: 'u', email: 'a@example.invalid', mfa: true, sid: 'abcdef0123456789' }, SECRET, NOW);
    const v2 = await verifySession(strong, SECRET, NOW);
    expect(v2.ok).toBe(true);
    if (v2.ok) {
      expect(v2.claims.mfa).toBe(true);
      expect(v2.claims.sid).toBe('abcdef0123456789');
    }
  });

  it('mfa: false is simply absent — never a falsy claim a check could misread', async () => {
    const token = await signSession({ sub: 'u', email: 'a@example.invalid', mfa: false }, SECRET, NOW);
    const body = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString());
    expect('mfa' in body).toBe(false);
  });
});

describe('the sealed pending cookie', () => {
  it('round-trips, and its content is not readable', async () => {
    const sealed = await sealPending(PENDING, SECRET, NOW);
    expect(sealed).not.toContain('refresh-token-value');
    expect(Buffer.from(sealed, 'base64url').toString('latin1')).not.toContain('ops@example.invalid');
    const opened = await openPending(sealed, SECRET, NOW);
    expect(opened).toMatchObject({ ...PENDING, v: 1 });
  });

  it('refuses another key, a flipped byte, garbage and expiry', async () => {
    const sealed = await sealPending(PENDING, SECRET, NOW);
    expect(await openPending(sealed, 't'.repeat(48), NOW)).toBeNull();
    const bytes = Buffer.from(sealed, 'base64url');
    bytes[bytes.length - 1] ^= 0x01;
    expect(await openPending(bytes.toString('base64url'), SECRET, NOW)).toBeNull();
    for (const bad of ['', 'x', '%%%', 'a'.repeat(9000)]) expect(await openPending(bad, SECRET, NOW)).toBeNull();
    const later = new Date(NOW.getTime() + (MFA_PENDING_TTL_SECONDS + 1) * 1000);
    expect(await openPending(sealed, SECRET, later)).toBeNull();
    expect(await openPending(sealed, undefined, NOW)).toBeNull();
  });

  it('cannot be used as a session token, and a session token cannot be opened as one', async () => {
    const sealed = await sealPending(PENDING, SECRET, NOW);
    expect((await verifySession(sealed, SECRET, NOW)).ok).toBe(false);
    const session = await signSession({ sub: 'u', email: 'a@example.invalid' }, SECRET, NOW);
    expect(await openPending(session, SECRET, NOW)).toBeNull();
  });

  it('keeps `next` inside /admin', async () => {
    for (const evil of ['https://evil.example', '//evil.example', '/\\evil', '/elsewhere']) expect(safeNext(evil)).toBe('/admin');
    expect(safeNext('/admin/bookings?x=1')).toBe('/admin/bookings?x=1');
    const sealed = await sealPending({ ...PENDING, next: '//evil.example' }, SECRET, NOW);
    expect((await openPending(sealed, SECRET, NOW))?.next).toBe('/admin');
  });

  it('normalises a TOTP code and refuses anything else', () => {
    expect(normaliseTotp('123 456')).toBe('123456');
    expect(normaliseTotp(' 000000 ')).toBe('000000');
    for (const bad of ['12345', '1234567', 'abcdef', '', null, undefined, '12 34 5a']) expect(normaliseTotp(bad)).toBeNull();
  });
});

/* ── The flow against a fake Supabase client ─────────────────────────── */

function fakeClient(overrides: Partial<{
  factors: Array<{ id: string; factor_type: string; status: string }>;
  listError: boolean;
  enrollError: boolean;
  setSessionError: boolean;
  sessionUser: string;
  verifyError: { status: number } | null;
  verifiedUser: string;
  level: string;
}> = {}) {
  const o = { factors: [], listError: false, enrollError: false, setSessionError: false, sessionUser: 'auth-user-1', verifyError: null, verifiedUser: 'auth-user-1', level: 'aal2', ...overrides };
  const calls = {
    unenroll: vi.fn(async () => ({ data: {}, error: null })),
    enroll: vi.fn(async () => (o.enrollError ? { data: null, error: { message: 'x' } } : { data: { id: 'new-factor', totp: { secret: 'JBSWY3DPEHPK3PXP', uri: 'otpauth://totp/BoLaGio%20Control:ops?secret=JBSWY3DPEHPK3PXP' } }, error: null })),
    challengeAndVerify: vi.fn(async () => (o.verifyError ? { data: null, error: o.verifyError } : { data: { user: { id: o.verifiedUser } }, error: null })),
    signOut: vi.fn(async () => ({ error: null })),
    setSession: vi.fn(async () => (o.setSessionError ? { data: null, error: { message: 'expired' } } : { data: { session: {}, user: { id: o.sessionUser } }, error: null })),
  };
  const client: MfaAuthClient = {
    auth: {
      setSession: calls.setSession,
      signOut: calls.signOut,
      mfa: {
        listFactors: async () => (o.listError ? { data: null, error: { message: 'down' } } : { data: { all: o.factors, totp: o.factors.filter((f) => f.status === 'verified') }, error: null }),
        enroll: calls.enroll,
        unenroll: calls.unenroll,
        challengeAndVerify: calls.challengeAndVerify,
        getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: o.level }, error: null }),
      },
    },
  };
  return { client, calls };
}

describe('beginMfa', () => {
  it('asks for the code when a verified TOTP factor exists', async () => {
    const { client, calls } = fakeClient({ factors: [{ id: 'f-ok', factor_type: 'totp', status: 'verified' }] });
    expect(await beginMfa(client, NOW)).toEqual({ ok: true, state: { step: 'verify', factorId: 'f-ok' } });
    expect(calls.enroll).not.toHaveBeenCalled();
  });

  it('enrols one factor, removing abandoned unverified ones first', async () => {
    const { client, calls } = fakeClient({ factors: [{ id: 'f-stale', factor_type: 'totp', status: 'unverified' }] });
    const result = await beginMfa(client, NOW);
    expect(calls.unenroll).toHaveBeenCalledWith({ factorId: 'f-stale' });
    expect(result).toMatchObject({ ok: true, state: { step: 'enrol', factorId: 'new-factor' } });
    expect(result.ok && result.state.otpauthUri).toMatch(/^otpauth:\/\/totp\//);
  });

  it('fails closed when Auth cannot list or enrol', async () => {
    expect(await beginMfa(fakeClient({ listError: true }).client, NOW)).toEqual({ ok: false, reason: 'unavailable' });
    expect(await beginMfa(fakeClient({ enrollError: true }).client, NOW)).toEqual({ ok: false, reason: 'unavailable' });
  });
});

describe('completeMfa', () => {
  const pending = { ...PENDING, v: 1 as const, exp: Math.floor(NOW.getTime() / 1000) + 600 };

  it('refuses a malformed code without calling Auth', async () => {
    const { client, calls } = fakeClient();
    expect(await completeMfa(client, pending, '12ab56')).toEqual({ ok: false, reason: 'invalid_code' });
    expect(calls.setSession).not.toHaveBeenCalled();
  });

  it('accepts a verified code at aal2 for the same user, and discards the Supabase session', async () => {
    const { client, calls } = fakeClient();
    expect(await completeMfa(client, pending, '123 456')).toEqual({ ok: true });
    expect(calls.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'factor-1', code: '123456' });
    expect(calls.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('a wrong code is retryable: the Supabase session is kept', async () => {
    const { client, calls } = fakeClient({ verifyError: { status: 422 } });
    expect(await completeMfa(client, pending, '000000')).toEqual({ ok: false, reason: 'invalid_code' });
    expect(calls.signOut).not.toHaveBeenCalled();
  });

  it('refuses aal1, another user, an expired session and an Auth outage', async () => {
    expect(await completeMfa(fakeClient({ level: 'aal1' }).client, pending, '123456')).toEqual({ ok: false, reason: 'unavailable' });
    expect(await completeMfa(fakeClient({ verifiedUser: 'someone-else' }).client, pending, '123456')).toEqual({ ok: false, reason: 'identity_mismatch' });
    expect(await completeMfa(fakeClient({ sessionUser: 'someone-else' }).client, pending, '123456')).toEqual({ ok: false, reason: 'identity_mismatch' });
    expect(await completeMfa(fakeClient({ setSessionError: true }).client, pending, '123456')).toEqual({ ok: false, reason: 'expired' });
    expect(await completeMfa(fakeClient({ verifyError: { status: 503 } }).client, pending, '123456')).toEqual({ ok: false, reason: 'unavailable' });
  });
});
