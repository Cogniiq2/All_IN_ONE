#!/usr/bin/env node
/**
 * Every environment variable the website reads: where it is set and what each
 * environment may carry. NAMES only; no value belongs in this file.
 *
 *   node scripts/config-matrix.mjs           # print docs/release/configuration-matrix.md
 *   node scripts/config-matrix.mjs --write   # write it
 *
 * tests/config-matrix.test.ts compares this list with the source, so a variable
 * added to the code without a row here fails the suite.
 *
 * store   secret  `wrangler secret put NAME --env …` (runtime)
 *         var     `wrangler.jsonc` vars, a reviewed commit (runtime)
 *         build   compiled into the browser bundle by `npm run cf:build`; setting it
 *                 on the Worker afterwards does nothing
 *         local   a developer's machine only; refused or ignored elsewhere
 * cells   local, preview, staging, production:
 *         R required for the site and Control   P required for PAID booking
 *         M required for the application's guest mail   o optional   – leave unset
 *         or the exact value that is allowed
 */
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const row = (name, store, local, preview, staging, production, note = '') => ({ name, store, local, preview, staging, production, note });

export const MATRIX = [
  ['Environment and gates', [
    row('APP_ENV', 'var', 'local', 'preview', 'staging', 'production', 'anything else is read as production'),
    row('PUBLIC_ORIGIN', 'var', 'o', '–', 'R', 'o', 'links in mail; production defaults to SITE_URL in lib/content/brand.ts'),
    row('DIRECT_BOOKING_ENABLED', 'var', 'o', 'false', 'false', 'false until release', 'gate 1 of 2; the second is bolagio_units.is_bookable per apartment'),
    row('COMMERCIAL_POLICY_ENABLED', 'var', 'o', '–', 'true', 'false', 'separate owner decision (D-05 to D-11)'),
    row('OPERATOR_PAID_CANCELLATION_ENABLED', 'var', 'o', '–', 'o', 'o', 'off until a confirmed Beds24 booking was cancelled once under supervision'),
    row('PAYMENT_REFUND_EXECUTION_ENABLED', 'var', 'o', '–', '–', 'refused', 'refunds are made in the provider dashboard until the sandbox proof is recorded'),
    row('BOOKING_TEST_TERMS', 'var', 'o', 'refused', 'true', 'refused', 'texts marked TEST'),
  ]],
  ['Database', [
    row('SUPABASE_URL', 'var', 'R', '–', 'R', 'R', 'one project per environment'),
    row('NEXT_PUBLIC_SUPABASE_URL', 'build', '–', '–', '–', '–', 'legacy fallback for SUPABASE_URL; do not set'),
    row('SUPABASE_SERVICE_ROLE_KEY', 'secret', 'R', '–', 'R', 'R', ''),
    row('SUPABASE_ANON_KEY', 'secret', 'R', '–', 'R', 'R', 'operator sign-in, server side only'),
  ]],
  ['Beds24', [
    row('BEDS24_MODE', 'var', 'mock', 'mock', 'live', 'live', 'staging live = the REAL account'),
    row('BEDS24_REFRESH_TOKEN', 'secret', '–', '–', 'R', 'R', 'expires when unused for 30 days'),
    row('BEDS24_WEBHOOK_SECRET', 'secret', 'o', '–', 'o', 'P', 'exactly one environment receives the webhook'),
    row('BEDS24_CONFIRMED_STATUS', 'var', 'o', '–', 'o', 'o', 'default confirmed; not yet proven on the account'),
    row('BEDS24_RESERVATION_STATUSES', 'var', 'o', '–', 'o', 'o', 'import filter'),
    row('BEDS24_API_BASE_URL', 'local', 'o', '–', 'refused', 'refused', 'simulator'),
  ]],
  ['PayPal', [
    row('PAYPAL_MODE', 'var', 'sandbox', '–', 'sandbox', 'live', ''),
    row('PAYPAL_CLIENT_ID', 'secret', 'o', '–', 'P', 'P', 'public by nature'),
    row('PAYPAL_CLIENT_SECRET', 'secret', 'o', '–', 'P', 'P', ''),
    row('PAYPAL_WEBHOOK_ID', 'secret', 'o', '–', 'P', 'P', 'the id of the webhook of THIS environment'),
    row('PAYPAL_SIMULATOR_URL', 'local', 'o', '–', 'refused', 'refused', ''),
  ]],
  ['Stripe (cards, Apple Pay, Google Pay)', [
    row('STRIPE_MODE', 'var', 'test', '–', 'test', 'live', ''),
    row('STRIPE_SECRET_KEY', 'secret', 'o', '–', 'P', 'P', 'restricted key; mode must match STRIPE_MODE'),
    row('STRIPE_PUBLISHABLE_KEY', 'secret', 'o', '–', 'P', 'P', 'served at runtime, not built in'),
    row('STRIPE_WEBHOOK_SECRET', 'secret', 'o', '–', 'P', 'P', ''),
    row('STRIPE_SIMULATOR_URL', 'local', 'o', '–', 'refused', 'refused', ''),
  ]],
  ['Scheduler, n8n and internal checks', [
    row('BOOKING_SYNC_SECRET', 'secret', 'o', '–', 'R', 'R', 'pg_cron presents it; keep it equal to the value in the database Vault'),
    row('N8N_INTERNAL_SECRET', 'secret', 'o', '–', 'R', 'R', 'HMAC v2 key, different per environment'),
    row('N8N_REPLAY_WINDOW_SECONDS', 'var', 'o', '–', 'o', 'o', 'can only shorten 120 s'),
    row('N8N_SIGNATURE_V1_UNTIL', 'var', '–', '–', '–', '–', 'dated transition only, at most 30 days'),
    row('OPS_CHECK_TOKEN', 'secret', '–', '–', 'o', 'o', 'one-time token for the payment credential check; delete afterwards'),
  ]],
  ['BoLaGio Control', [
    row('ADMIN_SESSION_SECRET', 'secret', 'o', '–', 'R', 'R', 'at least 32 characters'),
    row('ADMIN_MFA_REQUIRED', 'var', 'o', '–', 'o', 'o', 'second factor'),
    row('ADMIN_PREVIEW_DEMO', 'secret', '–', 'o', 'refused', 'refused', ''),
    row('ADMIN_PREVIEW_EMAIL', 'secret', '–', 'o', '–', '–', ''),
    row('ADMIN_PREVIEW_PASSWORD', 'secret', '–', 'o', '–', '–', ''),
    row('ADMIN_DEV_FIXTURES', 'local', 'o', '–', 'refused', 'refused', ''),
    row('ADMIN_DEV_FIXTURE_EMAIL', 'local', 'o', '–', '–', '–', ''),
    row('ADMIN_DEV_FIXTURE_PASSWORD', 'local', 'o', '–', '–', '–', ''),
  ]],
  ['E-mail', [
    row('BOLAGIO_GUEST_MAIL', 'var', 'o', '–', 'M: app', 'M: app', 'owner switch; empty = nobody writes to booking guests'),
    row('BOLAGIO_MAIL_TRANSPORT', 'var', 'o', '–', 'M: resend', 'M: resend', 'default disabled'),
    row('RESEND_API_KEY', 'secret', 'o', '–', 'M', 'M', 'must differ from the Atelier key'),
    row('RESEND_WEBHOOK_SECRET', 'secret', 'o', '–', 'M', 'M', 'delivery, bounce and complaint events'),
    row('BOLAGIO_MAIL_FROM', 'var', 'o', '–', 'M', 'M', 'an address on mail.bolagio-residences.de'),
    row('BOLAGIO_MAIL_REPLY_TO', 'var', 'o', '–', 'M', 'M', 'a monitored Microsoft 365 mailbox'),
    row('BOLAGIO_MAIL_NOTIFY', 'var', 'o', '–', 'o', 'o', 'team inbox'),
    row('BOLAGIO_MAIL_ALLOWED_RECIPIENTS', 'var', 'o', '–', 'M', 'refused', 'allow-list; sending stays off outside production without it'),
    row('MESSAGING_CONTACT_EMAIL', 'var', 'o', '–', 'M', 'M', ''),
    row('MESSAGING_CONTACT_PHONE', 'var', 'o', '–', 'o', 'M', ''),
    row('MESSAGING_TEST_COMPLETIONS_ALLOWED', 'var', 'o', '–', '–', 'refused', ''),
    row('PRIVILEGES_UNSUBSCRIBE_SECRET', 'secret', 'o', '–', 'o', 'o', 'before any marketing mail'),
  ]],
  ['Enquiries and forms', [
    row('BOLAGIO_ENQUIRY_NOTIFY_VIA', 'var', 'o', '–', 'o', 'o', 'n8n (default) or app, never both'),
    row('ENQUIRY_WEBHOOK_URL', 'secret', '–', '–', 'R', 'R', 'unless the application sends'),
    row('ENQUIRY_WEBHOOK_TOKEN', 'secret', '–', '–', 'R', 'R', 'unless the application sends'),
    row('GALLERY_ENQUIRY_WEBHOOK_URL', 'secret', 'o', '–', 'o', 'o', ''),
    row('GALLERY_ENQUIRY_WEBHOOK_TOKEN', 'secret', 'o', '–', 'o', 'o', ''),
    row('GALLERY_ENQUIRY_WEBHOOK_SECRET', 'secret', 'o', '–', 'o', 'o', ''),
    row('TURNSTILE_SECRET_KEY', 'secret', 'o', '–', 'o', 'o', 'set together with the site key, after the privacy notice names it'),
    row('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'build', 'o', '–', 'o', 'o', 'the only build-time value in use'),
  ]],
  ['Booking behaviour (clamped defaults)', [
    row('BOOKING_HOLD_MINUTES', 'var', 'o', '–', 'o', 'o', 'default 15'),
    row('BOOKING_LEASE_GRACE_SECONDS', 'var', 'o', '–', 'o', 'o', 'default 120; a payment safety window, do not shorten'),
    row('BOOKING_LOCK_SECONDS', 'var', 'o', '–', 'o', 'o', 'default 120'),
    row('BOOKING_QUOTE_MINUTES', 'var', 'o', '–', 'o', 'o', 'default 20'),
    row('BOOKING_STALE_HOLD_MINUTES', 'var', 'o', '–', 'o', 'o', 'default 180'),
    row('BOOKING_INVENTORY_MONTHS', 'var', 'o', '–', 'o', 'o', 'default 18'),
    row('BOOKING_RESERVATION_BACKFILL_MONTHS', 'var', 'o', '–', 'o', 'o', ''),
    row('BOOKING_RESERVATION_WINDOW_DAYS', 'var', 'o', '–', 'o', 'o', ''),
    row('RESERVATION_SYNC_SUBREQUEST_BUDGET', 'var', 'o', '–', 'o', 'o', 'Workers subrequest limit'),
    row('OBSERVE_SUCCESS_INTERVAL_MS', 'local', 'o', '–', '–', '–', 'how often a successful provider call is recorded; tests only'),
    row('PROVIDER_TIMEOUT_MS', 'local', 'o', '–', '–', '–', ''),
  ]],
  ['Finance and invoices (tax adviser first)', [
    row('INVOICE_ISSUER_LEGAL_NAME', 'secret', 'o', '–', 'o', 'o', ''),
    row('INVOICE_ISSUER_ADDRESS', 'secret', 'o', '–', 'o', 'o', ''),
    row('INVOICE_ISSUER_TAX_ID', 'secret', 'o', '–', 'o', 'o', ''),
    row('INVOICE_SERIES', 'var', 'o', '–', 'o', 'o', ''),
    row('INVOICE_SMALL_BUSINESS', 'var', 'o', '–', 'o', 'o', 'no default is assumed'),
    row('INVOICE_VAT_ACCOMMODATION_PERCENT', 'var', 'o', '–', 'o', 'o', 'no default is assumed'),
    row('INVOICE_VAT_SERVICE_PERCENT', 'var', 'o', '–', 'o', 'o', 'no default is assumed'),
    row('INVOICE_VAT_CITY_TAX_PERCENT', 'var', 'o', '–', 'o', 'o', 'no default is assumed'),
    row('INVOICE_VAT_DEPOSIT_PERCENT', 'var', 'o', '–', 'o', 'o', 'no default is assumed'),
    row('FINANCE_ACCOMMODATION_TAX_CODE', 'var', 'o', '–', 'o', 'o', ''),
    row('FINANCE_CLEANING_EXPECTED_NET_CENTS', 'var', 'o', '–', 'o', 'o', ''),
    row('FINANCE_DATEV_EXPORT_ENABLED', 'var', 'o', '–', 'o', 'o', ''),
    row('FINANCE_DATEV_SKR', 'var', 'o', '–', 'o', 'o', ''),
    row('FINANCE_DOCUMENT_BUCKET', 'var', 'o', '–', 'o', 'o', ''),
    row('FINANCE_EINVOICE_GENERATION_ENABLED', 'var', 'o', '–', 'o', 'o', ''),
    row('FINANCE_EINVOICE_VALIDATOR_URL', 'var', 'o', '–', 'o', 'o', ''),
    row('FINANCE_IMPORT_SUBREQUEST_BUDGET', 'var', 'o', '–', 'o', 'o', ''),
    row('FINANCE_INGESTION_BATCH', 'var', 'o', '–', 'o', 'o', ''),
    row('FINANCE_INGESTION_SECRET', 'secret', 'o', '–', 'o', 'o', ''),
  ]],
];

export const NAMES = MATRIX.flatMap(([, rows]) => rows.map((r) => r.name));

export function markdown() {
  const out = [
    '# Configuration matrix',
    '',
    'Generated by `node scripts/config-matrix.mjs --write`. Do not edit by hand.',
    'Names only. The Atelier (`ATELIER_*`) has its own database, Stripe account and mail: docs/atelier/operations.md.',
    '',
    '**Set in**: `secret` = `npx wrangler secret put NAME --env <env>` (prompts, is not echoed) · `var` = `wrangler.jsonc`, a reviewed commit · `build` = present when `npm run cf:build` runs, compiled into the browser bundle · `local` = a developer machine.',
    '`secret` and `var` are read at **runtime**; a new `var` needs a deploy, a new `secret` takes effect at once.',
    '',
    '**Cells**: `R` required for the site and Control · `P` required for paid booking · `M` required for guest mail · `o` optional · `–` leave unset · `refused` the application refuses the configuration · otherwise the exact value.',
    '',
    'Verify without printing a value: `node scripts/release-preflight.mjs <dotenv file>` (docs/release/direct-booking-launch.md §2).',
    '',
  ];
  for (const [title, rows] of MATRIX) {
    out.push(`## ${title}`, '', '| Variable | Set in | Local | Preview | Staging | Production | Note |', '|---|---|---|---|---|---|---|');
    for (const r of rows) out.push(`| \`${r.name}\` | ${r.store} | ${r.local} | ${r.preview} | ${r.staging} | ${r.production} | ${r.note} |`);
    out.push('');
  }
  return out.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--write')) {
    writeFileSync('docs/release/configuration-matrix.md', markdown());
    console.log(`docs/release/configuration-matrix.md: ${NAMES.length} variables`);
  } else console.log(markdown());
}
