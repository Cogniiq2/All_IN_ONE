/**
 * C-01 / C-03 / C-04 in `lib/admin/auth.ts`, with the database, the cookie
 * jar and the redirect replaced by fakes:
 *
 *   - where MFA is required, a password-only session names no operator;
 *   - signing out stamps `sessions_invalidated_before`, and a token issued
 *     before the stamp is refused;
 *   - denied attempts are counted per email from the audit log;
 *   - a live-signature cookie whose operator is gone is routed to the route
 *     that clears it, instead of looping between layout and middleware.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signSession, SESSION_COOKIE } from '@/lib/admin/session';

const SECRET = 'k'.repeat(48);
const jar = new Map<string, string>();
const redirects: string[] = [];

vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), cache: <T,>(fn: T) => fn }));
vi.mock('next/headers', () => ({
  cookies: () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    has: (name: string) => jar.has(name),
    set: (name: string, value: string) => (value ? jar.set(name, value) : jar.delete(name)),
  }),
  headers: () => new Headers(),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    redirects.push(to);
    throw new Error(`REDIRECT:${to}`);
  },
}));

/* A PostgREST-ish fake: records every call, answers what the test configured. */
interface Recorded { table: string; op: string; args: unknown[] }
const recorded: Recorded[] = [];
let operatorRow: Record<string, unknown> | null = null;
let auditCount: number | null = 0;
let auditError = false;

function query(table: string) {
  const state: { op: string } = { op: 'select' };
  const proxy: Record<string, unknown> = {};
  const chain = (name: string) => (...args: unknown[]) => {
    recorded.push({ table, op: name, args });
    if (name === 'update' || name === 'insert') state.op = name;
    return proxy;
  };
  for (const name of ['select', 'update', 'insert', 'eq', 'in', 'like', 'gte', 'neq', 'is', 'order', 'limit']) proxy[name] = chain(name);
  proxy.maybeSingle = () => Promise.resolve({ data: operatorRow, error: null });
  proxy.then = (resolve: (v: unknown) => void) => {
    if (table === 'bolagio_admin_audit_log' && state.op === 'select') return resolve(auditError ? { count: null, error: { code: 'X' } } : { count: auditCount, error: null });
    return resolve({ data: null, error: null });
  };
  return proxy;
}

vi.mock('@/lib/supabase/server', () => ({
  supabaseAdmin: () => ({ from: (table: string) => query(table) }),
  isSupabaseConfigured: () => true,
}));

import { currentOperator, requireOperator, revokeOperatorSessions, signInLockedOut, SIGN_IN_LOCKOUT } from '@/lib/admin/auth';

const NOW = new Date('2026-12-16T09:00:00Z');
const OPERATOR_ROW = {
  id: '11111111-1111-4111-8111-111111111111',
  auth_user_id: 'auth-user-1',
  email: 'ops@example.invalid',
  display_name: 'Ops',
  role: 'operator',
  active: true,
  sessions_invalidated_before: null as string | null,
};

beforeEach(() => {
  vi.stubEnv('APP_ENV', 'staging');
  vi.stubEnv('SUPABASE_URL', 'https://project.example.invalid');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', ['service', 'role', 'fixture'].join('_'));
  vi.stubEnv('SUPABASE_ANON_KEY', ['anon', 'fixture'].join('_'));
  vi.stubEnv('ADMIN_SESSION_SECRET', SECRET);
  vi.stubEnv('ADMIN_PREVIEW_DEMO', '');
  vi.stubEnv('ADMIN_DEV_FIXTURES', '');
  jar.clear();
  redirects.length = 0;
  recorded.length = 0;
  operatorRow = { ...OPERATOR_ROW };
  auditCount = 0;
  auditError = false;
});
afterEach(() => vi.unstubAllEnvs());

async function sessionCookie(options: { mfa?: boolean; issuedAt?: Date } = {}) {
  jar.set(SESSION_COOKIE, await signSession({ sub: 'auth-user-1', email: 'ops@example.invalid', mfa: options.mfa }, SECRET, options.issuedAt ?? new Date()));
}

