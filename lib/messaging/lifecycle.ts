/**
 * ══════════════════════════════════════════════════════════════════════════
 * RESIDENCES LIFECYCLE EMAILS — ready for registration (R-05).
 *
 *   payment_pending · hold_expired · cancellation_confirmed ·
 *   refund_initiated · refund_completed · refund_failed (guest copy, sent
 *   only after an operator's decision)
 *
 * Rendered on the shared layout, both locales, with the same refusal rule as
 * the text templates: a missing required fact throws TemplateRenderError,
 * never a message with a hole in it.
 *
 * ── Why they are not sendable yet ──────────────────────────────────────
 * The registry (MESSAGE_KINDS) cannot take them without database changes:
 *
 *   1. `bolagio_message_deliveries.kind` CHECK admits only the five current
 *      kinds → a new migration must add these six (with its rollback, and
 *      registration in scripts/db-test.sh etc. — WP-A's files).
 *   2. `bolagio_begin_message_delivery` claims one slot per (booking, kind);
 *      refund_* need one slot per REFUND (a second partial refund is a second
 *      email) → dedupe key `<kind>:<intent>:<refund id>`.
 *   3. prepareGuestMessage sends only for `confirmed` bookings; these kinds
 *      need their own state gates: payment_pending ← intent `payment_pending`
 *      and hold unexpired; hold_expired ← intent `expired` with no capture;
 *      cancellation_confirmed ← `cancelled` + the operator's refund decision;
 *      refund_initiated ← refund row `pending`; refund_completed ← refund row
 *      `succeeded` FROM THE PROVIDER (never from the request); refund_failed ←
 *      refund `failed` AND an operator decision recorded.
 *   4. outbox event types `guest.payment_pending`, `guest.hold_expired`,
 *      `guest.cancellation_confirmed`, `guest.refund_*` in the outbox CHECK
 *      (migration 20260921120000 line ~1094) so the pump can route them.
 *
 * Pure; import-safe anywhere.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { FOOTER_REASON } from '@/lib/email/content';
import { renderEmail, type EmailBlock, type FactRow, type Rich } from '@/lib/email/layout';
import { TemplateRenderError } from './render';
import { LIFECYCLE_COPY as LC, LIFECYCLE_KINDS, LIFECYCLE_TEMPLATE_VERSION, MESSAGE_EMAIL_COPY as C, type LifecycleKind, type Localized, type MessageLocale } from './templates';

export { LIFECYCLE_KINDS, type LifecycleKind };

export interface LifecycleInput {
  firstName: string;
  reference: string;
  unitName: string;
  checkInDate: string;
  checkOutDate: string;
  /** Formatted money, e.g. "320,00 €". The amount due (payment_pending) or paid. */
  amount?: string;
  /** Formatted money for refund kinds and cancellation with refund. */
  refundAmount?: string;
  /** payment_pending: formatted end of the hold ("10.03.2027, 14:30 Uhr"). */
  holdUntil?: string;
  /** payment_pending: an https link back to the payment step. */
  resumeUrl?: string;
  /** hold_expired: only true when the payment provider confirms no capture. */
  noChargeConfirmed?: boolean;
  /** cancellation_confirmed: whether a refund follows (owner decision under the agreed terms). */
  refundDecision?: 'refund' | 'none';
  siteUrl?: string;
  banner?: string;
}

export interface RenderedLifecycleEmail {
  templateId: string;
  templateVersion: string;
  kind: LifecycleKind;
  locale: MessageLocale;
  subject: string;
  html: string;
  text: string;
}

const REQUIRED: Record<LifecycleKind, (keyof LifecycleInput)[]> = {
  payment_pending: ['amount', 'holdUntil'],
  hold_expired: [],
  cancellation_confirmed: ['refundDecision'],
  refund_initiated: ['refundAmount'],
  refund_completed: ['refundAmount'],
  refund_failed: [],
};

const BASE: (keyof LifecycleInput)[] = ['firstName', 'reference', 'unitName', 'checkInDate', 'checkOutDate'];

const L = (v: Localized, l: MessageLocale) => (l === 'en' ? v.en : v.de);

function present(v: unknown): boolean {
  return typeof v === 'string' ? v.trim() !== '' : v !== undefined && v !== null;
}

