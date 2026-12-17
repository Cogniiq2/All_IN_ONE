import type Stripe from 'stripe';
import type { ConfirmOutcome, OrderRow } from './types';

/**
 * The Atelier's Stripe event handler — pure over injected dependencies, so
 * tests drive it with real signed events and a recording repository.
 *
 * ── What is ours ─────────────────────────────────────────────────────────
 *   checkout.session.*  only with metadata.bolagio_area = "atelier"
 *   refund.*            only with metadata.bolagio_area = "atelier", or whose
 *                       PaymentIntent belongs to an Atelier order (a refund
 *                       made in the Stripe dashboard carries no metadata)
 *   everything else     ignored — including every accommodation event:
 *                       payment_intent.* is never handled here
 *
 * ── What "paid" means ────────────────────────────────────────────────────
 * payment_status = paid, mode = payment, livemode = this deployment's mode,
 * and — re-checked in SQL against the order the database holds — the
 * session id bound to the order, amount_total = order total, currency = EUR.
 * Anything else does not issue a ticket.
 */

export interface WebhookDeps {
  livemode: boolean;
  confirmOrderPaid(i: { sessionId: string; amountTotal: number | null; currency: string | null; paymentIntent: string | null; livemode: boolean }): Promise<ConfirmOutcome>;
  cancelPendingOrder(sessionId: string, reason: 'expired' | 'failed'): Promise<string>;
  recordRefund(i: { paymentIntent: string; refundId: string; amountCents: number; currency: string; status: string }): Promise<{ outcome: string; order_status?: string }>;
  orderByPaymentIntent(pi: string): Promise<Pick<OrderRow, 'id'> | null>;
}

/**
 * Seats this event gave back to the evening (D-7): a hold released by an
 * expired or failed checkout, or an order that has just become fully
 * refunded. Reported only on the transition itself, so a redelivered or
 * repeated event never triggers a second waitlist batch.
 */
export type FreedSeats = { sessionId: string } | { paymentIntent: string };

export type HandleResult =
  /**
   * `paid`: a payment Stripe verified and the order now records (issued, or
   * held for review with the money received) — the route then reads Stripe's
   * fee for it, after everything else, best effort (lib/atelier/fees.ts).
   */
  | { status: 'processed'; detail: string; orderId?: string; freed?: FreedSeats; paid?: { paymentIntent: string } }
  | { status: 'ignored'; detail: string };

export class UnboundPaymentError extends Error {
  constructor(public readonly sessionId: string) {
    super('paid Atelier session is not bound to any order');
    this.name = 'UnboundPaymentError';
  }
}

function isAtelier(metadata: Stripe.Metadata | null | undefined): boolean {
  return metadata?.bolagio_area === 'atelier';
}

function idOf(v: string | { id: string } | null | undefined): string | null {
  if (!v) return null;
  return typeof v === 'string' ? v : v.id;
}

export async function handleAtelierEvent(event: Stripe.Event, deps: WebhookDeps): Promise<HandleResult> {
  if (event.livemode !== deps.livemode) return { status: 'ignored', detail: 'other_mode' };

  if (event.type.startsWith('checkout.session.')) {
    const session = event.data.object as Stripe.Checkout.Session;
    if (!isAtelier(session.metadata)) return { status: 'ignored', detail: 'not_atelier' };
    if (session.mode !== 'payment') return { status: 'ignored', detail: 'not_payment_mode' };

    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        if (session.payment_status !== 'paid') return { status: 'ignored', detail: `payment_status_${session.payment_status}` };
        const paymentIntent = idOf(session.payment_intent as string | Stripe.PaymentIntent | null);
        const r = await deps.confirmOrderPaid({
          sessionId: session.id,
          amountTotal: session.amount_total,
          currency: session.currency,
          paymentIntent,
          livemode: session.livemode,
        });
        if (r.outcome === 'unknown_order') {
          // Money for an Atelier session no order is bound to. Never "ignored":
          // throwing makes the route answer 500, Stripe redelivers for days, and
          // the event stays visible as failed until an operator resolves it.
          throw new UnboundPaymentError(session.id);
        }
        const paid = paymentIntent && /^pi_/.test(paymentIntent) ? { paid: { paymentIntent } } : {};
        return { status: 'processed', detail: r.outcome === 'requires_review' ? `requires_review:${r.reason}` : r.outcome, orderId: r.order_id, ...paid };
      }
      case 'checkout.session.expired':
      case 'checkout.session.async_payment_failed': {
        const released = await deps.cancelPendingOrder(session.id, event.type === 'checkout.session.expired' ? 'expired' : 'failed');
        return { status: 'processed', detail: `released:${released}`, ...(released === 'released' ? { freed: { sessionId: session.id } } : {}) };
      }
      default:
        return { status: 'ignored', detail: 'unhandled_session_event' };
    }
  }

  if (event.type === 'refund.created' || event.type === 'refund.updated' || event.type === 'refund.failed') {
    const refund = event.data.object as Stripe.Refund;
    const pi = idOf(refund.payment_intent as string | Stripe.PaymentIntent | null);
    if (!pi) return { status: 'ignored', detail: 'no_payment_intent' };
    if (!isAtelier(refund.metadata)) {
      // Dashboard refunds carry no metadata: ours only if the PI is an Atelier order.
      // A database error throws → 500 → redelivery; never "not ours" by error.
      const order = await deps.orderByPaymentIntent(pi);
      if (!order) return { status: 'ignored', detail: 'not_atelier' };
    }
    const r = await deps.recordRefund({
      paymentIntent: pi,
      refundId: refund.id,
      amountCents: refund.amount,
      currency: refund.currency,
      status: refund.status ?? 'pending',
    });
    if (r.outcome === 'unknown_order') return { status: 'ignored', detail: 'unknown_order' };
    // A full refund releases the order's seats (seats_taken stops counting it).
    const freed = r.outcome === 'recorded' && r.order_status === 'refunded' ? { freed: { paymentIntent: pi } } : {};
    return { status: 'processed', detail: `refund:${r.order_status ?? r.outcome}`, ...freed };
  }

  return { status: 'ignored', detail: 'unhandled_type' };
}
