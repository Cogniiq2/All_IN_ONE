/**
 * ══════════════════════════════════════════════════════════════════════════
 * THE PAYMENT GUARDS — what an order or a capture is refused for.
 *
 * The provider, the database and the finalizer are all replaced, so what is
 * under test is the decision in lib/booking/payments.ts alone:
 *
 *   • no order and no capture after the hold's lease has run out;
 *   • no order and no capture from a state a guest cannot pay from;
 *   • no second order while money may be in motion (unknown, pending);
 *   • no capture while a previous capture's outcome is unknown;
 *   • a capture refused for ORDER_NOT_APPROVED is not a declined payment;
 *   • a declined instrument IS;
 *   • one payable attempt per booking: a switch of method retires the open
 *     attempt first (Stripe: cancelled), and refuses while money may move;
 *   • only the OPEN attempt's order is ever captured.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IntentRecord } from '@/lib/booking/repository';
import type { BookingState, PaymentState } from '@/lib/booking/states';

const h = vi.hoisted(() => ({
  intent: null as unknown,
  transitions: [] as Array<{ to: string; reason?: string; patch?: Record<string, unknown> }>,
  jobs: [] as string[],
  adapterCalls: [] as string[],
  captureResult: null as unknown,
  captureError: null as unknown,
  getOrderResult: null as unknown,
  attempts: [] as Array<{ id: string; intentId: string; provider: 'paypal' | 'stripe'; providerObjectId: string | null; quoteHash: string; amountCents: number; currency: string; state: string; closeReason: string | null }>,
  ops: {} as Record<string, { outcome: string }>,
  log: [] as string[],
}));

vi.mock('@/lib/supabase/server', () => ({ supabaseAdmin: () => { throw new Error('no db'); }, isSupabaseConfigured: () => true }));
// The third lock (approved checkout terms) is its own suite —
// tests/legal-checkout.test.ts. Here it is held open, like the environment
// below, so what is under test is the payment decision alone.
vi.mock('@/lib/legal/readiness', () => ({ bookingLegalGaps: () => [], resolveCheckoutTerms: () => null }));
vi.mock('@/lib/booking/repository', () => ({
  findIntentByReference: async () => h.intent,
  findIntentByOrderId: async () => null,
}));
vi.mock('@/lib/booking/commands', () => ({
  transitionIntent: async (_id: string, o: { to: string; reason?: string; patch?: Record<string, unknown> }) => {
    h.transitions.push({ to: o.to, reason: o.reason, patch: o.patch });
    return { ...(h.intent as object), status: o.to, ...(o.patch?.paymentStatus ? { paymentStatus: o.patch.paymentStatus } : {}) };
  },
  queueReconciliation: async (_id: string, reason: string) => { h.jobs.push(reason); return 'job'; },
  recordCapture: async () => ({ outcome: 'applied', status: 'paid', paymentStatus: 'paid' }),
}));
vi.mock('@/lib/booking/finalization', () => ({ finalizeBooking: async () => ({ outcome: 'confirmed' }) }));
vi.mock('@/lib/ops/external-operations', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ops/external-operations')>('@/lib/ops/external-operations');
  return {
    ...actual,
    trackedCall: async (_o: unknown, call: () => Promise<unknown>) => call(),
    findOperation: async (key: string) => (h.ops[key] ? { operationKey: key, ...h.ops[key] } : null),
  };
});
// The attempts table, in memory, with the database's own rule: one OPEN
// attempt per booking, idempotent for the same provider and quote.
vi.mock('@/lib/booking/payment-attempts', async () => {
  const actual = await vi.importActual<typeof import('@/lib/booking/payment-attempts')>('@/lib/booking/payment-attempts');
  return {
    ...actual,
    findOpenAttempt: async (intentId: string) => h.attempts.find((a) => a.intentId === intentId && a.state === 'open') ?? null,
    findAttemptByObject: async (provider: string, objectId: string) =>
      h.attempts.find((a) => a.provider === provider && a.providerObjectId === objectId) ?? null,
    openAttempt: async (intentId: string, provider: 'paypal' | 'stripe', quoteHash: string) => {
      const open = h.attempts.find((a) => a.intentId === intentId && a.state === 'open');
      if (open) {
        if (open.provider === provider && open.quoteHash === quoteHash) return open;
        throw new actual.OpenAttemptConflictError();
      }
      const row = { id: `att-${h.attempts.length + 1}`, intentId, provider, providerObjectId: null, quoteHash, amountCents: 42500, currency: 'EUR', state: 'open', closeReason: null };
      h.attempts.push(row);
      h.log.push(`open:${provider}`);
      return row;
    },
    bindAttempt: async (id: string, objectId: string) => {
      const row = h.attempts.find((a) => a.id === id)!;
      if (row.state !== 'open') throw new actual.AttemptClosedError();
      row.providerObjectId = objectId;
      return row;
    },
    closeAttempt: async (id: string, state: string, reason?: string) => {
      const row = h.attempts.find((a) => a.id === id)!;
      row.state = state;
      row.closeReason = reason ?? null;
      h.log.push(`close:${row.provider}:${state}`);
      return row;
    },
  };
});
vi.mock('@/lib/payments', async () => {
  const provider = await vi.importActual<typeof import('@/lib/payments/provider')>('@/lib/payments/provider');
  const NOT_A_DECLINE = new Set(['ORDER_NOT_APPROVED', 'ORDER_ALREADY_CAPTURED', 'INVALID_RESOURCE_ID']);
  return {
    PaymentProviderError: provider.PaymentProviderError,
    paymentAdapter: (name: 'paypal' | 'stripe' = 'paypal') => ({
      name,
      mode: 'sandbox',
      getOrder: async () => { h.adapterCalls.push(`${name}:getOrder`.replace('paypal:', '')); return h.getOrderResult; },
      createOrder: async () => {
        h.adapterCalls.push(`${name}:createOrder`.replace('paypal:', ''));
        return { orderId: name === 'stripe' ? 'pi_NEW' : 'ORDER-NEW', state: 'order_created', ...(name === 'stripe' ? { clientSecret: 'pi_NEW_secret_x' } : {}) };
      },
      captureOrder: async () => {
        h.adapterCalls.push(`${name}:captureOrder`.replace('paypal:', ''));
        if (h.captureError) throw h.captureError;
        return h.captureResult;
      },
      // Only Stripe can withdraw an uncaptured order.
      ...(name === 'stripe'
        ? { cancelOrder: async ({ orderId }: { orderId: string }) => { h.adapterCalls.push('stripe:cancelOrder'); h.log.push('cancel:stripe'); return { orderId, state: 'cancelled' }; } }
        : {}),
      isPaymentDecline: (e: InstanceType<typeof provider.PaymentProviderError>) =>
        e.code === 'rejected' && (!e.issue || !NOT_A_DECLINE.has(e.issue)),
    }),
  };
});

import { capturePaymentOrder, createPaymentOrder } from '@/lib/booking/payments';
import { createLogger } from '@/lib/booking/logger';
import { PaymentProviderError } from '@/lib/payments/provider';

const logger = createLogger();
const FUTURE = new Date(Date.now() + 10 * 60_000).toISOString();
const PAST = new Date(Date.now() - 60_000).toISOString();

function intent(over: Partial<IntentRecord> = {}): IntentRecord {
  return {
    id: 'i-1', reference: 'BLG-AAAAAA', unitId: 'u', unitSlug: 'schulstrasse-i',
    checkIn: '2027-01-10', checkOut: '2027-01-12', adults: 2, children: 0, currency: 'EUR',
    quotedTotalCents: 42500, quoteComponents: [], status: 'hold_created' as BookingState, source: 'direct',
    beds24BookingId: '9001', paymentProvider: 'paypal', paymentSessionId: null,
    quoteExpiresAt: FUTURE, holdExpiresAt: FUTURE, guest: null,
    paymentStatus: 'order_created' as PaymentState, paymentOrderId: 'ORDER-1', paymentCaptureId: null,
    paidAmountCents: null, paidCurrency: null, lockExpiresAt: null,
    beds24PropertyId: '354659', beds24RoomId: '731147', beds24Status: 'new', beds24VerifiedAt: null,
    quoteHash: 'hash', lastFailureCode: null, reconciliationState: 'ok', confirmedAt: null, paidAt: null,
    refundedAmountCents: 0, cancellationRequestedAt: null, cancellationRequestedBy: null, cancellationReason: null,
    cancellationAuthorizedBy: null, cancellationCompletedAt: null, refundState: 'none', refundRequiredCents: null, refundId: null,
    ...over,
  };
}

/** The attempt the database backfilled / opened for the intent's current order. */
function openAttemptFor(i: IntentRecord) {
  h.attempts.push({
    id: 'att-0', intentId: i.id, provider: i.paymentProvider ?? 'paypal', providerObjectId: i.paymentOrderId,
    quoteHash: i.quoteHash ?? 'nohash', amountCents: 42500, currency: 'EUR', state: 'open', closeReason: null,
  });
}