export function renderLifecycleEmail(kind: LifecycleKind, locale: MessageLocale, input: LifecycleInput): RenderedLifecycleEmail {
  const id = `${kind}.${locale}`;
  for (const name of [...BASE, ...REQUIRED[kind]]) {
    if (!present(input[name])) throw new TemplateRenderError('variable_missing', `${id} requires ${name}`);
  }
  if (kind === 'cancellation_confirmed' && input.refundDecision === 'refund' && !present(input.refundAmount)) {
    throw new TemplateRenderError('variable_missing', `${id} requires refundAmount`);
  }
  const l = locale;
  const stay: FactRow[] = [
    { label: L(C.labels.reference, l), value: input.reference, mono: true },
    { label: L(C.labels.apartment, l), value: input.unitName },
    { label: L(C.labels.arrival, l), value: input.checkInDate },
    { label: L(C.labels.departure, l), value: input.checkOutDate },
  ];
  let headline: string;
  let subject: string;
  let blocks: EmailBlock[];
  let reason = L(FOOTER_REASON.booking, l);

  switch (kind) {
    case 'payment_pending': {
      const c = LC.payment_pending;
      headline = L(c.headline, l);
      subject = L(c.subject(input.reference), l);
      blocks = [
        { type: 'section', body: [L(c.lead, l), L(c.hold(input.holdUntil!), l)] },
        { type: 'facts', rows: [...stay, { label: L(C.labels.amount, l), value: input.amount! }, { label: L(C.labels.holdUntil, l), value: input.holdUntil! }] },
        ...(input.resumeUrl ? [{ type: 'actions' as const, primary: { label: L(c.resume, l), href: input.resumeUrl } }] : []),
        { type: 'note', body: L(c.noAction, l) },
      ];
      reason = L(FOOTER_REASON.bookingAttempt, l);
      break;
    }
    case 'hold_expired': {
      const c = LC.hold_expired;
      headline = L(c.headline, l);
      subject = L(c.subject(input.reference), l);
      const body: Rich[] = [L(c.lead, l)];
      if (input.noChargeConfirmed === true) body.push(L(c.noCharge, l));
      blocks = [{ type: 'section', body }, { type: 'facts', rows: stay }, { type: 'section', body: [L(c.again, l)] }];
      reason = L(FOOTER_REASON.bookingAttempt, l);
      break;
    }
    case 'cancellation_confirmed': {
      const c = LC.cancellation_confirmed;
      headline = L(c.headline, l);
      subject = L(c.subject(input.reference), l);
      const refund = input.refundDecision === 'refund';
      blocks = [
        { type: 'section', body: [L(c.lead, l)] },
        { type: 'facts', rows: refund ? [...stay, { label: L(C.labels.refund, l), value: input.refundAmount! }] : stay },
        { type: 'section', body: [refund ? L(c.refund(input.refundAmount!), l) : L(c.noRefund, l)] },
      ];
      break;
    }
    case 'refund_initiated': {
      const c = LC.refund_initiated;
      headline = L(c.headline, l);
      subject = L(c.subject(input.reference), l);
      blocks = [{ type: 'section', body: [L(c.lead(input.refundAmount!), l)] }, { type: 'facts', rows: [...stay, { label: L(C.labels.refund, l), value: input.refundAmount! }] }];
      break;
    }
    case 'refund_completed': {
      const c = LC.refund_completed;
      headline = L(c.headline, l);
      subject = L(c.subject(input.reference), l);
      blocks = [
        { type: 'section', body: [L(c.lead(input.refundAmount!), l)] },
        { type: 'facts', rows: [...stay, { label: L(C.labels.refund, l), value: input.refundAmount! }] },
        { type: 'section', body: [L(c.timing, l)] },
      ];
      break;
    }
    case 'refund_failed': {
      const c = LC.refund_failed;
      headline = L(c.headline, l);
      subject = L(c.subject(input.reference), l);
      blocks = [{ type: 'section', body: [L(c.lead, l)] }, { type: 'facts', rows: stay }];
      break;
    }
  }

  const { html, text } = renderEmail({
    locale: l,
    division: 'residences',
    preheader: `${input.reference} · ${input.unitName}`,
    headline,
    greeting: l === 'de' ? `Guten Tag ${input.firstName},` : `Dear ${input.firstName},`,
    blocks,
    footerReason: reason,
    siteUrl: input.siteUrl,
    banner: input.banner,
    title: subject,
  });
  return { templateId: id, templateVersion: LIFECYCLE_TEMPLATE_VERSION, kind, locale, subject, html, text };
}

export function isLifecycleKind(value: unknown): value is LifecycleKind {
  return typeof value === 'string' && (LIFECYCLE_KINDS as readonly string[]).includes(value);
}
