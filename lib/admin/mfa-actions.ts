'use server';

/**
 * The code step of the operator sign-in (C-01). Two commands:
 *
 *   verifyMfaAction  read the sealed pending cookie, verify the six-digit
 *                    code through Supabase Auth, re-check the allowlist,
 *                    issue the Control session (`mfa: true`), audit.
 *   cancelMfaAction  forget the pending sign-in and return to the password.
 *
 * Throttled twice, like the password step: per isolate and client, and per
 * email from the audit log (C-03). A wrong code is audited as
 * `auth.mfa denied:invalid_code` with the operator's email and nothing else.
 */

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { audit, authenticateMfa, establishSession, signInLockedOut } from '@/lib/admin/auth';
import { adminSessionSecret, isSecureCookieContext } from '@/lib/admin/config';
import { MFA_PENDING_COOKIE, openPending, pendingCookieOptions } from '@/lib/admin/mfa-seal';
import { BookingError } from '@/lib/booking/service';
import { clientKey, rateLimit } from '@/lib/booking/http';

export interface MfaState {
  error: string | null;
}

const MFA_MESSAGE: Record<string, string> = {
  invalid_code: 'That code was not accepted. Enter the current six-digit code from your authenticator app.',
  expired: 'The sign-in has expired. Sign in again with your password.',
  identity_mismatch: 'Sign-in failed. Sign in again with your password.',
  not_allowlisted: 'Sign-in failed. Sign in again with your password.',
  inactive: 'Sign-in failed. Sign in again with your password.',
  unconfigured: 'BoLaGio Control is not configured on this deployment. See docs/admin-control.md.',
  unavailable: 'The identity service could not be reached. Try again in a moment.',
  rate_limited: 'Too many attempts. Wait a minute and try again.',
  locked: 'Too many failed attempts for this account. Wait fifteen minutes and try again.',
};

function forgetPending(): void {
  cookies().set(MFA_PENDING_COOKIE, '', { ...pendingCookieOptions(isSecureCookieContext()), maxAge: 0 });
}

export async function verifyMfaAction(formData: FormData): Promise<MfaState> {
  const pending = await openPending(cookies().get(MFA_PENDING_COOKIE)?.value, adminSessionSecret());
  if (!pending) {
    forgetPending();
    return { error: MFA_MESSAGE.expired };
  }

  try {
    rateLimit(clientKey(new Request('http://local', { headers: headers() }), 'admin-mfa'), 8, 60_000);
  } catch (cause) {
    if (cause instanceof BookingError && cause.code === 'rate_limited') return { error: MFA_MESSAGE.rate_limited };
  }
  if (await signInLockedOut(pending.email)) {
    forgetPending();
    await audit({ operator: null, action: 'auth.mfa', outcome: 'denied:locked', detail: { email: pending.email } });
    return { error: MFA_MESSAGE.locked };
  }

  const result = await authenticateMfa(pending, formData.get('code'));
  if (!result.ok) {
    // A mistyped code may be retried within the pending window; anything else starts over.
    if (result.reason !== 'invalid_code') forgetPending();
    await audit({ operator: null, action: 'auth.mfa', outcome: `denied:${result.reason}`, detail: { email: pending.email, step: pending.step } });
    return { error: MFA_MESSAGE[result.reason] ?? MFA_MESSAGE.invalid_code };
  }

  const sid = await establishSession(result.operator, { mfa: true });
  forgetPending();
  await audit({ operator: result.operator, action: 'auth.mfa', outcome: 'ok', detail: { sid, step: pending.step } });
  await audit({ operator: result.operator, action: 'auth.sign_in', outcome: 'ok', detail: { sid, mfa: true } });
  redirect(pending.next);
}

export async function cancelMfaAction(): Promise<void> {
  forgetPending();
  redirect('/admin/login');
}
