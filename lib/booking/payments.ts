import 'server-only';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * PAYMENTS — order creation, capture, and the verified-event processor.
 *
 * ── The three ways a payment becomes true, and the one thing they share ──
 *
 *   1. the guest approves and the browser asks us to capture   (synchronous)
 *   2. PayPal's webhook tells us a capture completed           (asynchronous)
 *   3. reconciliation reads the order and finds it captured    (recovery)
 *
 * All three converge on `recordCapture`, which validates provider, order,
 * amount and currency against the authoritative quote inside ONE database
 * transaction. That is why they cannot produce three different answers, why
 * arriving twice is harmless, and why arriving out of order is harmless.
 *
 * ── What can never happen here ───────────────────────────────────────────
 * An amount from outside this server reaching a payment provider. There is no
 * parameter for one. `createOrder` takes a reference and reads the total from
 * the row the server itself wrote from a live Beds24 offer.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { recordCapture, recordDispute, recordExternalRefund, recordRefundOutcome, transitionIntent, type CaptureOutcome } from '@/lib/booking/commands';

import { requireDirectBooking, BookingError, requireIntent } from '@/lib/booking/service';
import { finalizeBooking, holdLostReason } from '@/lib/booking/finalization';
import { bookingProvider } from '@/lib/integrations/beds24';
import type { BookingLogger } from '@/lib/booking/logger';
import type { IntentRecord } from '@/lib/booking/repository';
import { isHoldExpired, isQuoteExpired } from '@/lib/booking/state-machine';
import { isPayable, mayInvolveMoney } from '@/lib/booking/states';
import type { PaymentProvider } from '@/lib/booking/types';
import { paymentAdapter, PaymentProviderError } from '@/lib/payments';
import type { ProviderOrder, VerifiedPaymentEvent } from '@/lib/payments/provider';
import {
  findOperation,
  operationKey,
  trackedCall,
  UncertainOperationError,
  UnresolvedOperationError,
  concurrentOutcome,
} from '@/lib/ops/external-operations';
import {
  AttemptClosedError,
  bindAttempt,
  withdrawOrder,
  closeAttempt,
  findAttemptByObject,
  findOpenAttempt,
  openAttempt,
  OpenAttemptConflictError,
  type AttemptClosingState,
  type PaymentAttempt,
} from '@/lib/booking/payment-attempts';
import { queueReconciliation } from '@/lib/booking/commands';
import { OPS_CODES } from '@/lib/booking/errors';
import { paymentReturnOrigin } from '@/lib/booking/config';

/* ── Order creation ────────────────────────────────────────────────────── */

export interface OrderHandle {
  provider: PaymentProvider;
  orderId: string;
  /** For the redirect flow. The SDK flow uses `orderId` alone. */
  approveUrl?: string;
  /**
   * Stripe: the PaymentIntent client secret, for THIS guest's Payment Element.
   * It lets the browser confirm the intent, never capture it. Not logged.
   */
  clientSecret?: string;
  amountCents: number;
  currency: string;
  reference: string;
}

/**
 * Create (or reuse) the provider order for a booking.
 *
 * ── Every precondition, and why each one is here ─────────────────────────
 *   the launch gate is on          a curl request must hit a gate too
 *   the booking still holds        no order for nights we no longer have
 *   the quote has not expired      no charging a price we withdrew
 *   there is an authoritative total no charging an amount nobody computed
 *
 * ── One payable order per booking ────────────────────────────────────────
 * Every order is a `bolagio_payment_attempts` row and the database allows one
 * OPEN attempt per booking. The same provider and quote reuse the open one;
 * anything else (the guest switched from card to PayPal, the booking was
 * re-quoted) RETIRES it first — read at the provider, cancelled where the
 * provider can cancel, closed in the database — and only then opens a new
 * one. Money that may already be moving on the old order stops the switch.
 *
 * ── Double-click ─────────────────────────────────────────────────────────
 * Two concurrent presses open the SAME attempt (the database function is
 * idempotent per provider and quote, under a row lock), and the create call
 * carries a request id derived from that attempt, so the provider makes one
 * order. Neither defence is a disabled button.
 */
/**
 * The least hold time a NEW authorisation may start with (ADR-001,
 * Consequences). Reusing an order the guest already has is not a new
 * authorisation and is not limited by it.
 */
export const MIN_AUTHORISATION_WINDOW_MS = 3 * 60_000;

/** Milliseconds of lease left; Infinity when the intent carries no lease. */
export function holdRemainingMs(holdExpiresAt: string | null | undefined, now = Date.now()): number {
  if (!holdExpiresAt) return Number.POSITIVE_INFINITY;
  const at = Date.parse(holdExpiresAt);
  return Number.isFinite(at) ? at - now : 0;
}

/** How long a request waits for a concurrent one to record its order: five reads, 100 ms apart. */
const RECORDING_READS = 5;
const RECORDING_PAUSE_MS = 100;

/** The booking as soon as it names this order, else its latest state. */
async function orderRecordedElsewhere(intent: IntentRecord, orderId: string): Promise<IntentRecord> {
  let current = intent;
  for (let read = 0; read < RECORDING_READS; read += 1) {
    if (read > 0) await new Promise((resolve) => setTimeout(resolve, RECORDING_PAUSE_MS));
    current = await requireIntent(intent.reference);
    if (current.paymentOrderId === orderId) break;
  }
  return current;
}

