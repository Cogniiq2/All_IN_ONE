import { afterEach, describe, expect, it, vi } from 'vitest';
import { atelierConfig } from '@/lib/atelier/config';
import { deriveAvailability } from '@/lib/atelier/availability';
import {
  PREVIEW_FORMATS,
  previewAdminEdition,
  previewAdminEditions,
  previewEditions,
  previewEnquiries,
  previewSearchOrders,
} from '@/lib/atelier/preview';

const k = (...p: string[]) => p.join('_');
const staging = { APP_ENV: 'staging', ATELIER_PREVIEW: 'true', SUPABASE_URL: 'https://lqgtmoulqzmrhglabrms.supabase.co' };

describe('Atelier preview gate', () => {
  it('is on only outside production and only without an Atelier database', () => {
    expect(atelierConfig(staging).preview).toBe(true);
    expect(atelierConfig({ ...staging, APP_ENV: 'preview' }).preview).toBe(true);
    expect(atelierConfig({ ...staging, APP_ENV: 'local' }).preview).toBe(true);
    expect(atelierConfig({ ...staging, ATELIER_PREVIEW: 'TRUE' }).preview).toBe(false);
    expect(atelierConfig({ APP_ENV: 'staging' }).preview).toBe(false);
  });

  it('is refused in production, and an unknown APP_ENV counts as production', () => {
    for (const APP_ENV of ['production', 'Staging', '', 'prod']) {
      const c = atelierConfig({ ...staging, APP_ENV });
      expect(c.preview, APP_ENV).toBe(false);
      expect(c.refusals, APP_ENV).toContain('ATELIER_PREVIEW=true in production');
    }
  });

  it('is refused next to a real Atelier database, so demo rows never mix with real ones', () => {
    const c = atelierConfig({ ...staging, ATELIER_SUPABASE_URL: 'https://atelier.supabase.co', ATELIER_SUPABASE_SERVICE_ROLE_KEY: 'x' });
    expect(c.preview).toBe(false);
    expect(c.refusals).toContain('ATELIER_PREVIEW=true while the Atelier database is configured');
  });

  it('never sells, mails or refunds', () => {
    const c = atelierConfig({
      ...staging,
      ATELIER_SALES_ENABLED: 'true',
      ATELIER_REFUNDS_ENABLED: 'true',
      ATELIER_EMAIL_TRANSPORT: 'resend',
      ATELIER_EMAIL_ALLOWED_RECIPIENTS: 'owner@example.com',
      ATELIER_STRIPE_MODE: 'test',
      ATELIER_STRIPE_SECRET_KEY: k('rk', 'test', 'atelier'),
      ATELIER_STRIPE_WEBHOOK_SECRET: k('whsec', 'atelier'),
    });
    expect(c.preview).toBe(true);
    expect(c.salesPermitted).toBe(false);
    expect(c.refusals).toContain('ATELIER_SALES_ENABLED=true with ATELIER_PREVIEW=true');
    expect(c.refundsEnabled).toBe(false);
    expect(c.email.transport).toBe('disabled');
    expect(c.database.configured).toBe(false);
  });

  it('production without Atelier database credentials fails closed', () => {
    const c = atelierConfig({ APP_ENV: 'production', ATELIER_SALES_ENABLED: 'true', ATELIER_STRIPE_MODE: 'live', ATELIER_STRIPE_SECRET_KEY: k('rk', 'live', 'x'), ATELIER_STRIPE_WEBHOOK_SECRET: k('whsec', 'x') });
    expect(c.salesPermitted).toBe(false);
    expect(c.preview).toBe(false);
    expect(c.refusals).toContain('ATELIER_SALES_ENABLED=true without ATELIER_SUPABASE_URL / _SERVICE_ROLE_KEY');
  });
});

