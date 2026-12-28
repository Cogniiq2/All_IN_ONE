#!/usr/bin/env node
/**
 * Prove PayPal and Stripe in their SANDBOXES without touching anything real.
 *
 *   npm run stack:up
 *   node scripts/sandbox-harness.mjs <file outside the repository> [--origin https://…] [--skip-build] [--check]
 *
 * Real: PayPal's sandbox, Stripe's test mode, and Resend if its keys are in the file.
 * Simulated: Beds24 (so no night is held anywhere). Local: the database.
 *
 * Why not on staging: staging talks to the REAL Beds24 account, and the code refuses
 * direct booking there without it. Every payment case would close real nights.
 *
 * The file may hold only the names in ALLOWED. Everything else the application can read
 * is blanked, so a .env.local lying around is not used either. Refuses live keys, a file
 * inside the repository, and a database that is not on this machine.
 *
 * --origin   the public HTTPS address of a tunnel to this machine: PayPal needs one for
 *            its webhook. Stripe does not (`stripe listen --forward-to …`).
 * --check    start, prove the isolation, stop.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAMES } from './config-matrix.mjs';
import { startBeds24Sim } from '../tests/simulators/beds24-sim.mjs';

const ROOT = realpathSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const PORT = 3200;
const APP = `http://127.0.0.1:${PORT}`;
const PAYPAL = ['PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET', 'PAYPAL_WEBHOOK_ID'];
const STRIPE = ['STRIPE_SECRET_KEY', 'STRIPE_PUBLISHABLE_KEY', 'STRIPE_WEBHOOK_SECRET'];
const MAIL = ['RESEND_API_KEY', 'RESEND_WEBHOOK_SECRET', 'BOLAGIO_MAIL_FROM', 'BOLAGIO_MAIL_REPLY_TO', 'BOLAGIO_MAIL_ALLOWED_RECIPIENTS'];
const ALLOWED = [...PAYPAL, ...STRIPE, ...MAIL];

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const origin = args[args.indexOf('--origin') + 1];
const file = args[0];
const stop = (message) => { console.error(`refused: ${message}`); process.exit(1); };
const parse = (text) => Object.fromEntries(text.split('\n').map((l) => /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*"?(.*?)"?\s*$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));

if (!file || file.startsWith('--') || !existsSync(file)) stop('name the file that holds the sandbox keys');
if (realpathSync(file).startsWith(ROOT + path.sep)) stop('the key file is inside the repository; keep it outside');
const keys = parse(readFileSync(file, 'utf8'));
const extra = Object.keys(keys).filter((k) => !ALLOWED.includes(k));
if (extra.length) stop(`the file holds names this harness must not have: ${extra.join(', ')}`);
const missing = PAYPAL.filter((k) => !keys[k]);
if (missing.length) stop(`missing: ${missing.join(', ')}`);
const stripe = STRIPE.every((k) => keys[k]);
if (!stripe && STRIPE.some((k) => keys[k])) stop('Stripe needs all three keys, or none');
if (stripe && (!/^(rk|sk)_test_/.test(keys.STRIPE_SECRET_KEY) || !/^pk_test_/.test(keys.STRIPE_PUBLISHABLE_KEY))) stop('the Stripe keys are not test keys');
const mail = Boolean(keys.RESEND_API_KEY);
if (mail && !keys.BOLAGIO_MAIL_ALLOWED_RECIPIENTS) stop('mail needs BOLAGIO_MAIL_ALLOWED_RECIPIENTS');
if (flag('--origin') && !/^https:\/\/[a-z0-9.-]+$/.test(origin ?? '')) stop('--origin must be an https address without a path');

const stackFile = path.join(process.env.BOLAGIO_STACK_DIR ?? path.join(ROOT, '.stack'), 'env');
if (!existsSync(stackFile)) stop('the local database is not running: npm run stack:up');
const stack = parse(readFileSync(stackFile, 'utf8'));
if (!['127.0.0.1', 'localhost'].includes(new URL(stack.SUPABASE_URL).hostname)) stop('the database is not on this machine');

const beds24 = await startBeds24Sim(0);
const secret = () => randomBytes(24).toString('hex');
const syncSecret = secret();
const env = {
  ...process.env,
  ...Object.fromEntries([...NAMES].map((n) => [n, ''])),
  ...keys,
  NODE_ENV: 'production',
  APP_ENV: 'local',
  SUPABASE_URL: stack.SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY: stack.SUPABASE_SERVICE_ROLE_KEY,
  SUPABASE_ANON_KEY: stack.SUPABASE_ANON_KEY,
  BEDS24_MODE: 'live', // the live adapter, pointed at the simulator
  BEDS24_API_BASE_URL: beds24.url,
  BEDS24_REFRESH_TOKEN: 'simulated',
  PAYPAL_MODE: 'sandbox',
  STRIPE_MODE: stripe ? 'test' : '',
  DIRECT_BOOKING_ENABLED: 'true',
  BOOKING_TEST_TERMS: 'true',
  OPERATOR_PAID_CANCELLATION_ENABLED: 'true',
  BOOKING_SYNC_SECRET: syncSecret,
  ADMIN_SESSION_SECRET: secret(),
  PUBLIC_ORIGIN: flag('--origin') ? origin : APP,
  MESSAGING_CONTACT_EMAIL: 'stay@example.com',
  BOLAGIO_MAIL_TRANSPORT: mail ? 'resend' : 'disabled',
  BOLAGIO_GUEST_MAIL: mail ? 'app' : '',
};

const next = path.join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next');
if (!flag('--skip-build')) {
  console.log('building…');
  const built = spawnSync(process.execPath, [next, 'build'], { cwd: ROOT, env, encoding: 'utf8' });
  if (built.status !== 0) stop(`the build failed\n${built.stderr}`);
}
const server = spawn(process.execPath, [next, 'start', '-p', String(PORT), '-H', '127.0.0.1'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'inherit'], detached: true });
server.stdout.on('data', (d) => { for (const l of String(d).split('\n')) if (/"level":"(warn|error)"|webhook\./.test(l)) console.log(l.slice(0, 300)); });
const quit = async (code) => {
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* already gone */ }
  await beds24.close();
  process.exit(code);
};
process.on('SIGINT', () => void quit(0));

