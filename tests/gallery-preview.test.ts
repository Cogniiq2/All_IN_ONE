import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signSession } from '@/lib/admin/session';

/**
 * The private preview is access control, not just `noindex`:
 *   – a signed preview cookie (own audience) is required for every preview route;
 *   – an admin session token is not accepted in its place;
 *   – it expires after eight hours whatever the cookie says;
 *   – on production nothing of it exists.
 */

const SECRET = 'test-secret-for-gallery-preview-0123456789abcdef';
const jar: Record<string, string> = {};
vi.mock('next/headers', () => ({ cookies: () => ({ get: (n: string) => (jar[n] ? { name: n, value: jar[n] } : undefined) }) }));
const operator = vi.hoisted(() => ({ current: null as null | { authUserId: string; email: string } }));
vi.mock('@/lib/admin/auth', () => ({ currentOperator: async () => operator.current }));

import { hasPreviewAccess, mintPreviewToken, PREVIEW_COOKIE, previewAvailable } from '@/lib/gallery/preview';
import { GET as demoImage } from '@/app/(gallery)/gallery/vorschau/bild/[file]/route';
import { GET as issue } from '@/app/(admin)/admin/(control)/galerie-vorschau/route';
import PreviewPage, { generateMetadata as previewHomeMeta } from '@/app/(gallery)/gallery/vorschau/page';
import PreviewWorkPage, { generateMetadata as previewWorkMeta } from '@/app/(gallery)/gallery/vorschau/werke/[id]/page';

const env = { ...process.env };
beforeEach(() => {
  process.env.APP_ENV = 'staging';
  process.env.ADMIN_SESSION_SECRET = SECRET;
  for (const k of Object.keys(jar)) delete jar[k];
  operator.current = null;
});
afterEach(() => {
  process.env = { ...env };
  vi.useRealTimers();
});

const notFound = async (fn: () => Promise<unknown>) => {
  await expect(fn()).rejects.toThrow(/NEXT_NOT_FOUND|NEXT_HTTP_ERROR_FALLBACK;404/);
};

describe('preview access', () => {
  it('accepts its own token and nothing else', async () => {
    const token = await mintPreviewToken({ id: 'u1', email: 'ops@example.com' });
    expect(await hasPreviewAccess(token)).toBe(true);
    expect(await hasPreviewAccess(undefined)).toBe(false);
    expect(await hasPreviewAccess(`${token}x`)).toBe(false);
    const adminToken = await signSession({ sub: 'u1', email: 'ops@example.com' }, SECRET);
    expect(await hasPreviewAccess(adminToken)).toBe(false);
    const otherSecret = await signSession({ sub: 'u1', email: 'ops@example.com', audience: 'gallery-preview' }, `${SECRET}-other`);
    expect(await hasPreviewAccess(otherSecret)).toBe(false);
  });

  it('expires after eight hours, before the signed token would', async () => {
    const issued = new Date('2026-12-10T08:00:00Z');
    const token = await signSession({ sub: 'u1', email: 'ops@example.com', audience: 'gallery-preview' }, SECRET, issued);
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T15:59:00Z'));
    expect(await hasPreviewAccess(token)).toBe(true);
    vi.setSystemTime(new Date('2026-12-10T16:01:00Z'));
    expect(await hasPreviewAccess(token)).toBe(false);
  });

  it('does not exist on production, cookie or not', async () => {
    const token = await mintPreviewToken({ id: 'u1', email: 'ops@example.com' });
    for (const value of ['production', undefined, 'prod']) {
      if (value) process.env.APP_ENV = value;
      else delete process.env.APP_ENV;
      expect(previewAvailable()).toBe(false);
      expect(await hasPreviewAccess(token)).toBe(false);
    }
  });
});

describe('preview routes', () => {
  it('answer 404 without the cookie, and serve with it', async () => {
    await notFound(() => PreviewPage());
    await notFound(() => PreviewWorkPage({ params: { id: 'demo-01' } }));
    expect((await demoImage(new Request('http://x'), { params: { file: 'demo-01-640.svg' } })).status).toBe(404);

    jar[PREVIEW_COOKIE] = await mintPreviewToken({ id: 'u1', email: 'ops@example.com' });
    expect(await PreviewPage()).toBeTruthy();
    expect(await PreviewWorkPage({ params: { id: 'demo-01' } })).toBeTruthy();
    const img = await demoImage(new Request('http://x'), { params: { file: 'demo-01-640.svg' } });
    expect(img.status).toBe(200);
    expect(img.headers.get('x-robots-tag')).toMatch(/noindex/);
    expect(img.headers.get('cache-control')).toMatch(/private/);
  });

  it('never serve a real id or an unknown file in the preview', async () => {
    jar[PREVIEW_COOKIE] = await mintPreviewToken({ id: 'u1', email: 'ops@example.com' });
    await notFound(() => PreviewWorkPage({ params: { id: 'g26-001' } }));
    await notFound(() => PreviewWorkPage({ params: { id: 'demo-99' } }));
    expect((await demoImage(new Request('http://x'), { params: { file: '../etc/passwd' } })).status).toBe(404);
    expect((await demoImage(new Request('http://x'), { params: { file: 'demo-01-640.png' } })).status).toBe(404);
  });

  it('reveal nothing in their head without access, and are noindex with it', async () => {
    expect(await previewHomeMeta()).toEqual({});
    expect(await previewWorkMeta({ params: { id: 'demo-01' } })).toEqual({});
    jar[PREVIEW_COOKIE] = await mintPreviewToken({ id: 'u1', email: 'ops@example.com' });
    for (const m of [await previewHomeMeta(), await previewWorkMeta({ params: { id: 'demo-01' } })]) {
      expect(m.robots).toMatchObject({ index: false, follow: false });
      expect(JSON.stringify(m)).toMatch(/Private Vorschau/);
      expect(String(m.description)).not.toMatch(/Marin/);
    }
  });
});

describe('preview cookie issuance', () => {
  it('is 404 on production', async () => {
    process.env.APP_ENV = 'production';
    operator.current = { authUserId: 'u1', email: 'ops@example.com' };
    expect((await issue(new Request('https://x/admin/galerie-vorschau'))).status).toBe(404);
  });

  it('sends anyone not signed in to the sign-in page, with no cookie', async () => {
    const res = await issue(new Request('https://x/admin/galerie-vorschau'));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('https://x/admin/login?next=%2Fadmin%2Fgalerie-vorschau');
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('gives a signed-in operator a cookie scoped to the preview path only', async () => {
    operator.current = { authUserId: 'u1', email: 'ops@example.com' };
    const res = await issue(new Request('https://x/admin/galerie-vorschau'));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('https://x/gallery/vorschau');
    const cookie = res.headers.get('set-cookie')!;
    expect(cookie).toMatch(/^g26_preview=/);
    expect(cookie).toMatch(/Path=\/gallery\/vorschau/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).toMatch(/Max-Age=28800/);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const token = decodeURIComponent(cookie.split(';')[0].split('=').slice(1).join('='));
    expect(await hasPreviewAccess(token)).toBe(true);
  });
});
