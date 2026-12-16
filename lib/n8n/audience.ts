/**
 * Which outbox events n8n may claim (04 §4.4.2, W1 "Ops Event Pump").
 *
 * Under architecture C the application sends guest email itself; n8n handles
 * staff-facing operations only. The claim API therefore serves n8n the
 * `ops` audience and nothing else: turnovers (cleaning), incidents, enquiry
 * deadlines, the existing staff alerts, and the informational events W1
 * acknowledges silently. Guest-message events (`booking.confirmed`,
 * `guest.*`, `review.requested`) are NOT in it — they are consumed by the
 * application's sender and must never sit in an n8n execution log.
 *
 * Shared by the claim route and by n8n/build.mjs (which embeds the same list
 * in W1's classifier, so the workflow refuses anything else even if the API
 * ever served it). tests/n8n-workflows.test.ts keeps the two identical.
 */

/** Exact event types in the ops audience. */
export const OPS_EVENT_TYPES = [
  // Cleaning / turnovers → W2.
  'cleaning.required',
  'cleaning.rescheduled',
  'cleaning.cancelled',
  // Staff alerts already emitted by the booking core → W3.
  'booking.paid_unfinalized',
  'booking.manual_review_required',
  'booking.release_failed',
  'booking.cancellation_requested',
  'payment.refunded',
  'payment.failed',
  'invoice.required',
  // Enquiry deadline → W3 (P2: digest), see 04 §4.6.2.
  'enquiry.sla_due',
  // Informational; acknowledged without side effects.
  'booking.held',
  'payment.order_created',
  'payment.completed',
  'booking.cancelled',
  'booking.expired',
] as const;

/** Families in the ops audience, matched on the part before the first dot. */
export const OPS_EVENT_FAMILIES = ['incident', 'turnover'] as const;

export type ClaimAudience = 'ops';

export function isOpsEventType(type: string): boolean {
  return (OPS_EVENT_TYPES as readonly string[]).includes(type) || (OPS_EVENT_FAMILIES as readonly string[]).includes(type.split('.')[0]);
}
