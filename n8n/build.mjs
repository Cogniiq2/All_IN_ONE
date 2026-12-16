#!/usr/bin/env node
/**
 * BoLaGio n8n package — deterministic workflow generator.
 *
 * The target inventory (docs/platform-audit/04-target-architecture.md §4.4.2):
 *   W1 Ops Event Pump   claims ops-audience outbox rows only (HMAC v2)
 *   W2 Cleaning Routing turnover work item, no guest name
 *   W3 Alert Router     incidents and staff alerts; P0 repeats until acknowledged in Control
 *   W4 Watchdog         signed health poll every 5 min; two consecutive failures = down
 *   W5 Digest           07:30 Europe/Berlin daily, plus the weekly digest on Mondays
 *   W6 Error Handler    n8n's own failures
 * Guest Message is retired (n8n/retired/): the application sends guest email.
 *
 *   node n8n/build.mjs              writes n8n/workflows/*.json
 *   node n8n/build.mjs --out DIR    writes the same files into DIR
 *
 * Every workflow is described in plain JavaScript below and serialised with
 * stable ids (derived from names), fixed positions and no timestamps, so the
 * committed JSON is regenerable byte for byte. No dependencies.
 *
 * Isolation on the shared Cogniiq/BoLaGio instance: every workflow name starts
 * with "BoLaGio ·", carries the tag "bolagio", reads only BOLAGIO_* variables,
 * references only credentials named "BoLaGio …", and reports errors to the
 * BoLaGio error workflow. Nothing here touches a Cogniiq resource.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// ─────────────────────────────────────────────────────────────────────────────
// Deterministic identifiers
// ─────────────────────────────────────────────────────────────────────────────

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** 16-character n8n workflow id derived from the workflow name. */
function workflowId(name) {
  const digest = createHash('sha256').update('bolagio-workflow:' + name).digest();
  let id = '';
  for (let i = 0; i < 16; i += 1) id += ALPHABET[digest[i] % ALPHABET.length];
  return id;
}

/** UUID-shaped node id derived from workflow name + node name. */
function nodeId(workflowName, nodeName) {
  const h = createHash('sha256').update('bolagio-node:' + workflowName + ':' + nodeName).digest('hex');
  const variant = ['8', '9', 'a', 'b'][parseInt(h[16], 16) % 4];
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-' + variant + h.slice(17, 20) + '-' + h.slice(20, 32);
}

/** UUID-shaped id for a condition inside a Switch / If node. */
function conditionId(workflowName, nodeName, index) {
  return nodeId(workflowName, nodeName + '#condition#' + index);
}

/** Placeholder credential id; n8n resolves the credential by NAME on import. */
function credentialPlaceholderId(name) {
  return workflowId('credential:' + name);
}

// ─────────────────────────────────────────────────────────────────────────────
// Workflow names, ids, environment
// ─────────────────────────────────────────────────────────────────────────────

const NAMES = {
  pump: 'BoLaGio · Ops Event Pump',
  cleaning: 'BoLaGio · Cleaning Routing',
  alert: 'BoLaGio · Alert Router',
  watchdog: 'BoLaGio · Watchdog',
  digest: 'BoLaGio · Digest',
  error: 'BoLaGio · Error Handler',
};

const IDS = Object.fromEntries(Object.entries(NAMES).map(([key, name]) => [key, workflowId(name)]));

const FILES = {
  pump: 'bolagio-w1-ops-event-pump.json',
  cleaning: 'bolagio-w2-cleaning-routing.json',
  alert: 'bolagio-w3-alert-router.json',
  watchdog: 'bolagio-w4-watchdog.json',
  digest: 'bolagio-w5-digest.json',
  error: 'bolagio-w6-error-handler.json',
};

const SMTP_CREDENTIAL = { smtp: { id: credentialPlaceholderId('BoLaGio SMTP'), name: 'BoLaGio SMTP' } };

const WORKER = 'n8n-bolagio';
const CLAIM_LIMIT = 20;

/**
 * The backend origin each package may talk to — pinned (04 §4.4.2 "base URL
 * pinned by a repo test"). The client refuses to sign a request for any other
 * origin, so a production workflow pointed at staging (or the reverse) stops
 * instead of carrying production signatures elsewhere. tests/n8n-workflows.test.ts
 * holds this value to SITE_URL in lib/content/brand.ts, and the staging copy
 * (n8n/build-staging.mjs) to the staging Worker's PUBLIC_ORIGIN in wrangler.jsonc.
 */
const PINNED_ORIGIN = 'https://bolagio-residences.de';

// ─────────────────────────────────────────────────────────────────────────────
// Shared Code-node JavaScript.
//
// The blocks below are copied verbatim into every workflow that needs them.
// They are written with String.raw and plain concatenation (no template
// interpolation) so that what is committed is exactly what n8n runs.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The signed request to the BoLaGio internal API — HMAC v2 (E-11). Identical
 * text in every workflow. The body STRING is built by the caller, signed here,
 * and handed to n8n's HTTP helper unchanged.
 */
