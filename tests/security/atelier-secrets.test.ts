/**
 * A-18 and the Atelier's optional secrets (lib/atelier/config.ts).
 * Key-shaped values are assembled with join('_') so no key-like literal sits in the repository.
 */

import { describe, expect, it } from 'vitest';
import { atelierConfig } from '@/lib/atelier/config';

const k = (...p: string[]) => p.join('_');
const prod = {
  APP_ENV: 'production',
  ATELIER_SUPABASE_URL: 'https://atelier-project.example.invalid',
  ATELIER_SUPABASE_SERVICE_ROLE_KEY: 'atelier-service-role',
  ATELIER_STRIPE_MODE: 'live',
  ATELIER_STRIPE_SECRET_KEY: k('rk', 'live', 'atelierkey'),
  ATELIER_STRIPE_WEBHOOK_SECRET: k('whsec', 'atelier'),
  SUPABASE_URL: 'https://accommodation.example.invalid',
  // A-16: a production launch needs a team address (tests/atelier/config.test.ts).
  ATELIER_NOTIFY_EMAIL: 'atelier-team@example.invalid',
};

describe('A-18: production takes a restricted Stripe key only', () => {
  it('a restricted live key in production is consistent', () => {
    const c = atelierConfig({ ...prod, ATELIER_SALES_ENABLED: 'true' });
    expect(c.refusals).toEqual([]);
    expect(c.salesPermitted).toBe(true);
  });

  it('a full live secret key in production refuses sales and names the variable, not the value', () => {
    const c = atelierConfig({ ...prod, ATELIER_SALES_ENABLED: 'true', ATELIER_STRIPE_SECRET_KEY: k('sk', 'live', 'fullkey') });
    expect(c.salesPermitted).toBe(false);
    expect(c.refusals.join(' ')).toContain('ATELIER_STRIPE_SECRET_KEY is a full secret key in production');
    expect(c.refusals.join(' ')).not.toContain('fullkey');
  });

  it('test keys outside production are untouched by the rule', () => {
    const c = atelierConfig({ ...prod, APP_ENV: 'staging', ATELIER_STRIPE_MODE: 'test', ATELIER_STRIPE_SECRET_KEY: k('sk', 'test', 'x') });
    expect(c.refusals).toEqual([]);
  });
});

describe('ATELIER_TICKET_LINK_SECRET and ATELIER_RESEND_WEBHOOK_SECRET', () => {
  const base = { ...prod, APP_ENV: 'staging', ATELIER_STRIPE_MODE: 'test', ATELIER_STRIPE_SECRET_KEY: k('rk', 'test', 'x') };

  it('are optional: absent means undefined and no refusal (the preview needs neither)', () => {
    const c = atelierConfig(base);
    expect(c.ticketLinkSecret).toBeUndefined();
    expect(c.resendWebhookSecret).toBeUndefined();
    expect(c.refusals).toEqual([]);
    const preview = atelierConfig({ APP_ENV: 'staging', ATELIER_PREVIEW: 'true' });
    expect(preview.preview).toBe(true);
    expect(preview.ticketLinkSecret).toBeUndefined();
  });

  it('are usable or absent, never half-valid', () => {
    const good = atelierConfig({ ...base, ATELIER_TICKET_LINK_SECRET: 't'.repeat(40), ATELIER_RESEND_WEBHOOK_SECRET: k('whsec', 'resendsigningkey') });
    expect(good.ticketLinkSecret).toBe('t'.repeat(40));
    expect(good.resendWebhookSecret).toBe(k('whsec', 'resendsigningkey'));

    const short = atelierConfig({ ...base, ATELIER_TICKET_LINK_SECRET: 'short' });
    expect(short.ticketLinkSecret).toBeUndefined();
    expect(short.refusals.join(' ')).toContain('ATELIER_TICKET_LINK_SECRET is shorter than 32 characters');

    const reused = atelierConfig({ ...base, ATELIER_CRON_SECRET: 'c'.repeat(40), ATELIER_TICKET_LINK_SECRET: 'c'.repeat(40) });
    expect(reused.ticketLinkSecret).toBeUndefined();
    expect(reused.refusals.join(' ')).toContain('reuses another secret');

    const notWhsec = atelierConfig({ ...base, ATELIER_RESEND_WEBHOOK_SECRET: 'plain-secret-value' });
    expect(notWhsec.resendWebhookSecret).toBeUndefined();
    expect(notWhsec.refusals.join(' ')).not.toContain('plain-secret-value');

    const same = atelierConfig({ ...base, ATELIER_RESEND_WEBHOOK_SECRET: k('whsec', 'atelier') });
    expect(same.resendWebhookSecret).toBeUndefined();
  });
});