export async function createPaymentOrder(
  reference: string,
  provider: PaymentProvider,
  logger: BookingLogger
): Promise<OrderHandle> {
  requireDirectBooking();
  let intent = await requireIntent(reference);

  if (!isPayable(intent.status)) {
    // Not a state a guest may pay from: nothing is held, the hold is being
    // given back, or a person owns it. In every case an order would be money
    // taken against nights we cannot promise.
    throw new BookingError('hold_expired');
  }
  // The lease is the guest-facing deadline. It closes here, exactly at
  // `hold_expires_at`; the sweep that releases opens only a grace period
  // later, so the two cannot cross. The quote is checked as well: taking
  // the hold extends it to the hold's own end (lib/booking/hold.ts).
  if (isHoldExpired(intent.status, intent.holdExpiresAt)) throw new BookingError('hold_expired');
  if (isQuoteExpired(intent.quoteExpiresAt)) throw new BookingError('quote_expired');
  if (!intent.quotedTotalCents || intent.quotedTotalCents <= 0) {
    throw new BookingError('unexpected');
  }
  if (intent.paymentStatus === 'paid') {
    // Already paid. Handing back a payable order would invite a second charge.
    throw new BookingError('invalid_input');
  }
  if (intent.paymentStatus === 'unknown' || intent.paymentStatus === 'capture_pending') {
    // Money may already be in motion for this booking. Opening a second order
    // is how a guest is charged twice; reconciliation reads the provider first.
    throw new BookingError('pending_verification');
  }

  const adapter = paymentAdapter(provider);
  const quoteHash = intent.quoteHash ?? 'nohash';

  /* ── Reuse, or retire, what is open ───────────────────────────────────── */

  const open = await findOpenAttempt(intent.id);
  const sameOffer = Boolean(
    open &&
      open.provider === provider &&
      open.quoteHash === quoteHash &&
      open.amountCents === intent.quotedTotalCents &&
      open.currency === intent.currency.toUpperCase()
  );
  if (open && sameOffer && open.providerObjectId && open.providerObjectId !== intent.paymentOrderId) {
    // A double click: the other request has its order and is about to record it
    // on the booking (or did, after we read the row). Retiring that order would
    // leave the guest paying one we no longer accept.
    intent = await orderRecordedElsewhere(intent, open.providerObjectId);
  }
  if (open && sameOffer && open.providerObjectId && open.providerObjectId === intent.paymentOrderId) {
    const reused = await reuseOrder(intent, open.providerObjectId, logger);
    if (reused) return reused;
  }

  /*
   * From here on a NEW authorisation may start. The lease has to cover the
   * authorisation (3-D Secure can take minutes) AND the capture, so a new one
   * is not started in the last minutes of the hold: the guest would type a
   * card for nights that lapse before the capture, and the authorisation would
   * only be withdrawn again. Checked BEFORE anything open is retired, so a
   * refusal leaves the guest's existing order exactly as it was.
   */
  if (holdRemainingMs(intent.holdExpiresAt) < MIN_AUTHORISATION_WINDOW_MS) {
    logger.info('payment.order', { reference, outcome: 'hold_too_short_for_authorisation' });
    throw new BookingError('hold_expired');
  }

  if (open) {
    // An unbound attempt for the same offer is a create that failed or whose
    // outcome is unknown: it is re-used below and the operation ledger decides
    // whether the create may run again. Everything else is retired first.
    if (!(sameOffer && !open.providerObjectId)) {
      intent = await retireAttempt(intent, open, 'superseded', logger);
    }
  }

  let attempt: PaymentAttempt;
  try {
    attempt = await openAttempt(intent.id, provider, quoteHash);
  } catch (cause) {
    if (cause instanceof OpenAttemptConflictError) {
      // A concurrent request opened a different attempt between our read and
      // our open (a guest pressing card and PayPal at once). Nothing was
      // created by THIS request; the guest presses again and gets that one.
      logger.warn('payment.order', { reference, outcome: 'attempt_conflict' });
      throw new BookingError('payment_handoff_failed');
    }
    throw cause;
  }

  const key = operationKey.paymentOrder(provider, attempt.id);

  let order: ProviderOrder;
  try {
    order = await trackedCall<ProviderOrder>(
      {
        key,
        provider,
        type: 'create_order',
        intentId: intent.id,
        request: { reference, attemptId: attempt.id, amountCents: attempt.amountCents, currency: attempt.currency },
        logger,
        // Only an answered provider refusal is definite. A timeout or a 5xx
        // may have created the order.
        isDefiniteFailure: (cause) =>
          cause instanceof PaymentProviderError &&
          (cause.code === 'rejected' || cause.code === 'not_configured' || cause.code === 'unauthorized'),
        resourceIdOf: (result) => result.orderId,
      },
      () =>
        adapter.createOrder({
          reference,
          // Deterministic per attempt: the attempt is one provider, one amount,
          // one quote, so a retried create returns the provider's FIRST order.
          requestId: `${intent.reference}:${attempt.id}`.slice(0, 108),
          // The ATTEMPT's amount: copied from the locked intent row by the
          // database when the attempt opened. Never a parameter from outside.
          amountCents: attempt.amountCents,
          currency: attempt.currency,
          attemptId: attempt.id,
          quoteHash,
          // Shown on the provider's page. Unit and dates; no guest name.
          description: `BoLaGio ${intent.unitSlug} ${intent.checkIn} → ${intent.checkOut}`,
          // The environment's own origin: production is always the canonical
          // domain; staging returns its sandbox testers to staging.
          returnUrl: `${paymentReturnOrigin()}/booking/return?ref=${reference}`,
          cancelUrl: `${paymentReturnOrigin()}/booking/return?ref=${reference}&cancelled=1`,
        })
    );
  } catch (cause) {
    if (cause instanceof UnresolvedOperationError) {
      // Another request is creating this very order. Its answer is ours.
      const other = await concurrentOutcome(key);
      if (other.outcome === 'succeeded' && other.resourceId) {
        const current = await orderRecordedElsewhere(intent, other.resourceId);
        const reused = current.paymentOrderId === other.resourceId ? await reuseOrder(current, other.resourceId, logger) : null;
        if (reused) return reused;
        throw new BookingError('pending_verification');
      }
      if (other.outcome === 'failed') throw new BookingError('payment_handoff_failed');
      if (other.outcome === 'running') throw new BookingError('pending_verification');
    }
    if (cause instanceof UncertainOperationError) {
      /*
       * An order may exist at the provider that we have no id for. Retrying
       * the create would be safe at the provider — the attempt-derived
       * request id makes it idempotent there — but we cannot be sure it was
       * honoured, so the booking is flagged and the guest is told to wait
       * rather than press Pay again. The attempt stays open and unbound.
       */
      await transitionIntent(
        intent.id,
        {
          expected: intent.status,
          to: intent.status,
          reason: 'order_outcome_unknown',
          patch: {
            paymentStatus: 'unknown',
            lastFailureCode: 'PAYMENT_PROVIDER_UNCERTAIN',
            lastFailureReason: 'the create-order call did not return an outcome',
            reconciliationState: 'pending',
          },
        },
        logger
      ).catch(() => undefined);
      await queueReconciliation(intent.id, 'PAYMENT_PROVIDER_UNCERTAIN', 1, { operationKey: key, attemptId: attempt.id });
      throw new BookingError('pending_verification');
    }
    logger.warn('payment.order', { reference, paymentProvider: provider, outcome: 'create_failed' });
    throw new BookingError('payment_handoff_failed');
  }

  try {
    await bindAttempt(attempt.id, order.orderId);
  } catch (cause) {
    if (cause instanceof AttemptClosedError) {
      // Retired by a concurrent switch while we were creating. The order we
      // hold is NOT the booking's; withdraw it where the provider can.
      await withdrawOrder(intent, provider, order.orderId, logger).catch(() => undefined);
      logger.warn('payment.order', { reference, paymentProvider: provider, outcome: 'attempt_closed_during_create' });
      throw new BookingError('payment_handoff_failed');
    }
    throw cause;
  }

  const next = await transitionIntent(
    intent.id,
    {
      expected: intent.status,
      // A replacement order (the guest switched method after authorising)
      // leaves the booking where it is: `awaiting_payment` is still true, and
      // `awaiting_payment → payment_session_created` is deliberately not an
      // edge. Only the payment fields change.
      to: intent.status === 'awaiting_payment' ? 'awaiting_payment' : 'payment_session_created',
      reason: 'order_created',
      patch: {
        paymentProvider: provider,
        paymentOrderId: order.orderId,
        paymentStatus: order.state === 'not_created' ? 'order_created' : order.state,
      },
      outbox: {
        type: 'payment.order_created',
        payload: { reference, amountCents: attempt.amountCents, currency: attempt.currency, provider },
      },
    },
    logger
  );

  const handle: OrderHandle = {
    provider,
    orderId: order.orderId,
    approveUrl: order.approveUrl,
    clientSecret: order.clientSecret,
    amountCents: attempt.amountCents,
    currency: attempt.currency,
    reference,
  };
  if (!next && (await orderRecordedElsewhere(intent, order.orderId)).paymentOrderId === order.orderId) {
    // The other half of a double click recorded this very order: both requests
    // share the attempt, so the provider gave both the same one.
    logger.info('payment.order', { reference, orderId: order.orderId, paymentProvider: provider, outcome: 'recorded_concurrently' });
    return handle;
  }

  logger.info('payment.order', {
    reference,
    orderId: order.orderId,
    amountCents: attempt.amountCents,
    currency: attempt.currency,
    paymentProvider: provider,
    mode: adapter.mode,
    outcome: next ? 'created' : 'created_unrecorded',
  });

  if (!next) {
    // The order exists at the provider and our row did not record it.
    // Recoverable: the attempt row holds the order id.
    await queueReconciliation(intent.id, 'PAYMENT_PROVIDER_UNCERTAIN', 1, { orderId: order.orderId, attemptId: attempt.id });
    throw new BookingError('pending_verification');
  }

  return handle;
}

