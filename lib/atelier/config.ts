/**
 * ══════════════════════════════════════════════════════════════════════════
 * BoLaGio Atelier — configuration and the sales gate.
 *
 * Pure: reads an injectable env source, imports only the environment model.
 * Nothing in lib/atelier imports lib/booking, lib/payments, lib/finance or
 * lib/supabase, and nothing there imports lib/atelier
 * (tests/atelier/isolation.test.ts).
 *
 * Variables (all server-side; none is NEXT_PUBLIC):
 *   ATELIER_SALES_ENABLED            "true" to sell. Default: off.
 *   ATELIER_SUPABASE_URL             the Atelier's OWN Supabase project
 *   ATELIER_SUPABASE_SERVICE_ROLE_KEY
 *   ATELIER_STRIPE_MODE              test | live
 *   ATELIER_STRIPE_SECRET_KEY        restricted key: Checkout Sessions write,
 *                                    Refunds write, nothing else
 *   ATELIER_STRIPE_WEBHOOK_SECRET    of the endpoint /api/atelier/webhooks/stripe
 *   ATELIER_STRIPE_SIMULATOR_URL     honoured only under APP_ENV=local + test
 *   ATELIER_REFUNDS_ENABLED          "true" to let Control execute refunds
 *   ATELIER_EMAIL_TRANSPORT          resend | disabled (default disabled)
 *   ATELIER_EMAIL_ALLOWED_RECIPIENTS outside production (no simulator): REQUIRED
 *                                    with resend; comma-separated addresses or
 *                                    @domain entries. Anything else is suppressed.
 *                                    Refused in production.
 *   ATELIER_RESEND_API_KEY, ATELIER_EMAIL_FROM, ATELIER_EMAIL_REPLY_TO,
 *   ATELIER_NOTIFY_EMAIL             operator inbox for enquiries/reviews;
 *                                    REQUIRED for sales in production (A-16)
 *   ATELIER_CRON_SECRET              bearer for /api/atelier/cron/*
 *   ATELIER_TICKET_LINK_SECRET       HMAC key for signed ticket links (≥ 32
 *                                    characters, distinct from every other
 *                                    secret). Optional; a feature that signs
 *                                    links refuses to run without it.
 *   ATELIER_RESEND_WEBHOOK_SECRET    signing secret (whsec_…) of the Resend
 *                                    delivery-status webhook. Optional; the
 *                                    webhook refuses every request without it.
 *   ATELIER_PLACEHOLDER_MEDIA        "true" shows labelled placeholders
 *                                    (refused in production)
 *   ATELIER_PREVIEW                  "true" renders labelled DEMONSTRATION data
 *                                    (lib/atelier/preview.ts) so the Atelier can
 *                                    be reviewed before its database exists.
 *                                    Honoured only outside production AND only
 *                                    while no Atelier database is configured —
 *                                    so preview data can never sit next to real
 *                                    data, and every write still fails (there is
 *                                    no database to write to). Never sells.
 *
 * A full secret key (`sk_live_…`) is refused in production (A-18): the
 * Atelier needs a restricted key (`rk_live_…`) with Checkout Sessions and
 * Refunds write only, so a leaked key cannot read or move anything else.
 *
 * Contradictions REFUSE sales (never warn-and-continue), as in
 * lib/config/environment.ts.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { appEnvironment, type AppEnvironment } from '@/lib/config/environment';

/** One plain address: what the outbox can send the team's mail to. */
const NOTIFY_ADDRESS = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;

export type AtelierEnvSource = Readonly<Record<string, string | undefined>>;

export interface AtelierConfig {
  environment: AppEnvironment;
  database: { url?: string; serviceRoleKey?: string; configured: boolean };
  stripe: {
    mode?: 'test' | 'live';
    secretKey?: string;
    webhookSecret?: string;
    simulatorUrl?: string;
    configured: boolean;
  };
  email: {
    transport: 'resend' | 'disabled';
    resendApiKey?: string;
    from?: string;
    replyTo?: string;
    notify?: string;
    /** Local test stack only: a Resend-shaped simulator. */
    simulatorUrl?: string;
    /**
     * Outside production: the only recipients email may reach (exact
     * addresses or "@domain"). null = unrestricted (production, simulator).
     */
    allowedRecipients: string[] | null;
  };
  cronSecret?: string;
  /** For signed ticket links. Undefined when absent or unusable: the caller fails closed. */
  ticketLinkSecret?: string;
  /** For verifying Resend's delivery webhook. Undefined when absent or unusable: the webhook refuses. */
  resendWebhookSecret?: string;
  refundsEnabled: boolean;
  placeholderMedia: boolean;
  /**
   * Staging review mode: labelled demonstration editions, no database, no
   * sales, no email, no refunds. Never true in production; never true when
   * the Atelier database is configured.
   */
  preview: boolean;
  salesRequested: boolean;
  /** Each names variables, never values. Non-empty ⇒ no sales. */
  refusals: string[];
  salesPermitted: boolean;
}

