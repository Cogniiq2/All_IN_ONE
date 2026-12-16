import 'server-only';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * THE SECOND FACTOR (C-01) — TOTP through Supabase Auth MFA.
 *
 * The password step (`authenticate`) leaves a Supabase session at aal1. This
 * module takes it from there:
 *
 *   begin     the operator has a verified TOTP factor → `verify`;
 *             otherwise stale unverified factors are removed and one TOTP
 *             factor is enrolled → `enrol` (the operator adds the secret to an
 *             authenticator app and confirms it with a first code).
 *   complete  restore the aal1 session, challenge and verify the factor with
 *             the six-digit code, and confirm the session is now aal2 for the
 *             same user. Only then does the caller issue the Control session.
 *
 * The Supabase client is passed in (`MfaAuthClient`, structural), so tests
 * run the whole flow against a fake. NOT YET VERIFIED against a live
 * Supabase project: the Auth project must have TOTP MFA enabled
 * (Authentication → Multi-Factor in the dashboard; it is on by default for
 * hosted projects) — docs/admin-control.md.
 *
 * Nothing here logs a code, a secret, a token or an otpauth URI.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { normaliseTotp, type PendingMfa } from '@/lib/admin/mfa-seal';

interface AuthErr {
  message?: string;
  code?: string;
  status?: number;
}

interface FactorLike {
  id: string;
  factor_type: string;
  status: string;
}

/** The slice of `SupabaseClient['auth']` the flow uses. */
export interface MfaAuthClient {
  auth: {
    setSession(tokens: { access_token: string; refresh_token: string }): Promise<{ data: { session: unknown | null; user?: { id: string } | null } | null; error: AuthErr | null }>;
    signOut(options?: { scope?: 'local' | 'global' | 'others' }): Promise<{ error: AuthErr | null }>;
    mfa: {
      listFactors(): Promise<{ data: { all: FactorLike[]; totp: FactorLike[] } | null; error: AuthErr | null }>;
      enroll(params: { factorType: 'totp'; friendlyName?: string; issuer?: string }): Promise<{ data: { id: string; totp: { secret: string; uri: string } } | null; error: AuthErr | null }>;
      unenroll(params: { factorId: string }): Promise<{ data: unknown; error: AuthErr | null }>;
      challengeAndVerify(params: { factorId: string; code: string }): Promise<{ data: { user?: { id: string } | null } | null; error: AuthErr | null }>;
      getAuthenticatorAssuranceLevel(): Promise<{ data: { currentLevel: string | null } | null; error: AuthErr | null }>;
    };
  };
}

export const MFA_ISSUER = 'BoLaGio Control';

export type BeginResult =
  | { ok: true; state: Pick<PendingMfa, 'step' | 'factorId' | 'otpauthUri' | 'totpSecret'> }
  | { ok: false; reason: 'unavailable' };

/** Decide verify or enrol, using the client that just passed the password step. */
export async function beginMfa(client: MfaAuthClient, now: Date = new Date()): Promise<BeginResult> {
  try {
    const listed = await client.auth.mfa.listFactors();
    if (listed.error || !listed.data) return { ok: false, reason: 'unavailable' };
    const verified = listed.data.all.find((f) => f.factor_type === 'totp' && f.status === 'verified');
    if (verified) return { ok: true, state: { step: 'verify', factorId: verified.id } };

    // An abandoned enrolment leaves an unverified factor behind; it can never
    // be used, and a second one with the same name would be refused.
    for (const stale of listed.data.all.filter((f) => f.factor_type === 'totp' && f.status !== 'verified')) {
      await client.auth.mfa.unenroll({ factorId: stale.id }).catch(() => undefined);
    }
    const enrolled = await client.auth.mfa.enroll({
      factorType: 'totp',
      issuer: MFA_ISSUER,
      friendlyName: `${MFA_ISSUER} ${now.toISOString().slice(0, 16)}`,
    });
    if (enrolled.error || !enrolled.data) return { ok: false, reason: 'unavailable' };
    return {
      ok: true,
      state: { step: 'enrol', factorId: enrolled.data.id, otpauthUri: enrolled.data.totp.uri, totpSecret: enrolled.data.totp.secret },
    };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}

export type CompleteResult = { ok: true } | { ok: false; reason: 'invalid_code' | 'expired' | 'identity_mismatch' | 'unavailable' };

/** Verify the code against the pending factor. `ok` means: aal2, same user. */
export async function completeMfa(client: MfaAuthClient, pending: PendingMfa, rawCode: unknown): Promise<CompleteResult> {
  const code = normaliseTotp(rawCode);
  if (!code) return { ok: false, reason: 'invalid_code' };
  let result: CompleteResult;
  try {
    result = await attempt(client, pending, code);
  } catch {
    result = { ok: false, reason: 'unavailable' };
  }
  // Our own cookie is the session; the Supabase one is discarded once it has
  // served — but kept after a mistyped code, so the operator can try again
  // within the pending window.
  if (result.ok || result.reason !== 'invalid_code') {
    await client.auth.signOut({ scope: 'local' }).catch(() => undefined);
  }
  return result;
}

async function attempt(client: MfaAuthClient, pending: PendingMfa, code: string): Promise<CompleteResult> {
  const restored = await client.auth.setSession({ access_token: pending.accessToken, refresh_token: pending.refreshToken });
  if (restored.error || !restored.data?.session) return { ok: false, reason: 'expired' };
  if (restored.data.user && restored.data.user.id !== pending.sub) return { ok: false, reason: 'identity_mismatch' };

  const verified = await client.auth.mfa.challengeAndVerify({ factorId: pending.factorId, code });
  if (verified.error) {
    // 4xx from Auth: a wrong or reused code. Anything else: the service.
    const status = verified.error.status ?? 0;
    return { ok: false, reason: status >= 400 && status < 500 ? 'invalid_code' : 'unavailable' };
  }
  if (verified.data?.user && verified.data.user.id !== pending.sub) return { ok: false, reason: 'identity_mismatch' };

  const level = await client.auth.mfa.getAuthenticatorAssuranceLevel();
  if (level.error || level.data?.currentLevel !== 'aal2') return { ok: false, reason: 'unavailable' };
  return { ok: true };
}
