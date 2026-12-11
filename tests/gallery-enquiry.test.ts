import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleEnquiry, parseEnquiry, type EnquiryDeps, type EnquiryPayload, type ResolvedArtwork } from '@/lib/gallery/enquiry';
import { SITE_URL } from '@/lib/content/brand';

const work = (over: Partial<ResolvedArtwork> = {}): ResolvedArtwork => ({
  id: 'g26-003',
  title: 'Server Title',
  artist: 'Milan Marin',
  displayOrder: 3,
  url: `${SITE_URL}/gallery/werke/g26-003`,
  availability: 'available',
  price: { display: 'on_request', cents: null, currency: 'EUR', note: null },
  ...over,
});

function deps(over: Partial<EnquiryDeps> = {}) {
  const sent: EnquiryPayload[] = [];
  let t = Date.parse('2026-12-12T15:00:00Z');
  const d: EnquiryDeps = {
    resolve: (id, preview) => (preview ? (id === 'demo-01' ? work({ id: 'demo-01', title: 'Demo' }) : null) : id === 'g26-003' ? work() : null),
    deliver: async (p) => {
      sent.push(p);
      return { accepted: true };
    },
    environment: 'staging',
    now: () => new Date(t),
    newId: () => `ref-${sent.length + 1}`,
    seen: new Map(),
    ...over,
  };
  return { d, sent, advance: (ms: number) => (t += ms) };
}

const body = (over: Record<string, unknown> = {}) => ({ artworkId: 'g26-003', name: 'Anna Beispiel', email: 'Anna@Example.de', message: 'Gern ansehen.', locale: 'de', website: '', ...over });

describe('validation', () => {
  it('names the wrong fields', () => {
    const r = parseEnquiry({ name: 'A', email: 'nope', phone: 'abc', artworkId: '../x' });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.fields).toEqual(['name', 'email', 'phone', 'artworkId']);
  });

  it('normalises and bounds the input', () => {
    const r = parseEnquiry(body({ name: '  Anna   Beispiel ', message: 'x'.repeat(5000) }));
    expect(r.ok && r.value.name).toBe('Anna Beispiel');
    expect(r.ok && r.value.email).toBe('anna@example.de');
    expect(r.ok && r.value.message?.length).toBe(2000);
  });
});

