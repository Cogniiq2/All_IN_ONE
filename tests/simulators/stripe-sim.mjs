/**
 * ══════════════════════════════════════════════════════════════════════════
 * STRIPE SIMULATOR — a controllable HTTP provider, not a function mock.
 *
 * Speaks the subset of Stripe's REST surface the adapter uses — form-encoded
 * requests, Idempotency-Key, `expand[]`, Stripe's error envelope — on a real
 * port, so the REAL official SDK (`stripe`, with its fetch client) and the
 * REAL `lib/payments/stripe/*` code run unmodified against it.
 *
 * Webhooks are signed exactly as Stripe signs them — header
 * `Stripe-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`
 * — so the SDK's own `constructEventAsync` verifies them. Nothing in the
 * application knows it is talking to a simulator.
 *
 * Modes per op (POST /__sim/mode { op, mode }):
 *   op ∈ create|retrieve|capture|cancel|refund
 *   success · timeout (never answers) · server_error (500) · unauthorized (401)
 *   · permission (403) · rate_limited (429) · not_found (404)
 *   · response_lost (the write takes effect, then the socket dies)
 *   · decline (capture: 402 card_error) · wrong_amount (capture: 100 short)
 *   · pending (refund: status pending)
 *
 *   node tests/simulators/stripe-sim.mjs [port]        standalone
 *   import { startStripeSim } from './stripe-sim.mjs'   in-process
 *
 * Control API (JSON):
 *   POST /__sim/reset
 *   POST /__sim/config   { webhookTarget, webhookSecret, autoWebhook: 'immediate'|'none', livemode }
 *   POST /__sim/mode     { op, mode }
 *   POST /__sim/confirm  { paymentIntentId, outcome: 'authorised'|'declined' }
 *                        what Stripe.js `confirmPayment` does in the browser
 *   POST /__sim/webhook  { type, paymentIntentId?, refundId?, chargeId?, count?, tamper?, staleSeconds?, livemode? }
 *   GET  /__sim/state
 *   GET  /__sim/calls
 *
 * Unreachable from a deployment: the client honours STRIPE_SIMULATOR_URL only
 * on APP_ENV=local in test mode, and the environment rules refuse it anywhere
 * else.
 * ══════════════════════════════════════════════════════════════════════════
 */

import http from 'node:http';
import { createHmac, randomBytes } from 'node:crypto';

const DEFAULT_MODES = { create: 'success', retrieve: 'success', capture: 'success', cancel: 'success', refund: 'success' };