const SIGNED_REQUEST = String.raw`// ═══ BoLaGio internal API client — identical in every "BoLaGio ·" workflow ═══
// HMAC v2 (docs/n8n-booking-contract.md §2): HMAC-SHA256 over
//   "v2:<unix seconds>:<nonce>:<METHOD>:<path?query>:<hex sha256(raw body)>"
// headers x-bolagio-timestamp, x-bolagio-nonce, x-bolagio-signature: v2=<hex>.
// The body string is built once, signed, and sent unchanged. A GET hashes "".
// Requires: NODE_FUNCTION_ALLOW_BUILTIN to include "crypto", env access in Code nodes.
const crypto = require('crypto');
const helpers = this.helpers;
const BOLAGIO_PINNED_ORIGIN = '` + PINNED_ORIGIN + String.raw`';

function bolagioConfig() {
  const site = String($env.BOLAGIO_SITE_URL || '').replace(new RegExp('/+$'), '');
  const secret = String($env.BOLAGIO_N8N_INTERNAL_SECRET || '');
  if (!site) throw new Error('BOLAGIO_SITE_URL is not set (expected ' + BOLAGIO_PINNED_ORIGIN + ')');
  if (site !== BOLAGIO_PINNED_ORIGIN) throw new Error('BOLAGIO_SITE_URL is not the pinned origin of this package (' + BOLAGIO_PINNED_ORIGIN + ')');
  if (!secret) throw new Error('BOLAGIO_N8N_INTERNAL_SECRET is not set');
  return { site, secret };
}

function bolagioSignature(secret, timestamp, nonce, method, pathAndQuery, rawBody) {
  const bodyHash = crypto.createHash('sha256').update(rawBody, 'utf8').digest('hex');
  const canonical = 'v2:' + timestamp + ':' + nonce + ':' + method + ':' + pathAndQuery + ':' + bodyHash;
  return 'v2=' + crypto.createHmac('sha256', secret).update(canonical).digest('hex');
}

async function bolagioRequest(method, path, rawBody, timeoutMs) {
  const config = bolagioConfig();
  const verb = String(method).toUpperCase();
  const body = verb === 'GET' ? '' : String(rawBody);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = crypto.randomBytes(18).toString('base64url');
  const headers = {
    'x-bolagio-timestamp': timestamp,
    'x-bolagio-nonce': nonce,
    'x-bolagio-signature': bolagioSignature(config.secret, timestamp, nonce, verb, path, body),
    accept: 'application/json',
  };
  const options = {
    method: verb,
    url: config.site + path,
    headers: headers,
    returnFullResponse: true,
    ignoreHttpStatusErrors: true,
    timeout: timeoutMs || 20000,
  };
  if (verb !== 'GET') {
    headers['content-type'] = 'application/json';
    options.body = body;
    options.json = false;
  }
  const response = await helpers.httpRequest(options);
  const status = Number(response.statusCode);
  let data = response.body;
  if (typeof data === 'string') {
    if (data.length === 0) data = null;
    else { try { data = JSON.parse(data); } catch (err) { data = { raw: data.slice(0, 200) }; } }
  }
  if (data === undefined) data = null;
  return { status: status, data: data };
}

function bolagioExpect(result, path) {
  if (result.status === 401) throw new Error('BoLaGio ' + path + ': 401 (secret mismatch, clock skew over 120 s, path or body mismatch, or replay)');
  if (result.status < 200 || result.status >= 300) throw new Error('BoLaGio ' + path + ': HTTP ' + result.status);
  return result.data;
}
// ═══ end of shared client ═══
`;

/** Error text hygiene: strip e-mail addresses, cap the length. Identical everywhere. */
const REDACT = String.raw`// Error text never carries guest data: e-mail addresses are masked, length capped.
function redact(text) {
  const raw = text === undefined || text === null ? '' : (typeof text === 'string' ? text : (text.message || JSON.stringify(text)));
  return String(raw).replace(new RegExp('[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}', 'g'), '[email]').slice(0, 400);
}
`;

/** Transport resolution: unset → disabled; unknown value → error (never a silent skip). */
function transportResolver(variable, allowed) {
  return String.raw`function resolveTransport() {
  const value = String($env.` + variable + String.raw` || 'disabled').trim().toLowerCase();
  const allowed = ` + JSON.stringify(allowed) + String.raw`;
  if (!allowed.includes(value)) throw new Error('` + variable + String.raw` has an unsupported value; expected one of ' + allowed.join(', '));
  return value;
}
`;
}

/** Alert → generic webhook payload (Slack / Teams / Discord incoming webhooks). Identical text in both alert paths. */
const ALERT_FORMATTER = String.raw`// Generic incoming-webhook payload: "text" is read by Slack and Teams, "content" by Discord.
// Alert bodies carry a booking reference and a code — never guest data.
function formatAlert(alert) {
  const level = String(alert.level || 'HIGH').toUpperCase();
  const environment = String(alert.environment || $env.BOLAGIO_ENVIRONMENT || 'unknown');
  const lines = ['[' + environment + '] ' + level + ' · ' + alert.code + ' — ' + alert.title];
  if (alert.detail) lines.push(String(alert.detail));
  if (alert.reference) lines.push('Reference: ' + alert.reference);
  const text = lines.join('\n');
  return {
    level: level,
    code: String(alert.code),
    title: String(alert.title),
    detail: alert.detail ? String(alert.detail) : undefined,
    reference: alert.reference ? String(alert.reference) : undefined,
    environment: environment,
    source: 'bolagio-n8n',
    text: text,
    content: text,
  };
}
`;

// ─────────────────────────────────────────────────────────────────────────────
// Node builders
// ─────────────────────────────────────────────────────────────────────────────

function makeBuilder(workflowName) {
  const nodes = [];
  const connections = {};

  function add(name, type, typeVersion, parameters, position, extra = {}) {
    const node = { parameters, id: nodeId(workflowName, name), name, type, typeVersion, position };
    if (extra.credentials) node.credentials = extra.credentials;
    if (extra.onError) node.onError = extra.onError;
    // Delivery nodes retry three times before their error becomes an item (04 §4.4.2).
    if (extra.retry) Object.assign(node, { retryOnFail: true, maxTries: 3, waitBetweenTries: 2000 });
    if (extra.notes) node.notes = extra.notes;
    nodes.push(node);
    return name;
  }

  function connect(from, to, fromIndex = 0, toIndex = 0) {
    const entry = (connections[from] ??= { main: [] });
    while (entry.main.length <= fromIndex) entry.main.push([]);
    entry.main[fromIndex].push({ node: to, type: 'main', index: toIndex });
  }

  const code = (name, jsCode, position, mode = 'runOnceForAllItems', extra = {}) =>
    add(name, 'n8n-nodes-base.code', 2, { mode, jsCode }, position, extra);

  const noOp = (name, position) => add(name, 'n8n-nodes-base.noOp', 1, {}, position);

  /** mode 'once' hands all items to one sub-execution; 'each' starts one per item. */
  const executeWorkflow = (name, targetId, position, mode = 'once') =>
    add(
      name,
      'n8n-nodes-base.executeWorkflow',
      1.1,
      {
        workflowId: { __rl: true, mode: 'id', value: targetId },
        mode,
        options: { waitForSubWorkflow: true },
      },
      position,
      { onError: 'continueRegularOutput' }
    );

  const subWorkflowTrigger = (name, position) =>
    add(name, 'n8n-nodes-base.executeWorkflowTrigger', 1.1, { inputSource: 'passthrough' }, position);

  const schedule = (name, interval, position) =>
    add(name, 'n8n-nodes-base.scheduleTrigger', 1.2, { rule: { interval: [interval] } }, position);

  /** A cron schedule; the workflow's timezone setting (Europe/Berlin) applies. */
  const cron = (name, expression, position) =>
    add(name, 'n8n-nodes-base.scheduleTrigger', 1.2, { rule: { interval: [{ field: 'cronExpression', expression }] } }, position);

  /** A string-equals Switch on `$json.<field>` with named outputs and a fallback "extra" output. */
  function stringSwitch(name, field, outputs, position) {
    const values = outputs.map((value, index) => ({
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            id: conditionId(workflowName, name, index),
            leftValue: '={{ $json.' + field + ' }}',
            rightValue: value,
            operator: { type: 'string', operation: 'equals' },
          },
        ],
        combinator: 'and',
      },
      renameOutput: true,
      outputKey: value,
    }));
    return add(
      name,
      'n8n-nodes-base.switch',
      3.2,
      { rules: { values }, options: { fallbackOutput: 'extra' } },
      position
    );
  }

  function ifEquals(name, field, value, position) {
    return add(
      name,
      'n8n-nodes-base.if',
      2.2,
      {
        conditions: {
          options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
          conditions: [
            {
              id: conditionId(workflowName, name, 0),
              leftValue: '={{ $json.' + field + ' }}',
              rightValue: value,
              operator: { type: 'string', operation: 'equals' },
            },
          ],
          combinator: 'and',
        },
        options: {},
      },
      position
    );
  }

  /** HTTP POST of `$json.<field>` as JSON to `$env.<urlVariable>`; errors become items. */
  function jsonWebhook(name, urlVariable, field, position) {
    return add(
      name,
      'n8n-nodes-base.httpRequest',
      4.2,
      {
        method: 'POST',
        url: '={{ $env.' + urlVariable + ' }}',
        sendHeaders: true,
        headerParameters: { parameters: [{ name: 'content-type', value: 'application/json' }] },
        sendBody: true,
        contentType: 'json',
        specifyBody: 'json',
        jsonBody: '={{ JSON.stringify($json.' + field + ') }}',
        options: { timeout: 15000 },
      },
      position,
      { onError: 'continueRegularOutput', retry: true }
    );
  }

  function email(name, params, position) {
    return add(
      name,
      'n8n-nodes-base.emailSend',
      2.1,
      { fromEmail: '={{ $env.BOLAGIO_MAIL_FROM }}', options: { appendAttribution: false }, ...params },
      position,
      { credentials: SMTP_CREDENTIAL, onError: 'continueRegularOutput', retry: true }
    );
  }

  /** Transport switch: rule 0 is always "disabled"; the fallback output is wired to the same node as "disabled". */
  function transportSwitch(name, transports, position) {
    if (transports[0] !== 'disabled') throw new Error('transport switch must list disabled first');
    return stringSwitch(name, 'transport', transports, position);
  }

  function wireTransportFallback(switchName, transports, disabledTarget) {
    connect(switchName, disabledTarget, transports.length, 0); // the "extra" fallback output
  }

  return {
    add, connect, code, noOp, executeWorkflow, subWorkflowTrigger, schedule, cron, stringSwitch, ifEquals,
    jsonWebhook, email, transportSwitch, wireTransportFallback,
    build(extraSettings = {}) {
      return { nodes, connections, extraSettings };
    },
  };
}

