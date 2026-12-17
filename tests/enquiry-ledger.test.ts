/**
 * Ledger first (WP-D): the public enquiry routes record in bolagio_enquiries
 * through bolagio_enquiry_record BEFORE n8n, and fall back to today's n8n-only
 * path when the ledger is absent. Every branch, with a mocked Supabase client.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enquiryLedger, isMissingSchema, summaryLine, type RpcClient } from '@/lib/enquiry/ledger';
import { handleWebsiteEnquiry, type WebsiteEnquiryDeps, type WebsiteEnquiryPayload } from '@/lib/enquiry/website';
import { handleEnquiry, type EnquiryDeps, type EnquiryPayload, type ResolvedArtwork } from '@/lib/gallery/enquiry';
import { enquiryNotifyVia } from '@/lib/enquiry/notify-via';

const LEDGER_ID = '0b9f3c1e-5d2a-4c7b-9e10-3a4b5c6d7e8f';
const REF = 'ENQ-7K2M-Q9XA';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type Call = { name: string; args: Record<string, unknown> };
function client(answer: (call: Call) => { data: unknown; error: unknown } | Promise<never>) {
  const calls: Call[] = [];
  const c: RpcClient = {
    rpc(name, args) {
      calls.push({ name, args });
      return Promise.resolve(answer({ name, args }));
    },
  };
  return { c, calls };
}
const recorded = (created = true) => () => ({ data: [{ enquiry_id: LEDGER_ID, reference: REF, created }], error: null });
const pgError = (code: string) => () => ({ data: null, error: { code, message: 'relation "bolagio_enquiries" — Ada <ada@example.invalid>' } });

let logs: string[] = [];
beforeEach(() => {
  logs = [];
  vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(' ')));
});
afterEach(() => vi.restoreAllMocks());

/* ── The recorder ───────────────────────────────────────────────────────── */

const INPUT = { division: 'residences' as const, kind: 'stay-enquiry', name: 'Ada Lovelace', email: 'ada@example.invalid', dedupe_key: 'residences:v1:abcdef01' };

describe('enquiryLedger()', () => {
  it('records through bolagio_enquiry_record(p) and returns the ENQ reference', async () => {
    const { c, calls } = client(recorded());
    expect(await enquiryLedger(c)(INPUT)).toEqual({ state: 'recorded', enquiryId: LEDGER_ID, reference: REF, created: true });
    expect(calls).toEqual([{ name: 'bolagio_enquiry_record', args: { p: INPUT } }]);
  });

  it('reports a repeat (created = false)', async () => {
    const { c } = client(recorded(false));
    expect(await enquiryLedger(c)(INPUT)).toMatchObject({ state: 'recorded', created: false });
  });

  it('Supabase not configured → unavailable, logged without personal data', async () => {
    expect(await enquiryLedger(null)(INPUT)).toEqual({ state: 'unavailable', reason: 'not_configured' });
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0])).toEqual({ scope: 'enquiry', event: 'enquiry.ledger_unavailable', division: 'residences', kind: 'stay-enquiry', reason: 'not_configured' });
  });

  it.each(['PGRST202', 'PGRST205', '42883', '42P01'])('schema not deployed (%s) → unavailable', async (code) => {
    const { c } = client(pgError(code));
    expect(await enquiryLedger(c)(INPUT)).toEqual({ state: 'unavailable', reason: 'missing_schema' });
    expect(JSON.parse(logs[0])).toMatchObject({ event: 'enquiry.ledger_unavailable', reason: code });
    expect(isMissingSchema({ code })).toBe(true);
  });

  it('any other error → failed; the log carries the code only, never the message', async () => {
    const { c } = client(pgError('23514'));
    expect(await enquiryLedger(c)(INPUT)).toEqual({ state: 'failed', code: '23514' });
    expect(JSON.parse(logs[0])).toMatchObject({ event: 'enquiry.ledger_failed', reason: '23514' });
    expect(logs.join()).not.toMatch(/ada|Ada|Lovelace|relation/);
  });

  it('a thrown client error or a malformed answer → failed, never thrown', async () => {
    const thrown = { c: { rpc: () => Promise.reject(new Error('fetch failed for ada@example.invalid')) } as RpcClient };
    expect(await enquiryLedger(thrown.c)(INPUT)).toEqual({ state: 'failed', code: 'other' });
    for (const data of [[], [{ enquiry_id: 'x', reference: REF }], [{ enquiry_id: LEDGER_ID, reference: 'ENQ-1' }], null]) {
      const { c } = client(() => ({ data, error: null }));
      expect(await enquiryLedger(c)(INPUT)).toEqual({ state: 'failed', code: 'bad_response' });
    }
    expect(logs.join()).not.toMatch(/ada@/);
  });

  it('summaryLine is one line, at most 300 characters', () => {
    const s = summaryLine(['a\nb', null, ' c ', 'x'.repeat(400)]);
    expect(s).not.toMatch(/[\r\n]/);
    expect(s.length).toBe(300);
    expect(s.startsWith('a b · c · ')).toBe(true);
  });
});