describe('Atelier preview data', () => {
  const nows = Array.from({ length: 14 }, (_, i) => new Date(Date.UTC(2026, 11, 1 + i * 27, 9 + (i % 12))));

  it('labels every evening as a demonstration and names nobody', () => {
    for (const e of previewEditions()) {
      expect(e.title.de).toMatch(/Vorschau/);
      expect(e.title.en).toMatch(/Preview/);
      expect(e.theme?.de).toMatch(/Demonstrationsabend/);
      expect(e.description.de).toMatch(/findet nicht statt/);
      expect(e.description.en).toMatch(/does not take place/);
      expect(e.people).toEqual([]);
      expect(e.hero?.isPlaceholder).toBe(true);
    }
  });

  it('never shows scarcity: no evening is "few left" or sold out, on any day', () => {
    for (const now of nows) {
      for (const e of previewEditions(now)) {
        const a = deriveAvailability(e, now);
        expect(['available', 'coming_soon'], `${now.toISOString()} ${e.slug}`).toContain(a.state);
        expect(e.remaining).toBeGreaterThan(5);
      }
    }
  });

  it('is always in the future, with valid slugs and the seeded format prices', () => {
    for (const now of nows) {
      for (const e of previewEditions(now)) {
        expect(Date.parse(e.doorsAt)).toBeGreaterThan(now.getTime());
        expect(Date.parse(e.startsAt)).toBeGreaterThan(Date.parse(e.doorsAt));
        expect(Date.parse(e.endsAt)).toBeGreaterThan(Date.parse(e.startsAt));
        expect(e.slug).toMatch(/^[a-z0-9][a-z0-9-]{2,80}$/);
        expect(e.priceCents).toBe(PREVIEW_FORMATS.find((f) => f.code === e.formatCode)!.defaultPriceCents);
      }
    }
    // Migration 20261216120000 seeds 59 € and 69 €.
    expect(PREVIEW_FORMATS.map((f) => f.defaultPriceCents)).toEqual([5900, 6900]);
  });

  it('keeps Control consistent with the public seats, invents no VAT rate and uses undeliverable addresses', () => {
    const pub = new Map(previewEditions().map((e) => [e.id, e]));
    for (const e of previewAdminEditions()) {
      expect(e.vatRateBp).toBeNull();
      expect(e.figures.vatContainedCents).toBe(0);
      expect(e.capacity - e.figures.seatsSold).toBe(pub.get(e.id)!.remaining);
      const detail = previewAdminEdition(e.id)!;
      for (const o of detail.orders) {
        expect(o.email).toMatch(/@example\.invalid$/);
        expect(o.orderNumber).toMatch(/^ATL-DEMO-/);
        expect(o.livemode).toBe(false);
        expect(o.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
      }
    }
    for (const q of previewEnquiries()) expect(q.email).toMatch(/@example\.invalid$/);
    expect(previewAdminEdition('00000000-0000-4000-8000-000000000000')).toBeNull();
    expect(previewSearchOrders('demo').length).toBeGreaterThan(0);
    expect(previewSearchOrders('de')).toEqual([]);
  });
});

describe('Atelier preview at runtime', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  function env(vars: Record<string, string>) {
    for (const name of ['APP_ENV', 'ATELIER_PREVIEW', 'ATELIER_SUPABASE_URL', 'ATELIER_SUPABASE_SERVICE_ROLE_KEY', 'ATELIER_SALES_ENABLED']) vi.stubEnv(name, '');
    for (const [name, value] of Object.entries(vars)) vi.stubEnv(name, value);
  }

  it('serves demonstration editions on staging, with sales closed', async () => {
    env({ APP_ENV: 'staging', ATELIER_PREVIEW: 'true' });
    const { loadAtelierPublic } = await import('@/lib/atelier/public');
    const data = await loadAtelierPublic();
    expect(data.preview).toBe(true);
    expect(data.editions.length).toBe(4);
    expect(data.salesOpen).toBe(false);
    expect(data.connected).toBe(false);
    expect(data.privatePrices).toBeNull();
  });

  it('serves nothing in production, even with the switch set', async () => {
    env({ APP_ENV: 'production', ATELIER_PREVIEW: 'true' });
    const { loadAtelierPublic } = await import('@/lib/atelier/public');
    const data = await loadAtelierPublic();
    expect(data.preview).toBe(false);
    expect(data.editions).toEqual([]);
    expect(data.formats).toEqual([]);
  });

  it('refuses every write: checkout, waitlist, enquiry', async () => {
    env({ APP_ENV: 'staging', ATELIER_PREVIEW: 'true', ATELIER_SALES_ENABLED: 'true' });
    const { startCheckout } = await import('@/lib/atelier/checkout');
    const body = { edition: 'atelier-session-vorschau', quantity: 1, firstName: 'A', lastName: 'B', email: 'a@example.com', locale: 'de', acceptTerms: true, marketingConsent: false };
    await expect(startCheckout(body, 'https://bolagio-staging.example')).rejects.toMatchObject({ code: 'sales_closed' });

    const post = (body: unknown) => new Request('https://staging.example/api', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' }, body: JSON.stringify(body) });
    const waitlist = await import('@/app/api/atelier/waitlist/route');
    const w = await waitlist.POST(post({ name: 'A', email: 'a@example.com', quantity: 1, locale: 'de', consent: true }));
    expect(w.status).toBe(503);
    const enquiry = await import('@/app/api/atelier/enquiry/route');
    const q = await enquiry.POST(post({ kind: 'private_atelier', groupSize: 8, name: 'A', email: 'a@example.com', locale: 'de', consent: true }));
    expect(q.status).toBe(503);
    const checkout = await import('@/app/api/atelier/checkout/route');
    const c = await checkout.POST(post(body));
    expect([403, 503]).toContain(c.status);
  });

  it('rewrites the homepage only on the preview', async () => {
    env({ APP_ENV: 'staging', ATELIER_PREVIEW: 'true' });
    const { NextRequest } = await import('next/server');
    let { middleware } = await import('@/middleware');
    const on = await middleware(new NextRequest('https://bolagio-staging.example/'));
    expect(on.headers.get('x-middleware-rewrite')).toMatch(/\/staging-preview-home$/);
    expect(on.headers.get('x-robots-tag')).toMatch(/noindex/);

    vi.resetModules();
    env({ APP_ENV: 'production', ATELIER_PREVIEW: 'true' });
    ({ middleware } = await import('@/middleware'));
    const off = await middleware(new NextRequest('https://bolagio-residences.de/'));
    expect(off.headers.get('x-middleware-rewrite')).toBeNull();
  });
});
