import 'server-only';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * THE RECONCILIATION ENGINE.
 *
 * Everything in this system that can end in "we do not know" ends here. Each
 * handler below resolves one kind of uncertainty by ASKING THE AUTHORITATIVE
 * SYSTEM — never by assuming, and never by retrying a mutation whose outcome
 * is unknown.
 *
 * ── The rule every handler obeys ─────────────────────────────────────────
 *     READ before you WRITE. Always.
 *
 * An `outcome_unknown` create is not retried; Beds24 is searched for the
 * booking it may have made. An uncertain capture is not re-attempted; PayPal
 * is asked what the order's state actually is. This is the difference between
 * a system that recovers and one that turns one failure into two bookings.
 *
 * ── And the rule about money ─────────────────────────────────────────────
 * Nothing here refunds, cancels a paid booking, or releases inventory for a
 * booking with any payment evidence. Ambiguous financial inconsistencies are
 * ESCALATED, not resolved. A worker that decides on its own to refund a guest
 * is a worse problem than the one it was fixing.
 *
 * ── How it runs ──────────────────────────────────────────────────────────
 * From `POST /api/booking/reconcile` behind a shared secret, called on a
 * schedule — Supabase Cron, a Cloudflare Cron Trigger, or an n8n timer. It
 * does not depend on a browser, and it does not depend on n8n: n8n triggering
 * it is a convenience, and any of the three works alone.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { staleHoldMinutes } from '@/lib/booking/config';
import {
  claimPaymentEvents,
  claimReconciliationJobs,
  completeCancellation,
  failReconciliationJob,
  queueReconciliation,
  recordRefundOutcome,
  resolveReconciliationJob,
  settlePaymentEvent,
  transitionIntent,
  type ReconciliationJobRow,
} from '@/lib/booking/commands';
import { finalizeBooking } from '@/lib/booking/finalization';
import type { BookingLogger } from '@/lib/booking/logger';
import { applyCapture, processPaymentEvent } from '@/lib/booking/payments';
import {
  closeAttemptForReleasedHold,
  findAttemptByObject,
  findOpenAttempt,
  withdrawOrder,
} from '@/lib/booking/payment-attempts';
import { releaseHold } from '@/lib/booking/release';
import {
  findIntentByReference,
  findReleasedPendingCancellation,
  findUnitBySlug,
  type IntentRecord,
} from '@/lib/booking/repository';
import { evaluateLease } from '@/lib/booking/lease';
import { isPaidSide, mayHoldExternalBooking } from '@/lib/booking/states';
import { bookingProvider } from '@/lib/integrations/beds24';
import { paymentAdapter } from '@/lib/payments';
import {
  completeOperation,
  findOperation,
  operationKey,
  UncertainOperationError,
} from '@/lib/ops/external-operations';
import { supabaseAdmin } from '@/lib/supabase/server';
import type { PaymentProviderAdapter } from '@/lib/payments';

export interface ReconciliationReport {
  scanned: number;
  resolved: number;
  failed: number;
  escalated: number;
  paymentEvents: number;
  queued: number;
}

const WORKER = 'bolagio-reconciler';

/**
 * One pass.
 *
 * Three phases in a deliberate order:
 *   1. drain the payment inbox — a verified capture is the most valuable
 *      unprocessed fact in the system, and processing one often makes a
 *      reconciliation job unnecessary;
 *   2. sweep for problems nobody has queued yet;
 *   3. work the queue, most severe first.
 */