/* ── Residences (/api/enquiry) ─────────────────────────────────────────── */

const STAY = {
  kind: 'stay-enquiry',
  apartment: { slug: 'schulstrasse-ii' },
  stay: { arrival: '2027-01-08', departure: '2027-01-10', guests: 3 },
  guest: { name: 'Max Muster', email: 'max@example.invalid', phone: null, message: 'Mit <b>Kinderbett</b>?\nDanke', locale: 'de' },
  meta: { source: 'website-enquiry' },
};

function residencesDeps(over: Partial<WebsiteEnquiryDeps> = {}) {
  const order: string[] = [];
  const sent: WebsiteEnquiryPayload[] = [];
  let n = 0;
  const deps: WebsiteEnquiryDeps = {
    resolveResidence: (slug) => ({ slug, name: 'Schulstraße II', nameEn: 'Schulstrasse II', kind: 'apartment', status: 'active' }),
    deliver: async (p) => {
      order.push('n8n');
      sent.push(p);
      return { accepted: true };
    },
    environment: 'staging',
    now: () => new Date('2027-01-01T10:00:00Z'),
    newId: () => `00000000-0000-4000-8000-00000000000${++n}`,
    seen: new Map(),
    ...over,
  };
  return { deps, order, sent };
}
function withLedger(answer: Parameters<typeof client>[0]) {
  const { c, calls } = client(answer);
  const rpc = c.rpc.bind(c);
  return { calls, wrap: (order: string[]): RpcClient => ({ rpc: (name, args) => (order.push('ledger'), rpc(name, args)) }) };
}

