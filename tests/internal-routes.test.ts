/**
 * ══════════════════════════════════════════════════════════════════════════
 * THE INTERNAL ROUTES n8n USES — authentication at the route boundary.
 *
 * `tests/n8n-signing.test.ts` proves the verifier. This proves the ROUTES
 * call it before anything else, answer 401 with no body, and that a replayed
 * or re-serialised request is refused where a fresh one is accepted.
 *
 * Updated for HMAC v2 (E-11): requests are signed with method, path, query,
 * body hash and nonce. Replaced behaviour, and why: an UNSIGNED health
 * request used to get 401; it now gets the status code alone (200/503) with
 * an empty body, so an external uptime monitor needs no secret (04 §4.10,
 * O-06). Everything the body carries still requires a valid signature, which
 * the tests below prove.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({ claims: 0, acks: [] as string[] }));

vi.mock('@/lib/supabase/server', () => ({ supabaseAdmin: () => { throw new Error('no db'); }, isSupabaseConfigured: () => true }));
vi.mock('@/lib/n8n/internal-api', () => ({
  claimEvents: async () => { h.claims += 1; return []; },
  acknowledgeEvent: async (id: string) => { h.acks.push(id); return true; },
  failEvent: async () => true,
  bookingContext: async () => null,
}));
vi.mock('@/lib/admin/queries', () => ({
  loadAlerts: async () => ({ ok: true, data: { alerts: [], notInstrumented: [], counts: { CRITICAL: 0, HIGH: 0, MEDIUM: 0 } }, loadedAt: '' }),
  loadQueues: async () => ({ ok: true, data: [], loadedAt: '' }),
  loadIntegrationSignals: async () => ({ ok: true, data: [{ provider: 'beds24', signal: 'last_success', label: '', status: 'never', observedAt: null, detail: null }], loadedAt: '' }),
}));
vi.mock('@/lib/admin/source', () => ({ rowSource: async () => ({ schedulerStatus: async () => [] }) }));
const cards = vi.hoisted(() => ({ state: 'healthy' as string, digests: [] as string[] }));
vi.mock('@/lib/ops/health-sources', () => ({
  collectLiveHealth: async () => [
    { id: 'application', label: 'Application', state: 'healthy', summary: 'ok', observedAt: null, awaitingInfrastructure: false },
    { id: 'supabase_core', label: 'Database', state: cards.state, summary: 'probe', observedAt: null, awaitingInfrastructure: false },
  ],
}));
vi.mock('@/lib/ops/digest-sources', () => ({
  gatherDigest: async (period: string) => {
    cards.digests.push(period);
    return { key: `${period}:2026-12-15`, period, basis: 'computed', notMeasured: ['enquiries'] };
  },
}));

import { POST as outbox } from '@/app/api/internal/outbox/route';
import { GET as booking } from '@/app/api/internal/booking/route';
import { GET as health } from '@/app/api/internal/health/route';
import { GET as digest } from '@/app/api/internal/digest/route';
import { GET as live } from '@/app/api/health/live/route';
import { resetNonceCache } from '@/lib/n8n/signing';
import { v2Headers } from '@/lib/n8n/hmac';

const SECRET = 'a-long-random-internal-secret-value';

/** v2 headers, exactly as the n8n client builds them. Defaults to the outbox POST. */
async function signed(body: string, offsetSeconds = 0, secret = SECRET, method = 'POST', pathAndQuery = '/api/internal/outbox'): Promise<Record<string, string>> {
  const headers = await v2Headers(secret, method, pathAndQuery, body, new Date(Date.now() + offsetSeconds * 1000));
  return { ...headers, 'content-type': 'application/json' };
}

const signedGet = (pathAndQuery: string) => signed('', 0, SECRET, 'GET', pathAndQuery);

function post(body: string, headers: Record<string, string>): Request {
  return new Request('http://local/api/internal/outbox', { method: 'POST', body, headers });
}

