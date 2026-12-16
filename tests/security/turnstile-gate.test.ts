/**
 * Turnstile on the public enquiry and waitlist forms (WP-D):
 *   no TURNSTILE_SECRET_KEY → not checked, behaviour exactly as before
 *   secret set              → verified, fail closed, before anything is recorded or sent
 *   no NEXT_PUBLIC_TURNSTILE_SITE_KEY → no widget, no Cloudflare script
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestHostnames, SITEVERIFY_URL, TURNSTILE_ACTIONS, turnstileGate } from '@/lib/security/turnstile';

// Cloudflare's documented test secret (public by design) and a real-looking one.
const TEST_PASS = ['1x', '0'.repeat(31), 'AA'].join('');
const REAL = ['0x4AAAAAAA', 'gateexamplevalue'].join('');

function siteverify(body: unknown, status = 200) {
  return vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
}
const req = (host = 'www.bolagio.example') => new Request(`https://${host}/api/enquiry`, { method: 'POST', headers: { host } });

describe('turnstileGate()', () => {
  it('no secret: not checked, nothing is asked', async () => {
    const fetchImpl = siteverify({ success: true });
    expect(await turnstileGate(undefined, { action: TURNSTILE_ACTIONS.enquiry, env: {}, fetchImpl })).toEqual({ ok: true, checked: false });
    expect(await turnstileGate('tok', { action: TURNSTILE_ACTIONS.enquiry, env: { TURNSTILE_SECRET_KEY: '  ' }, fetchImpl })).toEqual({ ok: true, checked: false });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('a test secret in production is refused — fail closed, not skipped', async () => {
    const fetchImpl = siteverify({ success: true });
    const r = await turnstileGate('tok', { action: TURNSTILE_ACTIONS.enquiry, env: { TURNSTILE_SECRET_KEY: TEST_PASS, APP_ENV: 'production' }, fetchImpl });
    expect(r).toEqual({ ok: false, reason: 'not_configured' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('secret set: a missing or rejected token fails', async () => {
    const env = { TURNSTILE_SECRET_KEY: REAL, APP_ENV: 'production' };
    expect(await turnstileGate(undefined, { action: TURNSTILE_ACTIONS.enquiry, env, fetchImpl: siteverify({ success: true }) })).toEqual({ ok: false, reason: 'missing_token' });
    expect(await turnstileGate(42, { action: TURNSTILE_ACTIONS.enquiry, env, fetchImpl: siteverify({ success: true }) })).toEqual({ ok: false, reason: 'missing_token' });
    expect(await turnstileGate('tok', { action: TURNSTILE_ACTIONS.enquiry, env, fetchImpl: siteverify({ success: false, 'error-codes': ['invalid-input-response'] }) })).toEqual({ ok: false, reason: 'rejected' });
    expect(await turnstileGate('tok', { action: TURNSTILE_ACTIONS.enquiry, env, fetchImpl: siteverify({}, 500) })).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('secret set: the action and the page host must match; the IP is never sent', async () => {
    const env = { TURNSTILE_SECRET_KEY: REAL, APP_ENV: 'production' };
    const ok = siteverify({ success: true, hostname: 'www.bolagio.example', action: 'enquiry' });
    expect(await turnstileGate('tok', { action: TURNSTILE_ACTIONS.enquiry, request: req(), env, fetchImpl: ok })).toEqual({ ok: true, checked: true });
    const [url, init] = ok.mock.calls[0];
    expect(url).toBe(SITEVERIFY_URL);
    expect(String(init?.body)).not.toContain('remoteip');

    const wrongAction = siteverify({ success: true, hostname: 'www.bolagio.example', action: 'gallery-enquiry' });
    expect(await turnstileGate('tok', { action: TURNSTILE_ACTIONS.enquiry, request: req(), env, fetchImpl: wrongAction })).toEqual({ ok: false, reason: 'mismatch' });
    const wrongHost = siteverify({ success: true, hostname: 'elsewhere.example', action: 'enquiry' });
    expect(await turnstileGate('tok', { action: TURNSTILE_ACTIONS.enquiry, request: req(), env, fetchImpl: wrongHost })).toEqual({ ok: false, reason: 'mismatch' });
  });

  it('requestHostnames: lower-cased, without port, de-duplicated', () => {
    const r = new Request('https://Internal.worker:8443/api', { headers: { host: 'WWW.Bolagio.example:443', 'x-forwarded-host': 'www.bolagio.example' } });
    expect(requestHostnames(r)).toEqual(['www.bolagio.example', 'internal.worker']);
  });

  it('the actions are valid Turnstile actions (≤ 32 chars, [a-z0-9_-])', () => {
    for (const a of Object.values(TURNSTILE_ACTIONS)) expect(a).toMatch(/^[a-z0-9_-]{1,32}$/);
  });
});

/* ── The routes ─────────────────────────────────────────────────────────── */