describe('Residences: ledger first', () => {
  it('records before n8n; the ledger id is the n8n id, the visitor gets the ENQ reference', async () => {
    const l = withLedger(recorded());
    const r = residencesDeps();
    r.deps.record = enquiryLedger(l.wrap(r.order));
    const out = await handleWebsiteEnquiry(STAY, r.deps);
    expect(out).toEqual({ status: 'delivered', reference: REF, httpStatus: 200 });
    expect(r.order).toEqual(['ledger', 'n8n']);
    expect(r.sent[0].id).toBe(LEDGER_ID);
    expect(r.sent[0].dedupeKey).toMatch(/^[0-9a-f]{64}$/); // n8n's own key is unchanged

    const p = l.calls[0].args.p as Record<string, unknown>;
    expect(p).toMatchObject({ division: 'residences', kind: 'stay-enquiry', name: 'Max Muster', email: 'max@example.invalid', locale: 'de' });
    expect(p.dedupe_key).toBe(`residences:v1:${r.sent[0].dedupeKey}`);
    expect(String(p.correlation_id)).toMatch(UUID);
    expect(p.summary).toBe('stay-enquiry · Schulstraße II · 2027-01-08 → 2027-01-10 · 3 Gäste');
    const details = p.details as Record<string, unknown>;
    expect(details.message).toBe('Mit Kinderbett?\nDanke');
    expect(JSON.stringify(details)).not.toMatch(/<[a-z/]/i);
    expect(details).toMatchObject({ environment: 'staging', test: true, residence: { slug: 'schulstrasse-ii' }, source: 'website-enquiry' });
  });

  it('the same submission gives the same ledger key (idempotent)', async () => {
    const l = withLedger(recorded());
    const a = residencesDeps();
    a.deps.record = enquiryLedger(l.wrap(a.order));
    await handleWebsiteEnquiry(STAY, a.deps);
    const b = residencesDeps();
    b.deps.record = enquiryLedger(l.wrap(b.order));
    await handleWebsiteEnquiry(STAY, b.deps);
    expect((l.calls[0].args.p as { dedupe_key: string }).dedupe_key).toBe((l.calls[1].args.p as { dedupe_key: string }).dedupe_key);
  });

  it('n8n fails after a record → still "failed" for the visitor; the resend reuses the ledger id and is a duplicate', async () => {
    const answers = [recorded(true), recorded(false)];
    const l = withLedger(() => answers.shift()!());
    let accept = false;
    const r = residencesDeps({
      deliver: async (p) => {
        r.sent.push(p);
        return accept ? { accepted: true } : { accepted: false, reason: 'timeout' };
      },
    });
    r.deps.record = enquiryLedger(l.wrap(r.order));
    expect(await handleWebsiteEnquiry(STAY, r.deps)).toMatchObject({ status: 'delivery_failed', reason: 'timeout' });
    accept = true;
    expect(await handleWebsiteEnquiry(STAY, r.deps)).toEqual({ status: 'duplicate', reference: REF, httpStatus: 200 });
    expect(r.sent.map((p) => p.id)).toEqual([LEDGER_ID, LEDGER_ID]);
  });

  it('a repeat after acceptance sends nothing and asks the ledger nothing', async () => {
    const l = withLedger(recorded());
    const r = residencesDeps();
    r.deps.record = enquiryLedger(l.wrap(r.order));
    await handleWebsiteEnquiry(STAY, r.deps);
    expect(await handleWebsiteEnquiry(STAY, r.deps)).toEqual({ status: 'duplicate', reference: REF, httpStatus: 200 });
    expect(l.calls).toHaveLength(1);
    expect(r.sent).toHaveLength(1);
  });

  it.each(['PGRST202', 'PGRST205', '42883', '42P01'])('schema missing (%s): today’s n8n path unchanged', async (code) => {
    const l = withLedger(pgError(code));
    const r = residencesDeps();
    r.deps.record = enquiryLedger(l.wrap(r.order));
    const out = await handleWebsiteEnquiry(STAY, r.deps);
    const plain = residencesDeps();
    const before = await handleWebsiteEnquiry(STAY, plain.deps);
    // Same shape as without a ledger; only the id counter differs (one id went to the correlation id).
    expect(out).toEqual({ ...before, reference: expect.stringMatching(UUID) });
    expect(out).toEqual({ status: 'delivered', reference: '00000000-0000-4000-8000-000000000002', httpStatus: 200 });
    expect(r.sent[0].id).toBe(out.status === 'delivered' ? out.reference : null);
    expect(logs.some((s) => s.includes('enquiry.ledger_unavailable'))).toBe(true);
  });

  it('Supabase not configured: n8n path unchanged', async () => {
    const r = residencesDeps({ record: enquiryLedger(null) });
    expect(await handleWebsiteEnquiry(STAY, r.deps)).toMatchObject({ status: 'delivered', reference: expect.stringMatching(UUID) });
    expect(r.sent).toHaveLength(1);
  });

  it('any other ledger error: n8n is still attempted, both response shapes unchanged', async () => {
    const ok = residencesDeps();
    ok.deps.record = enquiryLedger(withLedger(pgError('XX000')).wrap(ok.order));
    expect(await handleWebsiteEnquiry(STAY, ok.deps)).toMatchObject({ status: 'delivered', httpStatus: 200 });
    expect(ok.order).toEqual(['ledger', 'n8n']);

    const bad = residencesDeps({ deliver: async () => ({ accepted: false, reason: 'http_status', httpStatus: 500 }) });
    bad.deps.record = enquiryLedger(withLedger(pgError('XX000')).wrap(bad.order));
    expect(await handleWebsiteEnquiry(STAY, bad.deps)).toEqual({ status: 'delivery_failed', httpStatus: 502, reason: 'http_status', upstreamStatus: 500 });
    expect(logs.filter((s) => s.includes('enquiry.ledger_failed'))).toHaveLength(2);
  });

  it('a recorder that throws is treated as a ledger failure', async () => {
    const r = residencesDeps({ record: async () => { throw new Error('boom'); } });
    expect(await handleWebsiteEnquiry(STAY, r.deps)).toMatchObject({ status: 'delivered' });
  });

  it('n8n not configured: still 503 (the ledger alone notifies nobody yet), but the lead is recorded', async () => {
    const l = withLedger(recorded());
    const r = residencesDeps({ deliver: null });
    r.deps.record = enquiryLedger(l.wrap(r.order));
    expect(await handleWebsiteEnquiry(STAY, r.deps)).toEqual({ status: 'not_configured', httpStatus: 503 });
    expect(l.calls).toHaveLength(1);
  });

  it('an invalid enquiry is never recorded', async () => {
    const l = withLedger(recorded());
    const r = residencesDeps();
    r.deps.record = enquiryLedger(l.wrap(r.order));
    expect(await handleWebsiteEnquiry({ kind: 'stay-enquiry', guest: { name: 'M', email: 'nope' } }, r.deps)).toMatchObject({ status: 'invalid' });
    expect(l.calls).toHaveLength(0);
  });
});