describe('handleEnquiry', () => {
  it('resolves the work on the server and ignores anything the browser claims about it', async () => {
    const { d, sent } = deps();
    const out = await handleEnquiry(body({ title: 'Fake', price: 1, availability: 'sold', artwork: { title: 'Fake' } }), d);
    expect(out).toEqual({ status: 'delivered', reference: 'ref-1', httpStatus: 200 });
    expect(sent).toHaveLength(1);
    expect(sent[0].artwork).toEqual(work());
    expect(sent[0]).toMatchObject({ schema: 'galerie-26.enquiry.v2', type: 'gallery-artwork-enquiry', intent: 'purchase', nonBinding: true, environment: 'staging', test: true });
    expect(sent[0].dedupeKey).toMatch(/^[0-9a-f]{64}$/);
    expect(sent[0].enquirer.email).toBe('anna@example.de');
    expect(JSON.stringify(sent[0])).not.toMatch(/Fake/);
  });

  it('maps availability to an honest intent', async () => {
    for (const [availability, intent] of [['reserved', 'interest'], ['sold', 'question'], ['not_for_sale', 'question']] as const) {
      const { d, sent } = deps({ resolve: () => work({ availability }) });
      await handleEnquiry(body(), d);
      expect(sent[0].intent).toBe(intent);
    }
    const { d, sent } = deps();
    await handleEnquiry(body({ artworkId: null }), d);
    expect(sent[0]).toMatchObject({ type: 'gallery-enquiry', intent: 'general', artwork: null });
  });

  it('rejects unknown, draft and cross-mode ids', async () => {
    const { d, sent } = deps();
    expect((await handleEnquiry(body({ artworkId: 'g26-004' }), d)).status).toBe('unknown_artwork');
    expect((await handleEnquiry(body({ artworkId: 'demo-01' }), d)).status).toBe('unknown_artwork');
    expect((await handleEnquiry(body({ artworkId: 'g26-003', preview: true }), d)).status).toBe('unknown_artwork');
    expect(sent).toHaveLength(0);
  });

  it('never delivers a preview enquiry', async () => {
    const { d, sent } = deps();
    expect(await handleEnquiry(body({ artworkId: 'demo-01', preview: true }), d)).toEqual({ status: 'test', httpStatus: 200 });
    expect(sent).toHaveLength(0);
  });

  it('silently drops honeypot submissions', async () => {
    const { d, sent } = deps();
    expect((await handleEnquiry(body({ website: 'http://spam' }), d)).status).toBe('ignored');
    expect(sent).toHaveLength(0);
  });

  it('says "not configured" instead of pretending', async () => {
    const { d } = deps({ deliver: null });
    expect(await handleEnquiry(body(), d)).toEqual({ status: 'not_configured', httpStatus: 503 });
  });

  it('reports failed delivery as failure and lets the visitor retry — under the same id', async () => {
    let ok = false;
    const ids: string[] = [];
    let n = 0;
    const { d } = deps({
      deliver: async (p) => {
        ids.push(p.id);
        return ok ? { accepted: true } : { accepted: false, reason: 'timeout' };
      },
      newId: () => `ref-${++n}`,
    });
    expect(await handleEnquiry(body(), d)).toEqual({ status: 'delivery_failed', httpStatus: 502, reason: 'timeout' });
    const thrown = deps({ deliver: async () => { throw new Error('boom'); } });
    expect((await handleEnquiry(body(), thrown.d)).status).toBe('delivery_failed');
    ok = true;
    expect(await handleEnquiry(body(), d)).toEqual({ status: 'delivered', reference: 'ref-1', httpStatus: 200 });
    // The resend carried the first attempt's id, so a receiver that did get the first one can drop it.
    expect(ids).toEqual(['ref-1', 'ref-1']);
    expect(await handleEnquiry(body(), d)).toEqual({ status: 'duplicate', reference: 'ref-1', httpStatus: 200 });
    expect(ids).toHaveLength(2);
  });

  it('marks everything outside production as a test, and production as real', async () => {
    for (const [environment, test] of [['production', false], ['staging', true], ['preview', true], ['local', true]] as const) {
      const { d, sent } = deps({ environment });
      await handleEnquiry(body(), d);
      expect(sent[0].test).toBe(test);
    }
  });

  it('does not send the same enquiry twice within ten minutes', async () => {
    const { d, sent, advance } = deps();
    await handleEnquiry(body(), d);
    expect(await handleEnquiry(body({ email: 'ANNA@example.de' }), d)).toEqual({ status: 'duplicate', reference: 'ref-1', httpStatus: 200 });
    expect(sent).toHaveLength(1);
    expect((await handleEnquiry(body({ message: 'Andere Frage' }), d)).status).toBe('delivered');
    advance(10 * 60_000 + 1);
    expect((await handleEnquiry(body(), d)).status).toBe('delivered');
    expect(sent).toHaveLength(3);
  });
});