/**
 * Can the order this booking already has be handed back?
 *
 * Read from the PROVIDER, not from our column: the column says an order was
 * created, the provider says whether it is still payable. A read failure
 * returns null and the attempt is retired and replaced, which the
 * attempt-derived request id and the one-open-attempt rule make safe.
 */
async function reuseOrder(
  intent: IntentRecord,
  orderId: string,
  logger: BookingLogger
): Promise<OrderHandle | null> {
  const provider = intent.paymentProvider!;
  try {
    const existing = await paymentAdapter(provider).getOrder(orderId);
    if (existing.amount && (existing.amount.amountCents !== intent.quotedTotalCents ||
        existing.amount.currency.toUpperCase() !== intent.currency.toUpperCase())) {
      // The provider holds this order for a different amount than we quoted.
      // Never hand it back; retire it and open a fresh one.
      logger.warn('payment.order', { reference: intent.reference, orderId, outcome: 'reuse_amount_mismatch' });
      return null;
    }
    // `denied` is reusable on purpose: PayPal's restart flow re-approves the
    // SAME order after a declined instrument, and Stripe lets the guest try
    // another card on the same PaymentIntent.
    if (existing.state === 'order_created' || existing.state === 'approved' || existing.state === 'denied') {
      logger.info('payment.order', {
        reference: intent.reference,
        orderId: existing.orderId,
        paymentProvider: provider,
        outcome: 'reused',
      });
      return {
        provider,
        orderId: existing.orderId,
        approveUrl: existing.approveUrl,
        clientSecret: existing.clientSecret,
        amountCents: intent.quotedTotalCents!,
        currency: intent.currency,
        reference: intent.reference,
      };
    }
    if (existing.state === 'paid' && existing.captureId && existing.captured) {
      // The capture landed while the guest was pressing Pay again. Apply it,
      // rather than opening a second order for money already taken.
      await applyCapture(
        {
          reference: intent.reference,
          provider,
          orderId: existing.orderId,
          captureId: existing.captureId,
          amountCents: existing.captured.amountCents,
          currency: existing.captured.currency,
        },
        logger
      );
      throw new BookingError('invalid_input');
    }
  } catch (cause) {
    if (cause instanceof BookingError) throw cause;
    logger.warn('payment.order', { reference: intent.reference, outcome: 'reuse_read_failed' });
  }
  return null;
}

