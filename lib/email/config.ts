/**
 * ══════════════════════════════════════════════════════════════════════════
 * Core (Residences, Galerie 26, Control) transactional email configuration.
 *
 * The Atelier has its OWN configuration (lib/atelier/config.ts) and its own
 * Resend key; this file never reads an ATELIER_* variable, and refuses to
 * run with the Atelier's key or webhook secret (isolation).
 *
 * Variables (server-side only; none is NEXT_PUBLIC):
 *   BOLAGIO_MAIL_TRANSPORT            resend | disabled (default disabled)
 *   RESEND_API_KEY                    the core key (sending access, one domain)
 *   BOLAGIO_MAIL_FROM                 e.g. "BoLaGio Residences <residences@mail…>"
 *                                     — no default is invented (owner decision)
 *   BOLAGIO_MAIL_REPLY_TO             e.g. info@bolagio-residences.de (M365)
 *   BOLAGIO_MAIL_NOTIFY               team inbox for internal notifications
 *   BOLAGIO_MAIL_ALLOWED_RECIPIENTS   outside production: REQUIRED with resend
 *                                     (comma-separated addresses / @domain);
 *                                     refused in production
 *   RESEND_WEBHOOK_SECRET             whsec_… of /api/webhooks/resend
 *
 * Contradictions disable sending (fail closed) and are listed in `refusals`
 * by variable NAME, never value.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { appEnvironment, type AppEnvironment } from '@/lib/config/environment';
import type { ResendTransportConfig } from './transport';

export type EmailEnvSource = Readonly<Record<string, string | undefined>>;

export interface CoreEmailConfig {
  environment: AppEnvironment;
  transport: ResendTransportConfig;
  notify?: string;
  webhookSecret?: string;
  refusals: string[];
}

function read(source: EmailEnvSource, name: string): string | undefined {
  const v = source[name];
  return v && v.trim() !== '' ? v.trim() : undefined;
}

const ADDRESS = /^[^\s@,]*@[^\s@,]+\.[^\s@,]+$/;

export function coreEmailConfig(source: EmailEnvSource = process.env): CoreEmailConfig {
  const environment = appEnvironment(source);
  const refusals: string[] = [];
  let transport: 'resend' | 'disabled' = read(source, 'BOLAGIO_MAIL_TRANSPORT') === 'resend' ? 'resend' : 'disabled';
  const apiKey = read(source, 'RESEND_API_KEY');
  const webhookSecret = read(source, 'RESEND_WEBHOOK_SECRET');
  const allowRaw = read(source, 'BOLAGIO_MAIL_ALLOWED_RECIPIENTS');
  const allowList = allowRaw ? allowRaw.split(',').map((e) => e.trim().toLowerCase()).filter((e) => ADDRESS.test(e)) : [];
  let allowedRecipients: string[] | null = null;

  if (apiKey && apiKey === read(source, 'ATELIER_RESEND_API_KEY')) {
    refusals.push('RESEND_API_KEY equals ATELIER_RESEND_API_KEY');
    transport = 'disabled';
  }
  if (webhookSecret && webhookSecret === read(source, 'ATELIER_RESEND_WEBHOOK_SECRET')) {
    refusals.push('RESEND_WEBHOOK_SECRET equals ATELIER_RESEND_WEBHOOK_SECRET');
  }

  if (environment === 'production') {
    if (allowRaw) {
      refusals.push('BOLAGIO_MAIL_ALLOWED_RECIPIENTS is set in production');
      transport = 'disabled';
    }
  } else if (transport === 'resend') {
    if (allowList.length === 0) {
      refusals.push('BOLAGIO_MAIL_TRANSPORT=resend outside production without BOLAGIO_MAIL_ALLOWED_RECIPIENTS');
      transport = 'disabled';
    } else {
      allowedRecipients = allowList;
    }
  }

  return {
    environment,
    transport: {
      transport,
      resendApiKey: apiKey,
      from: read(source, 'BOLAGIO_MAIL_FROM'),
      replyTo: read(source, 'BOLAGIO_MAIL_REPLY_TO'),
      allowedRecipients,
      environment,
    },
    notify: read(source, 'BOLAGIO_MAIL_NOTIFY'),
    // A shared secret would let one project's events be replayed into the other: refuse it.
    webhookSecret: refusals.some((r) => r.startsWith('RESEND_WEBHOOK_SECRET')) ? undefined : webhookSecret,
    refusals,
  };
}