describe('POST /api/gallery/enquiry', () => {
  const env = { ...process.env };
  beforeEach(() => {
    vi.resetModules();
    process.env.APP_ENV = 'staging';
  });
  afterEach(() => {
    process.env = { ...env };
    vi.unstubAllGlobals();
    vi.doUnmock('@/lib/gallery/catalogue');
  });

  const post = (b: unknown, ip = '203.0.113.7') =>
    new Request(`${SITE_URL}/api/gallery/enquiry`, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip, 'x-forwarded-for': ip }, body: JSON.stringify(b) });

  it('answers 503 not_configured without a delivery URL, and 404 for a draft', async () => {
    delete process.env.GALLERY_ENQUIRY_WEBHOOK_URL;
    const { POST } = await import('@/app/api/gallery/enquiry/route');
    const r1 = await POST(post(body({ artworkId: null }), '203.0.113.10'));
    expect(r1.status).toBe(503);
    expect(await r1.json()).toEqual({ status: 'not_configured' });
    const r2 = await POST(post(body({ artworkId: 'g26-016' }), '203.0.113.11'));
    expect(r2.status).toBe(404);
    const r3 = await POST(post(body({ artworkId: 'g26-001' }), '203.0.113.12'));
    expect(r3.status).toBe(503);
  });

  /** An n8n-style receiver: acknowledges by echoing the enquiry id, unless told otherwise. */
  const receiver = (answer: (payload: { id: string }) => Response = (p) => Response.json({ accepted: true, id: p.id })) =>
    vi.fn(async (_url: string, init: RequestInit) => answer(JSON.parse(init.body as string)));

  it('never follows a redirect: a 3xx from the receiver is a failure, and nothing is sent onwards', async () => {
    process.env.GALLERY_ENQUIRY_WEBHOOK_URL = 'https://hooks.example.test/gallery';
    process.env.GALLERY_ENQUIRY_WEBHOOK_TOKEN = 'tok-123';
    delete process.env.GALLERY_ENQUIRY_WEBHOOK_SECRET;
    const fetchMock = receiver(() => new Response(null, { status: 307, headers: { location: 'https://elsewhere.example.test/' } }));
    vi.stubGlobal('fetch', fetchMock);
    const { POST } = await import('@/app/api/gallery/enquiry/route');
    const res = await POST(post(body({ artworkId: null }), '203.0.113.30'));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ status: 'delivery_failed' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports a runtime exception as delivery_failed with a sanitized category — never as success', async () => {
    process.env.GALLERY_ENQUIRY_WEBHOOK_URL = 'https://hooks.example.test/gallery';
    process.env.GALLERY_ENQUIRY_WEBHOOK_TOKEN = 'tok-123';
    const workerd = new TypeError('Invalid redirect value, must be one of "follow" or "manual" ("error" won\'t be implemented since it does not make sense at the edge; use "manual" and check the response status code).');
    vi.stubGlobal('fetch', vi.fn(async () => { throw workerd; }));
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    const { POST } = await import('@/app/api/gallery/enquiry/route');
    const res = await POST(post(body({ artworkId: null }), '203.0.113.31'));
    expect(res.status).toBe(502);
    const line = JSON.parse(log.mock.calls.at(-1)![0] as string);
    expect(line).toMatchObject({ outcome: 'delivery_failed', reason: 'network', cause: 'unsupported_fetch_option' });
    expect(JSON.stringify(line)).not.toMatch(/tok-123|hooks\.example|@/);
    log.mockRestore();
  });

  it('needs a credential: a URL alone is "not configured", and nothing is sent', async () => {
    process.env.GALLERY_ENQUIRY_WEBHOOK_URL = 'https://hooks.example.test/gallery';
    delete process.env.GALLERY_ENQUIRY_WEBHOOK_TOKEN;
    delete process.env.GALLERY_ENQUIRY_WEBHOOK_SECRET;
    const fetchMock = receiver();
    vi.stubGlobal('fetch', fetchMock);
    const { POST } = await import('@/app/api/gallery/enquiry/route');
    const res = await POST(post(body({ artworkId: null }), '203.0.113.20'));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'not_configured' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('delivers a signed, token-authenticated payload and reports success only on an explicit acknowledgement', async () => {
    process.env.GALLERY_ENQUIRY_WEBHOOK_URL = 'https://hooks.example.test/gallery';
    process.env.GALLERY_ENQUIRY_WEBHOOK_TOKEN = 'tok-123';
    process.env.GALLERY_ENQUIRY_WEBHOOK_SECRET = 'sig-secret';
    const fetchMock = receiver();
    vi.stubGlobal('fetch', fetchMock);
    const { POST } = await import('@/app/api/gallery/enquiry/route');
    const res = await POST(post(body({ artworkId: null }), '203.0.113.12'));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.status).toBe('delivered');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://hooks.example.test/gallery');
    expect(init.method).toBe('POST');
    // Only RequestInit fields the Cloudflare Workers runtime implements (workerd throws on
    // redirect 'error' and on cache) — the cause of the 11 Dec 2026 staging delivery failure.
    expect(init.redirect).toBe('manual');
    expect('cache' in init).toBe(false);
    const headers = init.headers as Record<string, string>;
    expect(headers['content-type']).toBe('application/json');
    expect(headers.authorization).toBe('Bearer tok-123');
    expect(headers['x-bolagio-signature']).toMatch(/^v1=[0-9a-f]{64}$/);
    expect(headers['x-bolagio-timestamp']).toMatch(/^\d{10}$/);
    const { sign } = await import('@/lib/n8n/signing');
    expect(headers['x-bolagio-signature']).toBe(`v1=${await sign('sig-secret', headers['x-bolagio-timestamp'], init.body as string)}`);
    const payload = JSON.parse(init.body as string);
    expect(headers['x-galerie-26-enquiry-id']).toBe(payload.id);
    expect(json.reference).toBe(payload.id);
    expect(payload).toMatchObject({ schema: 'galerie-26.enquiry.v2', nonBinding: true, type: 'gallery-enquiry', artwork: null, test: true, environment: 'staging' });
    // Nothing about the delivery reaches the browser.
    expect(JSON.stringify(json)).not.toMatch(/hooks\.example|tok-123|sig-secret/);
  });

  it.each([
    ['a bare 200 without acknowledgement ("respond immediately")', () => new Response('Workflow was started', { status: 200 })],
    ['an empty JSON 200', () => Response.json({})],
    ['an acknowledgement of another enquiry', () => Response.json({ accepted: true, id: 'someone-else' })],
    ['accepted: false', (p: { id: string }) => Response.json({ accepted: false, id: p.id })],
    ['HTTP 401 (wrong credential)', () => new Response('unauthorized', { status: 401 })],
    ['HTTP 500', () => new Response('no', { status: 500 })],
  ])('never reports success for %s', async (_label, answer) => {
    process.env.GALLERY_ENQUIRY_WEBHOOK_URL = 'https://hooks.example.test/gallery';
    process.env.GALLERY_ENQUIRY_WEBHOOK_TOKEN = 'tok-123';
    vi.stubGlobal('fetch', receiver(answer as (p: { id: string }) => Response));
    const { POST } = await import('@/app/api/gallery/enquiry/route');
    const res = await POST(post(body({ artworkId: null }), `203.0.113.${30 + Math.floor(Math.random() * 60)}`));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ status: 'delivery_failed' });
  });

  it('treats a timeout as a failure, and logs why without personal data', async () => {
    process.env.GALLERY_ENQUIRY_WEBHOOK_URL = 'https://hooks.example.test/gallery';
    process.env.GALLERY_ENQUIRY_WEBHOOK_TOKEN = 'tok-123';
    vi.stubGlobal('fetch', vi.fn(async () => { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }));
    const logs: string[] = [];
    const spy = vi.spyOn(console, 'info').mockImplementation((line: string) => void logs.push(line));
    const { POST } = await import('@/app/api/gallery/enquiry/route');
    const res = await POST(post(body({ artworkId: null }), '203.0.113.95'));
    spy.mockRestore();
    expect(res.status).toBe(502);
    const line = JSON.parse(logs.find((l) => l.includes('"enquiry"'))!);
    expect(line).toMatchObject({ scope: 'gallery', outcome: 'delivery_failed', reason: 'timeout' });
    expect(logs.join(' ')).not.toMatch(/anna|Beispiel|Gern ansehen|tok-123|hooks\.example/i);
  });

  it('rate-limits a client after five enquiries in ten minutes', async () => {
    delete process.env.GALLERY_ENQUIRY_WEBHOOK_URL;
    const { POST } = await import('@/app/api/gallery/enquiry/route');
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await POST(post(body({ artworkId: null }), '203.0.113.99'))).status);
    expect(codes.slice(0, 5).every((c) => c === 503)).toBe(true);
    expect(codes[5]).toBe(429);
  });

  it('accepts plain HTTP only for a receiver on this machine during local development', async () => {
    process.env.GALLERY_ENQUIRY_WEBHOOK_URL = 'http://127.0.0.1:8787/hook';
    process.env.GALLERY_ENQUIRY_WEBHOOK_TOKEN = 'tok-123';
    vi.stubGlobal('fetch', receiver());
    let { POST } = await import('@/app/api/gallery/enquiry/route');
    expect((await POST(post(body({ artworkId: null }), '203.0.113.21'))).status).toBe(503); // staging
    vi.resetModules();
    process.env.APP_ENV = 'local';
    ({ POST } = await import('@/app/api/gallery/enquiry/route'));
    expect((await POST(post(body({ artworkId: null }), '203.0.113.22'))).status).toBe(200);
  });

  it('refuses a non-HTTPS delivery URL', async () => {
    process.env.GALLERY_ENQUIRY_WEBHOOK_URL = 'http://insecure.example.test/hook';
    process.env.GALLERY_ENQUIRY_WEBHOOK_TOKEN = 'tok-123';
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { POST } = await import('@/app/api/gallery/enquiry/route');
    expect((await POST(post(body({ artworkId: null }), '203.0.113.14'))).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('errorCategory — what a failed delivery threw, without its message', () => {
  it('classifies the Cloudflare Workers runtime errors and common network failures', async () => {
    const { errorCategory } = await import('@/lib/gallery/enquiry');
    expect(errorCategory(new TypeError('Invalid redirect value, must be one of "follow" or "manual"'))).toBe('unsupported_fetch_option');
    expect(errorCategory(new Error("The 'cache' field on 'RequestInitializerDict' is not implemented."))).toBe('unsupported_fetch_option');
    expect(errorCategory(Object.assign(new Error('aborted'), { name: 'AbortError' }))).toBe('abort');
    expect(errorCategory(new Error('getaddrinfo ENOTFOUND n8n.example'))).toBe('dns');
    expect(errorCategory(new Error('unable to verify the first certificate'))).toBe('tls');
    expect(errorCategory(new TypeError('fetch failed'))).toBe('connection');
    expect(errorCategory(new TypeError('something else'))).toBe('type_error');
    expect(errorCategory('x')).toBe('other');
  });
});
