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
 *   • a dashboard refund is counted once, by its own id, and a refund the
 *     provider takes back re-opens exactly that refund;
 *   • R-01: a dispute never settles a decided refund, and refund evidence of
 *     a different amount is escalated instead of completing it.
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
  reconciliations: [] as Array<{ reason: string; severity: number; detail?: Record<string, unknown> }>,
  refundOutcomes: [] as Array<Record<string, unknown>>,
  external: [] as Array<Record<string, unknown>>,
  disputes: [] as Array<Record<string, unknown>>,
  byCapture: null as string | null,
  refundResult: { ok: false, code: 'REFUND_NOT_AUTHORIZED' } as { ok: boolean; code?: string },
}));

vi.mock('@/lib/supabase/server', () => ({ supabaseAdmin: () => { throw new Error('no db'); }, isSupabaseConfigured: () => true }));
vi.mock('@/lib/legal/readiness', () => ({ bookingLegalGaps: () => [], resolveCheckoutTerms: () => null }));
vi.mock('@/lib/booking/repository', () => ({
  findIntentByReference: async () => h.intent,
  findIntentByOrderId: async () => null,
  findIntentByCaptureId: async (id: string) => (id === h.byCapture ? h.intent : null),
}));
vi.mock('@/lib/booking/commands', () => ({
  transitionIntent: async (_id: string, o: { to: string; reason?: string; patch?: Record<string, unknown> }) => {
    h.transitions.push({ to: o.to, reason: o.reason, patch: o.patch });
    return { ...(h.intent as object), status: o.to };
  },
  queueReconciliation: async (_id: string, reason: string, severity: number, detail?: Record<string, unknown>) => {
    h.reconciliations.push({ reason, severity, detail });
    return 'job';
  },
  recordCapture: async (input: Record<string, unknown>) => { h.captures.push(input); return { outcome: 'mismatch', code: 'PAYMENT_ORDER_MISMATCH' }; },
  recordRefundOutcome: async (_id: string, input: Record<string, unknown>) => { h.refundOutcomes.push(input); return h.refundResult; },
  recordExternalRefund: async (_id: string, input: Record<string, unknown>) => { h.external.push(input); return { duplicate: false }; },
  recordDispute: async (_id: string, input: Record<string, unknown>) => { h.disputes.push(input); },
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
  h.reconciliations.length = 0;
  h.refundOutcomes.length = 0;
  h.external.length = 0;
  h.disputes.length = 0;
  h.byCapture = null;
  h.refundResult = { ok: false, code: 'REFUND_NOT_AUTHORIZED' };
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

  it('counts a dashboard refund as external money, by its own id and amount (the database decides full or partial)', async () => {
    h.intent = intent({ status: 'confirmed', paymentStatus: 'paid', paidAmountCents: 42500, paymentCaptureId: 'ch_1' });
    const outcome = await processPaymentEvent(event({ eventType: 'refund.updated', state: 'refunded', captureId: 're_1', amountCents: 10000, currency: 'EUR' }), logger);
    expect(outcome).toBe('applied');
    expect(h.external).toEqual([{ refundId: 're_1', amountCents: 10000, eventId: 'evt_1' }]);
    expect(h.refundOutcomes).toHaveLength(0);
  });

  it('a refund or dispute of a retired payment never changes the booking’s own payment', async () => {
    h.intent = intent({ status: 'confirmed', paymentStatus: 'paid', paidAmountCents: 42500, paymentCaptureId: 'ch_1' });
    await processPaymentEvent(event({ orderId: 'pi_RETIRED', eventType: 'refund.updated', state: 'refunded', captureId: 're_2', amountCents: 42500 }), logger);
    await processPaymentEvent(event({ orderId: 'pi_RETIRED', eventType: 'charge.dispute.created', state: 'disputed', dispute: { phase: 'created' } }), logger);
    expect(h.external).toHaveLength(0);
    expect(h.disputes).toHaveLength(0);
    expect(h.reconciliations.map((r) => r.reason)).toEqual(['PAYMENT_REFUNDED', 'PAYMENT_DISPUTED']);
  });

  it('a failed refund is recorded against that refund, and an unknown one goes to a person', async () => {
    h.intent = intent({ status: 'confirmed', paymentStatus: 'refunded', refundState: 'completed', refundId: 're_1', paidAmountCents: 42500 });
    h.refundResult = { ok: true };
    const failed = event({ eventType: 'refund.failed', state: 'unknown', refundFailed: true, captureId: 're_1', amountCents: 42500 });
    expect(await processPaymentEvent(failed, logger)).toBe('applied');
    expect(h.refundOutcomes).toEqual([{ outcome: 'failed', refundId: 're_1', amountCents: 42500, error: 'provider: refund.failed' }]);
    h.refundResult = { ok: false, code: 'REFUND_ALREADY_COMPLETED' };
    expect(await processPaymentEvent(failed, logger)).toBe('escalated');
    expect(h.reconciliations.map((r) => r.reason)).toEqual(['PAYMENT_REFUND_FAILED']);
  });

  it('attributes a dispute that names only the capture', async () => {
    h.intent = intent({ status: 'confirmed', paymentStatus: 'paid', paymentProvider: 'paypal', paymentCaptureId: 'CAP-1' });
    const dispute = event({ provider: 'paypal', eventType: 'CUSTOMER.DISPUTE.CREATED', state: 'disputed', orderId: undefined, reference: undefined, captureId: 'CAP-1', dispute: { phase: 'created', id: 'PP-D-1' } });
    await processPaymentEvent(dispute, logger);
    expect(h.disputes).toHaveLength(0);
    h.byCapture = 'CAP-1';
    await processPaymentEvent(dispute, logger);
    expect(h.disputes).toEqual([expect.objectContaining({ disputeId: 'PP-D-1', phase: 'created' })]);
  });

  /* ── R-01 / R-14: refund evidence must be a refund, of the decided amount ── */

  const decided = () =>
    intent({
      status: 'confirmed', paymentStatus: 'paid', paidAmountCents: 42500, paymentCaptureId: 'ch_1',
      refundState: 'required', refundRequiredCents: 30000, refundedAmountCents: 0,
    });

  it('a dispute withdrawal never completes a decided refund (R-01)', async () => {
    h.intent = decided();
    // Even if a stored event were still read as `refunded` by an older mapper.
    for (const eventType of ['charge.dispute.funds_withdrawn', 'PAYMENT.CAPTURE.REVERSED']) {
      const outcome = await processPaymentEvent(event({ eventType, state: 'refunded', captureId: 'ch_1', amountCents: 42500, currency: 'EUR' }), logger);
      expect(outcome).toBe('escalated');
    }
    expect(h.refundOutcomes).toHaveLength(0);
    expect(h.external).toHaveLength(0);
    expect(h.disputes.map((d) => d.phase)).toEqual(['funds_withdrawn', 'funds_withdrawn']);
  });

  it('every dispute step goes to a person with the step named (R-14)', async () => {
    h.intent = decided();
    for (const phase of ['created', 'funds_withdrawn', 'funds_reinstated', 'closed'] as const) {
      const outcome = await processPaymentEvent(
        event({ eventType: `charge.dispute.${phase}`, state: 'disputed', captureId: 'ch_1', dispute: { phase, status: phase === 'closed' ? 'won' : undefined } }),
        logger
      );
      expect(outcome).toBe('escalated');
    }
    expect(h.refundOutcomes).toHaveLength(0);
    // (The command queues the person, atomically with the payment state: tests/sql/guest-mail.sql.)
    expect(h.disputes.map((d) => d.phase)).toEqual(['created', 'funds_withdrawn', 'funds_reinstated', 'closed']);
    expect(h.disputes[3].status).toBe('won');
  });

  it('refund evidence of a different amount is escalated, not adopted as the decided refund (R-01)', async () => {
    h.intent = decided();
    h.refundResult = { ok: false, code: 'REFUND_AMOUNT_MISMATCH' };
    const outcome = await processPaymentEvent(
      event({ eventType: 'refund.updated', state: 'refunded', captureId: 're_dash', amountCents: 42500, currency: 'EUR' }),
      logger
    );
    // The command was asked (it holds the rule) and refused…
    expect(h.refundOutcomes).toEqual([{ outcome: 'completed', refundId: 're_dash', amountCents: 42500, source: 'webhook' }]);
    // …so the money that moved is counted as a dashboard refund and a person decides.
    expect(outcome).toBe('escalated');
    expect(h.external).toEqual([{ refundId: 're_dash', amountCents: 42500, eventId: 'evt_1' }]);
  });

  it('refund evidence of exactly the decided amount settles it', async () => {
    h.intent = decided();
    h.refundResult = { ok: true };
    const outcome = await processPaymentEvent(
      event({ eventType: 'refund.updated', state: 'refunded', captureId: 're_ok', amountCents: 30000, currency: 'EUR' }),
      logger
    );
    expect(outcome).toBe('applied');
    expect(h.external).toHaveLength(0);
    expect(h.reconciliations).toHaveLength(0);
  });
});