/**
 * Close an open attempt so that a different one may open — WITHOUT ever
 * abandoning money.
 *
 *   capture in flight or unknown         → refuse (pending_verification)
 *   the provider says it was captured    → apply the capture, refuse the new order
 *   the provider says pending / unknown  → refuse (pending_verification)
 *   the provider can cancel (Stripe)     → cancel first; an unanswered cancel refuses
 *   otherwise (PayPal)                   → close: only this server captures, and it
 *                                          captures only the intent's current order
 *
 * Returns the intent as it now stands.
 */
async function retireAttempt(
  intent: IntentRecord,
  attempt: PaymentAttempt,
  closeAs: AttemptClosingState,
  logger: BookingLogger
): Promise<IntentRecord> {
  if (!attempt.providerObjectId) {
    const createOp = await findOperation(operationKey.paymentOrder(attempt.provider, attempt.id));
    if (createOp && (createOp.outcome === 'outcome_unknown' || createOp.outcome === 'in_flight')) {
      throw new BookingError('pending_verification');
    }
    await closeAttempt(attempt.id, 'failed', 'no provider object was created');
    return intent;
  }

  const objectId = attempt.providerObjectId;
  const adapter = paymentAdapter(attempt.provider);
  const captureOp = await findOperation(operationKey.paymentCapture(attempt.provider, objectId));
  if (captureOp && (captureOp.outcome === 'outcome_unknown' || captureOp.outcome === 'in_flight')) {
    throw new BookingError('pending_verification');
  }

  const order = await adapter.getOrder(objectId).catch(() => null);
  if (order?.state === 'paid' && order.captureId && order.captured) {
    await applyCapture(
      {
        reference: intent.reference,
        provider: attempt.provider,
        orderId: objectId,
        captureId: order.captureId,
        amountCents: order.captured.amountCents,
        currency: order.captured.currency,
      },
      logger
    );
    throw new BookingError('invalid_input');
  }
  if (order?.state === 'capture_pending' || order?.state === 'unknown' || order?.state === 'paid') {
    throw new BookingError('pending_verification');
  }

  if (adapter.cancelOrder && order?.state !== 'cancelled') {
    try {
      await withdrawOrder(intent, attempt.provider, objectId, logger);
    } catch (cause) {
      if (cause instanceof UncertainOperationError) throw new BookingError('pending_verification');
      logger.warn('payment.order', { reference: intent.reference, orderId: objectId, outcome: 'retire_cancel_refused' });
      await queueReconciliation(intent.id, 'PAYMENT_PROVIDER_UNCERTAIN', 2, { orderId: objectId, attemptId: attempt.id });
      throw new BookingError('payment_handoff_failed');
    }
  } else if (!order && adapter.cancelOrder) {
    throw new BookingError('pending_verification');
  }

  await closeAttempt(attempt.id, closeAs, `retired for a new attempt (${order?.state ?? 'unread'})`);

  // An authorisation we just released is no longer an approval. Recording it
  // keeps the payment state machine honest: `approved → order_created` is not
  // an edge, `approved → cancelled → order_created` is.
  if (intent.paymentOrderId === objectId && intent.paymentStatus === 'approved') {
    const next = await transitionIntent(
      intent.id,
      { expected: intent.status, to: intent.status, reason: 'attempt_retired', patch: { paymentStatus: 'cancelled' } },
      logger
    );
    if (next) return next;
    return requireIntent(intent.reference);
  }
  return intent;
}

/**
 * Close whatever payment is open on a hold its guest is giving up. Throws
 * `pending_verification` when money has moved or may have.
 */
export async function withdrawOpenPayment(intent: IntentRecord, logger: BookingLogger): Promise<IntentRecord> {
  if (intent.paymentStatus === 'unknown' || intent.paymentStatus === 'capture_pending' || intent.paymentStatus === 'paid') {
    throw new BookingError('pending_verification');
  }
  const open = await findOpenAttempt(intent.id);
  if (!open) return intent;
  try {
    return await retireAttempt(intent, open, 'superseded', logger);
  } catch (cause) {
    // Captured after all, or not provably withdrawn: either way, not free to change.
    if (cause instanceof BookingError) throw new BookingError('pending_verification');
    throw cause;
  }
}

/* ── Capture ───────────────────────────────────────────────────────────── */

/**
 * Capture an approved order, server-side.
 *
 * The browser triggers this after PayPal's SDK reports approval — but the
 * browser's word is not what makes it true. This calls PayPal, PayPal decides,
 * and the result goes through the same `recordCapture` validation as a webhook.
 * A guest who never returns to the page still gets their booking confirmed,
 * because the webhook is an independent path to the same place.
 */