/* ── Galerie 26 (/api/gallery/enquiry) ─────────────────────────────────── */

const WORK: ResolvedArtwork = {
  id: 'g26-001',
  title: 'Ohne <i>Titel</i>',
  artist: 'Beispiel Künstlerin',
  displayOrder: 1,
  url: '/gallery/werke/g26-001',
  availability: 'available',
  price: { display: 'on_request', cents: null, currency: 'EUR', note: null },
};

function galleryDeps(over: Partial<EnquiryDeps> = {}) {
  const sent: EnquiryPayload[] = [];
  const order: string[] = [];
  let n = 0;
  const deps: EnquiryDeps = {
    resolve: (id) => (id === WORK.id ? WORK : id === 'demo-01' ? { ...WORK, id: 'demo-01' } : null),
    deliver: async (p) => {
      order.push('n8n');
      sent.push(p);
      return { accepted: true };
    },
    environment: 'production',
    now: () => new Date('2027-01-01T10:00:00Z'),
    newId: () => `00000000-0000-4000-8000-00000000010${++n}`,
    seen: new Map(),
    ...over,
  };
  return { deps, sent, order };
}
const ENQ = { artworkId: 'g26-001', name: 'Eva Sammlerin', email: 'eva@example.invalid', message: 'Ist das Werk <script>x</script> verfügbar?', locale: 'en' };