describe('C-01: MFA is enforced on every request', () => {
  it('a session that completed the second factor names the operator', async () => {
    await sessionCookie({ mfa: true });
    expect((await currentOperator())?.email).toBe('ops@example.invalid');
  });

  it('a password-only session names nobody where MFA is required (staging, production)', async () => {
    await sessionCookie();
    expect(await currentOperator()).toBeNull();
    vi.stubEnv('APP_ENV', 'production');
    expect(await currentOperator()).toBeNull();
  });

  it('ADMIN_MFA_REQUIRED=false is honoured on APP_ENV=local only', async () => {
    await sessionCookie();
    vi.stubEnv('ADMIN_MFA_REQUIRED', 'false');
    expect(await currentOperator()).toBeNull(); // staging ignores it
    vi.stubEnv('APP_ENV', 'local');
    expect((await currentOperator())?.email).toBe('ops@example.invalid');
  });
});

describe('C-04: sign-out revokes server-side', () => {
  it('stamps sessions_invalidated_before on the operator row, in whole seconds', async () => {
    const ok = await revokeOperatorSessions({ id: OPERATOR_ROW.id, authUserId: 'auth-user-1', email: 'ops@example.invalid', displayName: 'Ops', role: 'operator', preview: false }, new Date('2026-12-16T09:00:00.750Z'));
    expect(ok).toBe(true);
    const update = recorded.find((r) => r.table === 'bolagio_operators' && r.op === 'update');
    expect(update?.args[0]).toEqual({ sessions_invalidated_before: '2026-12-16T09:00:00.000Z' });
    expect(recorded.find((r) => r.table === 'bolagio_operators' && r.op === 'eq')?.args).toEqual(['id', OPERATOR_ROW.id]);
  });

  it('a token issued before the stamp is refused; one issued after is accepted', async () => {
    const stamp = Date.now() - 30_000;
    operatorRow = { ...OPERATOR_ROW, sessions_invalidated_before: new Date(stamp).toISOString() };
    await sessionCookie({ mfa: true, issuedAt: new Date(stamp - 60_000) });
    expect(await currentOperator()).toBeNull();
    await sessionCookie({ mfa: true, issuedAt: new Date(stamp + 1_000) });
    expect(await currentOperator()).not.toBeNull();
  });

  it('does nothing for preview and fixture identities, which have no row', async () => {
    expect(await revokeOperatorSessions(null)).toBe(false);
    expect(await revokeOperatorSessions({ id: 'preview-demo', authUserId: 'p', email: 'p@example.invalid', displayName: 'P', role: 'viewer', preview: true })).toBe(false);
    expect(recorded.filter((r) => r.op === 'update')).toEqual([]);
  });
});

describe('C-03: the durable throttle', () => {
  it('counts denied sign-ins and codes for the email within the window', async () => {
    auditCount = SIGN_IN_LOCKOUT.maxDenied - 1;
    expect(await signInLockedOut('OPS@example.invalid ', NOW)).toBe(false);
    auditCount = SIGN_IN_LOCKOUT.maxDenied;
    expect(await signInLockedOut('ops@example.invalid', NOW)).toBe(true);
    const filters = recorded.filter((r) => r.table === 'bolagio_admin_audit_log');
    expect(filters).toEqual(expect.arrayContaining([
      expect.objectContaining({ op: 'in', args: ['action', ['auth.sign_in', 'auth.mfa']] }),
      expect.objectContaining({ op: 'like', args: ['outcome', 'denied:%'] }),
      // Refusals BY the lockout do not prolong it: else anyone could keep an operator out.
      expect.objectContaining({ op: 'neq', args: ['outcome', 'denied:locked'] }),
      expect.objectContaining({ op: 'eq', args: ['detail->>email', 'ops@example.invalid'] }),
      expect.objectContaining({ op: 'gte', args: ['created_at', new Date(NOW.getTime() - SIGN_IN_LOCKOUT.windowMs).toISOString()] }),
    ]));
  });

  it('fails open on a read error (the per-isolate limiter still applies)', async () => {
    auditError = true;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await signInLockedOut('ops@example.invalid', NOW)).toBe(false);
  });
});

describe('a dead session does not loop', () => {
  it('a signed cookie without an operator goes to /admin/session/end, which clears it', async () => {
    await sessionCookie(); // password-only: refused where MFA is required
    await expect(requireOperator('view', '/admin/bookings')).rejects.toThrow('REDIRECT');
    expect(redirects).toEqual(['/admin/session/end?next=%2Fadmin%2Fbookings']);
  });

  it('no cookie at all goes straight to the login page', async () => {
    await expect(requireOperator('view', '/admin/bookings')).rejects.toThrow('REDIRECT');
    expect(redirects).toEqual(['/admin/login?next=%2Fadmin%2Fbookings']);
  });
});