export async function capturePaymentOrder(
  reference: string,
  logger: BookingLogger
): Promise<{ status: string; paymentStatus: string }> {
  requireDirectBooking();
  const intent = await requireIntent(reference);

  if (!intent.paymentOrderId || !intent.paymentProvider) {
    throw new BookingError('invalid_input');
  }
  // Already settled. Idempotent by design: a guest refreshing the return page
  // must not trigger a second capture attempt.
  if (intent.paymentStatus === 'paid' || isPaidSideStatus(intent.status)) {
    return { status: intent.status, paymentStatus: intent.paymentStatus };
  }
  if (intent.paymentStatus === 'unknown') {
    // A previous capture's outcome was never learned. Asking PayPal to
    // capture again is the double charge; reconciliation READS the order.
    throw new BookingError('pending_verification');
  }
  // The same gate as order creation. A hold that has run out is not captured
  // — the guest is told to book again, rather than paying for nights that the
  // sweep is about to give back. The window between this check and the
  // capture landing is covered by the sweep's grace period.
  if (!isPayable(intent.status) || isHoldExpired(intent.status, intent.holdExpiresAt)) {
    throw new BookingError('hold_expired');
  }

  // Only the booking's OPEN attempt is ever captured. The intent's order id is
  // always that attempt's object by construction; this is the check that
  // keeps it so if anything ever writes the column another way.
  const attempt = await findAttemptByObject(intent.paymentProvider, intent.paymentOrderId);
  if (!attempt || attempt.state !== 'open') {
    // Closed because the same capture just landed through another request or
    // the webhook, after this one read the booking: that is its answer.
    const now = await requireIntent(reference);
    if (now.paymentStatus === 'paid' || isPaidSideStatus(now.status)) return { status: now.status, paymentStatus: now.paymentStatus };
    logger.warn('payment.capture', { reference, orderId: intent.paymentOrderId, outcome: 'attempt_not_open' });
    throw new BookingError('invalid_input');
  }

  const provider = intent.paymentProvider;
  const adapter = paymentAdapter(provider);

  // Revalidate on the server, against both authorities, BEFORE money moves.
  // The browser's "approved" is a hint; this is the check.
  const settled = await revalidateBeforeCapture(intent, attempt, logger);
  if (settled) return settled;

  const key = operationKey.paymentCapture(provider, intent.paymentOrderId);

  let captured: ProviderOrder;
  try {
    captured = await trackedCall<ProviderOrder>(
      {
        key,
        provider,
        type: 'capture',
        intentId: intent.id,
        request: { orderId: intent.paymentOrderId, reference },
        logger,
        isDefiniteFailure: (cause) =>
          cause instanceof PaymentProviderError &&
          (cause.code === 'rejected' || cause.code === 'not_found'),
        resourceIdOf: (result) => result.captureId,
      },
      () =>
        adapter.captureOrder({
          orderId: intent.paymentOrderId!,
          // The order id IS the idempotency domain: capturing twice must be
          // the same as capturing once.
          requestId: `capture:${intent.paymentOrderId}`.slice(0, 108),
        })
    );
  } catch (cause) {
    if (cause instanceof UnresolvedOperationError) {
      // The same capture is running in another request (a double click, the
      // return page beside the checkout). Marking the payment unknown here
      // would overwrite what that request is about to record, and page someone.
      const other = await concurrentOutcome(key);
      if (other.outcome === 'failed') throw new BookingError('payment_handoff_failed');
      if (other.outcome === 'running') throw new BookingError('pending_verification');
      if (other.outcome === 'succeeded') {
        for (let read = 0; read < RECORDING_READS; read += 1) {
          if (read > 0) await new Promise((resolve) => setTimeout(resolve, RECORDING_PAUSE_MS));
          const current = await requireIntent(reference);
          if (current.paymentStatus !== intent.paymentStatus || current.status !== intent.status) {
            return { status: current.status, paymentStatus: current.paymentStatus };
          }
        }
        throw new BookingError('pending_verification');
      }
    }
    if (cause instanceof UncertainOperationError) {
      /*
       * The money may have moved. This is the one place where the wrong
       * response is catastrophic in both directions: retrying may double-charge,
       * giving up may lose a payment. So neither — the payment state becomes
       * `unknown`, which BLOCKS any release, and reconciliation reads the order
       * from PayPal to find out what actually happened.
       */
      await transitionIntent(
        intent.id,
        {
          expected: intent.status,
          to: intent.status,
          reason: 'capture_outcome_unknown',
          patch: {
            paymentStatus: 'unknown',
            lastFailureCode: 'PAYMENT_PROVIDER_UNCERTAIN',
            lastFailureReason: 'the capture call did not return an outcome',
            reconciliationState: 'pending',
          },
        },
        logger
      ).catch(() => undefined);
      await queueReconciliation(intent.id, 'PAYMENT_PROVIDER_UNCERTAIN', 1, {
        orderId: intent.paymentOrderId,
      });
      throw new BookingError('pending_verification');
    }
    if (cause instanceof PaymentProviderError && cause.code === 'not_found') {
      // No such order at PayPal. Nothing to mark failed: the guest never
      // reached the provider with this order, so the hold simply stands.
      throw new BookingError('invalid_input');
    }
    if (cause instanceof PaymentProviderError && !adapter.isPaymentDecline(cause)) {
      /*
       * The provider answered, but not with a decline — the order was never
       * approved (a capture asked for out of turn, or a forged call), or the
       * request itself was malformed. The guest has not been refused; nothing
       * about the booking's payment state has changed, so nothing is written.
       */
      logger.warn('payment.capture', { reference, outcome: 'capture_rejected', errorCode: cause.issue ?? cause.code });
      throw new BookingError(cause.issue === 'ORDER_NOT_APPROVED' ? 'invalid_input' : 'payment_handoff_failed');
    }
    logger.warn('payment.capture', { reference, outcome: 'capture_failed' });
    await markPaymentFailed(intent, 'capture_rejected', logger);
    throw new BookingError('payment_handoff_failed');
  }

  if (captured.state !== 'paid' || !captured.captureId || !captured.captured) {
    // PENDING is not paid. The booking stays held, the payment state records
    // what PayPal said, and the webhook resolves it when it settles.
    await transitionIntent(
      intent.id,
      {
        expected: intent.status,
        to: 'payment_pending',
        reason: `capture_${captured.state}`,
        patch: { paymentStatus: captured.state },
      },
      logger
    );
    return { status: 'payment_pending', paymentStatus: captured.state };
  }

  // From here on the money has moved. Whatever fails now is ours to repair:
  // the webhook and the reconciliation pass read the capture from the provider.
  // The guest is told to wait — never that nothing was charged.
  try {
    await applyCapture(
      {
        reference,
        provider: intent.paymentProvider,
        orderId: captured.orderId,
        captureId: captured.captureId,
        amountCents: captured.captured.amountCents,
        currency: captured.captured.currency,
      },
      logger
    );
    const after = await requireIntent(reference);
    return { status: after.status, paymentStatus: after.paymentStatus };
  } catch (cause) {
    logger.error('payment.capture', cause, { reference, captureId: captured.captureId, outcome: 'captured_not_recorded' });
    await queueReconciliation(intent.id, 'PAYMENT_PROVIDER_UNCERTAIN', 1, { orderId: captured.orderId, captureId: captured.captureId }).catch(() => undefined);
    throw new BookingError('pending_verification');
  }
}