export async function runReconciliation(
  logger: BookingLogger,
  limit = 25
): Promise<ReconciliationReport> {
  const report: ReconciliationReport = {
    scanned: 0,
    resolved: 0,
    failed: 0,
    escalated: 0,
    paymentEvents: 0,
    queued: 0,
  };

  report.paymentEvents = await drainPaymentInbox(logger, limit);
  report.queued = await sweep(logger);
  await finishCancellations(logger);

  const jobs = await claimReconciliationJobs(WORKER, limit);
  report.scanned = jobs.length;

  for (const job of jobs) {
    try {
      const outcome = await handle(job, logger);
      if (outcome === 'resolved') {
        await resolveReconciliationJob(job.id, 'resolved');
        report.resolved += 1;
      } else if (outcome === 'escalated') {
        // Deliberately left FAILED rather than resolved: it stays visible in
        // `bolagio_ops_attention` and keeps its retry schedule.
        await failReconciliationJob(job.id, 'escalated to manual review');
        report.escalated += 1;
      } else {
        await failReconciliationJob(job.id, 'not yet resolvable');
        report.failed += 1;
      }
    } catch (cause) {
      await failReconciliationJob(
        job.id,
        cause instanceof Error ? cause.message.slice(0, 400) : 'unknown'
      );
      report.failed += 1;
      logger.error('reconcile.resolve', cause, { jobId: job.id, reason: job.reason });
    }
  }

  logger.info('reconcile.resolve', {
    count: report.scanned,
    resolution: `resolved=${report.resolved} failed=${report.failed} escalated=${report.escalated}`,
  });
  return report;
}

/* ══ Phase 1 — the payment inbox ═══════════════════════════════════════ */

/**
 * The adapter that reads a stored event. A provider that is not configured
 * here (Stripe events on a deployment without Stripe keys) yields null: the
 * row is settled as unreadable and stays in the table for an operator.
 */
function adapterForStoredEvent(provider: string): PaymentProviderAdapter | null {
  if (provider !== 'paypal' && provider !== 'stripe') return null;
  try {
    return paymentAdapter(provider);
  } catch {
    return null;
  }
}

/**
 * Process verified payment events that the webhook stored and nothing has
 * acted on yet.
 *
 * This is the path that makes the webhook fast: ingress stores and returns a
 * 2xx in milliseconds, and the Beds24 finalization that a completed capture
 * triggers happens here instead of inside PayPal's request.
 */
async function drainPaymentInbox(logger: BookingLogger, limit: number): Promise<number> {
  const events = await claimPaymentEvents(WORKER, limit);
  let processed = 0;

  for (const row of events) {
    try {
      // Re-read by the adapter of the provider that DELIVERED it — the row's
      // provider column, written at verified ingress, never the payload's say.
      const adapter = adapterForStoredEvent(row.provider);
      const mapped = adapter?.mapStoredEvent(row.payload) ?? null;
      if (!mapped || mapped.provider !== row.provider) {
        // Stored but unreadable. Settled so it stops being claimed; it remains
        // in the table for an operator to look at.
        await settlePaymentEvent(row.id, true);
        continue;
      }
      // Ingress attributed the event (an abandoned order is found through its
      // attempt, which the intent no longer points at): keep that answer.
      const outcome = await processPaymentEvent(mapped.reference || !row.reference ? mapped : { ...mapped, reference: row.reference }, logger);
      await settlePaymentEvent(row.id, outcome !== 'escalated', outcome === 'escalated' ? 'escalated' : undefined);
      processed += 1;
    } catch (cause) {
      await settlePaymentEvent(
        row.id,
        false,
        cause instanceof Error ? cause.message.slice(0, 400) : 'unknown'
      );
      logger.error('payment.event', cause, { eventId: row.provider_event_id });
    }
  }

  if (events.length > 0) logger.info('payment.event', { count: processed, queue: 'inbox' });
  return processed;
}

/* ══ Phase 2 — the sweep ═══════════════════════════════════════════════ */

/**
 * Find problems nobody queued.
 *
 * The queue catches everything the application NOTICED. This catches what it
 * did not — a process that died before it could queue anything, a row left in
 * a reserving state by a worker that was killed mid-transition.
 */
async function sweep(logger: BookingLogger): Promise<number> {
  const staleBefore = new Date(Date.now() - staleHoldMinutes() * 60_000).toISOString();
  let queued = 0;

  const { data, error } = await supabaseAdmin()
    .from('bolagio_booking_intents')
    .select('id, reference, status, payment_status, hold_expires_at, updated_at')
    .in('status', [
      'locking', 'hold_created', 'payment_session_created', 'awaiting_payment',
      'payment_pending', 'payment_failed', 'payment_cancelled', 'expired',
      'paid', 'finalizing', 'paid_unfinalized',
      'finalization_failed', 'releasing', 'release_failed', 'manual_review',
    ])
    .lt('updated_at', staleBefore)
    .limit(200);
  if (error) throw error;

  for (const row of (data ?? []) as Array<{ id: string; status: string }>) {
    const reason = sweepReason(row.status);
    if (!reason) continue;
    await queueReconciliation(row.id, reason.code, reason.severity);
    queued += 1;
  }

  if (queued > 0) logger.info('reconcile.claim', { count: queued, queue: 'sweep' });
  return queued;
}