beforeEach(() => {
  resetNonceCache();
  cards.state = 'healthy';
  cards.digests.length = 0;
  h.claims = 0;
  h.acks.length = 0;
  vi.stubEnv('N8N_INTERNAL_SECRET', SECRET);
  vi.stubEnv('SUPABASE_URL', 'https://x.supabase.co');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'k');
  vi.stubEnv('APP_ENV', 'production');
});
afterEach(() => vi.unstubAllEnvs());

describe('POST /api/internal/outbox', () => {
  it('accepts a correctly signed claim', async () => {
    const body = JSON.stringify({ action: 'claim', worker: 'n8n-main', limit: 5 });
    const response = await outbox(post(body, await signed(body)) as never);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ events: [] });
    expect(h.claims).toBe(1);
  });

  it('refuses an unsigned request with 401 and no body, before touching anything', async () => {
    const body = JSON.stringify({ action: 'claim' });
    const response = await outbox(post(body, { 'content-type': 'application/json' }) as never);
    expect(response.status).toBe(401);
    expect(await response.text()).toBe('');
    expect(h.claims).toBe(0);
  });

  it('refuses a replay outside the window', async () => {
    const body = JSON.stringify({ action: 'ack', worker: 'n8n-main', eventId: '8f3c1e2a-1111-4222-8333-444455556666' });
    expect((await outbox(post(body, await signed(body, -400)) as never)).status).toBe(401);
    expect((await outbox(post(body, await signed(body, 400)) as never)).status).toBe(401);
    expect(h.acks).toEqual([]);
    expect((await outbox(post(body, await signed(body)) as never)).status).toBe(200);
    expect(h.acks).toHaveLength(1);
  });

  it('refuses a body that was re-serialised after signing', async () => {
    const signedBody = JSON.stringify({ action: 'claim', limit: 5 });
    const sentBody = JSON.stringify({ limit: 5, action: 'claim' });
    const response = await outbox(post(sentBody, await signed(signedBody)) as never);
    expect(response.status).toBe(401);
  });

  it('refuses the wrong secret', async () => {
    const body = JSON.stringify({ action: 'claim' });
    expect((await outbox(post(body, await signed(body, 0, 'wrong')) as never)).status).toBe(401);
  });

  it('refuses everything when the secret is not configured', async () => {
    vi.stubEnv('N8N_INTERNAL_SECRET', '');
    const body = JSON.stringify({ action: 'claim' });
    expect((await outbox(post(body, await signed(body)) as never)).status).toBe(401);
  });

  it('rejects an unknown action after authentication, with a code and no detail', async () => {
    const body = JSON.stringify({ action: 'release_hold', reference: 'BLG-AAAAAA' });
    const response = await outbox(post(body, await signed(body)) as never);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'invalid_input' });
  });
});