describe('Galerie 26: ledger first', () => {
  it('records the artwork enquiry before delivery and returns the ENQ reference', async () => {
    const l = withLedger(recorded());
    const g = galleryDeps();
    g.deps.record = enquiryLedger(l.wrap(g.order));
    expect(await handleEnquiry(ENQ, g.deps)).toEqual({ status: 'delivered', reference: REF, httpStatus: 200 });
    expect(g.order).toEqual(['ledger', 'n8n']);
    expect(g.sent[0].id).toBe(LEDGER_ID);
    const p = l.calls[0].args.p as Record<string, unknown>;
    expect(p).toMatchObject({ division: 'galerie', kind: 'gallery-artwork-enquiry', artwork_slug: 'g26-001', locale: 'en', email: 'eva@example.invalid' });
    expect(String(p.dedupe_key)).toMatch(/^galerie:v1:[0-9a-f]{64}$/);
    expect(p.summary).toBe('gallery-artwork-enquiry · purchase · Ohne Titel · Beispiel Künstlerin');
    expect(JSON.stringify(p.details)).not.toMatch(/<[a-z/]/i);
  });

  it('a general enquiry is kind gallery-enquiry with no artwork', async () => {
    const l = withLedger(recorded());
    const g = galleryDeps();
    g.deps.record = enquiryLedger(l.wrap(g.order));
    await handleEnquiry({ ...ENQ, artworkId: undefined }, g.deps);
    expect(l.calls[0].args.p).toMatchObject({ kind: 'gallery-enquiry', artwork_slug: null });
  });

  it('the preview is never recorded', async () => {
    const l = withLedger(recorded());
    const g = galleryDeps();
    g.deps.record = enquiryLedger(l.wrap(g.order));
    expect(await handleEnquiry({ ...ENQ, artworkId: 'demo-01', preview: true }, g.deps)).toEqual({ status: 'test', httpStatus: 200 });
    expect(l.calls).toHaveLength(0);
  });

  it('the honeypot is never recorded', async () => {
    const l = withLedger(recorded());
    const g = galleryDeps();
    g.deps.record = enquiryLedger(l.wrap(g.order));
    expect(await handleEnquiry({ ...ENQ, website: 'http://spam.invalid' }, g.deps)).toEqual({ status: 'ignored', httpStatus: 200 });
    expect(l.calls).toHaveLength(0);
  });

  it('schema missing: delivery exactly as before; other errors: still delivered', async () => {
    const g = galleryDeps();
    g.deps.record = enquiryLedger(withLedger(pgError('PGRST202')).wrap(g.order));
    expect(await handleEnquiry(ENQ, g.deps)).toEqual({ status: 'delivered', reference: '00000000-0000-4000-8000-000000000102', httpStatus: 200 });
    expect(g.sent[0].id).toBe('00000000-0000-4000-8000-000000000102');

    const h = galleryDeps();
    h.deps.record = enquiryLedger(withLedger(pgError('53300')).wrap(h.order));
    expect(await handleEnquiry(ENQ, h.deps)).toMatchObject({ status: 'delivered', httpStatus: 200 });
    expect(h.order).toEqual(['ledger', 'n8n']);
  });

  it('delivery fails after a record: failure shown, the resend reuses the ledger id', async () => {
    const answers = [recorded(true), recorded(false)];
    let accept = false;
    const g = galleryDeps({
      deliver: async (p) => {
        g.sent.push(p);
        return accept ? { accepted: true } : { accepted: false, reason: 'network' };
      },
    });
    g.deps.record = enquiryLedger(withLedger(() => answers.shift()!()).wrap(g.order));
    expect(await handleEnquiry(ENQ, g.deps)).toMatchObject({ status: 'delivery_failed' });
    accept = true;
    expect(await handleEnquiry(ENQ, g.deps)).toEqual({ status: 'duplicate', reference: REF, httpStatus: 200 });
    expect(g.sent.map((p) => p.id)).toEqual([LEDGER_ID, LEDGER_ID]);
  });
});

/* ── The reference on the thank-you screen ─────────────────────────────── */

import { guestReference } from '@/lib/enquiry/submit';
import { sanitizeReceipt } from '@/lib/success/receipt';
import { referenceRow } from '@/components/success/ticket-rows';

describe('the ENQ reference reaches the thank-you screen', () => {
  it('only a ledger reference is kept; an internal id never is', () => {
    expect(guestReference(REF)).toBe(REF);
    expect(guestReference(LEDGER_ID)).toBeUndefined();
    expect(guestReference(undefined)).toBeUndefined();
  });

  it('the receipt accepts ENQ- and BLG- references and nothing else', () => {
    expect(sanitizeReceipt({ reference: REF })).toEqual({ reference: REF });
    expect(sanitizeReceipt({ reference: 'BLG-7K2M9Q' })).toEqual({ reference: 'BLG-7K2M9Q' });
    for (const reference of [LEDGER_ID, 'ENQ-7K2M-Q9X', 'ENQ-ILOU-0000', '<b>ENQ-7K2M-Q9XA</b>']) {
      expect(sanitizeReceipt({ reference })).toEqual({});
    }
  });

  it('is shown as the first, emphasised row when present, and absent otherwise', () => {
    expect(referenceRow(REF, 'de')).toEqual([{ label: 'Referenz', value: REF, emphasis: true }]);
    expect(referenceRow(REF, 'en')[0].label).toBe('Reference');
    expect(referenceRow(undefined, 'de')).toEqual([]);
  });
});

/* ── BOLAGIO_ENQUIRY_NOTIFY_VIA (WP-G) ──────────────────────────────────── */