/**
 * The reconciliation job a booking in a given state would be swept into.
 *
 * Exported so an operator's "reconcile now" queues EXACTLY the job the sweep
 * would have queued — one vocabulary, one set of handlers — rather than a
 * second opinion about what is wrong. Null means the sweep would leave it
 * alone (a state already in a human's hands, or one with nothing to do).
 */
export function reconciliationReasonFor(
  status: string,
  paymentStatus?: string
): { code: Parameters<typeof queueReconciliation>[1]; severity: number } | null {
  if (paymentStatus === 'unknown') return { code: 'PAYMENT_PROVIDER_UNCERTAIN', severity: 1 };
  switch (status) {
    case 'draft':
    case 'quoted':
    case 'quote_expired':
    case 'unavailable':
    case 'hold_failed':
    case 'released':
    case 'cancelled':
    case 'confirmed':
      return null;
    default:
      return sweepReason(status);
  }
}

function sweepReason(
  status: string
): { code: Parameters<typeof queueReconciliation>[1]; severity: number } | null {
  switch (status) {
    case 'paid':
    case 'finalizing':
    case 'paid_unfinalized':
    case 'finalization_failed':
      // Money taken, channel manager not updated. Nothing outranks this.
      // `finalizing` left stale is a finalizer that died mid-way (R-07): the
      // same handler re-finalises it — the Beds24 booking already exists, so
      // finalizing is an update of it, never a second create.
      return { code: 'PAID_BOOKING_UNFINALIZED', severity: 1 };
    case 'releasing':
    case 'release_failed':
      return { code: 'BEDS24_RELEASE_FAILED', severity: 2 };
    case 'locking':
      return { code: 'BOOKING_LOCK_LEASE_EXPIRED', severity: 4 };
    case 'manual_review':
      return null; // already a human's problem
    case 'expired':
      // The lease ran out and the release saga did not finish: the Beds24
      // hold is still blocking every channel. Worked before an ordinary
      // stale hold, because this one has already been decided.
      return { code: 'BOOKING_HOLD_STALE', severity: 2 };
    default:
      // hold_created, payment_session_created, awaiting_payment,
      // payment_pending, payment_failed, payment_cancelled: through the
      // lease check, which refuses while any payment evidence exists.
      return { code: 'BOOKING_HOLD_STALE', severity: 3 };
  }
}

/**
 * A cancellation whose release was verified but whose final move never
 * happened (the process died between `released` and `cancelled`). Finishing
 * it is a pure local transition; nothing external is involved.
 */
async function finishCancellations(logger: BookingLogger): Promise<void> {
  const pending = await findReleasedPendingCancellation(50).catch(() => []);
  for (const intent of pending) {
    await completeCancellation(intent.id, logger).catch((cause) =>
      logger.error('booking.cancel', cause, { reference: intent.reference, outcome: 'complete_failed' })
    );
  }
}

/* ══ Phase 3 — the handlers ════════════════════════════════════════════ */

type Outcome = 'resolved' | 'escalated' | 'retry';

