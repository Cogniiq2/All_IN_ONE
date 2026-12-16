/**
 * GET /admin/session/end?next=/admin/…
 *
 * Where a request lands when its session cookie still carries a valid
 * signature but no longer names an operator: signed out elsewhere (C-04
 * revocation), issued before MFA was required (C-01), deactivated, or
 * removed from the allowlist. The middleware cannot tell — it checks the
 * signature only, without I/O — so without this step the layout would send
 * the browser to the login page and the middleware would send it straight
 * back, forever.
 *
 * Clears the cookies ONLY when `currentOperator()` confirms the session is
 * dead; a live session is sent on to `next`. So a cross-site link to this URL
 * can end nothing that was still valid.
 */

import { NextResponse, type NextRequest } from 'next/server';
import { clearSession, currentOperator } from '@/lib/admin/auth';
import { safeNext } from '@/lib/admin/mfa-seal';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const next = safeNext(request.nextUrl.searchParams.get('next'));
  const operator = await currentOperator();
  if (operator) return NextResponse.redirect(new URL(next, request.url), { headers: { 'cache-control': 'no-store' } });
  clearSession();
  const login = new URL('/admin/login', request.url);
  login.searchParams.set('reason', 'ended');
  login.searchParams.set('next', next);
  return NextResponse.redirect(login, { headers: { 'cache-control': 'no-store' } });
}