describe('GET /api/internal/booking and /api/internal/health', () => {
  it('sign the empty string, bound to their own path and query', async () => {
    const b = await booking(new NextRequest('http://local/api/internal/booking?ref=BLG-AAAAAA', { headers: await signedGet('/api/internal/booking?ref=BLG-AAAAAA') }));
    // Authenticated; the reference does not exist in the fake, which is the same shape as an invalid one.
    expect(b.status).toBe(400);
    const hh = await health(new Request('http://local/api/internal/health', { headers: await signedGet('/api/internal/health') }) as never);
    expect(hh.status).toBe(200);
    const json = await hh.json();
    expect(json.counts).toEqual({ CRITICAL: 0, HIGH: 0, MEDIUM: 0 });
    expect(json.environment).toBe('production');
    // A never-observed signal is carried as such — no age, no "ok".
    expect(json.integrations).toEqual([{ provider: 'beds24', signal: 'last_success', status: 'never', observedAt: null, ageSeconds: null }]);
    expect(json.backlog).toEqual({ messageDeliveriesFailed: 0, messageDeliveriesWaiting: 0, turnoversOpen: 0 });
    expect(json.overall).toBe('healthy');
    expect(json.cards.map((c: { id: string }) => c.id)).toEqual(['application', 'supabase_core']);
  });

  it('the health poll signature cannot read a booking (cross-path replay)', async () => {
    const pollHeaders = await signedGet('/api/internal/health');
    const b = await booking(new NextRequest('http://local/api/internal/booking?ref=BLG-AAAAAA', { headers: pollHeaders }));
    expect(b.status).toBe(401);
    expect(await b.text()).toBe('');
  });

  it('a booking signature for one reference cannot read another', async () => {
    const headers = await signedGet('/api/internal/booking?ref=BLG-AAAAAA');
    expect((await booking(new NextRequest('http://local/api/internal/booking?ref=BLG-BBBBBB', { headers }))).status).toBe(401);
  });

  it('booking refuses without a signature', async () => {
    expect((await booking(new NextRequest('http://local/api/internal/booking?ref=BLG-AAAAAA'))).status).toBe(401);
  });

  it('unsigned health answers the status code only — no body, no store', async () => {
    const hh = await health(new Request('http://local/api/internal/health') as never);
    expect([200, 503]).toContain(hh.status);
    expect(await hh.text()).toBe('');
    expect(hh.headers.get('cache-control')).toContain('no-store');
  });

  it('a bad signature on health is 401, not the status bit', async () => {
    const hh = await health(new Request('http://local/api/internal/health', { headers: await signed('', 0, 'wrong', 'GET', '/api/internal/health') }) as never);
    expect(hh.status).toBe(401);
  });

  it('answers 503 when any health card is unavailable (O-06)', async () => {
    cards.state = 'unavailable';
    const hh = await health(new Request('http://local/api/internal/health', { headers: await signedGet('/api/internal/health') }) as never);
    expect(hh.status).toBe(503);
    const json = await hh.json();
    expect(json.overall).toBe('unavailable');
  });

  it('degraded or unknown cards are 200, and say so in the body', async () => {
    cards.state = 'unknown';
    const hh = await health(new Request('http://local/api/internal/health', { headers: await signedGet('/api/internal/health') }) as never);
    expect(hh.status).toBe(200);
    expect((await hh.json()).overall).toBe('unknown');
  });

  it('the health body never carries a secret value', async () => {
    vi.stubEnv('PAYPAL_CLIENT_SECRET', 'THE-SECRET');
    vi.stubEnv('ADMIN_SESSION_SECRET', 'THE-SESSION-SECRET-VALUE-LONG-ENOUGH');
    const hh = await health(new Request('http://local/api/internal/health', { headers: await signedGet('/api/internal/health') }) as never);
    const text = await hh.text();
    expect(text).not.toContain('THE-SECRET');
    expect(text).not.toContain('THE-SESSION-SECRET');
  });
});

describe('GET /api/internal/digest', () => {
  it('answers a signed request for day or week', async () => {
    const r = await digest(new NextRequest('http://local/api/internal/digest?period=day', { headers: await signedGet('/api/internal/digest?period=day') }));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ key: 'day:2026-12-15', period: 'day', basis: 'computed' });
    expect(r.headers.get('cache-control')).toContain('no-store');
  });

  it('a daily signature cannot fetch the weekly digest', async () => {
    const headers = await signedGet('/api/internal/digest?period=day');
    expect((await digest(new NextRequest('http://local/api/internal/digest?period=week', { headers }))).status).toBe(401);
    expect(cards.digests).toEqual([]);
  });

  it('refuses unsigned and unknown periods', async () => {
    expect((await digest(new NextRequest('http://local/api/internal/digest?period=day'))).status).toBe(401);
    const r = await digest(new NextRequest('http://local/api/internal/digest?period=month', { headers: await signedGet('/api/internal/digest?period=month') }));
    expect(r.status).toBe(400);
    expect(cards.digests).toEqual([]);
  });
});

describe('GET /api/health/live', () => {
  it('is unauthenticated, reads nothing and says only ok and the version', async () => {
    const r = live();
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, version: 'unknown' });
    expect(r.headers.get('cache-control')).toContain('no-store');
  });
});