async function handle(job: ReconciliationJobRow, logger: BookingLogger): Promise<Outcome> {
  if (!job.reference) return 'escalated';
  const intent = await findIntentByReference(job.reference);
  if (!intent) return 'escalated';

  switch (job.reason) {
    case 'BEDS24_HOLD_OUTCOME_UNKNOWN':
    case 'BOOKING_MISSING_EXTERNAL_HOLD':
      return resolveUnknownHold(intent, logger);

    case 'BEDS24_HOLD_DID_NOT_BLOCK':
      return resolveHoldBlocked(intent, logger);

    case 'PAID_BOOKING_UNFINALIZED':
    case 'BEDS24_FINALIZATION_FAILED':
    case 'BEDS24_FINALIZATION_UNVERIFIED':
      return resolveUnfinalized(intent, logger);

    case 'BEDS24_RELEASE_FAILED':
    case 'BEDS24_RELEASE_UNVERIFIED':
      return resolveRelease(intent, logger);

    case 'PAYMENT_PROVIDER_UNCERTAIN':
      return resolveUncertainPayment(intent, logger);

    case 'BOOKING_LOCK_LEASE_EXPIRED':
      return resolveStaleLock(intent, logger);

    case 'PAYMENT_REFUND_UNCERTAIN':
      return resolveUncertainRefund(intent, logger);

    case 'CANCELLATION_RELEASE_PENDING':
      return resolveRelease(intent, logger);

    case 'BOOKING_HOLD_STALE':
    case 'BOOKING_LEASE_HELD_FOR_PAYMENT':
      return resolveStaleHold(intent, logger);

    // Everything financially ambiguous. Deliberately not automated.
    case 'PAYMENT_AMOUNT_MISMATCH':
    case 'PAYMENT_CURRENCY_MISMATCH':
    case 'PAYMENT_DUPLICATE_CAPTURE':
    case 'PAYMENT_ORDER_MISMATCH':
    case 'PAYMENT_AFTER_TERMINAL_STATE':
    case 'PAYMENT_DISPUTED':
    case 'PAYMENT_REFUNDED':
    case 'PAYMENT_REFUND_FAILED':
    case 'PAYMENT_REFUND_DUPLICATE':
    case 'BEDS24_HOLD_MISMATCH':
    // Queued by the database itself (bolagio_record_refund_outcome, #17):
    // refund evidence of an amount other than the decided refund.
    case 'REFUND_AMOUNT_MISMATCH':
    case 'REFUND_EXCEEDS_PAYMENT':
      return 'escalated';

    default:
      return 'escalated';
  }
}

/**
 * The post-hold calendar check could not run, or found a night still open.
 *
 * Read the calendar again, live. Every night closed: the hold blocks what it
 * should, resolved. A night still open: the channel manager has our booking
 * and is still selling the night — a person decides; nothing is torn down,
 * because the booking exists and the guest may be paying. Cannot read:
 * retry. A booking that no longer reserves inventory has nothing to check.
 */
async function resolveHoldBlocked(intent: IntentRecord, logger: BookingLogger): Promise<Outcome> {
  if (!mayHoldExternalBooking(intent.status) || !intent.beds24BookingId) return 'resolved';
  const unit = await findUnitBySlug(intent.unitSlug);
  if (!unit?.providerRef) return 'escalated';
  try {
    const days = await bookingProvider().fetchAvailability({ unit: unit.providerRef, from: intent.checkIn, to: intent.checkOut });
    const stillOpen = days.filter((d) => d.date >= intent.checkIn && d.date < intent.checkOut && d.available);
    if (stillOpen.length === 0) {
      logger.info('beds24.verify', { reference: intent.reference, providerBookingId: intent.beds24BookingId, outcome: 'hold_blocks' });
      return 'resolved';
    }
    logger.warn('beds24.verify', { reference: intent.reference, providerBookingId: intent.beds24BookingId, outcome: 'hold_did_not_block', count: stillOpen.length });
    return 'escalated';
  } catch (cause) {
    logger.warn('beds24.verify', { reference: intent.reference, outcome: 'inventory_check_failed', errorCode: cause instanceof Error ? cause.name : 'unknown' });
    return 'retry';
  }
}

/**
 * A Beds24 create whose outcome we never learned.
 *
 * THE handler this engine exists for. The booking may or may not be at Beds24,
 * and the one thing that must not happen is another POST. So:
 *
 *   1. if the operation row recorded a resource id, read that booking;
 *   2. otherwise SEARCH Beds24 for a booking on this room and arrival date
 *      carrying our reference;
 *   3. found → adopt it, and the booking becomes `hold_created` properly;
 *   4. not found → we still do not know. Escalate. Never create.
 *
 * Step 4 is not a failure of the design. Beds24 is not documented to return
 * the `reference` field on a search for this account, and a handler that
 * created a booking when it could not find one would turn "probably nothing
 * happened" into "definitely two bookings".
 */
