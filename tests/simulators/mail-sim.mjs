/**
 * MAIL SIMULATOR — a Resend-shaped HTTP endpoint for the local test stack.
 *
 * Speaks `POST /emails` exactly as lib/atelier/email/transport.ts calls
 * Resend (bearer key, Idempotency-Key, JSON body with cid attachments) and
 * keeps every accepted message, so a test can read what a guest would
 * receive. A repeated Idempotency-Key returns the first id, as Resend does.
 * Reachable only on APP_ENV=local: config.ts refuses the URL anywhere else.
 *
 *   POST /__sim/reset · GET /__sim/messages · POST /__sim/mode { mode: 'success'|'server_error' }
 */
import http from 'node:http';
import { randomBytes } from 'node:crypto';

export function createMailSim() {
  const state = { messages: [], byKey: new Map(), mode: 'success' };
  const json = (res, status, body) => {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
    res.end(text);
  };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      if (req.url === '/__sim/reset') { state.messages = []; state.byKey.clear(); state.mode = 'success'; return json(res, 200, { ok: true }); }
      if (req.url === '/__sim/messages') return json(res, 200, state.messages);
      if (req.url === '/__sim/mode') { state.mode = JSON.parse(body || '{}').mode ?? 'success'; return json(res, 200, { ok: true }); }
      if (req.url !== '/emails' || req.method !== 'POST') return json(res, 404, { message: 'not found' });
      if (!/^Bearer re_test_/.test(req.headers.authorization ?? '')) return json(res, 401, { message: 'invalid key' });
      if (state.mode === 'server_error') return json(res, 500, { message: 'simulated' });
      const key = req.headers['idempotency-key'];
      if (key && state.byKey.has(key)) return json(res, 200, { id: state.byKey.get(key) });
      let mail;
      try { mail = JSON.parse(body); } catch { return json(res, 422, { message: 'invalid json' }); }
      if (!mail.from || !Array.isArray(mail.to) || !mail.subject || !mail.html) return json(res, 422, { message: 'missing fields' });
      const id = `sim_${randomBytes(8).toString('hex')}`;
      if (key) state.byKey.set(key, id);
      state.messages.push({ id, idempotencyKey: key ?? null, ...mail, at: Date.now() });
      return json(res, 200, { id });
    });
  });
  return {
    server,
    state,
    listen: (port = 0) => new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`))),
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}

export async function startMailSim(port = 0) {
  const sim = createMailSim();
  const url = await sim.listen(port);
  return { ...sim, url };
}