export function createStripeSim() {
  const state = freshState();

  function freshState() {
    return {
      modes: { ...DEFAULT_MODES },
      config: { webhookTarget: null, webhookSecret: ['whsec', 'simulator', 'signing', 'secret'].join('_'), autoWebhook: 'immediate', livemode: false },
      intents: new Map(),
      charges: new Map(),
      refunds: new Map(),
      idempotency: new Map(),
      events: new Map(),
      deliveries: [],
      calls: [],
      counter: 0,
    };
  }

  const nextId = (prefix) => `${prefix}${String(++state.counter).padStart(6, '0')}${randomBytes(6).toString('hex')}`;
  const now = () => Math.floor(Date.now() / 1000);

  function json(res, status, body) {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), 'request-id': `req_sim${state.counter}` });
    res.end(text);
  }
  function stripeError(res, status, type, code, extra = {}) {
    json(res, status, { error: { type, code, message: `simulated ${code ?? type}`, ...extra } });
  }

  function failure(mode, req, res) {
    switch (mode) {
      case 'timeout': return true;
      case 'server_error': stripeError(res, 500, 'api_error', undefined); return true;
      case 'unauthorized': stripeError(res, 401, 'invalid_request_error', undefined); return true;
      case 'permission': stripeError(res, 403, 'invalid_request_error', 'secret_key_required'); return true;
      case 'rate_limited': stripeError(res, 429, 'invalid_request_error', 'rate_limit'); return true;
      case 'not_found': stripeError(res, 404, 'invalid_request_error', 'resource_missing'); return true;
      default: return false;
    }
  }

  /* ── Views ──────────────────────────────────────────────────────────── */

  function chargeView(charge, expandRefunds) {
    const refunds = Array.from(state.refunds.values()).filter((r) => r.charge === charge.id);
    return {
      id: charge.id, object: 'charge', amount: charge.amount, amount_captured: charge.amount,
      amount_refunded: refunds.filter((r) => r.status === 'succeeded').reduce((n, r) => n + r.amount, 0),
      currency: charge.currency, payment_intent: charge.payment_intent, status: 'succeeded', captured: true,
      ...(expandRefunds ? { refunds: { object: 'list', data: refunds.map(refundView), has_more: false } } : {}),
    };
  }
  function intentView(pi, expand = []) {
    const charge = pi.latest_charge ? state.charges.get(pi.latest_charge) : null;
    const expandCharge = expand.some((e) => e === 'latest_charge' || e.startsWith('latest_charge.'));
    return {
      id: pi.id, object: 'payment_intent', status: pi.status, amount: pi.amount,
      amount_capturable: pi.status === 'requires_capture' ? pi.amount : 0,
      amount_received: pi.status === 'succeeded' ? pi.amount_received : 0,
      currency: pi.currency, capture_method: 'manual', client_secret: pi.client_secret,
      metadata: pi.metadata, description: pi.description, livemode: state.config.livemode,
      allowed_payment_method_types: pi.allowed_payment_method_types, payment_method_types: ['card'],
      last_payment_error: pi.last_payment_error ?? null, cancellation_reason: pi.cancellation_reason ?? null,
      latest_charge: charge ? (expandCharge ? chargeView(charge, expand.includes('latest_charge.refunds')) : charge.id) : null,
      created: pi.created,
    };
  }
  function refundView(r) {
    return { id: r.id, object: 'refund', amount: r.amount, currency: r.currency, charge: r.charge, payment_intent: r.payment_intent, status: r.status, created: r.created, metadata: r.metadata ?? {} };
  }

  /* ── Webhooks ───────────────────────────────────────────────────────── */

  function buildEvent(type, object, livemode = state.config.livemode) {
    const event = { id: nextId('evt_'), object: 'event', api_version: '2026-11-18.endive', created: now(), livemode, type, data: { object } };
    state.events.set(event.id, event);
    return event;
  }
  function sign(payload, t) {
    return createHmac('sha256', state.config.webhookSecret).update(`${t}.${payload}`, 'utf8').digest('hex');
  }
  async function deliver(event, { tamper = false, staleSeconds = 0 } = {}) {
    const target = state.config.webhookTarget;
    if (!target) {
      state.deliveries.push({ eventId: event.id, type: event.type, delivered: false, reason: 'no target' });
      return { delivered: false };
    }
    const payload = JSON.stringify(event);
    const t = now() - staleSeconds;
    const signature = `t=${t},v1=${tamper ? sign(payload + ' ', t) : sign(payload, t)}`;
    try {
      const response = await fetch(target, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': signature }, body: payload });
      const record = { eventId: event.id, type: event.type, delivered: true, status: response.status, tamper };
      state.deliveries.push(record);
      return record;
    } catch (cause) {
      const record = { eventId: event.id, type: event.type, delivered: false, reason: String(cause) };
      state.deliveries.push(record);
      return record;
    }
  }
  function auto(type, object) {
    const event = buildEvent(type, object);
    if (state.config.autoWebhook === 'immediate') setTimeout(() => void deliver(event), 5);
    return event;
  }

  /* ── The provider surface ───────────────────────────────────────────── */

  async function handle(req, res) {
    const url = new URL(req.url, 'http://sim');
    const body = await readBody(req);
    const form = url.pathname.startsWith('/__sim/') ? {} : parseForm(body);
    const query = parseForm(url.search.slice(1));
    const idemKey = req.headers['idempotency-key'] ?? null;
    state.calls.push({ method: req.method, path: url.pathname, idempotencyKey: idemKey, form, query, at: Date.now() });

    if (url.pathname.startsWith('/__sim/')) return control(url, res, body);

    const auth = req.headers.authorization ?? '';
    if (!/^Bearer (sk|rk)_test_/.test(auth)) return stripeError(res, 401, 'invalid_request_error', undefined);

    // Stripe's idempotency: same key + same path → the first response, replayed.
    const idemSlot = idemKey ? `${req.method} ${url.pathname} ${idemKey}` : null;
    if (idemSlot && state.idempotency.has(idemSlot)) {
      const replay = state.idempotency.get(idemSlot);
      return json(res, replay.status, replay.body());
    }
    const remember = (status, body) => { if (idemSlot) state.idempotency.set(idemSlot, { status, body }); };

    if (url.pathname === '/v1/payment_intents' && req.method === 'POST') {
      const mode = state.modes.create;
      if (failure(mode, req, res)) return;
      const amount = Number(form.amount);
      if (!Number.isInteger(amount) || amount <= 0) return stripeError(res, 400, 'invalid_request_error', 'parameter_invalid_integer');
      if (form.capture_method !== 'manual') return stripeError(res, 400, 'invalid_request_error', 'parameter_invalid_empty', { param: 'capture_method' });
      const id = nextId('pi_');
      const pi = {
        id, status: 'requires_payment_method', amount, currency: String(form.currency ?? '').toLowerCase(),
        client_secret: `${id}_secret_${randomBytes(8).toString('hex')}`, metadata: form.metadata ?? {}, description: form.description ?? null,
        allowed_payment_method_types: form.allowed_payment_method_types ?? null, latest_charge: null, created: now(),
      };
      state.intents.set(id, pi);
      remember(200, () => intentView(pi));
      if (mode === 'response_lost') return req.socket.destroy();
      return json(res, 200, intentView(pi));
    }

    const piMatch = /^\/v1\/payment_intents\/([^/]+)(\/capture|\/cancel)?$/.exec(url.pathname);
    if (piMatch) {
      const pi = state.intents.get(decodeURIComponent(piMatch[1]));
      const action = piMatch[2];

      if (!action && req.method === 'GET') {
        if (failure(state.modes.retrieve, req, res)) return;
        if (!pi) return stripeError(res, 404, 'invalid_request_error', 'resource_missing');
        return json(res, 200, intentView(pi, query.expand ?? []));
      }

      if (action === '/capture' && req.method === 'POST') {
        const mode = state.modes.capture;
        if (failure(mode, req, res)) return;
        if (!pi) return stripeError(res, 404, 'invalid_request_error', 'resource_missing');
        if (pi.status !== 'requires_capture') return stripeError(res, 400, 'invalid_request_error', 'payment_intent_unexpected_state');
        if (mode === 'decline') {
          pi.status = 'requires_payment_method';
          pi.last_payment_error = { type: 'card_error', code: 'card_declined', decline_code: 'generic_decline' };
          auto('payment_intent.payment_failed', intentView(pi));
          return stripeError(res, 402, 'card_error', 'card_declined', { decline_code: 'generic_decline' });
        }
        const charge = { id: nextId('ch_'), amount: mode === 'wrong_amount' ? pi.amount - 100 : pi.amount, currency: pi.currency, payment_intent: pi.id };
        state.charges.set(charge.id, charge);
        pi.status = 'succeeded';
        pi.amount_received = charge.amount;
        pi.latest_charge = charge.id;
        auto('payment_intent.succeeded', intentView(pi));
        remember(200, () => intentView(pi));
        if (mode === 'response_lost') return req.socket.destroy();
        return json(res, 200, intentView(pi));
      }

      if (action === '/cancel' && req.method === 'POST') {
        const mode = state.modes.cancel;
        if (failure(mode, req, res)) return;
        if (!pi) return stripeError(res, 404, 'invalid_request_error', 'resource_missing');
        if (pi.status === 'succeeded' || pi.status === 'canceled') return stripeError(res, 400, 'invalid_request_error', 'payment_intent_unexpected_state');
        pi.status = 'canceled';
        pi.cancellation_reason = form.cancellation_reason ?? null;
        auto('payment_intent.canceled', intentView(pi));
        remember(200, () => intentView(pi));
        if (mode === 'response_lost') return req.socket.destroy();
        return json(res, 200, intentView(pi));
      }
    }

    if (url.pathname === '/v1/refunds' && req.method === 'POST') {
      const mode = state.modes.refund;
      if (failure(mode, req, res)) return;
      const charge = state.charges.get(form.charge);
      if (!charge) return stripeError(res, 404, 'invalid_request_error', 'resource_missing');
      const amount = form.amount === undefined ? charge.amount : Number(form.amount);
      const already = Array.from(state.refunds.values()).filter((r) => r.charge === charge.id && r.status !== 'failed').reduce((n, r) => n + r.amount, 0);
      if (already + amount > charge.amount) return stripeError(res, 400, 'invalid_request_error', 'amount_too_large');
      const refund = { id: nextId('re_'), amount, currency: charge.currency, charge: charge.id, payment_intent: charge.payment_intent, status: mode === 'pending' ? 'pending' : 'succeeded', created: now(), metadata: form.metadata };
      state.refunds.set(refund.id, refund);
      auto('refund.created', refundView(refund));
      remember(200, () => refundView(refund));
      if (mode === 'response_lost') return req.socket.destroy();
      return json(res, 200, refundView(refund));
    }

    return stripeError(res, 404, 'invalid_request_error', 'resource_missing');
  }

  async function control(url, res, body) {
    const parsed = safeParse(body) ?? {};
    switch (url.pathname) {
      case '/__sim/reset': {
        const fresh = freshState();
        for (const key of Object.keys(fresh)) state[key] = fresh[key];
        return json(res, 200, { ok: true });
      }
      case '/__sim/config':
        Object.assign(state.config, parsed);
        return json(res, 200, { ok: true });
      case '/__sim/mode':
        if (!(parsed.op in state.modes)) return json(res, 400, { error: 'unknown op' });
        state.modes[parsed.op] = parsed.mode;
        return json(res, 200, { ok: true, modes: state.modes });
      case '/__sim/confirm': {
        // Stripe.js confirmPayment, as the guest's browser would run it.
        const pi = state.intents.get(parsed.paymentIntentId);
        if (!pi) return json(res, 404, { error: 'no such payment intent' });
        if (pi.status !== 'requires_payment_method' && pi.status !== 'requires_confirmation') return json(res, 409, { error: `cannot confirm from ${pi.status}` });
        if (parsed.outcome === 'declined') {
          pi.last_payment_error = { type: 'card_error', code: 'card_declined', decline_code: 'insufficient_funds' };
          auto('payment_intent.payment_failed', intentView(pi));
        } else {
          pi.status = 'requires_capture';
          pi.last_payment_error = null;
          auto('payment_intent.amount_capturable_updated', intentView(pi));
        }
        return json(res, 200, { ok: true, paymentIntent: intentView(pi) });
      }
      case '/__sim/webhook': {
        let object;
        if (parsed.refundId) {
          const r = state.refunds.get(parsed.refundId);
          if (!r) return json(res, 404, { error: 'no such refund' });
          object = refundView(r);
        } else if (parsed.type?.startsWith('charge.dispute.')) {
          const charge = state.charges.get(parsed.chargeId);
          if (!charge) return json(res, 404, { error: 'no such charge' });
          object = { id: nextId('dp_'), object: 'dispute', amount: charge.amount, currency: charge.currency, charge: charge.id, payment_intent: charge.payment_intent, status: 'needs_response', reason: 'fraudulent', created: now() };
        } else if (parsed.paymentIntentId) {
          const pi = state.intents.get(parsed.paymentIntentId);
          if (!pi) return json(res, 404, { error: 'no such payment intent' });
          object = intentView(pi);
        } else if (parsed.object) {
          object = parsed.object;
        } else {
          return json(res, 400, { error: 'paymentIntentId, refundId, chargeId or object required' });
        }
        const event = buildEvent(parsed.type, object, parsed.livemode ?? state.config.livemode);
        const records = [];
        for (let i = 0; i < (parsed.count ?? 1); i += 1) {
          records.push(await deliver(event, { tamper: parsed.tamper === true, staleSeconds: parsed.staleSeconds ?? 0 }));
        }
        return json(res, 200, { ok: true, event, deliveries: records });
      }
      case '/__sim/state':
        return json(res, 200, {
          modes: state.modes,
          intents: Array.from(state.intents.values()).map((pi) => intentView(pi)),
          charges: Array.from(state.charges.values()),
          refunds: Array.from(state.refunds.values()).map(refundView),
          events: Array.from(state.events.values()).map((e) => ({ id: e.id, type: e.type })),
          deliveries: state.deliveries,
        });
      case '/__sim/calls':
        return json(res, 200, state.calls);
      default:
        return json(res, 404, { error: 'unknown control' });
    }
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((cause) => json(res, 500, { error: { type: 'api_error', message: String(cause) } }));
  });

  return {
    server,
    state,
    listen: (port = 0) => new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`))),
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}

export async function startStripeSim(port = 0) {
  const sim = createStripeSim();
  const url = await sim.listen(port);
  return { ...sim, url };
}

/* ── Helpers ─────────────────────────────────────────────────────────── */

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(''));
  });
}
function safeParse(text) {
  try { return text ? JSON.parse(text) : null; } catch { return null; }
}

/**
 * Stripe's form encoding: `a=1&metadata[reference]=X&expand[0]=y&list[]=z`.
 * Decoded into nested objects and arrays — enough for every call the adapter makes.
 */
export function parseForm(text) {
  const out = {};
  if (!text) return out;
  for (const pair of text.split('&')) {
    if (!pair) continue;
    const [rawKey, rawValue = ''] = pair.split('=');
    const key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
    const value = decodeURIComponent(rawValue.replace(/\+/g, ' '));
    const path = [key.split('[')[0], ...Array.from(key.matchAll(/\[([^\]]*)\]/g), (m) => m[1])];
    let node = out;
    for (let i = 0; i < path.length; i += 1) {
      const segment = path[i];
      const last = i === path.length - 1;
      const nextIsIndex = !last && (path[i + 1] === '' || /^\d+$/.test(path[i + 1]));
      if (Array.isArray(node)) {
        const index = segment === '' ? node.length : Number(segment);
        if (last) node[index] = value;
        else node = node[index] ??= nextIsIndex ? [] : {};
      } else if (last) {
        node[segment] = value;
      } else {
        node = node[segment] ??= nextIsIndex ? [] : {};
      }
    }
  }
  return out;
}

if (process.argv[1] && process.argv[1].endsWith('stripe-sim.mjs')) {
  const port = Number(process.argv[2] ?? 0);
  startStripeSim(port).then((sim) => console.log(`stripe-sim listening on ${sim.url}`));
}