async function resolveUnknownHold(intent: IntentRecord, logger: BookingLogger): Promise<Outcome> {
  const provider = bookingProvider();
  const key = operationKey.beds24Hold(intent.id);
  const operation = await findOperation(key);

  let found = intent.beds24BookingId
    ? await provider.getBooking(intent.beds24BookingId).catch(() => null)
    : null;

  if (!found && operation?.resourceId) {
    found = await provider.getBooking(operation.resourceId).catch(() => null);
  }

  if (!found) {
    const unit = await findUnitBySlug(intent.unitSlug);
    const ref = unit?.providerRef;
    if (ref) {
      const candidates = await provider
        .findBookings({ unit: ref, arrivalFrom: intent.checkIn, arrivalTo: intent.checkIn })
        .catch(() => []);
      // Matched on OUR reference, never on dates alone — a date match could be
      // somebody else's Booking.com reservation for the same night.
      found =
        candidates.find(
          (b) => b.reference === intent.reference && b.status !== 'cancelled'
        ) ?? null;
    }
  }

  if (!found) {
    logger.warn('beds24.search', {
      reference: intent.reference,
      outcome: 'no_matching_booking',
      errorCode: 'BEDS24_HOLD_OUTCOME_UNKNOWN',
    });
    return 'escalated';
  }

  await completeOperation(key, 'reconciled', found.externalBookingId);

  const adopted = await transitionIntent(
    intent.id,
    {
      expected: intent.status,
      to: 'hold_created',
      reason: 'hold_reconciled',
      patch: {
        beds24BookingId: found.externalBookingId,
        beds24Status: found.status,
        beds24VerifiedAt: new Date().toISOString(),
        providerSnapshot: found.snapshot,
        reconciliationState: 'ok',
        lastFailureCode: null,
      },
      outbox: {
        type: 'booking.held',
        payload: { reference: intent.reference, reconciled: true },
      },
    },
    logger
  );

  logger.info('beds24.search', {
    reference: intent.reference,
    providerBookingId: found.externalBookingId,
    outcome: adopted ? 'adopted' : 'adopt_refused',
  });
  return adopted ? 'resolved' : 'escalated';
}

/** Paid, Beds24 not updated. Retried against the SAME booking id, forever. */
async function resolveUnfinalized(intent: IntentRecord, logger: BookingLogger): Promise<Outcome> {
  const result = await finalizeBooking(intent, logger);
  if (result.outcome === 'confirmed') return 'resolved';
  // The hold was cancelled or moved at Beds24 before it could be confirmed:
  // retrying would only find it gone again. A person re-books or refunds.
  if (result.outcome === 'hold_lost') return 'escalated';
  // Never creates a second booking, never refunds, never releases. It simply
  // stays queued until it works or a person intervenes.
  return 'retry';
}

/**
 * A release we could not prove.
 *
 * The local range is still reserved, so nothing is oversold while this is
 * unresolved. Re-running the release saga re-checks whether Beds24 cancelled
 * and whether the nights reopened; only both make it `released`.
 */
async function resolveRelease(intent: IntentRecord, logger: BookingLogger): Promise<Outcome> {
  const result = await releaseHold(intent, 'reconcile_release', logger);
  if (result.outcome === 'released' || result.outcome === 'nothing_to_release') {
    // A release that was part of a cancellation finishes the cancellation.
    if (intent.cancellationRequestedAt && !intent.cancellationCompletedAt) {
      await completeCancellation(intent.id, logger).catch(() => undefined);
    }
    return 'resolved';
  }
  if (result.outcome === 'refused') return 'escalated';
  return 'retry';
}

/**
 * A refund call whose outcome was lost.
 *
 * The provider is READ, never re-POSTed: the order lists the refunds against
 * its capture. A COMPLETED refund of the decided amount is the evidence the
 * ledger needs; it is recorded through the same command the saga and the
 * webhook use. No refund listed yet → the job stays open and is retried with
 * backoff; a person is alerted by the manual-review event the unknown
 * outcome already emitted.
 */