/**
 * The server-side revalidation between authorisation and capture.
 *
 *   1. PAYMENT — read the order from the provider. It must be authorised
 *      (`approved`) for EXACTLY the attempt's amount and currency. An order
 *      that is already paid is applied, not captured again; one whose state
 *      is in motion or unknown is left to reconciliation; anything else was
 *      never authorised and nothing is written.
 *   2. INVENTORY — read the Beds24 hold. A hold we cannot read is not
 *      captured against (the guest retries; the authorisation stands). A hold
 *      that is gone or moved is never captured against: the authorisation is
 *      withdrawn where the provider allows it and a person is told.
 *
 * Returns a result only when the payment turned out to be settled already;
 * null means "capture may proceed". Adds NO state and NO transition: every
 * refusal here leaves the intent exactly as it was.
 */
async function revalidateBeforeCapture(
  intent: IntentRecord,
  attempt: PaymentAttempt,
  logger: BookingLogger
): Promise<{ status: string; paymentStatus: string } | null> {
  const reference = intent.reference;
  const provider = intent.paymentProvider!;
  const orderId = intent.paymentOrderId!;

  /* ── 1. Payment ─────────────────────────────────────────────────────── */

  let order: ProviderOrder;
  try {
    order = await paymentAdapter(provider).getOrder(orderId);
  } catch (cause) {
    if (cause instanceof PaymentProviderError && cause.code === 'not_found') throw new BookingError('invalid_input');
    logger.warn('payment.capture', { reference, orderId, outcome: 'precheck_order_unread' });
    throw new BookingError('provider_unavailable');
  }

  if (order.state === 'paid') {
    if (!order.captureId || !order.captured) throw new BookingError('pending_verification');
    // Captured already (a webhook, a second tab). Apply it; never capture twice.
    await applyCapture(
      { reference, provider, orderId, captureId: order.captureId, amountCents: order.captured.amountCents, currency: order.captured.currency },
      logger
    );
    const after = await requireIntent(reference);
    return { status: after.status, paymentStatus: after.paymentStatus };
  }
  if (order.state === 'capture_pending' || order.state === 'unknown') throw new BookingError('pending_verification');
  if (order.state !== 'approved') {
    logger.warn('payment.capture', { reference, orderId, outcome: 'precheck_not_authorised', actual: order.state });
    throw new BookingError('invalid_input');
  }
  if (
    !order.amount ||
    order.amount.amountCents !== attempt.amountCents ||
    order.amount.currency.toUpperCase() !== attempt.currency.toUpperCase()
  ) {
    // The provider holds this order for something other than what this
    // booking's attempt was opened for. Never captured.
    logger.error('payment.capture', undefined, { reference, orderId, outcome: 'precheck_amount_mismatch', errorCode: 'PAYMENT_AMOUNT_MISMATCH' });
    await withdrawOrder(intent, provider, orderId, logger).catch(() => undefined);
    await queueReconciliation(intent.id, 'PAYMENT_AMOUNT_MISMATCH', OPS_CODES.PAYMENT_AMOUNT_MISMATCH, { orderId, attemptId: attempt.id, stage: 'before_capture' });
    throw new BookingError('payment_handoff_failed');
  }

  /* ── 2. Inventory ───────────────────────────────────────────────────── */

  if (!intent.beds24BookingId) {
    logger.error('payment.capture', undefined, { reference, orderId, outcome: 'precheck_no_hold', errorCode: 'BOOKING_MISSING_EXTERNAL_HOLD' });
    throw new BookingError('unexpected');
  }
  let current: Awaited<ReturnType<ReturnType<typeof bookingProvider>['getBooking']>> | null = null;
  try {
    current = await bookingProvider().getBooking(intent.beds24BookingId);
  } catch {
    current = null;
  }
  if (!current) {
    logger.warn('payment.capture', { reference, orderId, outcome: 'precheck_hold_unread' });
    throw new BookingError('provider_unavailable');
  }
  const lost = holdLostReason(current, intent);
  if (lost) {
    logger.error('payment.capture', undefined, {
      reference,
      orderId,
      providerBookingId: intent.beds24BookingId,
      outcome: 'precheck_hold_lost',
      errorCode: 'BEDS24_HOLD_LOST_BEFORE_CAPTURE',
    });
    await withdrawOrder(intent, provider, orderId, logger).catch(() => undefined);
    await queueReconciliation(intent.id, 'BEDS24_HOLD_LOST_BEFORE_CAPTURE', OPS_CODES.BEDS24_HOLD_LOST_BEFORE_CAPTURE, {
      beds24BookingId: intent.beds24BookingId,
      orderId,
      reason: lost,
    });
    throw new BookingError('availability_conflict');
  }
  return null;
}

function isPaidSideStatus(status: IntentRecord['status']): boolean {
  return status === 'paid' || status === 'finalizing' || status === 'confirmed' ||
    status === 'paid_unfinalized' || status === 'finalization_failed';
}