const post = (url: string, body: unknown) =>
  new Request(url, { method: 'POST', headers: { 'content-type': 'application/json', host: 'www.bolagio.example', 'x-forwarded-for': `198.51.100.${Math.floor(Math.random() * 200)}` }, body: JSON.stringify(body) });

const MESSAGE = { kind: 'message', contact: { name: 'Tom Frage', email: 'tom@example.invalid', message: 'Gibt es Parkplätze in der Nähe?', locale: 'de' } };

describe('/api/enquiry and /api/gallery/enquiry', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('secret set, no token: 403 challenge_failed, n8n never called', async () => {
    vi.stubEnv('TURNSTILE_SECRET_KEY', REAL);
    vi.stubEnv('ENQUIRY_WEBHOOK_URL', 'https://hooks.example.test/website');
    vi.stubEnv('ENQUIRY_WEBHOOK_TOKEN', 'tok-web');
    const fetchMock = vi.fn(async () => Response.json({ accepted: true }));
    vi.stubGlobal('fetch', fetchMock);
    const { POST } = await import('@/app/api/enquiry/route');
    const res = await POST(post('https://www.bolagio.example/api/enquiry', MESSAGE));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ status: 'challenge_failed' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('secret set, valid token: verified, then delivered as before', async () => {
    vi.stubEnv('TURNSTILE_SECRET_KEY', REAL);
    vi.stubEnv('ENQUIRY_WEBHOOK_URL', 'https://hooks.example.test/website');
    vi.stubEnv('ENQUIRY_WEBHOOK_TOKEN', 'tok-web');
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === SITEVERIFY_URL) return Response.json({ success: true, hostname: 'www.bolagio.example', action: 'enquiry' });
      const payload = JSON.parse(String(init?.body));
      expect(payload).not.toHaveProperty('turnstile');
      return Response.json({ accepted: true, id: payload.id });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { POST } = await import('@/app/api/enquiry/route');
    const res = await POST(post('https://www.bolagio.example/api/enquiry', { ...MESSAGE, turnstile: 'XXXX.DUMMY.TOKEN.XXXX' }));
    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([SITEVERIFY_URL, 'https://hooks.example.test/website']);
  });

  it('no secret: the token is ignored and the route behaves as before (here: 503 without n8n)', async () => {
    vi.stubEnv('TURNSTILE_SECRET_KEY', '');
    vi.stubEnv('ENQUIRY_WEBHOOK_URL', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { POST } = await import('@/app/api/enquiry/route');
    const res = await POST(post('https://www.bolagio.example/api/enquiry', MESSAGE));
    expect(res.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Galerie: secret set, no token → 403 before anything else', async () => {
    vi.stubEnv('TURNSTILE_SECRET_KEY', REAL);
    vi.stubEnv('GALLERY_ENQUIRY_WEBHOOK_URL', 'https://hooks.example.test/gallery');
    vi.stubEnv('GALLERY_ENQUIRY_WEBHOOK_TOKEN', 'tok-gal');
    const fetchMock = vi.fn(async () => Response.json({ accepted: true }));
    vi.stubGlobal('fetch', fetchMock);
    const { POST } = await import('@/app/api/gallery/enquiry/route');
    const res = await POST(post('https://www.bolagio.example/api/gallery/enquiry', { name: 'Eva Sammlerin', email: 'eva@example.invalid', locale: 'de' }));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ status: 'challenge_failed' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Atelier waitlist and private enquiry', () => {
  const joinMock = vi.fn(async () => ({ created: true, id: '7d1f0a3e-2b4c-4d5e-8f60-718293a4b5c6' }));
  const record = vi.fn(async () => ({}));
  beforeEach(() => {
    vi.resetModules();
    joinMock.mockClear();
    record.mockClear();
    vi.doMock('@/lib/atelier/db', () => ({ isAtelierDbConfigured: () => true, atelierDb: () => ({}) }));
    vi.doMock('@/lib/atelier/repository', () => ({ joinWaitlist: joinMock, recordPrivateEnquiry: record, enqueueEmail: vi.fn(async () => undefined), getPublicEdition: vi.fn(async () => null) }));
    vi.doMock('@/lib/atelier/email/outbox', () => ({ deliverPendingEmails: vi.fn(async () => ({ sent: 0, deferred: 0, failed: 0 })) }));
  });
  afterEach(() => {
    vi.doUnmock('@/lib/atelier/db');
    vi.doUnmock('@/lib/atelier/repository');
    vi.doUnmock('@/lib/atelier/email/outbox');
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const WAIT = { name: 'Ada', email: 'ada@example.invalid', quantity: 1, locale: 'de', consent: true };
  const ENQ = { kind: 'private_atelier', groupSize: 8, name: 'Ada', email: 'ada@example.invalid', locale: 'de', consent: true };

  it('secret set, no token: 403 challenge_failed, nothing stored', async () => {
    vi.stubEnv('TURNSTILE_SECRET_KEY', REAL);
    vi.stubGlobal('fetch', vi.fn());
    const w = await (await import('@/app/api/atelier/waitlist/route')).POST(post('https://www.bolagio.example/api/atelier/waitlist', WAIT));
    expect(w.status).toBe(403);
    expect(await w.json()).toEqual({ error: 'challenge_failed' });
    const q = await (await import('@/app/api/atelier/enquiry/route')).POST(post('https://www.bolagio.example/api/atelier/enquiry', ENQ));
    expect(q.status).toBe(403);
    expect(joinMock).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it('no secret: accepted as before, and the strict schema allows the token field', async () => {
    vi.stubEnv('TURNSTILE_SECRET_KEY', '');
    const w = await (await import('@/app/api/atelier/waitlist/route')).POST(post('https://www.bolagio.example/api/atelier/waitlist', { ...WAIT, turnstile: 'XXXX.DUMMY.TOKEN.XXXX' }));
    expect(w.status).toBe(200);
    const q = await (await import('@/app/api/atelier/enquiry/route')).POST(post('https://www.bolagio.example/api/atelier/enquiry', ENQ));
    expect(q.status).toBe(200);
    expect(joinMock).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('secret set, valid token: stored', async () => {
    vi.stubEnv('TURNSTILE_SECRET_KEY', REAL);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, hostname: 'www.bolagio.example', action: 'atelier-waitlist' })));
    const w = await (await import('@/app/api/atelier/waitlist/route')).POST(post('https://www.bolagio.example/api/atelier/waitlist', { ...WAIT, turnstile: 'tok' }));
    expect(w.status).toBe(200);
    expect(joinMock).toHaveBeenCalledTimes(1);
  });
});

/* ── The client ─────────────────────────────────────────────────────────── */

describe('the widget', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function renderHook(siteKey: string) {
    vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', siteKey);
    vi.resetModules();
    const { useTurnstile } = await import('@/components/shared/turnstile');
    let handle: ReturnType<typeof useTurnstile> | null = null;
    const Probe = () => {
      handle = useTurnstile('enquiry', 'de');
      return createElement('form', null, handle.widget);
    };
    const html = renderToStaticMarkup(createElement(Probe));
    return { html, handle: handle! as ReturnType<typeof useTurnstile> };
  }

  it('without a site key: nothing renders, the form may submit', async () => {
    const { html, handle } = await renderHook('');
    expect(html).toBe('<form></form>');
    expect(handle).toMatchObject({ enabled: false, ready: true, token: null });
  });

  it('with a site key: a placeholder, no script tag; not ready until a token arrives', async () => {
    const { html, handle } = await renderHook('1x00000000000000000000AA');
    expect(html).not.toContain('<script');
    expect(html).toContain('min-h-px');
    expect(handle).toMatchObject({ enabled: true, ready: false });
  });

  it('Cloudflare’s script is loaded only by the lazy loader, never by a page or layout', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) {
          if (name !== 'node_modules' && name !== '_archive') walk(p);
        } else if (/\.(tsx?|jsx?)$/.test(name) && readFileSync(p, 'utf8').includes('challenges.cloudflare.com/turnstile/v0/api.js')) {
          offenders.push(p);
        }
      }
    };
    walk('app');
    walk('components');
    expect(offenders).toEqual([join('components', 'shared', 'turnstile.tsx')]);
  });
});
