#!/usr/bin/env node
/**
 * Would this configuration sell a stay, and is it consistent? Offline: it reads
 * a dotenv file and the source, contacts nothing and prints NAMES and verdicts,
 * never a value.
 *
 *   node scripts/release-preflight.mjs .env.production            # the site, sales shut
 *   node scripts/release-preflight.mjs .env.production --paid     # everything paid booking needs
 *   npx wrangler secret list --env production > names.json
 *   node scripts/release-preflight.mjs --names names.json --env production --paid
 *                                                                  # presence only, from Cloudflare's list
 *
 * Exit 0: nothing required is missing. Exit 1: something is. Exit 2: usage.
 * It decides nothing: opening sales stays an owner's act (docs/release/direct-booking-launch.md).
 */
import { registerHooks } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { MATRIX } from './config-matrix.mjs';

const ROOT = resolve(import.meta.dirname, '..');
// The rules live in the application's own modules; this lets Node load them as they are.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'server-only') return { url: 'data:text/javascript,', shortCircuit: true };
    const file = specifier.startsWith('@/') ? resolve(ROOT, specifier.slice(2)) : null;
    if (file) return next(pathToFileURL(existsSync(`${file}.ts`) ? `${file}.ts` : `${file}/index.ts`).href, context);
    if (specifier.startsWith('./') && !/\.[a-z]+$/.test(specifier)) return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const paid = args.includes('--paid');
const namesFile = option('--names');
const file = args.find((a, i) => !a.startsWith('--') && !['--names', '--env'].includes(args[i - 1]));
if (!file && !namesFile) {
  console.error('usage: node scripts/release-preflight.mjs <dotenv file> [--paid]\n       node scripts/release-preflight.mjs --names <wrangler secret list output> --env staging|production [--paid]');
  process.exit(2);
}

const wrangler = JSON.parse(readFileSync(resolve(ROOT, 'wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
const missing = [];
const problems = [];
const notes = [];
let source = {};
let environment;

if (namesFile) {
  environment = option('--env');
  if (!wrangler.env?.[environment ?? '']) { console.error('--names needs --env staging|production'); process.exit(2); }
  source = { ...wrangler.env[environment].vars };
  for (const { name } of JSON.parse(readFileSync(namesFile, 'utf8'))) source[name] ??= '\u0000present';
} else {
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) source[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const has = (name) => Boolean(source[name]?.trim());

// The modules read process.env; give them this configuration and nothing of this shell's.
for (const key of Object.keys(process.env)) if (!['PATH', 'HOME', 'NODE_OPTIONS'].includes(key)) delete process.env[key];
Object.assign(process.env, source);

const { validateEnvironment } = await import('@/lib/config/environment');
const { bookingLegalGaps } = await import('@/lib/legal/readiness');
const { ONLINE_BOOKING } = await import('@/lib/content/stay-path');
const report = validateEnvironment(source);
environment ??= report.environment;

/* ── Presence ──────────────────────────────────────────────────────────── */
const guestMail = source.BOLAGIO_GUEST_MAIL?.trim() === 'app';
const appEnquiry = source.BOLAGIO_ENQUIRY_NOTIFY_VIA?.trim() === 'app';
for (const [group, rows] of MATRIX) {
  for (const r of rows) {
    const cell = r[environment];
    if (cell === 'refused' && has(r.name) && source[r.name] !== 'false') problems.push(`${r.name} must not be set on ${environment}`);
    const exact = /^(local|preview|staging|production|mock|sandbox|live|test)$/.test(cell) ? cell : null;
    if (exact && has(r.name) && source[r.name].trim() !== exact) problems.push(`${r.name} must be exactly "${exact}" on ${environment}`);
    if (exact && paid && !has(r.name)) missing.push(`${r.name}=${exact} (${group}; set as ${r.store})`);
    const needed = cell === 'R' || (paid && cell === 'P') || ((paid || guestMail) && cell.startsWith('M'));
    if (!needed || has(r.name) || (appEnquiry && r.name.startsWith('ENQUIRY_WEBHOOK_'))) continue;
    missing.push(`${r.name} (${group}; set as ${r.store})`);
  }
}

/* ── Consistency, by the application's own rules ───────────────────────── */
for (const f of report.findings) {
  if (f.severity === 'refuse') problems.push(`${f.code}: ${f.message}`);
  else notes.push(`${f.code}: ${f.message}`);
}
if (!namesFile) {
  const { stripeConfig } = await import('@/lib/booking/config');
  const { coreEmailConfig } = await import('@/lib/email/config');
  const stripe = stripeConfig().problem;
  if (stripe && (paid || has('STRIPE_MODE'))) problems.push(`Stripe is not offered: ${stripe}`);
  for (const r of coreEmailConfig(source).refusals) problems.push(`E-mail: ${r}`);
} else notes.push('Presence only: values, key modes and lengths were not checked.');
if (has('TURNSTILE_SECRET_KEY') !== has('NEXT_PUBLIC_TURNSTILE_SITE_KEY')) {
  notes.push('Turnstile: only one of the two keys is listed. The site key must be present when the site is BUILT.');
}

/* ── What a paid release needs from the source ─────────────────────────── */
const legal = bookingLegalGaps(source).map((g) => g.code);
if (paid) {
  problems.push(...legal.map((code) => `${code} (lib/legal)`));
  if (ONLINE_BOOKING.length === 0) problems.push('ONLINE_BOOKING is empty: the pages would still say "Direkt anfragen" (lib/content/stay-path.ts)');
} else if (ONLINE_BOOKING.length > 0 && source.DIRECT_BOOKING_ENABLED !== 'true') {
  problems.push('ONLINE_BOOKING names an apartment while DIRECT_BOOKING_ENABLED is not true: the pages would promise a booking nobody can make');
}

const list = (title, items) => { if (items.length) console.log(`\n${title}\n${items.map((i) => `  - ${i}`).join('\n')}`); };
console.log(`environment: ${environment}   checked for: ${paid ? 'paid booking' : 'the site with sales shut'}`);
console.log(`direct booking flag: ${source.DIRECT_BOOKING_ENABLED === 'true' ? 'ON' : 'off'}   approved legal texts missing: ${legal.length}`);
list('MISSING', missing);
list('PROBLEMS', problems);
list('NOTES', notes);
console.log(`\nNot visible from here: migrations, is_bookable, provider dashboards, inbox delivery, owner approval.`);
const ok = missing.length === 0 && problems.length === 0;
console.log(`verdict: ${ok ? 'configuration complete' : 'NOT READY'}`);
process.exit(ok ? 0 : 1);