async function markPaymentFailed(
  intent: IntentRecord,
  reason: string,
  logger: BookingLogger
): Promise<void> {
  await transitionIntent(
    intent.id,
    {
      expected: intent.status,
      to: 'payment_failed',
      reason,
      patch: { paymentStatus: 'denied' },
      outbox: { type: 'payment.failed', payload: { reference: intent.reference, reason } },
    },
    logger
  ).catch(() => undefined);
}

/* ── The one path every payment takes ──────────────────────────────────── */

/**
 * Apply a capture and, if it is good, finalize the booking.
 *
 * Called by the synchronous capture, by the webhook processor and by
 * reconciliation — deliberately the same function, so the three can never
 * diverge on what "paid" means or on what happens next.
 *
 * Finalization failing does NOT undo the payment. See lib/booking/finalization.ts.
 */
export async function applyCapture(
  input: {
    reference: string;
    provider: PaymentProvider;
    orderId: string;
    captureId: string;
    amountCents: number;
    currency: string;
  },
  logger: BookingLogger
): Promise<CaptureOutcome> {
  const outcome = await recordCapture(input, logger);

  if (outcome.outcome === 'applied') {
    const intent = await requireIntent(input.reference);
    await finalizeBooking(intent, logger);
  }
  return outcome;
}

/* ── Verified events ───────────────────────────────────────────────────── */

/**
 * Turn one verified provider event into a state change.
 *
 * Runs OUTSIDE the webhook request, from the inbox, so that PayPal gets its
 * 2xx in milliseconds and a slow Beds24 call cannot cause a redelivery storm.
 *
 * ── Resolving a reference ────────────────────────────────────────────────
 * An event carries our reference in `custom_id` — usually. When it does not,
 * the order id is looked up instead, then the capture id (all a PayPal dispute
 * names). An event we cannot attribute to a booking
 * is NOT discarded: it is an orphan payment, which is a severity-2 operational
 * fact, and silently dropping it is how a guest's money goes missing.
 */