beforeEach(() => {
  h.attempts.length = 0;
  h.log.length = 0;
  h.ops = {};
  h.transitions.length = 0;
  h.jobs.length = 0;
  h.adapterCalls.length = 0;
  h.captureError = null;
  h.captureResult = { orderId: 'ORDER-1', state: 'paid', captureId: 'CAP-1', captured: { amountCents: 42500, currency: 'EUR' } };
  h.getOrderResult = { orderId: 'ORDER-1', state: 'approved' };
  // A complete production environment, so the launch gate is genuinely open.
  vi.stubEnv('APP_ENV', 'production');
  for (const [k, v] of Object.entries({
    DIRECT_BOOKING_ENABLED: 'true', PAYPAL_MODE: 'live', PAYPAL_CLIENT_ID: 'id', PAYPAL_CLIENT_SECRET: 's',
    PAYPAL_WEBHOOK_ID: 'w', BEDS24_MODE: 'live', BEDS24_REFRESH_TOKEN: 't', SUPABASE_URL: 'https://x.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'k', BOOKING_SYNC_SECRET: 'x',
  })) vi.stubEnv(k, v);
});
afterEach(() => vi.unstubAllEnvs());

describe('createPaymentOrder', () => {
  it('refuses once the hold lease has run out, without calling the provider', async () => {
    h.intent = intent({ holdExpiresAt: PAST });
    await expect(createPaymentOrder('BLG-AAAAAA', 'paypal', logger)).rejects.toMatchObject({ code: 'hold_expired' });
    expect(h.adapterCalls).toEqual([]);
  });

  it('refuses from every non-payable state', async () => {
    for (const status of ['expired', 'releasing', 'release_failed', 'released', 'manual_review', 'locking', 'quoted', 'cancelled'] as BookingState[]) {
      h.intent = intent({ status });
      await expect(createPaymentOrder('BLG-AAAAAA', 'paypal', logger), status).rejects.toMatchObject({ code: 'hold_expired' });
    }
    expect(h.adapterCalls).toEqual([]);
  });

  it('refuses while money may already be in motion', async () => {
    for (const paymentStatus of ['unknown', 'capture_pending'] as PaymentState[]) {
      h.intent = intent({ paymentStatus });
      await expect(createPaymentOrder('BLG-AAAAAA', 'paypal', logger), paymentStatus).rejects.toMatchObject({ code: 'pending_verification' });
    }
    h.intent = intent({ paymentStatus: 'paid' });
    await expect(createPaymentOrder('BLG-AAAAAA', 'paypal', logger)).rejects.toMatchObject({ code: 'invalid_input' });
    expect(h.adapterCalls).toEqual([]);
  });

  it('reuses a declined order rather than opening a second one', async () => {
    // PayPal's restart flow re-approves the same order after a decline.
    h.intent = intent({ status: 'payment_failed', paymentStatus: 'denied' });
    openAttemptFor(h.intent as IntentRecord);
    h.getOrderResult = { orderId: 'ORDER-1', state: 'denied' };
    const order = await createPaymentOrder('BLG-AAAAAA', 'paypal', logger);
    expect(order.orderId).toBe('ORDER-1');
    expect(h.adapterCalls).toEqual(['getOrder']);
    expect(h.attempts.filter((a) => a.state === 'open')).toHaveLength(1);
  });

  it('creates when the hold is live and nothing is in motion', async () => {
    h.intent = intent({ paymentOrderId: null, paymentStatus: 'not_created' });
    const order = await createPaymentOrder('BLG-AAAAAA', 'paypal', logger);
    expect(order.orderId).toBe('ORDER-NEW');
    expect(order.provider).toBe('paypal');
    expect(h.transitions.map((t) => t.to)).toContain('payment_session_created');
    // The order was bound to the attempt the database opened for it.
    expect(h.attempts).toMatchObject([{ provider: 'paypal', providerObjectId: 'ORDER-NEW', state: 'open' }]);
  });

  it('retires an open PayPal order before opening a card payment — no second payable object', async () => {
    h.intent = intent({ paymentStatus: 'order_created' });
    openAttemptFor(h.intent as IntentRecord);
    h.getOrderResult = { orderId: 'ORDER-1', state: 'order_created' };
    const order = await createPaymentOrder('BLG-AAAAAA', 'stripe', logger);
    expect(order).toMatchObject({ provider: 'stripe', orderId: 'pi_NEW', clientSecret: 'pi_NEW_secret_x' });
    // Close BEFORE open, and the PayPal order is never cancelled (it cannot
    // become money without this server's capture).
    expect(h.log).toEqual(['close:paypal:superseded', 'open:stripe']);
    expect(h.attempts.filter((a) => a.state === 'open')).toMatchObject([{ provider: 'stripe', providerObjectId: 'pi_NEW' }]);
    const created = h.transitions.find((t) => t.to === 'payment_session_created');
    expect(created?.patch).toMatchObject({ paymentProvider: 'stripe', paymentOrderId: 'pi_NEW' });
  });

  it('cancels an open Stripe PaymentIntent before opening PayPal, and records an authorisation as released', async () => {
    h.intent = intent({ paymentProvider: 'stripe', paymentOrderId: 'pi_OLD', paymentStatus: 'approved', status: 'awaiting_payment' });
    openAttemptFor(h.intent as IntentRecord);
    h.getOrderResult = { orderId: 'pi_OLD', state: 'approved' };
    const order = await createPaymentOrder('BLG-AAAAAA', 'paypal', logger);
    expect(order.provider).toBe('paypal');
    expect(h.log).toEqual(['cancel:stripe', 'close:stripe:superseded', 'open:paypal']);
    // approved → cancelled → order_created: the state machine's own edges.
    expect(h.transitions.find((t) => t.reason === 'attempt_retired')?.patch).toEqual({ paymentStatus: 'cancelled' });
  });

  it('refuses to switch while the open order has a capture of unknown outcome', async () => {
    h.intent = intent({ paymentStatus: 'approved' });
    openAttemptFor(h.intent as IntentRecord);
    h.ops['paypal:capture:ORDER-1'] = { outcome: 'outcome_unknown' };
    await expect(createPaymentOrder('BLG-AAAAAA', 'stripe', logger)).rejects.toMatchObject({ code: 'pending_verification' });
    expect(h.adapterCalls).toEqual([]);
    expect(h.attempts.filter((a) => a.state === 'open')).toMatchObject([{ provider: 'paypal' }]);
  });

  it('applies a capture found on the old order instead of opening a new one', async () => {
    h.intent = intent({ paymentStatus: 'approved' });
    openAttemptFor(h.intent as IntentRecord);
    h.getOrderResult = { orderId: 'ORDER-1', state: 'paid', captureId: 'CAP-9', captured: { amountCents: 42500, currency: 'EUR' } };
    await expect(createPaymentOrder('BLG-AAAAAA', 'stripe', logger)).rejects.toMatchObject({ code: 'invalid_input' });
    expect(h.adapterCalls).not.toContain('stripe:createOrder');
    expect(h.log.filter((l) => l.startsWith('open'))).toEqual([]);
  });

  it('refuses money still settling on the old order', async () => {
    for (const state of ['capture_pending', 'unknown'] as PaymentState[]) {
      h.attempts.length = 0; h.adapterCalls.length = 0;
      h.intent = intent({ paymentStatus: 'approved' });
      openAttemptFor(h.intent as IntentRecord);
      h.getOrderResult = { orderId: 'ORDER-1', state };
      await expect(createPaymentOrder('BLG-AAAAAA', 'stripe', logger), state).rejects.toMatchObject({ code: 'pending_verification' });
      expect(h.adapterCalls).not.toContain('stripe:createOrder');
    }
  });

  it('a create whose outcome is unknown blocks every new attempt until it is reconciled', async () => {
    h.intent = intent({ paymentOrderId: null, paymentStatus: 'not_created' });
    h.attempts.push({ id: 'att-u', intentId: 'i-1', provider: 'paypal', providerObjectId: null, quoteHash: 'hash', amountCents: 42500, currency: 'EUR', state: 'open', closeReason: null });
    h.ops['paypal:create_order:att-u'] = { outcome: 'outcome_unknown' };
    await expect(createPaymentOrder('BLG-AAAAAA', 'stripe', logger)).rejects.toMatchObject({ code: 'pending_verification' });
    expect(h.adapterCalls).toEqual([]);
  });

  it('refuses a provider that is not a payment provider at all', async () => {
    h.intent = intent({ paymentOrderId: null, paymentStatus: 'not_created' });
    // The route checks the enabled list first; the service never maps an
    // unknown name onto an adapter either.
    const { isEnabledPaymentProvider } = await vi.importActual<typeof import('@/lib/payments')>('@/lib/payments');
    expect(isEnabledPaymentProvider('bitcoin')).toBe(false);
    expect(isEnabledPaymentProvider('paypal')).toBe(true);
  });
});

