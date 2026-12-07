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
      return true;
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
    expect(sent[0]).toMatchObject({ schema: 'galerie-26.enquiry.v1', type: 'gallery-artwork-enquiry', intent: 'purchase', nonBinding: true, environment: 'staging' });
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

  it('reports failed delivery as failure and lets the visitor retry', async () => {
    let ok = false;
    const { d } = deps({ deliver: async () => ok });
    expect((await handleEnquiry(body(), d)).status).toBe('delivery_failed');
    const thrown = deps({ deliver: async () => { throw new Error('timeout'); } });
    expect((await handleEnquiry(body(), thrown.d)).status).toBe('delivery_failed');
    ok = true;
    expect((await handleEnquiry(body(), d)).status).toBe('delivered');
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
    const r2 = await POST(post(body({ artworkId: 'g26-001' }), '203.0.113.11'));
    expect(r2.status).toBe(404);
  });

  it('delivers a signed payload to the configured HTTPS endpoint', async () => {
    process.env.GALLERY_ENQUIRY_WEBHOOK_URL = 'https://hooks.example.test/gallery';
    process.env.GALLERY_ENQUIRY_WEBHOOK_SECRET = 'sig-secret';
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { POST } = await import('@/app/api/gallery/enquiry/route');
    const res = await POST(post(body({ artworkId: null }), '203.0.113.12'));
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe('delivered');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://hooks.example.test/gallery');
    const headers = init.headers as Record<string, string>;
    expect(headers['x-bolagio-signature']).toMatch(/^v1=[0-9a-f]{64}$/);
    expect(headers['x-bolagio-timestamp']).toMatch(/^\d{10}$/);
    const { sign } = await import('@/lib/n8n/signing');
    expect(headers['x-bolagio-signature']).toBe(`v1=${await sign('sig-secret', headers['x-bolagio-timestamp'], init.body as string)}`);
    expect(JSON.parse(init.body as string)).toMatchObject({ nonBinding: true, type: 'gallery-enquiry' });
  });

  it('reports 502 when the endpoint fails, never success', async () => {
    process.env.GALLERY_ENQUIRY_WEBHOOK_URL = 'https://hooks.example.test/gallery';
    vi.stubGlobal('fetch', vi.fn(async () => new Response('no', { status: 500 })));
    const { POST } = await import('@/app/api/gallery/enquiry/route');
    const res = await POST(post(body({ artworkId: null }), '203.0.113.13'));
    expect(res.status).toBe(502);
    expect((await res.json()).status).toBe('delivery_failed');
  });

  it('rate-limits a client after five enquiries in ten minutes', async () => {
    delete process.env.GALLERY_ENQUIRY_WEBHOOK_URL;
    const { POST } = await import('@/app/api/gallery/enquiry/route');
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await POST(post(body({ artworkId: null }), '203.0.113.99'))).status);
    expect(codes.slice(0, 5).every((c) => c === 503)).toBe(true);
    expect(codes[5]).toBe(429);
  });

  it('refuses a non-HTTPS delivery URL', async () => {
    process.env.GALLERY_ENQUIRY_WEBHOOK_URL = 'http://insecure.example.test/hook';
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { POST } = await import('@/app/api/gallery/enquiry/route');
    expect((await POST(post(body({ artworkId: null }), '203.0.113.14'))).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
