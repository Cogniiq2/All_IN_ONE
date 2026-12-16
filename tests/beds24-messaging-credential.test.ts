/**
 * The dedicated Beds24 messaging credential: its own refresh token, its own
 * cached access token, no fallback to the main production credential, and
 * the token value never appears in an error.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAccessToken, invalidateAccessToken } from '@/lib/integrations/beds24/auth';
import { ProviderError } from '@/lib/integrations/provider';

const calls: string[] = [];

beforeEach(() => {
  calls.length = 0;
  invalidateAccessToken();
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { headers: Record<string, string> }) => {
    const refresh = init.headers.refreshToken;
    calls.push(refresh);
    return new Response(JSON.stringify({ token: `access-for-${refresh}`, expiresIn: 3600 }), { status: 200 });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('Beds24 messaging credential', () => {
  it('uses BEDS24_MESSAGING_REFRESH_TOKEN, never the main token', async () => {
    vi.stubEnv('BEDS24_REFRESH_TOKEN', 'MAIN');
    vi.stubEnv('BEDS24_MESSAGING_REFRESH_TOKEN', 'MSG');
    expect(await getAccessToken('messaging')).toBe('access-for-MSG');
    expect(await getAccessToken('main')).toBe('access-for-MAIN');
    expect(calls).toEqual(['MSG', 'MAIN']);
  });

  it('keeps separate caches; invalidating one leaves the other', async () => {
    vi.stubEnv('BEDS24_REFRESH_TOKEN', 'MAIN');
    vi.stubEnv('BEDS24_MESSAGING_REFRESH_TOKEN', 'MSG');
    await getAccessToken('messaging'); await getAccessToken('main');
    invalidateAccessToken('messaging');
    await getAccessToken('messaging'); await getAccessToken('main');
    expect(calls).toEqual(['MSG', 'MAIN', 'MSG']);
  });

  it('missing messaging token: refused as a proven non-send, no fallback, no token in the error', async () => {
    vi.stubEnv('BEDS24_REFRESH_TOKEN', 'MAIN-SECRET-VALUE');
    vi.stubEnv('BEDS24_MESSAGING_REFRESH_TOKEN', '');
    const err = await getAccessToken('messaging').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).meta).toMatchObject({ status: 401, credential: 'missing' });
    expect(String((err as Error).message)).not.toContain('MAIN-SECRET-VALUE');
    expect(calls).toEqual([]);
  });
});