export async function processPaymentEvent(
  event: VerifiedPaymentEvent,
  logger: BookingLogger
): Promise<'applied' | 'ignored' | 'escalated'> {
  const reference = event.reference ?? (await referenceForOrder(event.orderId)) ?? (await referenceForCapture(event.captureId));

  if (!reference) {
    logger.error('payment.event', undefined, {
      eventId: event.providerEventId,
      eventType: event.eventType,
      orderId: event.orderId,
      errorCode: 'PAYMENT_UNKNOWN_REFERENCE',
    });
    return 'escalated';
  }

  const intent = await requireIntent(reference).catch(() => null);
  if (!intent) return 'escalated';

  /*
   * An event about an order that is NOT the booking's current one — a
   * PayPal order the guest abandoned for a card, a PaymentIntent retired by a
   * switch. Money on it (paid, refunded, disputed) is still processed: a
   * capture goes through `recordCapture`, which refuses the foreign order and
   * routes the booking to manual review. Anything else about a retired order
   * says nothing about this booking's payment, and must not move its state.
   */
  const foreignOrder = Boolean(event.orderId && intent.paymentOrderId && event.orderId !== intent.paymentOrderId);
  if (foreignOrder && (event.state === 'approved' || event.state === 'capture_pending' ||
      event.state === 'denied' || event.state === 'cancelled' || event.state === 'order_created')) {
    if (event.state === 'approved') {
      // A retired order was authorised anyway (a second tab, a slow wallet).
      // Withdraw it where the provider can, so the authorisation is released.
      await withdrawOrder(intent, event.provider, event.orderId!, logger).catch(() => undefined);
    }
    logger.info('payment.event', { reference, eventType: event.eventType, orderId: event.orderId, outcome: 'ignored_retired_order' });
    return 'ignored';
  }

  /*
   * A refund or a dispute of ANOTHER payment for this booking — a second
   * capture that was refused and is being given back. It is not this
   * payment's money: counting it would call a paid stay refunded.
   */
  if (foreignOrder && (event.refundFailed || event.dispute || event.state === 'refunded' || event.state === 'partially_refunded')) {
    await queueReconciliation(intent.id, event.dispute ? 'PAYMENT_DISPUTED' : 'PAYMENT_REFUNDED', event.dispute ? 1 : 3, {
      eventId: event.providerEventId,
      retiredOrder: true,
    });
    return 'escalated';
  }

  if (event.refundFailed) {
    const failed = event.captureId
      ? await recordRefundOutcome(
          intent.id,
          { outcome: 'failed', refundId: event.captureId, amountCents: event.amountCents, error: `provider: ${event.eventType}` },
          logger
        )
      : { ok: false };
    if (failed.ok) return 'applied';
    // Not a refund this ledger knows as ours: a person looks, nothing changes.
    await queueReconciliation(intent.id, 'PAYMENT_REFUND_FAILED', 1, { eventId: event.providerEventId });
    return 'escalated';
  }

  switch (event.state) {
    case 'paid': {
      if (!event.captureId || event.amountCents === undefined || !event.currency) {
        // A completed capture we cannot verify the amount of is not a
        // confirmation. It is a reason to look.
        await queueReconciliation(intent.id, 'PAYMENT_PROVIDER_UNCERTAIN', 1, {
          eventId: event.providerEventId,
        });
        return 'escalated';
      }
      const outcome = await applyCapture(
        {
          reference,
          provider: event.provider,
          orderId: event.orderId ?? intent.paymentOrderId ?? '',
          captureId: event.captureId,
          amountCents: event.amountCents,
          currency: event.currency,
        },
        logger
      );
      return outcome.outcome === 'applied' || outcome.outcome === 'duplicate' ? 'applied' : 'escalated';
    }

    case 'capture_pending':
      await transitionIntent(
        intent.id,
        {
          expected: intent.status,
          to: 'payment_pending',
          reason: 'capture_pending',
          patch: { paymentStatus: 'capture_pending' },
        },
        logger
      );
      return 'applied';

    case 'approved': {
      if (!isPayable(intent.status) || isHoldExpired(intent.status, intent.holdExpiresAt)) {
        /*
         * Authorised after the nights stopped being held for this guest. Only
         * this server captures, and it will not capture here — so the
         * authorisation is withdrawn where the provider can (Stripe releases
         * the held amount on cancel), and the booking is not touched.
         */
        await withdrawOrder(intent, event.provider, event.orderId ?? intent.paymentOrderId ?? '', logger).catch(() => undefined);
        logger.info('payment.event', { reference, eventType: event.eventType, outcome: 'approval_after_hold' });
        return 'applied';
      }
      await transitionIntent(
        intent.id,
        {
          expected: intent.status,
          to: 'awaiting_payment',
          reason: 'order_approved',
          patch: { paymentStatus: 'approved' },
        },
        logger
      );
      return 'applied';
    }

    case 'cancelled': {
      // The provider withdrew the CURRENT order (Stripe cancels a
      // PaymentIntent on our request or by its own expiry). No money moved;
      // the attempt closes so the next press of Pay opens a fresh one.
      const attempt = intent.paymentOrderId && intent.paymentProvider
        ? await findAttemptByObject(intent.paymentProvider, intent.paymentOrderId)
        : null;
      if (attempt?.state === 'open') await closeAttempt(attempt.id, 'cancelled', `provider event ${event.eventType}`);
      if (intent.paymentStatus === 'order_created' || intent.paymentStatus === 'approved' || intent.paymentStatus === 'denied') {
        await transitionIntent(
          intent.id,
          { expected: intent.status, to: intent.status, reason: 'order_cancelled', patch: { paymentStatus: 'cancelled' } },
          logger
        ).catch(() => undefined);
      }
      return 'applied';
    }

    case 'denied':
      // The hold is NOT released here. The release saga decides that, and it
      // verifies the nights reopened before freeing them locally.
      await markPaymentFailed(intent, 'capture_denied', logger);
      return 'applied';

    case 'refunded':
    case 'partially_refunded': {
      /*
       * A dispute is never refund evidence (R-01): the provider took the money
       * back on the card holder's behalf, it did not execute OUR refund. No
       * mapper reports one as `refunded`; this keeps a stored event read by an
       * older mapper from settling a decided refund either.
       */
      if (event.eventType.startsWith('charge.dispute.') || event.eventType === 'PAYMENT.CAPTURE.REVERSED') {
        await recordDispute(intent.id, { phase: 'funds_withdrawn', amountCents: event.amountCents, eventId: event.providerEventId }, logger);
        return 'escalated';
      }
      if (!event.captureId || !event.amountCents) {
        // A refund that names neither itself nor its amount cannot be counted.
        await queueReconciliation(intent.id, 'PAYMENT_REFUNDED', 1, { eventId: event.providerEventId });
        return 'escalated';
      }
      /*
       * Our own refund, arriving as evidence. If the ledger says a refund is
       * pending, its outcome was lost, or one was DECIDED and not yet executed
       * (done by hand at the provider while execution is gated off), the
       * provider's refund id and amount settle it — through the same command
       * the saga uses, so the two can never disagree. The event's capture id
       * IS the refund id: PayPal's PAYMENT.CAPTURE.REFUNDED resource is the
       * refund, and the Stripe mapper puts the Refund's id there.
       */
      let needsPerson = false;
      if (intent.refundState === 'pending' || intent.refundState === 'unknown' || intent.refundState === 'completed' || intent.refundState === 'required') {
        const settled = await recordRefundOutcome(
          intent.id,
          { outcome: 'completed', refundId: event.captureId, amountCents: event.amountCents, source: 'webhook' },
          logger
        );
        // Recorded, or the same evidence again: nothing more to do.
        if (settled.ok || settled.code === 'EXTERNAL_REFUND_ALREADY_RECORDED') return 'applied';
        // Another amount than was decided, or a second refund on one capture:
        // the command queued a person. The money that moved is counted below.
        needsPerson = settled.code === 'REFUND_AMOUNT_MISMATCH' || settled.code === 'PAYMENT_REFUND_DUPLICATE';
      }
      /*
       * Somebody's dashboard refund. It does not cancel a reservation: a
       * partial refund for a shortened stay is a perfectly normal thing. So:
       * count it, tell the team, change nothing about the booking.
       */
      await recordExternalRefund(intent.id, { refundId: event.captureId, amountCents: event.amountCents, eventId: event.providerEventId }, logger);
      return needsPerson ? 'escalated' : 'applied';
    }

    case 'disputed':
      // Every step goes to a person, with the step named. The payment is
      // marked, so nothing refunds it a second time meanwhile.
      await recordDispute(
        intent.id,
        {
          disputeId: event.dispute?.id,
          phase: event.dispute?.phase ?? 'created',
          status: event.dispute?.status,
          amountCents: event.amountCents,
          eventId: event.providerEventId,
        },
        logger
      );
      return 'escalated';

    default:
      logger.info('payment.event', {
        reference,
        eventType: event.eventType,
        outcome: 'ignored',
      });
      return 'ignored';
  }
}

async function referenceForOrder(orderId: string | undefined): Promise<string | null> {
  if (!orderId) return null;
  const { findIntentByOrderId } = await import('@/lib/booking/repository');
  const intent = await findIntentByOrderId(orderId);
  return intent?.reference ?? null;
}

async function referenceForCapture(captureId: string | undefined): Promise<string | null> {
  if (!captureId) return null;
  const { findIntentByCaptureId } = await import('@/lib/booking/repository');
  return (await findIntentByCaptureId(captureId))?.reference ?? null;
}
