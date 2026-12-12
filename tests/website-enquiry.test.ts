import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ENQUIRY_KINDS, handleWebsiteEnquiry, normalise, WEBSITE_ENQUIRY_SCHEMA, type WebsiteEnquiryDeps, type WebsiteEnquiryPayload } from '@/lib/enquiry/website';
import { EnquiryNotSent, submitEnquiry } from '@/lib/enquiry/submit';
import { SITE_URL } from '@/lib/content/brand';
import { getRentalUnit } from '@/lib/content/apartments';

/* The bodies exactly as the five forms build them (components/…), plus the `kind` the helper adds. */
const FIXTURES: Record<(typeof ENQUIRY_KINDS)[number], Record<string, unknown>> = {
  'booking-request': {
    type: 'booking-request',
    apartment: { slug: 'schulstrasse-i', name: 'Client Name' },
    stay: { arrival: '2027-03-12', departure: '2027-03-15', nights: 3, guests: 2, bedroomPackage: 'two_bedroom' },
    payment: { preferredMethod: 'card', captured: false },
    guest: { name: 'Ada Lovelace', email: 'ada@example.com', phone: '+49 921 1234567', locale: 'en' },
    meta: { source: 'website-booking', brand: 'BoLaGio' },
  },
  waitlist: {
    type: 'booking-request',
    apartment: { slug: 'opernstrasse-i', name: 'Opernstraße I' },
    stay: { arrival: null, departure: null, nights: null, guests: 2, bedroomPackage: null },
    payment: { preferredMethod: 'transfer', captured: false },
    guest: { name: 'Anna Beispiel', email: 'anna@example.de', phone: '0921 12345', locale: 'de' },
    meta: { source: 'website-booking', brand: 'BoLaGio' },
  },
  'stay-enquiry': {
    type: 'availability-enquiry',
    apartment: { slug: 'schulstrasse-ii', name: 'Schulstraße II' },
    stay: { arrival: '2027-01-08', departure: '2027-01-10', guests: 3 },
    guest: { name: 'Max Muster', email: 'max@example.de', phone: null, message: 'Mit Kinderbett?', locale: 'de' },
    meta: { source: 'website-enquiry', brand: 'BoLaGio' },
  },
  'rental-enquiry': {
    type: 'long-term-rental-enquiry',
    unit: { slug: 'schulstrasse-i', name: 'x', kind: 'apartment' },
    tenancy: { interest: 'long-term-residential', partyType: 'private', company: null, desiredStart: '2027-04-01', expectedDuration: '1-2-years', request: 'viewing' },
    contact: { name: 'Eva Mieterin', email: 'eva@example.de', phone: null, message: null, locale: 'de' },
    meta: { source: 'website-rental-enquiry', brand: 'BoLaGio' },
  },
  'business-enquiry': {
    type: 'long-term-rental-enquiry',
    unit: { slug: 'schulstrasse-gewerbeflaeche', name: 'x', kind: 'commercial' },
    tenancy: { interest: 'long-term-commercial', partyType: 'company', company: 'Muster GmbH', desiredStart: null, expectedDuration: 'over-2-years', request: 'consultation' },
    contact: { name: 'Jan Firma', email: 'jan@muster.de', phone: '+49 921 7654321', message: 'Büro für 6 Personen.', locale: 'de' },
    meta: { source: 'website-rental-enquiry', brand: 'BoLaGio' },
  },
  'appointment-request': {
    type: 'long-term-rental-enquiry',
    unit: null,
    tenancy: { interest: 'long-term-residential', partyType: 'private', desiredStart: null, timing: '3-months', expectedDuration: 'undecided', request: 'appointment' },
    contact: { firstName: 'Lena', lastName: 'Termin', name: 'Lena Termin', email: 'lena@example.de', phone: '0170 1234567', locale: 'de' },
    meta: { source: 'website-rental-appointment', brand: 'BoLaGio' },
  },
  message: {
    type: 'general-question',
    contact: { name: 'Tom Frage', email: 'tom@example.com', phone: null, message: 'Do you have parking nearby?', locale: 'en' },
    meta: { source: 'website-contact', brand: 'BoLaGio' },
  },
};

const residence = (slug: string) => {
  const u = getRentalUnit(slug);
  return u ? { slug: u.slug, name: u.name.de, nameEn: u.name.en, kind: (u.kind === 'commercial' ? 'commercial' : 'apartment') as 'apartment' | 'commercial', status: u.status } : null;
};