describe('notify via: n8n by default, the application only when asked', () => {
  it('the setting is n8n unless it is exactly "app"', () => {
    expect(enquiryNotifyVia({})).toBe('n8n');
    expect(enquiryNotifyVia({ BOLAGIO_ENQUIRY_NOTIFY_VIA: 'n8n' })).toBe('n8n');
    expect(enquiryNotifyVia({ BOLAGIO_ENQUIRY_NOTIFY_VIA: 'APP' })).toBe('n8n');
    expect(enquiryNotifyVia({ BOLAGIO_ENQUIRY_NOTIFY_VIA: 'both' })).toBe('n8n');
    expect(enquiryNotifyVia({ BOLAGIO_ENQUIRY_NOTIFY_VIA: ' app ' })).toBe('app');
  });

  it('Residences, default: n8n is called and the ledger is told n8n mails the team (deliveries recorded skipped)', async () => {
    const l = withLedger(recorded());
    const r = residencesDeps();
    r.deps.record = enquiryLedger(l.wrap(r.order));
    expect(await handleWebsiteEnquiry(STAY, r.deps)).toEqual({ status: 'delivered', reference: REF, httpStatus: 200 });
    expect(r.order).toEqual(['ledger', 'n8n']);
    expect((l.calls[0].args.p as { details: Record<string, unknown> }).details.notify_via).toBe('n8n');
  });

  it('Residences, app: recorded → n8n is NOT called (one staff email, from the application)', async () => {
    const l = withLedger(recorded());
    const r = residencesDeps({ notifyVia: 'app' });
    r.deps.record = enquiryLedger(l.wrap(r.order));
    expect(await handleWebsiteEnquiry(STAY, r.deps)).toEqual({ status: 'delivered', reference: REF, httpStatus: 200 });
    expect(r.order).toEqual(['ledger']);
    expect((l.calls[0].args.p as { details: Record<string, unknown> }).details.notify_via).toBe('app');
    // A repeat within the window is a duplicate and asks nobody.
    expect(await handleWebsiteEnquiry(STAY, r.deps)).toEqual({ status: 'duplicate', reference: REF, httpStatus: 200 });
    expect(r.order).toEqual(['ledger']);
  });

  it('Residences, app: works without n8n configured', async () => {
    const l = withLedger(recorded());
    const r = residencesDeps({ notifyVia: 'app', deliver: null });
    r.deps.record = enquiryLedger(l.wrap(r.order));
    expect(await handleWebsiteEnquiry(STAY, r.deps)).toEqual({ status: 'delivered', reference: REF, httpStatus: 200 });
  });

  it('Residences, app: the ledger is unavailable → n8n is the fallback, so no lead is lost', async () => {
    const r = residencesDeps({ notifyVia: 'app' });
    r.deps.record = enquiryLedger(null);
    const out = await handleWebsiteEnquiry(STAY, r.deps);
    expect(out.status).toBe('delivered');
    expect(r.order).toEqual(['n8n']);
  });

  it('Residences, app: a repeat of an already recorded enquiry is a duplicate', async () => {
    const l = withLedger(recorded(false));
    const r = residencesDeps({ notifyVia: 'app' });
    r.deps.record = enquiryLedger(l.wrap(r.order));
    expect(await handleWebsiteEnquiry(STAY, r.deps)).toEqual({ status: 'duplicate', reference: REF, httpStatus: 200 });
  });

  it('Galerie 26: default n8n; app skips the receiver once recorded', async () => {
    const l1 = withLedger(recorded());
    const g1 = galleryDeps();
    g1.deps.record = enquiryLedger(l1.wrap(g1.order));
    await handleEnquiry(ENQ, g1.deps);
    expect(g1.order).toEqual(['ledger', 'n8n']);
    expect((l1.calls[0].args.p as { details: Record<string, unknown> }).details.notify_via).toBe('n8n');

    const l2 = withLedger(recorded());
    const g2 = galleryDeps({ notifyVia: 'app' });
    g2.deps.record = enquiryLedger(l2.wrap(g2.order));
    expect(await handleEnquiry(ENQ, g2.deps)).toEqual({ status: 'delivered', reference: REF, httpStatus: 200 });
    expect(g2.order).toEqual(['ledger']);
    expect((l2.calls[0].args.p as { details: Record<string, unknown> }).details.notify_via).toBe('app');
  });
});
