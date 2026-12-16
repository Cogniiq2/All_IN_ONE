/**
 * A-01 — expireCheckoutSession only ever expires an OPEN session, and tells
 * the caller when the guest has already completed the payment.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  status: 'open' as string,
  expireStatus: 'expired' as string,
  retrieve: vi.fn(),
  expire: vi.fn(),
}));

vi.mock('@/lib/atelier/config', () => ({
  atelierConfig: () => ({ stripe: { configured: true, secretKey: ['sk', 'test', 'unit'].join('_'), simulatorUrl: undefined } }),
}));
vi.mock('stripe', () => {
  class FakeStripe {
    static createFetchHttpClient = () => ({});
    static createSubtleCryptoProvider = () => ({});
    checkout = {
      sessions: {
        retrieve: async (id: string) => { h.retrieve(id); return { id, status: h.status }; },
        expire: async (id: string) => { h.expire(id); return { id, status: h.expireStatus }; },
      },
    };
  }
  return { default: FakeStripe };
});

import { expireCheckoutSession } from '@/lib/atelier/stripe';

beforeEach(() => {
  h.status = 'open';
  h.expireStatus = 'expired';
  h.retrieve.mockReset();
  h.expire.mockReset();
});

describe('expireCheckoutSession', () => {
  it('expires an open session', async () => {
    await expect(expireCheckoutSession('cs_test_open')).resolves.toBe('expired');
    expect(h.expire).toHaveBeenCalledWith('cs_test_open');
  });
  it('never expires a completed session, and reports it', async () => {
    h.status = 'complete';
    await expect(expireCheckoutSession('cs_test_paid')).resolves.toBe('complete');
    expect(h.expire).not.toHaveBeenCalled();
  });
  it('leaves an already expired session alone', async () => {
    h.status = 'expired';
    await expect(expireCheckoutSession('cs_test_gone')).resolves.toBe('already_closed');
    expect(h.expire).not.toHaveBeenCalled();
  });
});
