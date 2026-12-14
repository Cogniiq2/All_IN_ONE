/**
 * ══════════════════════════════════════════════════════════════════════════
 * VERIFIED PAYMENT EVENTS — provider-neutral processing.
 *
 * What lib/booking/payments.ts `processPaymentEvent` decides, with the
 * database, the provider and the finalizer replaced:
 *
 *   • the event's OWN provider reaches the capture validation (never a
 *     hard-coded one), so a Stripe capture is validated as Stripe's;
 *   • an event about a RETIRED order (the guest switched method) never moves
 *     the booking's state — but money on it still reaches the validation,
 *     which routes it to manual review;
 *   • an authorisation that arrives after the hold is withdrawn, not applied;
 *   • a refund smaller than the payment is recorded as partial, whatever
 *     the provider called it.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IntentRecord } from '@/lib/booking/repository';
import type { BookingState, PaymentState } from '@/lib/booking/states';
import type { VerifiedPaymentEvent } from '@/lib/payments/provider';

const h = vi.hoisted(() => ({
  intent: null as unknown,
  transitions: [] as Array<{ to: string; reason?: string; patch?: Record<string, unknown> }>,
  captures: [] as Array<Record<string, unknown>>,
  cancels: [] as string[],
  closed: [] as string[],
}));

vi.mock('@/lib/supabase/server', () => ({ supabaseAdmin: () => { throw new Error('no db'); }, isSupabaseConfigured: () => true }));
vi.mock('@/lib/legal/readiness', () => ({ bookingLegalGaps: () => [], resolveCheckoutTerms: () => null }));
vi.mock('@/lib/booking/repository', () => ({
  findIntentByReference: async () => h.intent,
  findIntentByOrderId: async () => null,
}));
vi.mock('@/lib/booking/commands', () => ({
  transitionIntent: async (_id: string, o: { to: string; reason?: string; patch?: Record<string, unknown> }) => {
    h.transitions.push({ to: o.to, reason: o.reason, patch: o.patch });
    return { ...(h.intent as object), status: o.to };
  },
  queueReconciliation: async () => 'job',
  recordCapture: async (input: Record<string, unknown>) => { h.captures.push(input); return { outcome: 'mismatch', code: 'PAYMENT_ORDER_MISMATCH' }; },
  recordRefundOutcome: async () => ({ ok: false, code: 'REFUND_NOT_AUTHORIZED' }),
}));
vi.mock('@/lib/booking/finalization', () => ({ finalizeBooking: async () => ({ outcome: 'confirmed' }) }));
vi.mock('@/lib/ops/external-operations', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ops/external-operations')>('@/lib/ops/external-operations');
  return { ...actual, trackedCall: async (_o: unknown, call: () => Promise<unknown>) => call(), findOperation: async () => null };
});
vi.mock('@/lib/booking/payment-attempts', async () => {
  const actual = await vi.importActual<typeof import('@/lib/booking/payment-attempts')>('@/lib/booking/payment-attempts');
  return {
    ...actual,
    findAttemptByObject: async (provider: string, objectId: string) => ({ id: `att-${objectId}`, provider, providerObjectId: objectId, state: 'open' }),
    closeAttempt: async (id: string, state: string) => { h.closed.push(`${id}:${state}`); return {}; },
  };
});
vi.mock('@/lib/payments', async () => {
  const provider = await vi.importActual<typeof import('@/lib/payments/provider')>('@/lib/payments/provider');
  return {
    PaymentProviderError: provider.PaymentProviderError,
    paymentAdapter: (name: 'paypal' | 'stripe') => ({
      name,
      mode: 'sandbox',
      ...(name === 'stripe'
        ? { cancelOrder: async ({ orderId }: { orderId: string }) => { h.cancels.push(orderId); return { orderId, state: 'cancelled' }; } }
        : {}),
      isPaymentDecline: () => true,
    }),
  };
});

import { processPaymentEvent } from '@/lib/booking/payments';
import { createLogger } from '@/lib/booking/logger';

const logger = createLogger();
const FUTURE = new Date(Date.now() + 10 * 60_000).toISOString();
const PAST = new Date(Date.now() - 60_000).toISOString();

function intent(over: Partial<IntentRecord> = {}): IntentRecord {
  return {
    id: 'i-1', reference: 'BLG-AAAAAA', unitId: 'u', unitSlug: 'schulstrasse-i',
    checkIn: '2027-01-10', checkOut: '2027-01-12', adults: 2, children: 0, currency: 'EUR',
    quotedTotalCents: 42500, quoteComponents: [], status: 'payment_session_created' as BookingState, source: 'direct',
    beds24BookingId: '9001', paymentProvider: 'stripe', paymentSessionId: null,
    quoteExpiresAt: FUTURE, holdExpiresAt: FUTURE, guest: null,
    paymentStatus: 'order_created' as PaymentState, paymentOrderId: 'pi_CURRENT', paymentCaptureId: null,
    paidAmountCents: null, paidCurrency: null, lockExpiresAt: null,
    beds24PropertyId: '354659', beds24RoomId: '731147', beds24Status: 'new', beds24VerifiedAt: null,
    quoteHash: 'hash', lastFailureCode: null, reconciliationState: 'ok', confirmedAt: null, paidAt: null,
    refundedAmountCents: 0, cancellationRequestedAt: null, cancellationRequestedBy: null, cancellationReason: null,
    cancellationAuthorizedBy: null, cancellationCompletedAt: null, refundState: 'none', refundRequiredCents: null, refundId: null,
    ...over,
  };
}

function event(over: Partial<VerifiedPaymentEvent>): VerifiedPaymentEvent {
  return {
    provider: 'stripe', providerEventId: 'evt_1', eventType: 'payment_intent.amount_capturable_updated',
    orderId: 'pi_CURRENT', reference: 'BLG-AAAAAA', state: 'approved', payload: {},
    ...over,
  };
}

beforeEach(() => {
  h.transitions.length = 0;
  h.captures.length = 0;
  h.cancels.length = 0;
  h.closed.length = 0;
  h.intent = intent();
});

describe('processPaymentEvent', () => {
  it('validates a capture under the provider that reported it', async () => {
    await processPaymentEvent(event({ state: 'paid', captureId: 'ch_1', amountCents: 42500, currency: 'EUR' }), logger);
    expect(h.captures).toEqual([expect.objectContaining({ provider: 'stripe', orderId: 'pi_CURRENT', captureId: 'ch_1' })]);
  });

  it('never moves the booking on a retired order — approval, decline or cancellation', async () => {
    for (const state of ['approved', 'denied', 'cancelled', 'capture_pending'] as PaymentState[]) {
      const outcome = await processPaymentEvent(event({ orderId: 'ORDER-OLD', provider: 'paypal', state }), logger);
      expect(outcome, state).toBe('ignored');
    }
    expect(h.transitions).toEqual([]);
    expect(h.closed).toEqual([]);
  });

  it('withdraws an authorisation that lands on a retired Stripe intent', async () => {
    h.intent = intent({ paymentProvider: 'paypal', paymentOrderId: 'ORDER-NOW' });
    await processPaymentEvent(event({ orderId: 'pi_RETIRED', state: 'approved' }), logger);
    expect(h.cancels).toEqual(['pi_RETIRED']);
    expect(h.transitions).toEqual([]);
  });

  it('still sends money on a retired order to the capture validation (which refuses it)', async () => {
    await processPaymentEvent(event({ orderId: 'pi_RETIRED', state: 'paid', captureId: 'ch_2', amountCents: 42500, currency: 'EUR' }), logger);
    expect(h.captures).toEqual([expect.objectContaining({ orderId: 'pi_RETIRED', provider: 'stripe' })]);
  });

  it('does not apply an authorisation that arrives after the hold ran out; it is withdrawn', async () => {
    h.intent = intent({ holdExpiresAt: PAST });
    const outcome = await processPaymentEvent(event({ state: 'approved' }), logger);
    expect(outcome).toBe('applied');
    expect(h.cancels).toEqual(['pi_CURRENT']);
    expect(h.transitions.map((t) => t.to)).not.toContain('awaiting_payment');
  });

  it('records a live authorisation as awaiting payment', async () => {
    await processPaymentEvent(event({ state: 'approved' }), logger);
    expect(h.transitions).toEqual([expect.objectContaining({ to: 'awaiting_payment', patch: { paymentStatus: 'approved' } })]);
    expect(h.cancels).toEqual([]);
  });

  it('closes the attempt when the provider cancels the current intent', async () => {
    await processPaymentEvent(event({ eventType: 'payment_intent.canceled', state: 'cancelled' }), logger);
    expect(h.closed).toEqual(['att-pi_CURRENT:cancelled']);
    expect(h.transitions[0]?.patch).toEqual({ paymentStatus: 'cancelled' });
  });

  it('records a refund smaller than the payment as partial, whatever the provider called it', async () => {
    h.intent = intent({ status: 'confirmed', paymentStatus: 'paid', paidAmountCents: 42500, paymentCaptureId: 'ch_1' });
    await processPaymentEvent(event({ eventType: 'refund.updated', state: 'refunded', captureId: 're_1', amountCents: 10000, currency: 'EUR' }), logger);
    const recorded = h.transitions.find((t) => t.reason === 'refund_recorded');
    expect(recorded?.patch?.paymentStatus).toBe('partially_refunded');
  });
});
