/**
 * Server-side Turnstile verification (lib/security/turnstile.ts): fails
 * closed on every path that is not an explicit success from Siteverify.
 */

import { describe, expect, it, vi } from 'vitest';
import { SITEVERIFY_URL, turnstileConfig, verifyTurnstile } from '@/lib/security/turnstile';

// Cloudflare's documented test secrets (public, non-secret by design).
const PASS = ['1x', '0'.repeat(31), 'AA'].join('');
const FAIL = ['2x', '0'.repeat(31), 'AA'].join('');
const REAL = ['0x4AAAAAAA', 'realsecretvalue'].join('');

function answer(body: unknown, status = 200) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
}

describe('turnstileConfig', () => {
  it('needs a secret, and refuses a test secret in production', () => {
    expect(turnstileConfig({})).toMatchObject({ problem: 'TURNSTILE_SECRET_KEY is not set' });
    expect(turnstileConfig({ TURNSTILE_SECRET_KEY: PASS, APP_ENV: 'local' })).toEqual({ secret: PASS, testMode: true });
    expect(turnstileConfig({ TURNSTILE_SECRET_KEY: PASS, APP_ENV: 'staging' }).secret).toBe(PASS);
    const prod = turnstileConfig({ TURNSTILE_SECRET_KEY: PASS, APP_ENV: 'production' });
    expect(prod.secret).toBeUndefined();
    expect(prod.problem).toContain('test secret in production');
    // An unknown APP_ENV is production.
    expect(turnstileConfig({ TURNSTILE_SECRET_KEY: FAIL, APP_ENV: 'Staging' }).secret).toBeUndefined();
    expect(turnstileConfig({ TURNSTILE_SECRET_KEY: REAL, APP_ENV: 'production' })).toEqual({ secret: REAL, testMode: false });
  });
});

describe('verifyTurnstile', () => {
  const live = { secret: REAL, testMode: false };

  it('posts secret, token and (only if given) the IP to Siteverify', async () => {
    const fetchImpl = answer({ success: true, hostname: 'bolagio-residences.de', action: 'checkout' });
    const result = await verifyTurnstile('tok', { config: live, fetchImpl, remoteIp: '203.0.113.9', expectedAction: 'checkout', expectedHostnames: ['bolagio-residences.de'] });
    expect(result).toEqual({ ok: true, hostname: 'bolagio-residences.de', action: 'checkout' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(SITEVERIFY_URL);
    const sent = new URLSearchParams(String(init.body));
    expect(sent.get('secret')).toBe(REAL);
    expect(sent.get('response')).toBe('tok');
    expect(sent.get('remoteip')).toBe('203.0.113.9');
  });

  it('fails closed: no secret, no token, an outage, a refusal, a mismatch', async () => {
    expect(await verifyTurnstile('tok', { config: { testMode: false } })).toEqual({ ok: false, reason: 'not_configured' });
    expect(await verifyTurnstile('', { config: live, fetchImpl: answer({ success: true }) })).toEqual({ ok: false, reason: 'missing_token' });
    expect(await verifyTurnstile('x'.repeat(3000), { config: live, fetchImpl: answer({ success: true }) })).toEqual({ ok: false, reason: 'missing_token' });
    expect(await verifyTurnstile('tok', { config: live, fetchImpl: vi.fn(async () => { throw new Error('network'); }) })).toEqual({ ok: false, reason: 'unavailable' });
    expect(await verifyTurnstile('tok', { config: live, fetchImpl: answer({}, 500) })).toEqual({ ok: false, reason: 'unavailable' });
    expect(await verifyTurnstile('tok', { config: live, fetchImpl: vi.fn(async () => new Response('not json')) })).toEqual({ ok: false, reason: 'unavailable' });
    expect(await verifyTurnstile('tok', { config: live, fetchImpl: answer({ success: false, 'error-codes': ['invalid-input-response'] }) })).toEqual({ ok: false, reason: 'rejected', codes: ['invalid-input-response'] });
    expect(await verifyTurnstile('tok', { config: live, fetchImpl: answer({ success: 'true' }) })).toMatchObject({ ok: false, reason: 'rejected' });
    expect(await verifyTurnstile('tok', { config: live, fetchImpl: answer({ success: true, hostname: 'evil.example', action: 'checkout' }), expectedHostnames: ['bolagio-residences.de'] })).toEqual({ ok: false, reason: 'mismatch' });
    expect(await verifyTurnstile('tok', { config: live, fetchImpl: answer({ success: true, hostname: 'bolagio-residences.de', action: 'enquiry' }), expectedAction: 'checkout' })).toEqual({ ok: false, reason: 'mismatch' });
  });

  it('with a test secret, hostname and action are not checked (Cloudflare answers example.com)', async () => {
    const result = await verifyTurnstile('XXXX.DUMMY.TOKEN.XXXX', {
      config: { secret: PASS, testMode: true },
      fetchImpl: answer({ success: true, hostname: 'example.com', action: '' }),
      expectedHostnames: ['bolagio-residences.de'],
      expectedAction: 'checkout',
    });
    expect(result.ok).toBe(true);
  });
});