function deps(over: Partial<WebsiteEnquiryDeps> = {}) {
  const sent: WebsiteEnquiryPayload[] = [];
  let t = Date.parse('2026-12-12T09:00:00Z');
  let n = 0;
  const d: WebsiteEnquiryDeps = {
    resolveResidence: residence,
    deliver: async (p) => {
      sent.push(p);
      return { accepted: true };
    },
    environment: 'staging',
    now: () => new Date(t),
    newId: () => `00000000-0000-4000-8000-00000000000${++n}`,
    seen: new Map(),
    ...over,
  };
  return { d, sent, advance: (ms: number) => (t += ms) };
}

describe('normalise — every form body is accepted as the form built it', () => {
  for (const kind of ENQUIRY_KINDS) {
    it(kind, () => {
      const r = normalise({ ...FIXTURES[kind], kind }, residence);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.kind).toBe(kind);
      expect(r.value.contact.email).toMatch(/@/);
    });
  }

  it('takes the residence name from the site data, never from the browser', () => {
    const r = normalise({ ...FIXTURES['booking-request'], kind: 'booking-request' }, residence);
    expect(r.ok && r.value.residence?.name).toBe(getRentalUnit('schulstrasse-i')!.name.de);
  });

  it('joins first and last name for the appointment dialog', () => {
    const r = normalise({ kind: 'appointment-request', contact: { firstName: 'Lena', lastName: 'Termin', email: 'l@example.de' } }, residence);
    expect(r.ok && r.value.contact.name).toBe('Lena Termin');
  });

  it('names the wrong fields, and is no stricter than the forms', () => {
    expect(normalise({ kind: 'nope', contact: { name: 'A', email: 'x' } }, residence)).toEqual({ ok: false, fields: ['kind', 'name', 'email'] });
    expect(normalise({ kind: 'message', contact: { name: 'Tom', email: 't@example.com', message: 'short' } }, residence)).toEqual({ ok: false, fields: ['message'] });
    // A rental enquiry without message or phone is fine — the form allows it.
    expect(normalise({ kind: 'rental-enquiry', contact: { name: 'Eva', email: 'e@example.de' } }, residence).ok).toBe(true);
  });

  it('drops malformed optional values instead of refusing the enquiry', () => {
    const r = normalise(
      {
        kind: 'booking-request',
        apartment: { slug: '../../etc' },
        stay: { arrival: '2027-02-30', departure: 'tomorrow', guests: 99, bedroomPackage: '<b>' },
        payment: { preferredMethod: 'bitcoin!!' },
        guest: { name: 'Ada', email: 'ada@example.com', phone: 'call me maybe' },
      },
      residence
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.residence).toBeNull();
    expect(r.value.stay).toEqual({ arrival: null, departure: null, nights: null, guests: null, bedroomPackage: null });
    expect(r.value.payment).toEqual({ preferredMethod: null, captured: false });
    expect(r.value.contact.phone).toBeNull();
  });

  it('drops a departure on or before the arrival', () => {
    const r = normalise({ kind: 'stay-enquiry', stay: { arrival: '2027-01-10', departure: '2027-01-10' }, guest: { name: 'Ada', email: 'a@example.com' } }, residence);
    expect(r.ok && r.value.stay).toMatchObject({ arrival: null, departure: null });
  });

  it('strips control and bidi characters and caps the length', () => {
    const rlo = String.fromCharCode(0x202e);
    const nul = String.fromCharCode(0);
    const r = normalise({ kind: 'message', contact: { name: `Eve${rlo}lyn${nul}`, email: 'e@example.com', message: `Hello${nul}\n\n\n\nworld ${'x'.repeat(5000)}` } }, residence);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.contact.name).toBe('Eve lyn');
    expect(r.value.contact.message!.startsWith('Hello\n\nworld')).toBe(true);
    expect(r.value.contact.message!.length).toBe(4000);
  });
});

