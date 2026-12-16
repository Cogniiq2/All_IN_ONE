import type { OrderRow } from './types';

/**
 * What the Stripe return page may say, from the order the DATABASE holds.
 *
 * Returning from Stripe proves nothing: the page says "booked" only once the
 * verified webhook has marked the order paid and issued its tickets. Until
 * then it is "we are confirming your payment" (and re-reads); an order held
 * for review says so; anything else — no session, an unknown session, a
 * database error — is "we cannot find this booking". Pure.
 */
export type SuccessState =
  | { kind: 'paid'; orderNumber: string; email: string; quantity: number; editionSlug: string | null }
  | { kind: 'pending'; orderNumber: string }
  | { kind: 'review'; orderNumber: string }
  | { kind: 'unknown' };

/** "a…@example.de": enough to recognise, not enough to leak if the URL is shared. */
export function maskEmail(email: string): string {
  const [user, domain] = email.split('@');
  return `${(user ?? '').slice(0, 1)}…@${domain ?? ''}`;
}

export function successStateFor(order: Pick<OrderRow, 'status' | 'order_number' | 'email' | 'quantity'> | null): SuccessState {
  if (!order) return { kind: 'unknown' };
  switch (order.status) {
    case 'paid':
    case 'partially_refunded':
      return { kind: 'paid', orderNumber: order.order_number, email: maskEmail(order.email), quantity: order.quantity, editionSlug: null };
    case 'requires_review':
      return { kind: 'review', orderNumber: order.order_number };
    case 'pending':
    case 'expired':
      // The webhook has not (yet) confirmed the payment: never "booked".
      return { kind: 'pending', orderNumber: order.order_number };
    default:
      return { kind: 'unknown' };
  }
}