async function resolveUncertainRefund(intent: IntentRecord, logger: BookingLogger): Promise<Outcome> {
  if (intent.refundState !== 'unknown') return 'resolved';
  if (!intent.paymentOrderId || !intent.paymentCaptureId) return 'escalated';

  const provider = intent.paymentProvider ?? 'paypal';
  const order = await paymentAdapter(provider)
    .getOrder(intent.paymentOrderId)
    .catch(() => null);
  if (!order) return 'retry';

  const completed = (order.refunds ?? []).find((r) => r.state === 'refunded' && r.amountCents === intent.refundRequiredCents);
  if (!completed) {
    // The provider lists the refund and says it failed, with none of that
    // amount made or under way: that IS the outcome.
    const same = (order.refunds ?? []).filter((r) => r.amountCents === intent.refundRequiredCents);
    if (same.length > 0 && same.every((r) => r.state === 'denied')) {
      await completeOperation(operationKey.paymentRefund(provider, intent.paymentCaptureId), 'failed', undefined, 'provider read: the refund failed').catch(() => undefined);
      await recordRefundOutcome(intent.id, { outcome: 'failed', refundId: same[0].refundId, amountCents: same[0].amountCents, error: 'provider read: the refund failed' }, logger);
      return 'escalated';
    }
    logger.warn('payment.refund', { reference: intent.reference, orderId: order.orderId, outcome: 'no_refund_listed' });
    return 'retry';
  }

  await completeOperation(operationKey.paymentRefund(provider, intent.paymentCaptureId), 'reconciled', completed.refundId).catch(() => undefined);
  const recorded = await recordRefundOutcome(
    intent.id,
    { outcome: 'completed', refundId: completed.refundId, amountCents: completed.amountCents ?? intent.refundRequiredCents ?? 0, source: 'readback' },
    logger
  );
  return recorded.ok ? 'resolved' : 'escalated';
}

/**
 * A create-order or capture whose outcome was lost.
 *
 * PayPal is READ, never re-POSTed. If the order turns out to be captured, the
 * capture is applied through the same validated path as a webhook — so an
 * amount that does not match still lands in manual review rather than
 * confirming.
 */
