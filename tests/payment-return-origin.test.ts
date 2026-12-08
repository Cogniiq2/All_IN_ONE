import { afterEach, describe, expect, it, vi } from 'vitest';
import { paymentReturnOrigin } from '@/lib/booking/config';
import { SITE_URL } from '@/lib/content/brand';

afterEach(() => vi.unstubAllEnvs());

describe('paymentReturnOrigin — where PayPal sends the buyer back', () => {
  it('is always the canonical domain in production, whatever PUBLIC_ORIGIN says', () => {
    vi.stubEnv('APP_ENV', 'production');
    vi.stubEnv('PUBLIC_ORIGIN', 'https://evil.example');
    expect(paymentReturnOrigin()).toBe(SITE_URL);
  });

  it('returns a staging tester to staging', () => {
    vi.stubEnv('APP_ENV', 'staging');
    vi.stubEnv('PUBLIC_ORIGIN', 'https://bolagio-staging.popovic-lazar0603.workers.dev/some/path');
    expect(paymentReturnOrigin()).toBe('https://bolagio-staging.popovic-lazar0603.workers.dev');
  });

  it('falls back to the canonical domain when unset, malformed or not https outside local', () => {
    vi.stubEnv('APP_ENV', 'staging');
    vi.stubEnv('PUBLIC_ORIGIN', '');
    expect(paymentReturnOrigin()).toBe(SITE_URL);
    vi.stubEnv('PUBLIC_ORIGIN', 'not a url');
    expect(paymentReturnOrigin()).toBe(SITE_URL);
    vi.stubEnv('PUBLIC_ORIGIN', 'http://bolagio-staging.example');
    expect(paymentReturnOrigin()).toBe(SITE_URL);
  });

  it('accepts plain http only on local', () => {
    vi.stubEnv('APP_ENV', 'local');
    vi.stubEnv('PUBLIC_ORIGIN', 'http://127.0.0.1:3100');
    expect(paymentReturnOrigin()).toBe('http://127.0.0.1:3100');
  });
});
