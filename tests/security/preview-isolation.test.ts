/**
 * The preview Worker (APP_ENV=preview) cannot send anything anywhere.
 *
 *   1. The network guard (lib/platform/preview-sandbox.ts): armed for preview it refuses every
 *      outbound fetch except the Worker itself / a local wrangler dev, BEFORE any I/O; armed for
 *      any other environment it passes everything through untouched.
 *   2. The enquiry routes on preview validate, then answer `preview` (Galerie: `test`) without
 *      calling n8n or the ledger — even with every delivery secret present.
 *   3. worker-entry.ts imports the guard first and arms it per request.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { armPreviewSandbox, installPreviewSandbox, PREVIEW_OUTBOUND_BLOCKED, previewMayFetch, previewSandboxStatus } from '@/lib/platform/preview-sandbox';

const STATE = Symbol.for('bolagio.previewSandbox');
const ROOT = join(__dirname, '..', '..');

describe('preview network guard', () => {
  let original: typeof fetch;
  let inner: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    original = globalThis.fetch;
    inner = vi.fn(async () => new Response('ok'));
    globalThis.fetch = inner as unknown as typeof fetch;
    delete (globalThis as unknown as Record<symbol, unknown>)[STATE];
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    globalThis.fetch = original;
    delete (globalThis as unknown as Record<symbol, unknown>)[STATE];
    vi.restoreAllMocks();
  });

  it('allows only the preview Worker itself and local hosts', () => {
    expect(previewMayFetch('https://bolagio-preview.popovic-lazar0603.workers.dev/api/x')).toBe(true);
    expect(previewMayFetch('http://127.0.0.1:8799/')).toBe(true);
    expect(previewMayFetch('http://localhost:3000/')).toBe(true);
    for (const u of [
      'https://n8n-bolagio.cogniiq.co/webhook/bolagio-website-enquiry',
      'https://api.resend.com/emails',
      'https://api.stripe.com/v1/payment_intents',
      'https://api-m.paypal.com/v2/checkout/orders',
      'https://beds24.com/api/v2/bookings',
      'https://lqgtmoulqzmrhglabrms.supabase.co/rest/v1/bolagio_enquiries',
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      'https://bolagio-staging.popovic-lazar0603.workers.dev/',
      'https://bolagio.popovic-lazar0603.workers.dev/',
      'https://bolagio-preview.evil.example/',
      '/relative',
    ]) {
      expect(previewMayFetch(u), u).toBe(false);
    }
  });

  it('armed for preview: refuses an outbound call before any I/O, logs only the host', async () => {
    installPreviewSandbox();
    armPreviewSandbox('preview');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(fetch('https://n8n-bolagio.cogniiq.co/webhook/x?token=secret', { method: 'POST', body: 'guest@example.invalid' })).rejects.toThrow(PREVIEW_OUTBOUND_BLOCKED);
    await expect(fetch(new Request('https://api.stripe.com/v1/refunds', { method: 'POST' }))).rejects.toThrow(PREVIEW_OUTBOUND_BLOCKED);
    await expect(fetch(new URL('https://api.resend.com/emails'))).rejects.toThrow(PREVIEW_OUTBOUND_BLOCKED);
    expect(inner).not.toHaveBeenCalled();
    const logged = warn.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('n8n-bolagio.cogniiq.co');
    expect(logged).not.toContain('token');
    expect(logged).not.toContain('guest@example.invalid');
    expect(previewSandboxStatus()).toMatchObject({ installed: true, mode: 'preview', blocked: 3 });
  });

  it('armed for preview: the Worker may still call itself', async () => {
    installPreviewSandbox();
    armPreviewSandbox('preview');
    await fetch('http://127.0.0.1:8799/api/health/live');
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it('armed for any other environment: every call passes through unchanged', async () => {
    for (const env of ['production', 'staging', 'local', undefined]) {
      delete (globalThis as unknown as Record<symbol, unknown>)[STATE];
      globalThis.fetch = inner as unknown as typeof fetch;
      installPreviewSandbox();
      armPreviewSandbox(env);
      await fetch('https://api.stripe.com/v1/charges');
    }
    expect(inner).toHaveBeenCalledTimes(4);
  });

  it('once armed for preview it never disarms', async () => {
    installPreviewSandbox();
    armPreviewSandbox('preview');
    armPreviewSandbox('production');
    await expect(fetch('https://api.stripe.com/v1/charges')).rejects.toThrow(PREVIEW_OUTBOUND_BLOCKED);
  });

  it('install is idempotent (one wrapper, one state)', () => {
    installPreviewSandbox();
    const first = globalThis.fetch;
    installPreviewSandbox();
    expect(globalThis.fetch).toBe(first);
  });

  it('worker-entry imports the guard before the OpenNext worker and arms it per request', () => {
    const src = readFileSync(join(ROOT, 'worker-entry.ts'), 'utf8');
    const imports = Array.from(src.matchAll(/^import\s+(?:[^;]*?from\s+)?['"]([^'"]+)['"]/gm), (m) => m[1]);
    expect(imports[0]).toBe('./lib/platform/preview-sandbox-install');
    expect(imports.indexOf('./.open-next/worker.js')).toBeGreaterThan(0);
    expect(src).toMatch(/armPreviewSandbox\(\(env[^)]*\)\?\.APP_ENV\)/);
    expect(src).toMatch(/scheduled:\s*createScheduledHandler\(\(request, env, ctx\) => fetchHandler\(/);
  });
});

/* ── The enquiry routes on the preview Worker ───────────────────────────── */