async function resolveUncertainPayment(intent: IntentRecord, logger: BookingLogger): Promise<Outcome> {
  // A create whose outcome was lost belongs to the OPEN attempt, which has no
  // order id yet. Reading the intent's order column then would read a retired
  // order (the one the guest switched away from) and record its state as the
  // booking's. Without an id there is nothing to read: a person matches it up.
  const open = await findOpenAttempt(intent.id).catch(() => null);
  if (open && !open.providerObjectId) {
    const createOp = await findOperation(operationKey.paymentOrder(open.provider, open.id));
    if (createOp && (createOp.outcome === 'outcome_unknown' || createOp.outcome === 'in_flight')) {
      logger.warn('payment.order', { reference: intent.reference, paymentProvider: open.provider, outcome: 'create_unknown_unbound' });
      return 'escalated';
    }
  }

  if (!intent.paymentOrderId) {
    // Nothing to read. An order may exist that we have no id for; only a human
    // with the PayPal dashboard can match it up.
    return 'escalated';
  }

  const provider = intent.paymentProvider ?? 'paypal';
  const order = await paymentAdapter(provider)
    .getOrder(intent.paymentOrderId)
    .catch(() => null);
  if (!order) return 'retry';

  if (order.state === 'paid' && order.captureId && order.captured) {
    await completeOperation(operationKey.paymentCapture(provider, intent.paymentOrderId), 'reconciled', order.captureId);
    const outcome = await applyCapture(
      {
        reference: intent.reference,
        provider,
        orderId: order.orderId,
        captureId: order.captureId,
        amountCents: order.captured.amountCents,
        currency: order.captured.currency,
      },
      logger
    );
    return outcome.outcome === 'applied' || outcome.outcome === 'duplicate' ? 'resolved' : 'escalated';
  }

  // Not captured. Record what PayPal actually says, which un-blocks the lease
  // check — an order that is definitively `cancelled` or `denied` no longer
  // holds the room hostage. The uncertain capture, if there was one, is
  // resolved as `failed` so that a later capture attempt is no longer refused
  // as a blind retry: PayPal has been READ and says no money moved.
  const captureKey = operationKey.paymentCapture(provider, intent.paymentOrderId);
  const captureOp = await findOperation(captureKey);
  // The same for a capture that WAS accepted and declined afterwards: until its
  // record says so, the lease check reads it as money we forgot to write down.
  const refused = order.state === 'denied' || order.state === 'cancelled';
  if (captureOp && (captureOp.outcome === 'outcome_unknown' || captureOp.outcome === 'in_flight' || (refused && captureOp.outcome !== 'failed'))) {
    await completeOperation(captureKey, 'failed', undefined, `provider read: order is ${order.state}`);
  }
  // The create that produced this order: keyed by its attempt since #16, by
  // intent and quote hash before it.
  const attempt = await findAttemptByObject(provider, intent.paymentOrderId).catch(() => null);
  const orderKeys = [
    ...(attempt ? [operationKey.paymentOrder(provider, attempt.id)] : []),
    ...(provider === 'paypal' ? [operationKey.legacyPaypalOrder(intent.id, intent.quoteHash ?? 'nohash')] : []),
  ];
  for (const orderKey of orderKeys) {
    const orderOp = await findOperation(orderKey);
    if (orderOp && (orderOp.outcome === 'outcome_unknown' || orderOp.outcome === 'in_flight')) {
      await completeOperation(orderKey, 'reconciled', order.orderId);
    }
  }
  await transitionIntent(
    intent.id,
    {
      expected: intent.status,
      to: intent.status,
      reason: 'payment_state_reconciled',
      patch: { paymentStatus: order.state, reconciliationState: 'ok' },
    },
    logger
  ).catch(() => undefined);

  logger.info('payment.event', {
    reference: intent.reference,
    orderId: order.orderId,
    paymentState: order.state,
    outcome: 'reconciled',
  });
  return order.state === 'order_created' || order.state === 'approved' ? 'retry' : 'resolved';
}

/**
 * A lock whose owner never came back.
 *
 * Safe to free ONLY because `locking` is, by construction, before any external
 * call has succeeded — a request that got a Beds24 booking id would be
 * `hold_created`. An uncertain create is a different job with a different
 * handler, and `findUncertainOperations` in the lease check is the belt to
 * this braces.
 */
async function resolveStaleLock(intent: IntentRecord, logger: BookingLogger): Promise<Outcome> {
  if (intent.status !== 'locking') return 'resolved';
  const next = await transitionIntent(
    intent.id,
    {
      expected: 'locking',
      to: 'hold_failed',
      reason: 'lock_lease_expired',
      patch: { lockExpiresAt: null, lastFailureCode: 'BOOKING_LOCK_LEASE_EXPIRED' },
    },
    logger
  );
  return next ? 'resolved' : 'retry';
}

/**
 * A hold sitting far longer than a checkout takes.
 *
 * Goes through `evaluateLease`, which refuses to release while any payment
 * evidence exists — a paid-side state, a payment column that is not a
 * definitive no, an uncertain external operation, or a verified webhook still
 * unprocessed in the inbox. A stale hold with payment evidence is escalated,
 * not released.
 */
