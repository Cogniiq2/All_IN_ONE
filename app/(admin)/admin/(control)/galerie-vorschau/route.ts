import { NextResponse } from 'next/server';
import { currentOperator } from '@/lib/admin/auth';
import { isSecureCookieContext } from '@/lib/admin/config';
import { mintPreviewToken, PREVIEW_COOKIE, PREVIEW_PATH, PREVIEW_TTL_SECONDS, previewAvailable } from '@/lib/gallery/preview';

/**
 * GET /admin/galerie-vorschau — the door to the private Galerie 26 preview.
 *
 * Only a signed-in BoLaGio Control operator gets through (the middleware
 * already sends anyone else to the sign-in page; this checks again). It
 * issues the signed preview cookie, scoped to /gallery/vorschau only, and
 * forwards there. On production it does not exist. Writes nothing.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!previewAvailable()) return new NextResponse(null, { status: 404 });
  const operator = await currentOperator();
  if (!operator) return NextResponse.redirect(new URL('/admin/login?next=%2Fadmin%2Fgalerie-vorschau', request.url));
  const token = await mintPreviewToken({ id: operator.authUserId, email: operator.email });
  const response = NextResponse.redirect(new URL(PREVIEW_PATH, request.url), 303);
  response.cookies.set(PREVIEW_COOKIE, token, {
    httpOnly: true,
    secure: isSecureCookieContext(),
    sameSite: 'lax',
    path: PREVIEW_PATH,
    maxAge: PREVIEW_TTL_SECONDS,
  });
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