describe('handleWebsiteEnquiry', () => {
  it('delivers the canonical payload, marked test outside production', async () => {
    const { d, sent } = deps();
    const out = await handleWebsiteEnquiry({ ...FIXTURES['stay-enquiry'], kind: 'stay-enquiry' }, d);
    expect(out).toEqual({ status: 'delivered', reference: '00000000-0000-4000-8000-000000000001', httpStatus: 200 });
    expect(sent[0]).toMatchObject({ schema: WEBSITE_ENQUIRY_SCHEMA, kind: 'stay-enquiry', environment: 'staging', test: true, locale: 'de' });
    expect(sent[0].dedupeKey).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is live only on production', async () => {
    const { d, sent } = deps({ environment: 'production' });
    await handleWebsiteEnquiry({ ...FIXTURES.message, kind: 'message' }, d);
    expect(sent[0]).toMatchObject({ environment: 'production', test: false });
  });

  it('answers a re-send of an accepted enquiry as duplicate and sends nothing', async () => {
    const { d, sent } = deps();
    const body = { ...FIXTURES.message, kind: 'message' };
    const a = await handleWebsiteEnquiry(body, d);
    const b = await handleWebsiteEnquiry(body, d);
    expect(b).toEqual({ status: 'duplicate', reference: (a as { reference: string }).reference, httpStatus: 200 });
    expect(sent).toHaveLength(1);
  });

  it('keeps staging and production apart: the same enquiry gets a different key per environment', async () => {
    const body = { ...FIXTURES.message, kind: 'message' };
    const staging = deps();
    const production = deps({ environment: 'production' });
    await handleWebsiteEnquiry(body, staging.d);
    await handleWebsiteEnquiry(body, production.d);
    expect(staging.sent[0].dedupeKey).not.toBe(production.sent[0].dedupeKey);
    // …and stays stable within one environment on one day.
    const again = deps({ environment: 'production' });
    await handleWebsiteEnquiry(body, again.d);
    expect(again.sent[0].dedupeKey).toBe(production.sent[0].dedupeKey);
  });

  it('never reports success for a failed delivery, and retries with the same id', async () => {
    let fail = true;
    const { d, sent } = deps({
      deliver: async (p) => {
        sent.push(p);
        return fail ? { accepted: false, reason: 'http_status', httpStatus: 500 } : { accepted: true };
      },
    });
    const body = { ...FIXTURES['rental-enquiry'], kind: 'rental-enquiry' };
    expect(await handleWebsiteEnquiry(body, d)).toEqual({ status: 'delivery_failed', httpStatus: 502, reason: 'http_status', upstreamStatus: 500 });
    fail = false;
    const ok = await handleWebsiteEnquiry(body, d);
    expect(ok.status).toBe('delivered');
    expect(sent.map((p) => p.id)).toEqual([sent[0].id, sent[0].id]);
  });

  it('answers 503 without a delivery, and 422 before any delivery for bad input', async () => {
    const { d } = deps({ deliver: null });
    expect(await handleWebsiteEnquiry({ ...FIXTURES.message, kind: 'message' }, d)).toEqual({ status: 'not_configured', httpStatus: 503 });
    expect((await handleWebsiteEnquiry({ kind: 'message' }, d)).status).toBe('invalid');
  });

  it('a thrown delivery is a failure, not a success', async () => {
    const { d } = deps({ deliver: async () => { throw new Error('boom'); } });
    expect((await handleWebsiteEnquiry({ ...FIXTURES.message, kind: 'message' }, d)).status).toBe('delivery_failed');
  });
});