const post = (route, body) => fetch(APP + route, { method: 'POST', headers: { 'content-type': 'application/json', 'x-bolagio-signature': syncSecret }, body: JSON.stringify(body) });
let up = false;
for (let i = 0; i < 100 && !up; i += 1) {
  await new Promise((r) => setTimeout(r, 300));
  up = await fetch(`${APP}/robots.txt`).then((r) => r.ok, () => false);
}
if (!up) { console.error('the site did not start'); await quit(1); }

const opened = spawnSync('psql', [stack.DATABASE_URL, '-q', '-v', 'ON_ERROR_STOP=1', '-c', "update bolagio_units set is_bookable = (slug in ('schulstrasse-i', 'schulstrasse-ii'))"], { encoding: 'utf8' });
if (opened.status !== 0) { console.error(opened.stderr); await quit(1); }
const synced = await post('/api/booking/sync', {});
const answer = await fetch(`${APP}/api/booking/payment/config`);
const config = await answer.json().catch(() => ({}));
if (!synced.ok || !config.providers?.length) { console.error(`not ready: calendar ${synced.status}, payment ${answer.status} ${config.error ?? ''}`); await quit(1); }

console.log(`
ready: ${APP}/apartments/schulstrasse-i   offered: ${config.providers.join(', ')}   mail: ${mail ? 'to the allow-list' : 'off'}
Beds24 is simulated, the database is local; only sandbox money can move.
PayPal webhook: ${flag('--origin') ? `${origin}/api/webhooks/paypal` : 'NOT reachable (no --origin): the webhook cases cannot be proven'}
${stripe ? `Stripe webhook: stripe listen --forward-to ${APP}/api/webhooks/stripe\n` : ''}Cases: docs/release/proof-checklist.md. Database: psql "$DATABASE_URL" (from .stack/env).`);
if (flag('--check')) { console.log('check passed'); await quit(0); }

// What the scheduler does in production, more often so that a case takes minutes.
console.log('running reconciliation, hold sweep and mail every 30 seconds; Ctrl+C stops everything');
setInterval(() => {
  void post('/api/booking/reconcile', { limit: 25 }).catch(() => undefined);
  void post('/api/booking/holds/sweep', {}).catch(() => undefined);
  if (mail) void post('/api/internal/scheduler', { job: 'mail.outbox' }).catch(() => undefined);
}, 30_000);