const post = (url: string, body: unknown) =>
  new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', host: 'bolagio-preview.example.workers.dev', 'x-forwarded-for': `198.51.100.${Math.floor(Math.random() * 200)}` },
    body: JSON.stringify(body),
  });
const MESSAGE = { kind: 'message', contact: { name: 'Tom Frage', email: 'tom@example.invalid', message: 'Gibt es Parkplätze in der Nähe?', locale: 'de' } };

describe('enquiry routes on APP_ENV=preview', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.resetModules();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubEnv('APP_ENV', 'preview');
    // Every delivery secret a stale preview Worker might still hold:
    vi.stubEnv('ENQUIRY_WEBHOOK_URL', 'https://hooks.example.test/website');
    vi.stubEnv('ENQUIRY_WEBHOOK_TOKEN', 'tok-web');
    vi.stubEnv('GALLERY_ENQUIRY_WEBHOOK_URL', 'https://hooks.example.test/gallery');
    vi.stubEnv('GALLERY_ENQUIRY_WEBHOOK_TOKEN', 'tok-gallery');
    vi.stubEnv('SUPABASE_URL', 'https://project.supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', ['sb', 'secret', 'preview', 'test'].join('_'));
    fetchMock = vi.fn(async () => Response.json({ accepted: true, id: 'x' }));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('/api/enquiry: a valid enquiry answers `preview` with the demo reference; nothing is called', async () => {
    const { POST } = await import('@/app/api/enquiry/route');
    const res = await POST(post('https://bolagio-preview.example.workers.dev/api/enquiry', MESSAGE));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({ status: 'preview', reference: 'ENQ-VRSC-0000' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('/api/enquiry: validation still runs on preview', async () => {
    const { POST } = await import('@/app/api/enquiry/route');
    const res = await POST(post('https://bolagio-preview.example.workers.dev/api/enquiry', { kind: 'message', contact: { name: '', email: 'nope', message: '', locale: 'de' } }));
    expect(res.status).toBe(422);
    expect((await res.json()).status).toBe('invalid');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('/api/gallery/enquiry: a general enquiry answers `test`; nothing is called', async () => {
    const { POST } = await import('@/app/api/gallery/enquiry/route');
    const res = await POST(post('https://bolagio-preview.example.workers.dev/api/gallery/enquiry', { name: 'Eva Sammlerin', email: 'eva@example.invalid', locale: 'de' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'test' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('the client accepts `preview` and flags the thank-you page; a real delivery clears the flag', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
    });
    const { submitEnquiry, wasPreviewSubmission } = await import('@/lib/enquiry/submit');
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'preview', reference: 'ENQ-VRSC-0000' })));
    await expect(submitEnquiry('message', {})).resolves.toEqual({ status: 'preview', reference: 'ENQ-VRSC-0000' });
    expect(wasPreviewSubmission()).toBe(true);
    expect(wasPreviewSubmission(Date.now() + 31 * 60_000)).toBe(false);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'delivered', reference: 'ENQ-ABCD-EFGH' })));
    await submitEnquiry('message', {});
    expect(wasPreviewSubmission()).toBe(false);
  });
});