async function resolveStaleHold(intent: IntentRecord, logger: BookingLogger): Promise<Outcome> {
  if (!mayHoldExternalBooking(intent.status)) return 'resolved';

  let decision = await evaluateLease(intent, logger);
  if (decision.action === 'wait') return 'retry';

  if (decision.action === 'hold' && intent.paymentProvider && intent.paymentOrderId && !isPaidSide(intent.status)) {
    // Captured at the provider, but writing it down failed: read it and record
    // it now. Without this the guest has paid and nobody confirms the stay.
    const capture = await findOperation(operationKey.paymentCapture(intent.paymentProvider, intent.paymentOrderId));
    if (capture?.outcome === 'succeeded' || capture?.outcome === 'reconciled') return resolveUncertainPayment(intent, logger);
  }

  if (decision.action === 'hold' && intent.paymentStatus === 'approved' && intent.paymentOrderId && !isPaidSide(intent.status)) {
    /*
     * Approved at the provider, never captured — the guest closed the tab
     * between approving and returning. Only THIS server captures, and it
     * refuses to once the lease is up, so an order the provider still shows
     * as uncaptured can never become money. Read it; if there is no capture,
     * the approval is recorded as withdrawn and the lease check runs again.
     * A capture that did land is applied through the validated path instead.
     */
    const provider = intent.paymentProvider ?? 'paypal';
    const order = await paymentAdapter(provider).getOrder(intent.paymentOrderId).catch(() => null);
    if (!order) return 'retry';
    if (order.state === 'paid' && order.captureId && order.captured) {
      const applied = await applyCapture(
        { reference: intent.reference, provider, orderId: order.orderId, captureId: order.captureId, amountCents: order.captured.amountCents, currency: order.captured.currency },
        logger
      );
      return applied.outcome === 'applied' || applied.outcome === 'duplicate' ? 'resolved' : 'escalated';
    }
    if (order.state === 'capture_pending' || order.state === 'unknown') return 'escalated';
    // An AUTHORISATION (Stripe holds the guest's funds until it is captured or
    // cancelled) is released before the approval is called withdrawn. PayPal
    // has nothing to release: an approved order only this server can capture.
    try {
      await withdrawOrder(intent, provider, order.orderId, logger);
    } catch (cause) {
      // Unanswered: the job stays with a person. Refused: most likely it was
      // captured a moment ago — the next pass reads it again.
      return cause instanceof UncertainOperationError ? 'escalated' : 'retry';
    }
    const withdrawn = await transitionIntent(
      intent.id,
      { expected: intent.status, to: intent.status, reason: 'approval_lapsed', patch: { paymentStatus: 'cancelled' } },
      logger
    );
    if (!withdrawn) return 'retry';
    logger.info('payment.event', { reference: intent.reference, orderId: order.orderId, paymentState: order.state, outcome: 'approval_lapsed' });
    decision = await evaluateLease(withdrawn, logger);
    if (decision.action === 'wait') return 'retry';
    intent = withdrawn;
  }

  if (decision.action === 'hold' && (intent.paymentStatus === 'capture_pending' || intent.paymentStatus === 'unknown') && intent.paymentOrderId && !isPaidSide(intent.status)) {
    // The answer is at the provider. Escalating without reading it left nights
    // blocked behind a decline, and a completed capture unapplied.
    const read = await resolveUncertainPayment(intent, logger);
    if (read !== 'resolved') return read;
    const after = await findIntentByReference(intent.reference);
    if (!after || isPaidSide(after.status)) return 'resolved';
    // Still under review there: the nights stay held, and a person knows.
    if (after.paymentStatus === 'capture_pending' || after.paymentStatus === 'unknown') return 'escalated';
    return 'retry';
  }

  if (decision.action === 'hold') return 'escalated';

  const expired = await transitionIntent(
    intent.id,
    {
      expected: intent.status,
      to: 'expired',
      reason: 'lease_expired',
      patch: { lastFailureCode: 'BOOKING_LEASE_EXPIRED' },
      outbox: { type: 'booking.expired', payload: { reference: intent.reference } },
    },
    logger
  );
  if (!expired) return 'retry';

  // No payment evidence was found (that is what let the lease expire), so the
  // open attempt can close; a Stripe intent is cancelled with it.
  await closeAttemptForReleasedHold(expired, logger).catch((cause) =>
    logger.warn('payment.order', { reference: expired.reference, outcome: 'attempt_close_failed', errorCode: cause instanceof Error ? cause.name : 'unknown' })
  );

  const released = await releaseHold(expired, 'lease_expired', logger);
  return released.outcome === 'released' || released.outcome === 'nothing_to_release'
    ? 'resolved'
    : 'retry';
}

/**
 * Finalize a booking that is paid and not confirmed.
 *
 * Exported so the payment processor and the reconciler share one entry point;
 * two implementations of "make this booking confirmed" would drift.
 */
export async function ensureFinalized(
  intent: IntentRecord,
  logger: BookingLogger
): Promise<void> {
  await finalizeBooking(intent, logger);
}