describe('POST /api/enquiry', () => {
  const env = { ...process.env };
  beforeEach(() => {
    vi.resetModules();
    process.env.APP_ENV = 'staging';
    process.env.ENQUIRY_WEBHOOK_URL = 'https://hooks.example.test/website';
    process.env.ENQUIRY_WEBHOOK_TOKEN = 'tok-web-123';
  });
  afterEach(() => {
    process.env = { ...env };
    vi.unstubAllGlobals();
  });

  let ip = 10;
  const post = (b: unknown, headers: Record<string, string> = {}) => {
    const addr = `198.51.100.${ip++}`;
    return new Request(`${SITE_URL}/api/enquiry`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': addr, origin: SITE_URL, ...headers },
      body: typeof b === 'string' ? b : JSON.stringify(b),
    });
  };
  const receiver = (answer: (p: { id: string }) => Response = (p) => Response.json({ accepted: true, id: p.id })) =>
    vi.fn(async (_url: string, init: RequestInit) => answer(JSON.parse(init.body as string)));

  for (const kind of ENQUIRY_KINDS) {
    it(`delivers ${kind} with the token server-side, Workers-safe options and the canonical schema`, async () => {
      const fetchMock = receiver();
      vi.stubGlobal('fetch', fetchMock);
      const { POST } = await import('@/app/api/enquiry/route');
      const res = await POST(post({ ...FIXTURES[kind], kind }));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.status).toBe('delivered');
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://hooks.example.test/website');
      expect(init.redirect).toBe('manual');
      expect('cache' in init).toBe(false);
      expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok-web-123');
      const payload = JSON.parse(init.body as string);
      expect(payload).toMatchObject({ schema: WEBSITE_ENQUIRY_SCHEMA, kind, id: json.reference, test: true });
    });
  }

  it('never answers success without the receiver echoing the id', async () => {
    for (const answer of [
      () => Response.json({ accepted: true, id: 'someone-else' }),
      () => Response.json({ ok: true }),
      () => new Response('<html>', { status: 200 }),
      () => Response.json({ accepted: false }, { status: 502 }),
      () => new Response(null, { status: 307, headers: { location: 'https://elsewhere.example.test/' } }),
    ]) {
      vi.resetModules();
      vi.stubGlobal('fetch', receiver(answer));
      const { POST } = await import('@/app/api/enquiry/route');
      const res = await POST(post({ ...FIXTURES.message, kind: 'message' }));
      expect(res.status).toBe(502);
      expect(await res.json()).toEqual({ status: 'delivery_failed' });
    }
  });

  it('a Workers-runtime TypeError is a failure with a sanitized log line', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Invalid redirect value, must be one of "follow" or "manual"'); }));
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    const { POST } = await import('@/app/api/enquiry/route');
    const res = await POST(post({ ...FIXTURES.message, kind: 'message' }));
    expect(res.status).toBe(502);
    const line = JSON.parse(log.mock.calls.at(-1)![0] as string);
    expect(line).toMatchObject({ scope: 'website-enquiry', outcome: 'delivery_failed', reason: 'network', cause: 'unsupported_fetch_option' });
    expect(JSON.stringify(line)).not.toMatch(/tom@example|tok-web|hooks\.example/);
    log.mockRestore();
  });

  it('answers 503 not_configured without URL or token, and refuses plain HTTP', async () => {
    vi.stubGlobal('fetch', receiver());
    delete process.env.ENQUIRY_WEBHOOK_TOKEN;
    let { POST } = await import('@/app/api/enquiry/route');
    expect((await POST(post({ ...FIXTURES.message, kind: 'message' }))).status).toBe(503);
    vi.resetModules();
    process.env.ENQUIRY_WEBHOOK_TOKEN = 'tok';
    process.env.ENQUIRY_WEBHOOK_URL = 'http://hooks.example.test/website';
    ({ POST } = await import('@/app/api/enquiry/route'));
    expect((await POST(post({ ...FIXTURES.message, kind: 'message' }))).status).toBe(503);
  });

  it('accepts the public Origin when the runtime rewrote request.url to an internal host (OpenNext on Workers)', async () => {
    vi.stubGlobal('fetch', receiver());
    const { POST } = await import('@/app/api/enquiry/route');
    const internal = (origin: string) => new Request('http://localhost:3000/api/enquiry', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': `198.51.100.${ip++}`, host: 'bolagio-residences.de', origin },
      body: JSON.stringify({ ...FIXTURES.message, kind: 'message' }),
    });
    expect((await POST(internal('https://bolagio-residences.de'))).status).toBe(200);
    expect((await POST(internal('https://evil.example'))).status).toBe(403);
  });

  it('refuses another origin, bad JSON, an oversized body and invalid input', async () => {
    const fetchMock = receiver();
    vi.stubGlobal('fetch', fetchMock);
    const { POST } = await import('@/app/api/enquiry/route');
    expect((await POST(post({ ...FIXTURES.message, kind: 'message' }, { origin: 'https://evil.example' }))).status).toBe(403);
    expect((await POST(post('{not json'))).status).toBe(400);
    expect((await POST(post({ kind: 'message', contact: { name: 'Tom', email: 't@example.com', message: 'x'.repeat(40_000) } }))).status).toBe(413);
    const bad = await POST(post({ kind: 'message', contact: { name: 'T', email: 'no' } }));
    expect(bad.status).toBe(422);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('submitEnquiry (browser helper)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('posts to the same-origin endpoint with the kind and resolves on delivered', async () => {
    const f = vi.fn(async () => Response.json({ status: 'delivered', reference: 'r-1' }));
    vi.stubGlobal('fetch', f);
    await expect(submitEnquiry('message', { contact: {} })).resolves.toEqual({ status: 'delivered', reference: 'r-1' });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/enquiry');
    expect(JSON.parse(init.body as string)).toEqual({ contact: {}, kind: 'message' });
  });

  it('throws for every answer that is not a delivered enquiry', async () => {
    for (const r of [
      () => Response.json({ status: 'delivery_failed' }, { status: 502 }),
      () => Response.json({ status: 'not_configured' }, { status: 503 }),
      () => Response.json({ status: 'delivered' }), // no reference
      () => new Response('<html>oops</html>', { status: 200 }),
      () => Response.json({ ok: true }),
    ]) {
      vi.stubGlobal('fetch', vi.fn(async () => r()));
      await expect(submitEnquiry('message', {})).rejects.toBeInstanceOf(EnquiryNotSent);
    }
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(submitEnquiry('message', {})).rejects.toThrow();
  });
});
