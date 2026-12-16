/**
 * The two Resend webhook routes: fail closed without their own secret, verify
 * against their own secret only (a core-signed event is refused by the
 * Atelier route and vice versa), answer without echoing anything back.
 */

import { createHmac, randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ coreTouched: 0, atelierTouched: 0 }));

vi.mock('@/lib/supabase/server', () => ({
  supabaseAdmin: () => {
    h.coreTouched += 1;
    throw new Error('no core db in tests');
  },
}));
vi.mock('@/lib/atelier/db', () => ({
  atelierDb: () => {
    h.atelierTouched += 1;
    throw new Error('no atelier db in tests');
  },
}));

const KEY = randomBytes(24);
const SECRET = ['whsec', KEY.toString('base64')].join('_');

function signed(body: string, key = KEY) {
  const id = `msg_${randomBytes(6).toString('hex')}`;
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac('sha256', key).update(`${id}.${ts}.${body}`).digest('base64');
  return new Request('https://bolagio-residences.de/api/webhooks/resend', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'svix-id': id, 'svix-timestamp': ts, 'svix-signature': `v1,${sig}` },
    body,
  });
}

const BODY = JSON.stringify({ type: 'email.delivered', created_at: '2027-03-01T11:59:00Z', data: { email_id: 'em_1', to: ['guest@example.invalid'] } });

afterEach(() => {
  vi.unstubAllEnvs();
  h.coreTouched = 0;
  h.atelierTouched = 0;
});

describe('core route /api/webhooks/resend', () => {
  it('answers 503 without RESEND_WEBHOOK_SECRET and touches no database', async () => {
    vi.stubEnv('RESEND_WEBHOOK_SECRET', '');
    const { POST } = await import('@/app/api/webhooks/resend/route');
    const res = await POST(signed(BODY));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ outcome: 'not_configured' });
    expect(h.coreTouched).toBe(0);
  });

  it('refuses a request signed with another key (401) before touching the database', async () => {
    vi.stubEnv('RESEND_WEBHOOK_SECRET', SECRET);
    const { POST } = await import('@/app/api/webhooks/resend/route');
    const res = await POST(signed(BODY, randomBytes(24)));
    expect(res.status).toBe(401);
    expect(h.coreTouched).toBe(0);
  });

  it('a verified event with no reachable database fails closed (503), never 200', async () => {
    vi.stubEnv('RESEND_WEBHOOK_SECRET', SECRET);
    const { POST } = await import('@/app/api/webhooks/resend/route');
    const res = await POST(signed(BODY));
    expect(res.status).toBe(503);
    expect(h.coreTouched).toBe(1);
    expect(JSON.stringify(await res.json())).not.toContain('guest@example.invalid');
  });

  it('refuses an oversized declared body', async () => {
    vi.stubEnv('RESEND_WEBHOOK_SECRET', SECRET);
    const { POST } = await import('@/app/api/webhooks/resend/route');
    const req = new Request('https://x.example/api/webhooks/resend', { method: 'POST', headers: { 'content-length': String(10 * 1024 * 1024) }, body: '{}' });
    expect((await POST(req)).status).toBe(413);
  });
});

describe('Atelier route /api/atelier/webhooks/resend', () => {
  it('answers 503 while the Atelier has no webhook secret or database', async () => {
    vi.stubEnv('RESEND_WEBHOOK_SECRET', SECRET);
    const { POST } = await import('@/app/api/atelier/webhooks/resend/route');
    const res = await POST(signed(BODY));
    expect(res.status).toBe(503);
    expect(h.atelierTouched).toBe(0);
    expect(h.coreTouched).toBe(0);
  });
});
