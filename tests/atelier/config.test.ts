import { describe, expect, it } from 'vitest';
import { atelierConfig } from '@/lib/atelier/config';

const k = (...p: string[]) => p.join('_');
const base = {
  APP_ENV: 'staging',
  ATELIER_SUPABASE_URL: 'https://atelier-project.supabase.co',
  ATELIER_SUPABASE_SERVICE_ROLE_KEY: 'atelier-service-role',
  ATELIER_STRIPE_MODE: 'test',
  ATELIER_STRIPE_SECRET_KEY: k('rk', 'test', 'atelierkey'),
  ATELIER_STRIPE_WEBHOOK_SECRET: k('whsec', 'atelier'),
  SUPABASE_URL: 'https://lqgtmoulqzmrhglabrms.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'accommodation-service-role',
  STRIPE_SECRET_KEY: k('rk', 'test', 'accommodation'),
  STRIPE_WEBHOOK_SECRET: k('whsec', 'accommodation'),
};

describe('Atelier sales gate', () => {
  it('is closed by default, even fully configured', () => {
    const c = atelierConfig(base);
    expect(c.salesPermitted).toBe(false);
    expect(c.refusals).toEqual([]);
  });

  it('opens only when requested and consistent', () => {
    expect(atelierConfig({ ...base, ATELIER_SALES_ENABLED: 'true' }).salesPermitted).toBe(true);
    expect(atelierConfig({ ...base, ATELIER_SALES_ENABLED: 'TRUE' }).salesPermitted).toBe(false);
  });

  it('refuses the accommodation database, key or Stripe credentials', () => {
    const cases: Record<string, string>[] = [
      { ATELIER_SUPABASE_URL: 'https://lqgtmoulqzmrhglabrms.supabase.co' },
      { ATELIER_SUPABASE_SERVICE_ROLE_KEY: 'accommodation-service-role' },
      { ATELIER_STRIPE_SECRET_KEY: k('rk', 'test', 'accommodation') },
      { ATELIER_STRIPE_WEBHOOK_SECRET: k('whsec', 'accommodation') },
    ];
    for (const override of cases) {
      const c = atelierConfig({ ...base, ATELIER_SALES_ENABLED: 'true', ...override });
      expect(c.salesPermitted, JSON.stringify(Object.keys(override))).toBe(false);
      expect(c.refusals.length).toBeGreaterThan(0);
      // Findings name variables, never values.
      expect(c.refusals.join(' ')).not.toMatch(/atelierkey|accommodation-service-role|lqgtmoul/);
    }
  });

  it('refuses live mode outside production and test mode in production', () => {
    expect(atelierConfig({ ...base, ATELIER_SALES_ENABLED: 'true', ATELIER_STRIPE_MODE: 'live', ATELIER_STRIPE_SECRET_KEY: k('rk', 'live', 'x') }).salesPermitted).toBe(false);
    expect(atelierConfig({ ...base, APP_ENV: 'production', ATELIER_SALES_ENABLED: 'true' }).salesPermitted).toBe(false);
    expect(atelierConfig({ ...base, ATELIER_SALES_ENABLED: 'true', ATELIER_STRIPE_SECRET_KEY: k('sk', 'live', 'x') }).salesPermitted).toBe(false);
  });

  it('treats an unknown APP_ENV as production', () => {
    const c = atelierConfig({ ...base, APP_ENV: 'Staging', ATELIER_SALES_ENABLED: 'true' });
    expect(c.environment).toBe('production');
    expect(c.salesPermitted).toBe(false);
  });

  it('refuses sales without a database, and placeholder media in production', () => {
    expect(atelierConfig({ ...base, ATELIER_SALES_ENABLED: 'true', ATELIER_SUPABASE_URL: '' }).salesPermitted).toBe(false);
    const prod = atelierConfig({ ...base, APP_ENV: 'production', ATELIER_PLACEHOLDER_MEDIA: 'true' });
    expect(prod.placeholderMedia).toBe(false);
    expect(prod.refusals).toContain('ATELIER_PLACEHOLDER_MEDIA=true in production');
  });

  it('honours the simulator only under APP_ENV=local in test mode', () => {
    expect(atelierConfig({ ...base, APP_ENV: 'local', ATELIER_STRIPE_SIMULATOR_URL: 'http://127.0.0.1:1' }).stripe.simulatorUrl).toBe('http://127.0.0.1:1');
    const staging = atelierConfig({ ...base, ATELIER_SALES_ENABLED: 'true', ATELIER_STRIPE_SIMULATOR_URL: 'http://127.0.0.1:1' });
    expect(staging.stripe.simulatorUrl).toBeUndefined();
    expect(staging.salesPermitted).toBe(false);
  });

  it('keeps refunds and email off unless switched on', () => {
    const c = atelierConfig(base);
    expect(c.refundsEnabled).toBe(false);
    expect(c.email.transport).toBe('disabled');
  });

  it('never lets staging email anyone outside the allowlist', () => {
    const resend = { ...base, ATELIER_EMAIL_TRANSPORT: 'resend', ATELIER_SALES_ENABLED: 'true' };
    const bare = atelierConfig(resend);
    expect(bare.email.transport).toBe('disabled');
    expect(bare.salesPermitted).toBe(false);
    expect(bare.refusals).toContain('ATELIER_EMAIL_TRANSPORT=resend outside production without ATELIER_EMAIL_ALLOWED_RECIPIENTS');

    const listed = atelierConfig({ ...resend, ATELIER_EMAIL_ALLOWED_RECIPIENTS: ' Owner@Example.com, @test.example , not-an-address' });
    expect(listed.email.transport).toBe('resend');
    expect(listed.email.allowedRecipients).toEqual(['owner@example.com', '@test.example']);
    expect(listed.salesPermitted).toBe(true);

    const garbage = atelierConfig({ ...resend, ATELIER_EMAIL_ALLOWED_RECIPIENTS: 'nobody, ,' });
    expect(garbage.email.transport).toBe('disabled');
  });

  it('sends to every guest in production, and refuses a leftover allowlist there', () => {
    const prod = { ...base, APP_ENV: 'production', ATELIER_STRIPE_MODE: 'live', ATELIER_STRIPE_SECRET_KEY: k('rk', 'live', 'atelierkey'), ATELIER_EMAIL_TRANSPORT: 'resend' };
    expect(atelierConfig(prod).email.allowedRecipients).toBeNull();
    expect(atelierConfig({ ...prod, ATELIER_EMAIL_ALLOWED_RECIPIENTS: 'owner@example.com' }).refusals).toContain('ATELIER_EMAIL_ALLOWED_RECIPIENTS is set in production');
  });

  it('A-16: refuses a production launch with sales on but no team address', () => {
    const prod = { ...base, APP_ENV: 'production', ATELIER_STRIPE_MODE: 'live', ATELIER_STRIPE_SECRET_KEY: k('rk', 'live', 'atelierkey'), ATELIER_SALES_ENABLED: 'true' };
    const missing = atelierConfig(prod);
    expect(missing.salesPermitted).toBe(false);
    expect(missing.refusals).toContain('ATELIER_SALES_ENABLED=true in production without a valid ATELIER_NOTIFY_EMAIL');
    // Not an address → the same refusal; the value is never echoed.
    const junk = atelierConfig({ ...prod, ATELIER_NOTIFY_EMAIL: 'team-inbox' });
    expect(junk.salesPermitted).toBe(false);
    expect(junk.refusals.join(' ')).not.toMatch(/team-inbox/);
    // With one, the launch configuration is consistent.
    const ok = atelierConfig({ ...prod, ATELIER_NOTIFY_EMAIL: 'atelier@example.com' });
    expect(ok.refusals).toEqual([]);
    expect(ok.salesPermitted).toBe(true);
    expect(ok.email.notify).toBe('atelier@example.com');
    // Outside production, or with sales off, the address stays optional.
    expect(atelierConfig({ ...base, ATELIER_SALES_ENABLED: 'true' }).salesPermitted).toBe(true);
    expect(atelierConfig({ ...prod, ATELIER_SALES_ENABLED: '' }).refusals).toEqual([]);
  });
});
