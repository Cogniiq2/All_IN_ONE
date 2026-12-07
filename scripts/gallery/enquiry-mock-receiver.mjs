#!/usr/bin/env node
/**
 * ══════════════════════════════════════════════════════════════════════════
 * GALERIE 26 — a local stand-in for the owners' n8n enquiry webhook.
 *
 * For local testing only (never deployed). It implements exactly what the
 * real receiver must do (docs/gallery-enquiry.md), so it doubles as the
 * reference for building the n8n workflow:
 *
 *   1. accept only POST + JSON;
 *   2. check the credential(s): `authorization: Bearer <token>` and/or the
 *      HMAC signature `v1=hex(HMAC-SHA256(secret, "v1:<ts>:<raw body>"))`
 *      with a timestamp no older than 5 minutes;
 *   3. drop a repeat by `id` (idempotency key) — answer it as accepted again;
 *   4. answer 200 {"accepted": true, "id": "<the enquiry id>"} only once the
 *      enquiry is safely stored / the notification is sent.
 *
 *   GALLERY_MOCK_TOKEN=tok GALLERY_MOCK_SECRET=sec node scripts/gallery/enquiry-mock-receiver.mjs [--port 8787] [--mode accept]
 *
 * Modes, to see how the website behaves when the receiver misbehaves:
 *   accept     the correct behaviour (default)
 *   immediate  200 "Workflow was started" without acknowledgement → website reports failure
 *   reject     500
 *   slow       answers after 10 s → the website's 8 s timeout → failure
 *   wrong-id   acknowledges another id → failure
 *
 * Then run the website locally with
 *   APP_ENV=local GALLERY_ENQUIRY_WEBHOOK_URL=http://127.0.0.1:8787/hook \
 *   GALLERY_ENQUIRY_WEBHOOK_TOKEN=tok GALLERY_ENQUIRY_WEBHOOK_SECRET=sec npx next start
 * It prints one line per request — the id, the work and the checks; never the enquirer's details.
 * ══════════════════════════════════════════════════════════════════════════
 */
import http from 'node:http';
import { createHmac, timingSafeEqual } from 'node:crypto';

const args = process.argv.slice(2);
const opt = (f, d) => (args.indexOf(f) >= 0 ? args[args.indexOf(f) + 1] : d);
const PORT = Number(opt('--port', '8787'));
const MODE = opt('--mode', 'accept');
const TOKEN = process.env.GALLERY_MOCK_TOKEN || '';
const SECRET = process.env.GALLERY_MOCK_SECRET || '';
const seen = new Set();

const eq = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

http
  .createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const reply = (status, body) => {
        res.writeHead(status, { 'content-type': typeof body === 'string' ? 'text/plain' : 'application/json' });
        res.end(typeof body === 'string' ? body : JSON.stringify(body));
      };
      if (req.method !== 'POST' || !String(req.headers['content-type']).startsWith('application/json')) return reply(405, 'POST application/json only');

      const checks = {};
      if (TOKEN) checks.token = eq(String(req.headers.authorization ?? ''), `Bearer ${TOKEN}`);
      if (SECRET) {
        const ts = String(req.headers['x-bolagio-timestamp'] ?? '');
        const sig = String(req.headers['x-bolagio-signature'] ?? '');
        const fresh = /^\d+$/.test(ts) && Math.abs(Date.now() / 1000 - Number(ts)) <= 300;
        const expected = `v1=${createHmac('sha256', SECRET).update(`v1:${ts}:${raw}`).digest('hex')}`;
        checks.signature = fresh && eq(sig, expected);
      }
      let payload;
      try {
        payload = JSON.parse(raw);
      } catch {
        return reply(400, 'invalid JSON');
      }
      const repeat = seen.has(payload.id);
      console.log(JSON.stringify({ at: new Date().toISOString(), mode: MODE, id: payload.id, type: payload.type, artwork: payload.artwork?.id ?? null, test: payload.test, checks, repeat }));
      if (Object.values(checks).some((ok) => !ok)) return reply(401, 'unauthorized');

      if (MODE === 'immediate') return reply(200, 'Workflow was started');
      if (MODE === 'reject') return reply(500, 'workflow error');
      if (MODE === 'wrong-id') return reply(200, { accepted: true, id: 'not-this-one' });
      const ack = () => {
        seen.add(payload.id); // a real workflow stores / notifies here, BEFORE acknowledging
        reply(200, { accepted: true, id: payload.id, ...(repeat ? { duplicate: true } : {}) });
      };
      if (MODE === 'slow') return void setTimeout(ack, 10_000);
      ack();
    });
  })
  .listen(PORT, '127.0.0.1', () => console.log(`Galerie 26 mock receiver on http://127.0.0.1:${PORT}/hook · mode ${MODE} · token ${TOKEN ? 'on' : 'off'} · signature ${SECRET ? 'on' : 'off'}`));
