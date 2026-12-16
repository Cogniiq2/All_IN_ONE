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
});
