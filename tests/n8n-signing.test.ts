/**
 * ══════════════════════════════════════════════════════════════════════════
 * THE n8n REQUEST SIGNATURE — v2 (E-11).
 *
 * These tests sign requests exactly as n8n does — with the same primitives
 * (lib/n8n/hmac.ts) the workflows' shared client mirrors — rather than
 * asserting against a hardcoded hex string, except for the documented
 * worked examples, which pin the contract to docs/n8n-booking-contract.md.
 *
 * Replaced behaviour, and why: the v1 suite accepted a v1 signature by
 * default. v1 bound neither method nor path, so one signed empty-body GET
 * (the health poll) was valid for every empty-body GET for five minutes —
 * including the guest-contact endpoint. v1 is now refused unless a dated
 * transition is configured; every v1 guarantee the old suite proved (body
 * binding, raw-body key order, secret, window, malformed headers) is proved
 * again below for v2, plus method/path/query binding and nonce replay.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetNonceCache, sign, verifyN8nSignature, V2_WINDOW_SECONDS } from '@/lib/n8n/signing';
import { canonicalV2, sha256Hex, signV2, v2Headers } from '@/lib/n8n/hmac';

const SECRET = 'a-long-random-internal-secret-value';
const NOW = new Date('2026-09-17T12:00:00Z');
const BASE = 'https://bolagio.example.invalid';

function seconds(offset = 0): string {
  return String(Math.floor(NOW.getTime() / 1000) + offset);
}

let nonceCounter = 0;
function nonce(): string {
  nonceCounter += 1;
  return `test-nonce-${String(nonceCounter).padStart(8, '0')}`;
}

async function signed(method: string, pathAndQuery: string, body: string, options: { offset?: number; secret?: string; nonce?: string; at?: Date } = {}): Promise<Request> {
  const at = options.at ?? new Date(NOW.getTime() + (options.offset ?? 0) * 1000);
  const headers = await v2Headers(options.secret ?? SECRET, method, pathAndQuery, body, at, options.nonce ?? nonce());
  return new Request(`${BASE}${pathAndQuery}`, { method, headers: { ...headers, 'content-type': 'application/json' }, body: method === 'GET' ? undefined : body });
}

/** The same headers on a different request — what an attacker holding a capture can send. */
function replayOn(original: Request, method: string, pathAndQuery: string, body?: string): Request {
  return new Request(`${BASE}${pathAndQuery}`, { method, headers: original.headers, body: method === 'GET' ? undefined : body });
}

beforeEach(() => {
  process.env.N8N_INTERNAL_SECRET = SECRET;
  process.env.N8N_REPLAY_WINDOW_SECONDS = '300';
  delete process.env.N8N_SIGNATURE_V1_UNTIL;
  resetNonceCache();
});

afterEach(() => {
  delete process.env.N8N_INTERNAL_SECRET;
  delete process.env.N8N_REPLAY_WINDOW_SECONDS;
  delete process.env.N8N_SIGNATURE_V1_UNTIL;
});

describe('a correctly signed v2 request', () => {
  it('is accepted (POST with a body)', async () => {
    const body = JSON.stringify({ action: 'claim', limit: 10, audience: 'ops' });
    expect(await verifyN8nSignature(await signed('POST', '/api/internal/outbox', body), body, NOW)).toEqual({ ok: true, version: 2 });
  });

  it('is accepted for a GET, which hashes the empty string and binds the query', async () => {
    expect(await verifyN8nSignature(await signed('GET', '/api/internal/booking?ref=BLG-ABC123', ''), '', NOW)).toEqual({ ok: true, version: 2 });
  });

  it('is accepted at either edge of the 120-second window', async () => {
    expect(await verifyN8nSignature(await signed('GET', '/api/internal/health', '', { offset: 119 }), '', NOW)).toMatchObject({ ok: true });
    expect(await verifyN8nSignature(await signed('GET', '/api/internal/health', '', { offset: -119 }), '', NOW)).toMatchObject({ ok: true });
  });
});

