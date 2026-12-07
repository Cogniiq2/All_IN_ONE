import 'server-only';
import type { Metadata } from 'next';
import { appEnvironment } from '@/lib/config/environment';
import { isUsableSecret, signSession, verifySession } from '@/lib/admin/session';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * Private preview access — real access control, not just `noindex`.
 *
 * The demonstration exhibition at /gallery/vorschau answers only to a
 * browser holding a signed preview cookie. The cookie is issued by
 * /admin/galerie-vorschau to a signed-in BoLaGio Control operator (the
 * existing admin authentication), signed with ADMIN_SESSION_SECRET under its
 * own audience, so no admin session token is ever accepted in its place.
 *
 * On production (APP_ENV=production, or anything unrecognised, which reads as
 * production) the preview does not exist: every preview route answers 404,
 * cookie or not.
 * ══════════════════════════════════════════════════════════════════════════
 */

export const PREVIEW_COOKIE = 'g26_preview';
export const PREVIEW_PATH = '/gallery/vorschau';
const AUDIENCE = 'gallery-preview';
/** Eight hours: one working session. */
export const PREVIEW_TTL_SECONDS = 8 * 60 * 60;

export function previewAvailable(): boolean {
  return appEnvironment() !== 'production' && isUsableSecret(process.env.ADMIN_SESSION_SECRET);
}

export async function hasPreviewAccess(token: string | undefined | null): Promise<boolean> {
  if (!previewAvailable()) return false;
  const now = new Date();
  const verdict = await verifySession(token, process.env.ADMIN_SESSION_SECRET, now, AUDIENCE);
  // The signed token carries the admin session lifetime (12 h); the preview
  // grants only eight, counted from issue, whatever the cookie says.
  return verdict.ok && verdict.claims.iat * 1000 + PREVIEW_TTL_SECONDS * 1000 > now.getTime();
}

export async function mintPreviewToken(operator: { id: string; email: string }): Promise<string> {
  return signSession({ sub: operator.id, email: operator.email, audience: AUDIENCE }, process.env.ADMIN_SESSION_SECRET ?? '');
}

/**
 * Metadata for a preview page — returned only to a browser holding access.
 * Without access the page is an ordinary gallery 404 whose head says nothing
 * about a preview existing (no title, no robots variant to tell it apart).
 */
export function previewMetadata(title?: string): Metadata {
  return {
    title: { absolute: `${title ? `${title} — ` : ''}Galerie 26 — Private Vorschau (Demonstration)` },
    description: 'Private Vorschau mit Demonstrationswerken. Nicht öffentlich.',
    robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false, noimageindex: true } },
    alternates: { canonical: null },
    openGraph: null,
    twitter: null,
  };
}
