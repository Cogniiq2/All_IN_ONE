/**
 * POST /api/internal/ops/ack (WP-G): n8n W3 reports a page delivered. Signed
 * (HMAC v2) or 401 with no body; records the page, never acknowledges or
 * resolves an incident.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDb } from './ops/fake-db';

const state = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>>, writes: [] as unknown[], calls: [] as unknown[] }));
vi.mock('@/lib/supabase/server', () => ({
  isSupabaseConfigured: () => true,
  supabaseAdmin: () => {
    const f = fakeDb({ rows: { bolagio_incidents: state.rows } });
    state.writes = f.writes;
    state.calls = f.calls;
    return f.db;
  },
}));

import { POST as ack } from '@/app/api/internal/ops/ack/route';
import { resetNonceCache } from '@/lib/n8n/signing';
import { v2Headers } from '@/lib/n8n/hmac';

const SECRET = 'a-long-random-internal-secret-value';
const PATH = '/api/internal/ops/ack';
const ID = '55555555-5555-4555-8555-555555555555';

async function call(body: string, sign = true, secret = SECRET) {
  const headers = sign ? { ...(await v2Headers(secret, 'POST', PATH, body, new Date())), 'content-type': 'application/json' } : { 'content-type': 'application/json' };
  return ack(new Request(`http://local${PATH}`, { method: 'POST', body, headers }) as never);
}

beforeEach(() => {
  resetNonceCache();
  state.rows = [{ id: ID, division: 'platform', resolved_at: null, acknowledged_at: null, pages_delivered: 0 }];
  state.writes = [];
  vi.stubEnv('N8N_INTERNAL_SECRET', SECRET);
  vi.stubEnv('APP_ENV', 'production');
});
afterEach(() => vi.unstubAllEnvs());

describe('POST /api/internal/ops/ack', () => {
  const body = JSON.stringify({ incidentId: ID, slot: 0, outcome: 'delivered', channel: 'email', workflowRef: 'exec-1' });

  it('refuses an unsigned or wrongly signed request with 401 and no body, before touching anything', async () => {
    for (const r of [await call(body, false), await call(body, true, 'wrong-secret-wrong-secret')]) {
      expect(r.status).toBe(401);
      expect(await r.text()).toBe('');
    }
    expect(state.writes).toEqual([]);
  });

  it('records a delivered page through the counting command, and writes nothing else to the incident', async () => {
    const r = await call(body);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ recorded: true, incident: 'open' });
    expect(state.calls).toEqual([expect.objectContaining({ name: 'bolagio_record_incident_page', args: expect.objectContaining({ p_incident_id: ID }) })]);
    expect((state.writes as Array<{ table: string }>).filter((w) => w.table === 'bolagio_incidents')).toEqual([]);
  });

  it('refuses a malformed body after authentication, and an unknown incident is 404', async () => {
    for (const bad of [
      '{',
      JSON.stringify({ incidentId: 'x', slot: 0, outcome: 'delivered', channel: 'email' }),
      JSON.stringify({ incidentId: ID, slot: 0, outcome: 'acknowledged', channel: 'email' }),
      JSON.stringify({ incidentId: ID, slot: 0, outcome: 'delivered', channel: 'ops@example.invalid' }),
    ]) {
      expect((await call(bad)).status).toBe(400);
    }
    state.rows = [];
    expect((await call(body)).status).toBe(404);
  });
});