describe('replay across paths, methods and queries is refused', () => {
  it('the health poll signature cannot read a booking', async () => {
    const poll = await signed('GET', '/api/internal/health', '');
    expect(await verifyN8nSignature(replayOn(poll, 'GET', '/api/internal/booking?ref=BLG-ABC123'), '', NOW)).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('a signature for one booking cannot read another', async () => {
    const one = await signed('GET', '/api/internal/booking?ref=BLG-AAAAAA', '');
    expect(await verifyN8nSignature(replayOn(one, 'GET', '/api/internal/booking?ref=BLG-BBBBBB'), '', NOW)).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('the daily digest signature cannot fetch the weekly one', async () => {
    const day = await signed('GET', '/api/internal/digest?period=day', '');
    expect(await verifyN8nSignature(replayOn(day, 'GET', '/api/internal/digest?period=week'), '', NOW)).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('a POST signature cannot be used for another endpoint with the same body', async () => {
    const body = JSON.stringify({ action: 'claim', limit: 1 });
    const outbox = await signed('POST', '/api/internal/outbox', body);
    expect(await verifyN8nSignature(replayOn(outbox, 'POST', '/api/internal/messages', body), body, NOW)).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('the method is bound: a GET signature is not a POST signature', async () => {
    const get = await signed('GET', '/api/internal/outbox', '');
    expect(await verifyN8nSignature(replayOn(get, 'POST', '/api/internal/outbox', ''), '', NOW)).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('the same request twice is refused the second time (nonce)', async () => {
    const body = JSON.stringify({ action: 'ack', eventId: 'event-1' });
    const first = await signed('POST', '/api/internal/outbox', body);
    expect(await verifyN8nSignature(first, body, NOW)).toMatchObject({ ok: true });
    const again = replayOn(first, 'POST', '/api/internal/outbox', body);
    expect(await verifyN8nSignature(again, body, NOW)).toEqual({ ok: false, reason: 'replayed' });
  });

  it('a nonce refused for a bad signature is not burned', async () => {
    const shared = nonce();
    const forged = await signed('GET', '/api/internal/health', '', { secret: 'the-wrong-secret', nonce: shared });
    expect(await verifyN8nSignature(forged, '', NOW)).toEqual({ ok: false, reason: 'bad_signature' });
    const genuine = await signed('GET', '/api/internal/health', '', { nonce: shared });
    expect(await verifyN8nSignature(genuine, '', NOW)).toMatchObject({ ok: true });
  });
});

describe('stale and future requests are refused', () => {
  it('outside 120 s, even when N8N_REPLAY_WINDOW_SECONDS is larger', async () => {
    const stale = await signed('GET', '/api/internal/health', '', { offset: -(V2_WINDOW_SECONDS + 1) });
    expect(await verifyN8nSignature(stale, '', NOW)).toEqual({ ok: false, reason: 'expired' });
    const future = await signed('GET', '/api/internal/health', '', { offset: V2_WINDOW_SECONDS + 1 });
    expect(await verifyN8nSignature(future, '', NOW)).toEqual({ ok: false, reason: 'expired' });
  });

  it('a captured request is worthless once the window has passed', async () => {
    const body = JSON.stringify({ action: 'ack', eventId: 'x' });
    const captured = await signed('POST', '/api/internal/outbox', body);
    expect(await verifyN8nSignature(captured, body, new Date(NOW.getTime() + 121_000))).toEqual({ ok: false, reason: 'expired' });
  });

  it('a configured window can shorten it, never lengthen it', async () => {
    process.env.N8N_REPLAY_WINDOW_SECONDS = '60';
    expect(await verifyN8nSignature(await signed('GET', '/api/internal/health', '', { offset: 90 }), '', NOW)).toEqual({ ok: false, reason: 'expired' });
    expect(await verifyN8nSignature(await signed('GET', '/api/internal/health', '', { offset: 30 }), '', NOW)).toMatchObject({ ok: true });
  });
});

describe('a request that is not ours', () => {
  it('refuses when the secret is not configured (fail closed)', async () => {
    const request = await signed('GET', '/api/internal/health', '');
    delete process.env.N8N_INTERNAL_SECRET;
    expect(await verifyN8nSignature(request, '', NOW)).toEqual({ ok: false, reason: 'not_configured' });
  });

  it('refuses missing headers, a missing or malformed nonce, and a bad timestamp', async () => {
    const ok = await signed('GET', '/api/internal/health', '');
    const without = (name: string) => {
      const h = new Headers(ok.headers);
      h.delete(name);
      return new Request(ok.url, { headers: h });
    };
    expect(await verifyN8nSignature(without('x-bolagio-signature'), '', NOW)).toEqual({ ok: false, reason: 'missing_headers' });
    expect(await verifyN8nSignature(without('x-bolagio-timestamp'), '', NOW)).toEqual({ ok: false, reason: 'missing_headers' });
    expect(await verifyN8nSignature(without('x-bolagio-nonce'), '', NOW)).toEqual({ ok: false, reason: 'missing_headers' });
    for (const bad of ['short', 'has spaces in it here', 'x'.repeat(65), 'ünïcödé-nonce-value']) {
      const h = new Headers(ok.headers);
      h.set('x-bolagio-nonce', bad);
      expect(await verifyN8nSignature(new Request(ok.url, { headers: h }), '', NOW), bad).toEqual({ ok: false, reason: 'bad_nonce' });
    }
    const h = new Headers(ok.headers);
    h.set('x-bolagio-timestamp', '2026-09-17T12:00:00Z');
    expect(await verifyN8nSignature(new Request(ok.url, { headers: h }), '', NOW)).toEqual({ ok: false, reason: 'bad_timestamp' });
  });

  it('refuses another secret, and a signature without a version prefix', async () => {
    expect(await verifyN8nSignature(await signed('GET', '/api/internal/health', '', { secret: 'the-wrong-secret' }), '', NOW)).toEqual({ ok: false, reason: 'bad_signature' });
    const ok = await signed('GET', '/api/internal/health', '');
    const h = new Headers(ok.headers);
    h.set('x-bolagio-signature', h.get('x-bolagio-signature')!.slice(3));
    expect(await verifyN8nSignature(new Request(ok.url, { headers: h }), '', NOW)).toEqual({ ok: false, reason: 'bad_signature' });
  });
});

describe('the body is part of the signature', () => {
  it('refuses a body altered in flight', async () => {
    const sent = JSON.stringify({ action: 'ack', eventId: 'event-1' });
    const request = await signed('POST', '/api/internal/outbox', sent);
    expect(await verifyN8nSignature(request, JSON.stringify({ action: 'ack', eventId: 'event-2' }), NOW)).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('is sensitive to key order, which is why the RAW body is signed', async () => {
    const request = await signed('POST', '/api/internal/outbox', '{"a":1,"b":2}');
    expect(await verifyN8nSignature(request, '{"b":2,"a":1}', NOW)).toEqual({ ok: false, reason: 'bad_signature' });
  });
});

describe('v1 — refused by default, accepted only in a dated transition', () => {
  async function v1Request(body: string, offset = 0): Promise<Request> {
    const ts = seconds(offset);
    return new Request(`${BASE}/api/internal/outbox`, { method: 'POST', headers: { 'x-bolagio-timestamp': ts, 'x-bolagio-signature': `v1=${await sign(SECRET, ts, body)}` }, body });
  }

  it('is refused when N8N_SIGNATURE_V1_UNTIL is unset', async () => {
    expect(await verifyN8nSignature(await v1Request('{}'), '{}', NOW)).toEqual({ ok: false, reason: 'v1_disabled' });
  });

  it('is accepted while a near-future transition date is set, and refused after it', async () => {
    process.env.N8N_SIGNATURE_V1_UNTIL = '2026-09-20';
    expect(await verifyN8nSignature(await v1Request('{}'), '{}', NOW)).toEqual({ ok: true, version: 1 });
    expect(await verifyN8nSignature(await v1Request('{}'), '{}', new Date('2026-09-21T00:00:00Z'))).toEqual({ ok: false, reason: 'v1_disabled' });
  });

  it('a transition date more than 30 days ahead, or unparsable, is ignored', async () => {
    process.env.N8N_SIGNATURE_V1_UNTIL = '2027-01-01';
    expect(await verifyN8nSignature(await v1Request('{}'), '{}', NOW)).toEqual({ ok: false, reason: 'v1_disabled' });
    process.env.N8N_SIGNATURE_V1_UNTIL = 'soon';
    expect(await verifyN8nSignature(await v1Request('{}'), '{}', NOW)).toEqual({ ok: false, reason: 'v1_disabled' });
  });
});

describe('the documented algorithms', () => {
  it('v2: HMAC-SHA256 over v2:<ts>:<nonce>:<METHOD>:<path?query>:<sha256(body)>, hex', async () => {
    const parts = { timestamp: '1789123456', nonce: 'n8n-0123456789abcdef', method: 'GET', pathAndQuery: '/api/internal/booking?ref=BLG-ABC123', body: '' };
    expect(await canonicalV2(parts)).toBe(`v2:1789123456:n8n-0123456789abcdef:GET:/api/internal/booking?ref=BLG-ABC123:${await sha256Hex('')}`);
    expect(await sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    const signature = await signV2('test-secret', parts);
    expect(signature).toMatch(/^[0-9a-f]{64}$/);
    // The worked example in docs/n8n-booking-contract.md. If this changes, the document is wrong and n8n will break.
    expect(signature).toMatchInlineSnapshot(`"85e41a24a002f587b91cdab74f5aa82bce83d760b2aafbfaddc01a9875702d3b"`);
  });

  it('v1 (outbound gallery webhook, inbound transition): HMAC-SHA256 over v1:<timestamp>:<body>, hex', async () => {
    const signature = await sign('test-secret', '1789123456', '{"action":"claim"}');
    expect(signature).toMatchInlineSnapshot(`"bebf91c99dadd3d299ea3c9a0e4a053be9573e9476a0b8b5565a35b2206a5063"`);
  });
});