describe('capturePaymentOrder', () => {
  it('is idempotent for a booking already on the paid side', async () => {
    for (const status of ['paid', 'finalizing', 'confirmed', 'paid_unfinalized'] as BookingState[]) {
      h.intent = intent({ status, paymentStatus: 'paid' });
      const result = await capturePaymentOrder('BLG-AAAAAA', logger);
      expect(result.status).toBe(status);
    }
    expect(h.adapterCalls).toEqual([]);
  });

  it('refuses while a previous capture has an unknown outcome', async () => {
    h.intent = intent({ paymentStatus: 'unknown' });
    await expect(capturePaymentOrder('BLG-AAAAAA', logger)).rejects.toMatchObject({ code: 'pending_verification' });
    expect(h.adapterCalls).toEqual([]);
  });

  it('refuses once the hold lease has run out', async () => {
    h.intent = intent({ holdExpiresAt: PAST, paymentStatus: 'approved' });
    await expect(capturePaymentOrder('BLG-AAAAAA', logger)).rejects.toMatchObject({ code: 'hold_expired' });
    expect(h.adapterCalls).toEqual([]);
  });

  it('refuses from a state the guest cannot pay from', async () => {
    for (const status of ['expired', 'releasing', 'manual_review'] as BookingState[]) {
      h.intent = intent({ status, paymentStatus: 'approved' });
      await expect(capturePaymentOrder('BLG-AAAAAA', logger), status).rejects.toMatchObject({ code: 'hold_expired' });
    }
    expect(h.adapterCalls).toEqual([]);
  });

  it('never captures an order whose attempt is not open', async () => {
    for (const state of ['superseded', 'cancelled', 'expired']) {
      h.attempts.length = 0;
      h.intent = intent({ paymentStatus: 'approved' });
      openAttemptFor(h.intent as IntentRecord);
      h.attempts[0].state = state;
      await expect(capturePaymentOrder('BLG-AAAAAA', logger), state).rejects.toMatchObject({ code: 'invalid_input' });
    }
    expect(h.adapterCalls).toEqual([]);
  });

  it('does not record a declined payment when the order was simply not approved', async () => {
    h.intent = intent({ paymentStatus: 'order_created' });
    openAttemptFor(h.intent as IntentRecord);
    h.captureError = new PaymentProviderError('rejected', 'not approved', 'ORDER_NOT_APPROVED');
    await expect(capturePaymentOrder('BLG-AAAAAA', logger)).rejects.toMatchObject({ code: 'invalid_input' });
    expect(h.transitions.map((t) => t.to)).not.toContain('payment_failed');
  });

  it('records a declined instrument as payment_failed, hold intact', async () => {
    h.intent = intent({ paymentStatus: 'approved' });
    openAttemptFor(h.intent as IntentRecord);
    h.captureError = new PaymentProviderError('rejected', 'declined', 'INSTRUMENT_DECLINED');
    await expect(capturePaymentOrder('BLG-AAAAAA', logger)).rejects.toMatchObject({ code: 'payment_handoff_failed' });
    const failed = h.transitions.find((t) => t.to === 'payment_failed');
    expect(failed?.patch?.paymentStatus).toBe('denied');
    // No release, no cancellation: the lease decides that later.
    expect(h.transitions.map((t) => t.to)).not.toContain('releasing');
  });

  it('captures and finalizes a live, approved hold', async () => {
    h.intent = intent({ paymentStatus: 'approved' });
    openAttemptFor(h.intent as IntentRecord);
    const result = await capturePaymentOrder('BLG-AAAAAA', logger);
    expect(h.adapterCalls).toEqual(['captureOrder']);
    expect(result.paymentStatus).toBeDefined();
  });
});