/**
 * Workflow settings. Every workflow reports to W6 except W6 itself; executions
 * with errors are always kept; successful ones are kept except where noted
 * (W4 polls every five minutes and keeps only failures). How LONG executions
 * are kept (errors 30 days, success 7 days) is the instance's
 * EXECUTIONS_DATA_MAX_AGE / pruning setting — see n8n/README.md §5.
 */
function finish(name, id, built, { errorWorkflow = IDS.error, saveSuccess = 'all' } = {}) {
  const settings = {
    executionOrder: 'v1',
    timezone: 'Europe/Berlin',
    saveDataErrorExecution: 'all',
    saveDataSuccessExecution: saveSuccess,
    saveManualExecutions: false,
    saveExecutionProgress: false,
    ...built.extraSettings,
  };
  if (errorWorkflow) settings.errorWorkflow = errorWorkflow;
  return {
    name,
    nodes: built.nodes,
    connections: built.connections,
    settings,
    tags: [{ name: 'bolagio' }],
    id,
    active: false,
    pinData: {},
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// W1 · Ops Event Pump — claims the `ops` audience only (lib/n8n/audience.ts)
// ─────────────────────────────────────────────────────────────────────────────

const CLEANING_ACTIONS = {
  'cleaning.required': 'upsert',
  'cleaning.rescheduled': 'upsert',
  'cleaning.cancelled': 'cancel',
};
const ALERT_TYPES = [
  'booking.paid_unfinalized',
  'booking.manual_review_required',
  'booking.release_failed',
  'booking.cancellation_requested',
  'payment.refunded',
  'payment.failed',
  'invoice.required',
  'enquiry.sla_due',
];
const SILENT_TYPES = ['booking.held', 'payment.order_created', 'payment.completed', 'booking.cancelled', 'booking.expired'];
/** Families matched on the part before the first dot (lib/n8n/audience.ts OPS_EVENT_FAMILIES). */
const FAMILY_ROUTES = { incident: 'alert', turnover: 'cleaning' };

const ROUTES = ['cleaning', 'alert', 'silent', 'unsupported'];

const CLAIM_CODE =
  SIGNED_REQUEST +
  String.raw`
// Claim a batch of OPS events. The claim is a five-minute LEASE, not a removal: an
// execution that dies mid-batch leaves rows whose lease lapses, and the next claim
// picks them up. audience 'ops' makes the backend serve turnovers, incidents, enquiry
// deadlines and staff alerts ONLY — guest-message events never reach n8n.
const WORKER = '` + WORKER + String.raw`';
const body = JSON.stringify({ action: 'claim', worker: WORKER, limit: ` + String(CLAIM_LIMIT) + String.raw`, audience: 'ops' });
const claimed = bolagioExpect(await bolagioRequest('POST', '/api/internal/outbox', body), '/api/internal/outbox');
const events = claimed && Array.isArray(claimed.events) ? claimed.events : [];
// One item per event; no events → no items → the rest of the workflow does not run.
return events.map(function (event) {
  return { json: {
    eventId: String(event.id),
    type: String(event.type),
    version: Number(event.version),
    reference: event.reference === undefined ? null : event.reference,
    occurredAt: event.occurredAt,
    attempt: Number(event.attempt || 1),
    payload: event.payload && typeof event.payload === 'object' ? event.payload : {},
    worker: WORKER,
  } };
});
`;

const CLASSIFY_CODE = String.raw`// Decide what an event means. Only known (type, version 1) pairs of the ops audience
// get a route; everything else — a guest-message event included, should the API ever
// serve one — is refused explicitly and dead-letters visibly.
const CLEANING_ACTIONS = ` + JSON.stringify(CLEANING_ACTIONS, null, 2) + String.raw`;
const ALERT_TYPES = ` + JSON.stringify(ALERT_TYPES) + String.raw`;
const SILENT_TYPES = ` + JSON.stringify(SILENT_TYPES) + String.raw`;
const FAMILY_ROUTES = ` + JSON.stringify(FAMILY_ROUTES) + String.raw`;

const event = $input.item.json;
const type = String(event.type || '');
const family = type.split('.')[0];
let route = 'unsupported';
let cleaningAction = null;

if (event.version === 1) {
  if (Object.prototype.hasOwnProperty.call(CLEANING_ACTIONS, type)) { cleaningAction = CLEANING_ACTIONS[type]; route = 'cleaning'; }
  else if (ALERT_TYPES.includes(type)) route = 'alert';
  else if (SILENT_TYPES.includes(type)) route = 'silent';
  else if (Object.prototype.hasOwnProperty.call(FAMILY_ROUTES, family) && new RegExp('^[a-z]+\\.[a-z_]+$').test(type)) {
    route = FAMILY_ROUTES[family];
    if (route === 'cleaning') cleaningAction = type.endsWith('.cancelled') ? 'cancel' : 'upsert';
  }
}

return { json: Object.assign({}, event, { route: route, cleaningAction: cleaningAction }) };
`;

const SILENT_CODE = String.raw`// Acknowledged without side effects: the event is informational for n8n.
const event = $input.first().json;
return [{ json: { eventId: event.eventId, ok: true, outcome: 'silent', type: event.type } }];
`;

const UNSUPPORTED_CODE = String.raw`// Refused on purpose. The backend retries with backoff and dead-letters after eight
// attempts, where an operator sees "unsupported type/version" in the ops queue.
const event = $input.first().json;
return [{ json: { eventId: event.eventId, ok: false, error: 'unsupported type/version', type: event.type, version: event.version } }];
`;

const SETTLE_CODE =
  SIGNED_REQUEST +
  REDACT +
  String.raw`
// Settle the event this loop iteration handled: ack when the handler reported ok,
// otherwise fail with its error (the backend schedules the retry).
const WORKER = '` + WORKER + String.raw`';
const current = $('Classify event').first().json;
const result = $input.first().json || {};
const eventId = String(result.eventId || current.eventId);
const ok = result.ok === true;

if (ok) {
  const body = JSON.stringify({ action: 'ack', worker: WORKER, eventId: eventId });
  const data = bolagioExpect(await bolagioRequest('POST', '/api/internal/outbox', body), '/api/internal/outbox');
  return [{ json: { eventId: eventId, settled: 'ack', acknowledged: data ? data.acknowledged === true : false, type: current.type } }];
}

const error = redact(result.error || 'handler returned no result');
const body = JSON.stringify({ action: 'fail', worker: WORKER, eventId: eventId, error: error });
const data = bolagioExpect(await bolagioRequest('POST', '/api/internal/outbox', body), '/api/internal/outbox');
return [{ json: { eventId: eventId, settled: 'fail', recorded: data ? data.recorded === true : false, error: error, type: current.type } }];
`;

function buildPump() {
  const b = makeBuilder(NAMES.pump);
  const trigger = b.schedule('Every 60 seconds', { field: 'seconds', secondsInterval: 60 }, [0, 300]);
  const claim = b.code('Claim ops events', CLAIM_CODE, [240, 300]);
  const loop = b.add('Loop over events', 'n8n-nodes-base.splitInBatches', 3, { batchSize: 1, options: {} }, [480, 300]);
  const done = b.noOp('Batch complete', [720, 100]);
  const classify = b.code('Classify event', CLASSIFY_CODE, [720, 380], 'runOnceForEachItem');
  const route = b.stringSwitch('Route by type', 'route', ROUTES, [960, 380]);
  const cleaning = b.executeWorkflow('Cleaning Routing', IDS.cleaning, [1260, 140]);
  const alert = b.executeWorkflow('Alert Router', IDS.alert, [1260, 300]);
  const silent = b.code('Handled silently', SILENT_CODE, [1260, 460]);
  const unsupported = b.code('Reject unsupported event', UNSUPPORTED_CODE, [1260, 620]);
  const settle = b.code('Settle event (ack or fail)', SETTLE_CODE, [1560, 380]);

  b.connect(trigger, claim);
  b.connect(claim, loop);
  b.connect(loop, done, 0);
  b.connect(loop, classify, 1);
  b.connect(classify, route);
  b.connect(route, cleaning, 0);
  b.connect(route, alert, 1);
  b.connect(route, silent, 2);
  b.connect(route, unsupported, 3);
  b.connect(route, unsupported, ROUTES.length); // fallback output → refused as well
  for (const name of [cleaning, alert, silent, unsupported]) b.connect(name, settle);
  b.connect(settle, loop); // back edge: next event

  return finish(NAMES.pump, IDS.pump, b.build());
}

// ─────────────────────────────────────────────────────────────────────────────
// W2 · Cleaning Routing — the work item carries unit, dates and window; never a guest name
// ─────────────────────────────────────────────────────────────────────────────

const CLEANING_TRANSPORTS = ['disabled', 'webhook'];

const CLEANING_ITEM_CODE =
  transportResolver('BOLAGIO_CLEANING_TRANSPORT', CLEANING_TRANSPORTS) +
  String.raw`
// One deterministic work item per stay, keyed on the booking reference. required and
// rescheduled both UPSERT the same key; cancelled CANCELS it — a downstream tool can
// never end up with two tasks for one turnover.
// Only the fields below are read from the payload: no guest name, e-mail or phone
// is ever part of a cleaning message, whatever the event carries.
const event = $input.first().json;
const payload = event.payload && typeof event.payload === 'object' ? event.payload : {};
const reference = String(payload.reference || event.reference || '');
if (!new RegExp('^BLG-[A-Z0-9]{6}$').test(reference)) throw new Error('cleaning event without a booking reference');
const action = event.cleaningAction === 'cancel' ? 'cancel' : 'upsert';
const workItem = {
  action: action,
  key: 'bolagio:turnover:' + reference,
  reference: reference,
  unitSlug: payload.unitSlug === undefined ? null : payload.unitSlug,
  departure: payload.departure === undefined ? null : payload.departure,
  nextArrival: payload.nextArrival === undefined ? null : payload.nextArrival,
  sameDay: payload.sameDay === true,
  windowStart: payload.windowStart === undefined ? null : payload.windowStart,
  windowEnd: payload.windowEnd === undefined ? null : payload.windowEnd,
};
if (payload.previousDeparture !== undefined) workItem.previousDeparture = payload.previousDeparture;
return [{ json: { eventId: event.eventId, reference: reference, type: event.type, transport: resolveTransport(), workItem: workItem } }];
`;

const CLEANING_SKIP_CODE = String.raw`// Transport disabled: the turnover stays a fact in the backend (bolagio_turnovers);
// nothing is routed. The event is acknowledged so it does not pile up.
const item = $input.first().json;
return [{ json: { eventId: item.eventId, reference: item.reference, ok: true, outcome: 'skipped', transport: 'disabled' } }];
`;

const CLEANING_RESULT_CODE =
  REDACT +
  String.raw`
// Interpret the webhook call. A transport error became an item (continue on error);
// anything else is a 2xx and the work item is considered delivered.
const built = $('Build work item').first().json;
const response = $input.first().json || {};
if (response.error !== undefined && response.error !== null) {
  return [{ json: { eventId: built.eventId, reference: built.reference, ok: false, outcome: 'webhook_failed', error: 'cleaning webhook: ' + redact(response.error) } }];
}
return [{ json: { eventId: built.eventId, reference: built.reference, ok: true, outcome: 'delivered', transport: 'webhook', action: built.workItem.action } }];
`;

function buildCleaning() {
  const b = makeBuilder(NAMES.cleaning);
  const trigger = b.subWorkflowTrigger('When called by the pump', [0, 200]);
  const build = b.code('Build work item', CLEANING_ITEM_CODE, [240, 200]);
  const transport = b.transportSwitch('Cleaning transport', CLEANING_TRANSPORTS, [480, 200]);
  const skip = b.code('Skip (transport disabled)', CLEANING_SKIP_CODE, [760, 80]);
  const webhook = b.jsonWebhook('POST to cleaning webhook', 'BOLAGIO_CLEANING_WEBHOOK_URL', 'workItem', [760, 320]);
  const result = b.code('Return result', CLEANING_RESULT_CODE, [1000, 320]);

  b.connect(trigger, build);
  b.connect(build, transport);
  b.connect(transport, skip, 0);
  b.connect(transport, webhook, 1);
  b.wireTransportFallback(transport, CLEANING_TRANSPORTS, skip);
  b.connect(webhook, result);

  return finish(NAMES.cleaning, IDS.cleaning, b.build());
}

// ─────────────────────────────────────────────────────────────────────────────
// W3 · Alert Router — incidents and staff alerts. P0 repeats every 15 minutes
// until acknowledged IN CONTROL: the application emits one `incident.repeat`
// per slot while the incident is open and unacknowledged (lib/ops/incidents.ts);
// W3 delivers each once (incident id + slot). No message carries an
// acknowledgement link that acts on a click — only a deep link into Control.
// ─────────────────────────────────────────────────────────────────────────────

const ALERT_TRANSPORTS = ['disabled', 'webhook', 'email'];

const EVENT_ALERTS = {
  'booking.paid_unfinalized': { priority: 'P0', title: 'Paid booking not finalised at the channel manager' },
  'booking.manual_review_required': { priority: 'P1', title: 'Booking needs a human decision' },
  'booking.release_failed': { priority: 'P1', title: 'Hold could not be verifiably released' },
  'booking.cancellation_requested': { priority: 'P1', title: 'Guest requested a cancellation' },
  'payment.refunded': { priority: 'P1', title: 'Refund recorded' },
  'payment.failed': { priority: 'P2', title: 'Payment capture denied by the provider' },
  'invoice.required': { priority: 'P2', title: 'Invoice required for a confirmed booking' },
  'enquiry.sla_due': { priority: 'P2', title: 'Enquiry past its reply deadline' },
};

const SHAPE_ALERT_CODE =
  transportResolver('BOLAGIO_ALERT_TRANSPORT', ALERT_TRANSPORTS) +
  ALERT_FORMATTER +
  String.raw`
// Accepts (1) a pre-shaped alert from W4 ({ alert: {priority, level, code, title, detail} }),
// (2) an incident.opened / incident.repeat event from W1, or (3) a staff-alert event.
// Guest data is never read. P2/P3 never page: they are acknowledged as digest-only.
const EVENT_ALERTS = ` + JSON.stringify(EVENT_ALERTS, null, 2) + String.raw`;
const LEVEL = { P0: 'CRITICAL', P1: 'HIGH', P2: 'MEDIUM', P3: 'LOW' };
const input = $input.first().json;
const state = $getWorkflowStaticData('global');
const delivered = Array.isArray(state.bolagioDelivered) ? state.bolagioDelivered : [];
const type = String(input.type || '');
const payload = input.payload && typeof input.payload === 'object' ? input.payload : {};
let alert;
let dedupeKey = null;

if (input.alert && typeof input.alert === 'object') {
  alert = input.alert;
} else if (type === 'incident.opened' || type === 'incident.repeat') {
  const incidentId = String(payload.incidentId || '');
  if (!new RegExp('^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', 'i').test(incidentId)) throw new Error('incident event without an incident id');
  const slot = Number(payload.slot || 0);
  dedupeKey = 'incident:' + incidentId + ':' + String(slot);
  const priority = ['P0', 'P1', 'P2', 'P3'].includes(payload.priority) ? payload.priority : 'P1';
  const controlPath = String(payload.controlPath || '');
  const site = String($env.BOLAGIO_SITE_URL || '').replace(new RegExp('/+$'), '');
  const details = [
    (type === 'incident.repeat' ? 'Still open, not acknowledged (repeat ' + String(slot) + ')' : 'Opened'),
    'occurrences ' + String(Number(payload.occurrences || 1)),
  ];
  if (payload.division) details.push('division ' + String(payload.division));
  if (controlPath.startsWith('/admin/')) details.push('Acknowledge in Control: ' + site + controlPath);
  alert = { priority: priority, level: LEVEL[priority], code: String(payload.code || 'INCIDENT'), title: String(payload.title || 'Incident'), detail: details.join(' · '), reference: payload.reference || null };
} else {
  const known = EVENT_ALERTS[type] || { priority: 'P1', title: 'Operational event ' + type };
  const details = ['Outbox event ' + type, 'attempt ' + String(input.attempt || 1)];
  if (payload.code) details.push('code ' + String(payload.code));
  if (payload.reason) details.push('reason ' + String(payload.reason).slice(0, 120));
  if (payload.amountCents !== undefined && payload.currency) details.push('amount ' + String(payload.amountCents) + ' ' + String(payload.currency) + ' (cents)');
  if (payload.partial === true) details.push('partial refund');
  dedupeKey = input.eventId ? 'event:' + String(input.eventId) : null;
  alert = { priority: known.priority, level: LEVEL[known.priority], code: payload.code ? String(payload.code) : type, title: known.title, detail: details.join(' · '), reference: input.reference || payload.reference || null };
}

const priority = ['P0', 'P1', 'P2', 'P3'].includes(alert.priority) ? alert.priority : 'P1';
const formatted = formatAlert(Object.assign({}, alert, { level: alert.level || LEVEL[priority], title: '[' + priority + '] ' + String(alert.title) }));
let transport = resolveTransport();
let reason = null;
if (priority === 'P2' || priority === 'P3') { transport = 'disabled'; reason = 'digest_only'; }
else if (dedupeKey && delivered.includes(dedupeKey)) { transport = 'disabled'; reason = 'duplicate'; }
return [{ json: {
  eventId: input.eventId || null,
  transport: transport,
  reason: reason,
  dedupeKey: dedupeKey,
  priority: priority,
  alert: formatted,
  subject: '[BoLaGio ' + formatted.environment + '] ' + priority + ' ' + formatted.code,
  text: formatted.text,
} }];
`;

const ALERT_SKIP_CODE = String.raw`// Not delivered: transport disabled, digest-only priority, or already delivered for
// this incident slot. Acknowledged; the condition stays visible in Control and on
// /api/internal/health.
const item = $input.first().json;
return [{ json: { eventId: item.eventId, ok: true, outcome: item.reason || 'skipped', transport: 'disabled', code: item.alert.code } }];
`;

const ALERT_RESULT_CODE =
  REDACT +
  String.raw`
// Interpret the delivery node's output (webhook or e-mail; three tries each). Errors
// became items: the event fails and the backend retries it with backoff; W6 sees the
// node error. A delivered incident slot is remembered so a re-claim is not re-sent.
const shaped = $('Shape alert').first().json;
const response = $input.first().json || {};
if (response.error !== undefined && response.error !== null) {
  return [{ json: { eventId: shaped.eventId, ok: false, outcome: 'delivery_failed', code: shaped.alert.code, error: 'alert transport ' + shaped.transport + ': ' + redact(response.error) } }];
}
if (shaped.dedupeKey) {
  const state = $getWorkflowStaticData('global');
  const delivered = Array.isArray(state.bolagioDelivered) ? state.bolagioDelivered : [];
  delivered.push(shaped.dedupeKey);
  state.bolagioDelivered = delivered.slice(-500);
}
return [{ json: { eventId: shaped.eventId, ok: true, outcome: 'delivered', transport: shaped.transport, code: shaped.alert.code, priority: shaped.priority } }];
`;

function buildAlert() {
  const b = makeBuilder(NAMES.alert);
  const trigger = b.subWorkflowTrigger('When called', [0, 300]);
  const shape = b.code('Shape alert', SHAPE_ALERT_CODE, [240, 300]);
  const transport = b.transportSwitch('Alert transport', ALERT_TRANSPORTS, [480, 300]);
  const skip = b.code('Skip (not paged)', ALERT_SKIP_CODE, [760, 100]);
  const webhook = b.jsonWebhook('POST to alert webhook', 'BOLAGIO_ALERT_WEBHOOK_URL', 'alert', [760, 300]);
  const mail = b.email(
    'Send alert e-mail',
    { toEmail: '={{ $env.BOLAGIO_ALERT_EMAIL_TO }}', subject: '={{ $json.subject }}', emailFormat: 'text', text: '={{ $json.text }}' },
    [760, 500]
  );
  const result = b.code('Return result', ALERT_RESULT_CODE, [1000, 400]);

  b.connect(trigger, shape);
  b.connect(shape, transport);
  b.connect(transport, skip, 0);
  b.connect(transport, webhook, 1);
  b.connect(transport, mail, 2);
  b.wireTransportFallback(transport, ALERT_TRANSPORTS, skip);
  b.connect(webhook, result);
  b.connect(mail, result);

  return finish(NAMES.alert, IDS.alert, b.build());
}

// ─────────────────────────────────────────────────────────────────────────────
// W4 · Watchdog — an observer outside the Worker
// ─────────────────────────────────────────────────────────────────────────────

const WATCHDOG_CODE =
  SIGNED_REQUEST +
  REDACT +
  String.raw`
// Poll the signed health verdict every five minutes (the signed poll is also the
// n8n heartbeat the application records). TWO CONSECUTIVE failures = down: no answer,
// a refused signature, or HTTP 503 (a health card is unavailable). Alerts go to W3,
// only on CHANGE. State lives in the workflow's static data (production executions):
//   failures / downAlerted      consecutive failed polls, and whether "down" was sent
//   activeCodes / alerting      CRITICAL/HIGH alert codes last seen
//   cardsAlerted                scheduler/backup cards currently alerted
const state = $getWorkflowStaticData('global');
const watch = state.bolagioWatchdog || { failures: 0, downAlerted: false, activeCodes: [], alerting: false, cardsAlerted: [] };
const FAILURES_BEFORE_DOWN = 2;
const CARD_ALERTS = { scheduler: ['SCHEDULER_SILENT', 'Scheduler silent'], backups: ['BACKUP_STALE', 'Backup stale'] };
const output = [];

function emit(priority, code, title, detail, environment) {
  const level = priority === 'P0' ? 'CRITICAL' : (priority === 'P1' ? 'HIGH' : 'MEDIUM');
  output.push({ json: { alert: { priority: priority, level: level, code: code, title: title, detail: detail, environment: environment, reference: null } } });
}

let result = null;
let transportError = null;
try {
  result = await bolagioRequest('GET', '/api/internal/health', '', 10000);
} catch (err) {
  transportError = redact(err);
}

const body = result && result.data && typeof result.data === 'object' && Array.isArray(result.data.cards) ? result.data : null;
const environment = String((body && body.environment) || $env.BOLAGIO_ENVIRONMENT || 'unknown');
const cards = body && Array.isArray(body.cards) ? body.cards : [];
const unavailable = cards.filter(function (c) { return c && c.state === 'unavailable'; }).map(function (c) { return String(c.id); });
const healthy = Boolean(result && result.status === 200 && body);

if (!healthy) {
  watch.failures += 1;
  const why = transportError
    ? 'unreachable: ' + transportError
    : (result && result.status === 401 ? 'HTTP 401: signature refused'
      : (result && result.status === 503 ? 'HTTP 503: unavailable ' + (unavailable.length ? unavailable.join(', ') : '(no verdict)')
        : 'HTTP ' + String(result ? result.status : 'none') + ': no verdict'));
  if (watch.failures >= FAILURES_BEFORE_DOWN && !watch.downAlerted) {
    watch.downAlerted = true;
    emit('P0', 'APP_UNHEALTHY', 'Application unhealthy', why + ' (' + String(watch.failures) + ' consecutive polls)', environment);
  }
} else {
  if (watch.downAlerted) emit('P2', 'APP_HEALTHY_AGAIN', 'Application answering healthy again', 'after ' + String(watch.failures) + ' failed polls', environment);
  watch.failures = 0;
  watch.downAlerted = false;
}

if (body) {
  // Scheduler silent / backup stale: their own P0, once until the card recovers.
  const alerted = Array.isArray(watch.cardsAlerted) ? watch.cardsAlerted : [];
  const now = [];
  Object.keys(CARD_ALERTS).forEach(function (id) {
    const card = cards.find(function (c) { return c && c.id === id; });
    if (card && card.state === 'unavailable') {
      now.push(id);
      if (!alerted.includes(id)) emit('P0', CARD_ALERTS[id][0], CARD_ALERTS[id][1], redact(card.summary || ''), environment);
    }
  });
  watch.cardsAlerted = now;

}

if (body && Array.isArray(body.alerts)) {
  // New CRITICAL/HIGH conditions in the alert list (the app's own incidents page too).
  const counts = body.counts || {};
  const countText = 'counts CRITICAL=' + String(counts.CRITICAL || 0) + ' HIGH=' + String(counts.HIGH || 0) + ' MEDIUM=' + String(counts.MEDIUM || 0);
  const active = body.alerts.filter(function (a) { return a && (a.level === 'CRITICAL' || a.level === 'HIGH'); });
  const codes = Array.from(new Set(active.map(function (a) { return String(a.level) + ':' + String(a.code); }))).sort();
  const previous = Array.isArray(watch.activeCodes) ? watch.activeCodes : [];
  const appeared = codes.filter(function (c) { return !previous.includes(c); });
  if (appeared.length > 0) {
    const critical = appeared.some(function (c) { return c.startsWith('CRITICAL:'); });
    const lines = appeared.map(function (c) {
      const parts = c.split(':');
      const a = active.find(function (x) { return String(x.level) === parts[0] && String(x.code) === parts.slice(1).join(':'); }) || {};
      return c + (a.count ? ' ×' + String(a.count) : '') + (a.title ? ' — ' + String(a.title) : '');
    });
    emit(critical ? 'P0' : 'P1', 'HEALTH_ALERTS', 'New ' + (critical ? 'CRITICAL' : 'HIGH') + ' condition on ' + environment, lines.join('\n') + '\n' + countText, environment);
    watch.alerting = true;
  } else if (codes.length === 0 && watch.alerting) {
    emit('P2', 'HEALTH_ALL_CLEAR', 'All CRITICAL/HIGH conditions cleared on ' + environment, countText, environment);
    watch.alerting = false;
  }
  watch.activeCodes = codes;
}

state.bolagioWatchdog = watch;
return output;
`;

function buildWatchdog() {
  const b = makeBuilder(NAMES.watchdog);
  const trigger = b.schedule('Every 5 minutes', { field: 'minutes', minutesInterval: 5 }, [0, 200]);
  const poll = b.code('Poll health (two failures = down)', WATCHDOG_CODE, [240, 200]);
  // One W3 execution per alert: W3 shapes the first item of its input.
  const alert = b.executeWorkflow('Alert Router', IDS.alert, [480, 200], 'each');
  b.connect(trigger, poll);
  b.connect(poll, alert);
  return finish(NAMES.watchdog, IDS.watchdog, b.build(), { saveSuccess: 'none' });
}

// ─────────────────────────────────────────────────────────────────────────────
// W5 · Digest — 07:30 Europe/Berlin every day; on Mondays the weekly one too
// ─────────────────────────────────────────────────────────────────────────────

const DIGEST_TRANSPORTS = ['disabled', 'email', 'webhook'];
const DIGEST_CRON = '30 7 * * *';

const DIGEST_FETCH_CODE =
  SIGNED_REQUEST +
  transportResolver('BOLAGIO_DIGEST_TRANSPORT', DIGEST_TRANSPORTS) +
  String.raw`
// Fetch and format the aggregate digest (GET /api/internal/digest?period=day|week).
// Counts, cents and public edition titles only — the endpoint carries no personal
// data and neither does this text. Each digest names its window ("day:2026-12-15");
// a window already sent is not sent again.
const weekday = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', weekday: 'short' }).format(new Date());
const periods = weekday === 'Mon' ? ['day', 'week'] : ['day'];
const state = $getWorkflowStaticData('global');
const sent = Array.isArray(state.bolagioDigestSent) ? state.bolagioDigestSent : [];
const transport = resolveTransport();
const euro = function (cents) { return (Math.round(Number(cents || 0)) / 100).toFixed(2) + ' EUR'; };
const n = function (v) { return String(Number(v || 0)); };
const output = [];

for (const period of periods) {
  const path = '/api/internal/digest?period=' + period;
  const d = bolagioExpect(await bolagioRequest('GET', path, '', 30000), path);
  if (!d || typeof d.key !== 'string') throw new Error('digest without a key');
  if (sent.includes(d.key)) continue;
  const lines = ['BoLaGio ' + (period === 'week' ? 'weekly' : 'daily') + ' digest — ' + d.key + ' (' + String($env.BOLAGIO_ENVIRONMENT || 'unknown') + ')', 'Window ' + String(d.window && d.window.from) + ' → ' + String(d.window && d.window.to) + ' · figures computed from the ledgers', ''];
  if (d.bookings) lines.push('Bookings: created ' + n(d.bookings.created) + ' · confirmed ' + n(d.bookings.confirmed) + ' · cancelled ' + n(d.bookings.cancelled));
  if (d.enquiries) lines.push('Enquiries: received ' + n(d.enquiries.received) + ' · past due ' + n(d.enquiries.pastDue));
  if (Array.isArray(d.editions)) {
    lines.push('Atelier, next 30 days: ' + (d.editions.length === 0 ? 'no published edition' : ''));
    d.editions.forEach(function (e) { lines.push('  ' + String(e.title) + ' — ' + String(e.startsAt).slice(0, 10) + ': ' + n(e.sold) + '/' + n(e.capacity) + ' (' + n(e.occupancyPct) + '%) · ' + euro(e.grossCents)); });
  }
  if (d.incidents) lines.push('Incidents: opened ' + n(d.incidents.opened) + ' · resolved ' + n(d.incidents.resolved) + ' · open P0 ' + n(d.incidents.open.P0) + ' / P1 ' + n(d.incidents.open.P1) + ' / P2 ' + n(d.incidents.open.P2) + ' / P3 ' + n(d.incidents.open.P3));
  if (d.deliveries) lines.push('Guest e-mail: ' + Object.keys(d.deliveries).sort().map(function (k) { return k + ' ' + n(d.deliveries[k]); }).join(' · '));
  lines.push('Health: ' + String(d.health || 'unknown'));
  if (Array.isArray(d.notMeasured) && d.notMeasured.length) lines.push('Not measured (not zero): ' + d.notMeasured.join(', '));
  const text = lines.join('\n');
  output.push({ json: { key: d.key, period: period, transport: transport, subject: 'BoLaGio ' + (period === 'week' ? 'weekly' : 'daily') + ' digest ' + d.key, text: text, message: { text: text, content: text, key: d.key } } });
}
return output;
`;

const DIGEST_RESULT_CODE =
  REDACT +
  String.raw`
// Remember a delivered window so the same digest is not sent twice; a failed delivery
// throws, so W6 reports it and the next run (or a manual one) tries again.
const items = $input.all();
const fetched = $('Fetch and format digest').all();
const state = $getWorkflowStaticData('global');
const sent = Array.isArray(state.bolagioDigestSent) ? state.bolagioDigestSent : [];
const out = [];
items.forEach(function (item, index) {
  const response = item.json || {};
  const source = (fetched[index] && fetched[index].json) || {};
  if (response.error !== undefined && response.error !== null) throw new Error('digest delivery failed: ' + redact(response.error));
  if (source.key) sent.push(source.key);
  out.push({ json: { key: source.key || null, delivered: true } });
});
state.bolagioDigestSent = sent.slice(-60);
return out;
`;

function buildDigest() {
  const b = makeBuilder(NAMES.digest);
  const trigger = b.cron('07:30 Europe/Berlin daily', DIGEST_CRON, [0, 300]);
  const fetch = b.code('Fetch and format digest', DIGEST_FETCH_CODE, [240, 300], 'runOnceForAllItems', { retry: true });
  const transport = b.transportSwitch('Digest transport', DIGEST_TRANSPORTS, [480, 300]);
  const skip = b.noOp('Skip (transport disabled)', [760, 100]);
  const mail = b.email(
    'Send digest e-mail',
    { toEmail: '={{ $env.BOLAGIO_DIGEST_EMAIL_TO }}', subject: '={{ $json.subject }}', emailFormat: 'text', text: '={{ $json.text }}' },
    [760, 300]
  );
  const webhook = b.jsonWebhook('POST to digest webhook', 'BOLAGIO_DIGEST_WEBHOOK_URL', 'message', [760, 500]);
  const result = b.code('Record delivered windows', DIGEST_RESULT_CODE, [1000, 400]);

  b.connect(trigger, fetch);
  b.connect(fetch, transport);
  b.connect(transport, skip, 0);
  b.connect(transport, mail, 1);
  b.connect(transport, webhook, 2);
  b.wireTransportFallback(transport, DIGEST_TRANSPORTS, skip);
  b.connect(mail, result);
  b.connect(webhook, result);

  return finish(NAMES.digest, IDS.digest, b.build());
}

// ─────────────────────────────────────────────────────────────────────────────
// W6 · Error Handler — self-contained transport, never calls another workflow,
//     never points at itself: an error here cannot start a loop.
// ─────────────────────────────────────────────────────────────────────────────

const SHAPE_ERROR_CODE =
  transportResolver('BOLAGIO_ALERT_TRANSPORT', ALERT_TRANSPORTS) +
  ALERT_FORMATTER +
  REDACT +
  String.raw`
// The Error Trigger item: { execution: {id, url, error, lastNodeExecuted, mode}, workflow: {id, name} }.
const ERROR_HANDLER_ID = '` + IDS.error + String.raw`';
const input = $input.first().json || {};
const workflow = input.workflow || {};
const execution = input.execution || {};
// Guard against a loop even if a future edit wires this workflow to itself.
if (String(workflow.id || '') === ERROR_HANDLER_ID) return [];
// Only BoLaGio workflows are reported here; a Cogniiq workflow pointing at this
// handler by mistake is ignored rather than alerted on the BoLaGio channel.
if (!String(workflow.name || '').startsWith('BoLaGio ·')) return [];
const message = execution.error && execution.error.message ? execution.error.message : (execution.error ? execution.error : 'unknown error');
const details = [
  'Workflow ' + String(workflow.name || workflow.id || 'unknown'),
  'node ' + String(execution.lastNodeExecuted || 'unknown'),
  'execution ' + String(execution.id || 'unknown'),
  redact(message),
];
if (execution.url) details.push(String(execution.url));
const formatted = formatAlert({
  level: 'HIGH',
  code: 'N8N_WORKFLOW_ERROR',
  title: 'A BoLaGio workflow execution failed',
  detail: details.join('\n'),
  reference: null,
});
return [{ json: {
  transport: resolveTransport(),
  alert: formatted,
  subject: '[BoLaGio ' + formatted.environment + '] ' + formatted.level + ' ' + formatted.code,
  text: formatted.text,
} }];
`;

function buildErrorHandler() {
  const b = makeBuilder(NAMES.error);
  const trigger = b.add('On workflow error', 'n8n-nodes-base.errorTrigger', 1, {}, [0, 300]);
  const shape = b.code('Shape error alert', SHAPE_ERROR_CODE, [240, 300]);
  const transport = b.transportSwitch('Alert transport', ALERT_TRANSPORTS, [480, 300]);
  const skip = b.noOp('Skip (transport disabled)', [760, 100]);
  const webhook = b.jsonWebhook('POST to alert webhook', 'BOLAGIO_ALERT_WEBHOOK_URL', 'alert', [760, 300]);
  const mail = b.email(
    'Send alert e-mail',
    { toEmail: '={{ $env.BOLAGIO_ALERT_EMAIL_TO }}', subject: '={{ $json.subject }}', emailFormat: 'text', text: '={{ $json.text }}' },
    [760, 500]
  );

  b.connect(trigger, shape);
  b.connect(shape, transport);
  b.connect(transport, skip, 0);
  b.connect(transport, webhook, 1);
  b.connect(transport, mail, 2);
  b.wireTransportFallback(transport, ALERT_TRANSPORTS, skip);

  return finish(NAMES.error, IDS.error, b.build(), { errorWorkflow: null });
}

// ─────────────────────────────────────────────────────────────────────────────
// Output
// ─────────────────────────────────────────────────────────────────────────────

/** For the staging variant (n8n/build-staging.mjs) and the tests. Exporting changes no output. */
export { NAMES, IDS, FILES, WORKER, PINNED_ORIGIN, CLEANING_ACTIONS, ALERT_TYPES, SILENT_TYPES, FAMILY_ROUTES, DIGEST_CRON, workflowId, credentialPlaceholderId };

export const WORKFLOWS = {
  [FILES.pump]: buildPump,
  [FILES.cleaning]: buildCleaning,
  [FILES.alert]: buildAlert,
  [FILES.watchdog]: buildWatchdog,
  [FILES.digest]: buildDigest,
  [FILES.error]: buildErrorHandler,
};

export function render(build) {
  return JSON.stringify(build(), null, 2) + '\n';
}

function main(argv) {
  const here = dirname(fileURLToPath(import.meta.url));
  const outIndex = argv.indexOf('--out');
  const outDir = resolve(outIndex >= 0 && argv[outIndex + 1] ? argv[outIndex + 1] : join(here, 'workflows'));
  mkdirSync(outDir, { recursive: true });
  for (const [file, build] of Object.entries(WORKFLOWS)) {
    writeFileSync(join(outDir, file), render(build), 'utf8');
    process.stdout.write(file + '\n');
  }
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) main(process.argv.slice(2));
