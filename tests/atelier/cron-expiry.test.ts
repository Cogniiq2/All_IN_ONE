/**
 * WP-F: the cron's hold expiry says which evenings got seats back, so their
 * waitlists can be told — and still expires holds, telling nobody, on a
 * database where migration 20261217120000 is not applied yet.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/atelier/db', () => ({ atelierDb: () => ({ rpc }) }));

beforeEach(() => rpc.mockReset());

describe('expireStaleHolds', () => {
  it('returns the expired count and the evenings, per edition', async () => {
    rpc.mockResolvedValueOnce({ data: [{ edition_id: 'e1', released_seats: 3, orders: 2 }, { edition_id: 'e2', released_seats: 1, orders: 1 }], error: null });
    const { expireStaleHolds } = await import('@/lib/atelier/cron');
    expect(await expireStaleHolds()).toEqual({ expired: 3, editionIds: ['e1', 'e2'] });
    expect(rpc).toHaveBeenCalledWith('expire_stale_holds_by_edition');
  });

  it('falls back to the count-only function when the new one is not deployed', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function atelier.expire_stale_holds_by_edition' } });
    rpc.mockResolvedValueOnce({ data: 4, error: null });
    const { expireStaleHolds } = await import('@/lib/atelier/cron');
    expect(await expireStaleHolds()).toEqual({ expired: 4, editionIds: [] });
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(['expire_stale_holds_by_edition', 'expire_stale_holds']);
  });

  it('does not hide any other database failure', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } });
    const { expireStaleHolds } = await import('@/lib/atelier/cron');
    await expect(expireStaleHolds()).rejects.toThrow(/statement timeout/);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