function read(source: AtelierEnvSource, name: string): string | undefined {
  const v = source[name];
  return v && v.trim() !== '' ? v.trim() : undefined;
}

function keyMode(key: string | undefined, prefixes: string[]): 'test' | 'live' | null {
  if (!key) return null;
  for (const p of prefixes) {
    if (key.startsWith(`${p}_test_`)) return 'test';
    if (key.startsWith(`${p}_live_`)) return 'live';
  }
  return null;
}

function sameHost(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  try {
    return new URL(a).host.toLowerCase() === new URL(b).host.toLowerCase();
  } catch {
    return a === b;
  }
}

export function atelierConfig(source: AtelierEnvSource = process.env): AtelierConfig {
  const environment = appEnvironment(source);
  const refusals: string[] = [];

  const dbUrl = read(source, 'ATELIER_SUPABASE_URL');
  const dbKey = read(source, 'ATELIER_SUPABASE_SERVICE_ROLE_KEY');

  const rawMode = read(source, 'ATELIER_STRIPE_MODE');
  const mode = rawMode === 'test' || rawMode === 'live' ? rawMode : undefined;
  const secretKey = read(source, 'ATELIER_STRIPE_SECRET_KEY');
  const webhookSecret = read(source, 'ATELIER_STRIPE_WEBHOOK_SECRET');
  const sim = read(source, 'ATELIER_STRIPE_SIMULATOR_URL');
  const simulatorUrl = sim && environment === 'local' && mode === 'test' ? sim : undefined;

  const transportRaw = read(source, 'ATELIER_EMAIL_TRANSPORT');
  let transport: 'resend' | 'disabled' = transportRaw === 'resend' ? 'resend' : 'disabled';
  // A Resend-shaped simulator for the local test stack only (tests/simulators/mail-sim.mjs).
  const mailSim = read(source, 'ATELIER_EMAIL_SIMULATOR_URL');
  const emailSimulatorUrl = mailSim && environment === 'local' ? mailSim : undefined;
  // Staging must never email a real guest: outside production, real sending
  // needs an explicit recipient allowlist, or the transport stays disabled.
  const allowRaw = read(source, 'ATELIER_EMAIL_ALLOWED_RECIPIENTS');
  const allowList = allowRaw
    ? allowRaw.split(',').map((e) => e.trim().toLowerCase()).filter((e) => /^[^\s@,]*@[^\s@,]+\.[^\s@,]+$/.test(e))
    : [];
  let allowedRecipients: string[] | null = null;

  const salesRequested = read(source, 'ATELIER_SALES_ENABLED') === 'true';
  const placeholderMedia = read(source, 'ATELIER_PLACEHOLDER_MEDIA') === 'true';

  // ── Isolation: the Atelier never shares the accommodation database. ──────
  if (dbUrl && sameHost(dbUrl, read(source, 'SUPABASE_URL')) && environment !== 'local') {
    refusals.push('ATELIER_SUPABASE_URL points at the accommodation project (SUPABASE_URL)');
  }
  if (dbKey && dbKey === read(source, 'SUPABASE_SERVICE_ROLE_KEY')) {
    refusals.push('ATELIER_SUPABASE_SERVICE_ROLE_KEY equals SUPABASE_SERVICE_ROLE_KEY');
  }
  if (secretKey && secretKey === read(source, 'STRIPE_SECRET_KEY')) {
    refusals.push('ATELIER_STRIPE_SECRET_KEY equals the accommodation STRIPE_SECRET_KEY');
  }
  if (webhookSecret && webhookSecret === read(source, 'STRIPE_WEBHOOK_SECRET')) {
    refusals.push('ATELIER_STRIPE_WEBHOOK_SECRET equals the accommodation STRIPE_WEBHOOK_SECRET');
  }

  // ── Stripe: mode, prefixes, environment ─────────────────────────────────
  let stripeProblem: string | null = null;
  if (!mode) stripeProblem = 'ATELIER_STRIPE_MODE is not exactly "test" or "live"';
  else if (!secretKey) stripeProblem = 'ATELIER_STRIPE_SECRET_KEY is missing';
  else if (keyMode(secretKey, ['rk', 'sk']) !== mode) stripeProblem = 'ATELIER_STRIPE_SECRET_KEY does not match ATELIER_STRIPE_MODE';
  else if (!webhookSecret?.startsWith('whsec_')) stripeProblem = 'ATELIER_STRIPE_WEBHOOK_SECRET is missing';
  // A-18: production takes a restricted key only. (Prefix built from parts so no key-shaped literal sits in the source.)
  if (environment === 'production' && secretKey?.startsWith(['sk', 'live', ''].join('_'))) {
    refusals.push('ATELIER_STRIPE_SECRET_KEY is a full secret key in production; use a restricted key');
  }
  if (mode === 'live' && environment !== 'production') refusals.push('ATELIER_STRIPE_MODE=live outside production');
  if (mode === 'test' && environment === 'production') refusals.push('ATELIER_STRIPE_MODE=test in production');
  if (sim && !simulatorUrl) refusals.push('ATELIER_STRIPE_SIMULATOR_URL is set outside APP_ENV=local test mode');

  if (mailSim && !emailSimulatorUrl) refusals.push('ATELIER_EMAIL_SIMULATOR_URL is set outside APP_ENV=local');

  if (environment === 'production') {
    if (allowRaw) refusals.push('ATELIER_EMAIL_ALLOWED_RECIPIENTS is set in production');
  } else if (transport === 'resend' && !emailSimulatorUrl) {
    if (allowList.length === 0) {
      refusals.push('ATELIER_EMAIL_TRANSPORT=resend outside production without ATELIER_EMAIL_ALLOWED_RECIPIENTS');
      transport = 'disabled';
    } else {
      allowedRecipients = allowList;
    }
  }

  if (placeholderMedia && environment === 'production') {
    refusals.push('ATELIER_PLACEHOLDER_MEDIA=true in production');
  }

  const databaseConfigured = Boolean(dbUrl && dbKey);

  // ── Optional secrets: usable, or absent. Never half-valid. ───────────────
  const cronSecret = read(source, 'ATELIER_CRON_SECRET');
  const ticketRaw = read(source, 'ATELIER_TICKET_LINK_SECRET');
  let ticketLinkSecret: string | undefined;
  if (ticketRaw) {
    if (ticketRaw.length < 32) refusals.push('ATELIER_TICKET_LINK_SECRET is shorter than 32 characters');
    else if ([cronSecret, dbKey, secretKey, webhookSecret].includes(ticketRaw)) refusals.push('ATELIER_TICKET_LINK_SECRET reuses another secret');
    else ticketLinkSecret = ticketRaw;
  }
  const resendHookRaw = read(source, 'ATELIER_RESEND_WEBHOOK_SECRET');
  let resendWebhookSecret: string | undefined;
  if (resendHookRaw) {
    if (!resendHookRaw.startsWith('whsec_') || resendHookRaw.length < 16) refusals.push('ATELIER_RESEND_WEBHOOK_SECRET is not a whsec_ signing secret');
    else if (resendHookRaw === webhookSecret) refusals.push('ATELIER_RESEND_WEBHOOK_SECRET equals ATELIER_STRIPE_WEBHOOK_SECRET');
    else resendWebhookSecret = resendHookRaw;
  }

  // ── Preview: demonstration data, reachable only where nothing is real ───
  const previewRequested = read(source, 'ATELIER_PREVIEW') === 'true';
  let preview = false;
  if (previewRequested) {
    if (environment === 'production') refusals.push('ATELIER_PREVIEW=true in production');
    else if (databaseConfigured) refusals.push('ATELIER_PREVIEW=true while the Atelier database is configured');
    else preview = true;
  }
  if (preview) {
    // Nothing leaves a preview: no mail, no refunds, no sale.
    transport = 'disabled';
    allowedRecipients = null;
    if (salesRequested) refusals.push('ATELIER_SALES_ENABLED=true with ATELIER_PREVIEW=true');
  }

  if (salesRequested) {
    if (!databaseConfigured) refusals.push('ATELIER_SALES_ENABLED=true without ATELIER_SUPABASE_URL / _SERVICE_ROLE_KEY');
    if (stripeProblem) refusals.push(stripeProblem);
  }

  // A-16: a live sale creates mail only a person can act on — orders held for
  // review, private enquiries, internal alerts. Without a team address those
  // rows are `blocked`, so a production launch without one is refused rather
  // than discovered later as silently unanswered guests.
  const notify = read(source, 'ATELIER_NOTIFY_EMAIL');
  if (salesRequested && environment === 'production' && !(notify && NOTIFY_ADDRESS.test(notify))) {
    refusals.push('ATELIER_SALES_ENABLED=true in production without a valid ATELIER_NOTIFY_EMAIL');
  }

  return {
    environment,
    database: { url: dbUrl, serviceRoleKey: dbKey, configured: databaseConfigured },
    stripe: { mode, secretKey, webhookSecret, simulatorUrl, configured: !stripeProblem },
    email: {
      transport,
      resendApiKey: read(source, 'ATELIER_RESEND_API_KEY'),
      from: read(source, 'ATELIER_EMAIL_FROM'),
      replyTo: read(source, 'ATELIER_EMAIL_REPLY_TO'),
      notify,
      simulatorUrl: emailSimulatorUrl,
      allowedRecipients,
    },
    cronSecret,
    ticketLinkSecret,
    resendWebhookSecret,
    refundsEnabled: !preview && read(source, 'ATELIER_REFUNDS_ENABLED') === 'true',
    placeholderMedia: (placeholderMedia || preview) && environment !== 'production',
    preview,
    salesRequested,
    refusals,
    salesPermitted: salesRequested && refusals.length === 0,
  };
}

/** The reason sales are closed, for operators. Never shown to guests verbatim. */
export function salesClosedReason(config: AtelierConfig): string | null {
  if (config.salesPermitted) return null;
  if (!config.salesRequested) return 'ATELIER_SALES_ENABLED is not "true"';
  return config.refusals.join('; ');
}
