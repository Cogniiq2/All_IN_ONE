/**
 * ══════════════════════════════════════════════════════════════════════════
 * RESIDENCES LIFECYCLE EMAILS — payment, cancellation and refund.
 *
 * Rendered on the shared layout, both locales, with the same refusal rule as
 * the text templates: a missing required fact throws TemplateRenderError,
 * never a message with a hole in it. WHEN each may be sent is decided in
 * lib/messaging/deliveries.ts, from the booking's state at that moment.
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
  /** cancellation_confirmed: whether a refund follows (owner decision under the agreed terms), or was made already. */
  refundDecision?: 'refund' | 'made' | 'none';
  /** cancellation_confirmed: the terms the guest accepted, by their stored version. */
  cancellationPolicy?: string;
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
  payment_received: ['amount'],
  payment_failed: [],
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
  if (kind === 'cancellation_confirmed' && input.refundDecision !== 'none' && !present(input.refundAmount)) {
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
    case 'payment_received': {
      const c = LC.payment_received;
      headline = L(c.headline, l);
      subject = L(c.subject(input.reference), l);
      blocks = [
        { type: 'section', body: [L(c.lead, l)] },
        { type: 'facts', rows: [...stay, { label: L(C.labels.totalPaid, l), value: input.amount! }] },
        { type: 'section', body: [L(c.noAction, l)] },
      ];
      break;
    }
    case 'payment_failed': {
      const c = LC.payment_failed;
      headline = L(c.headline, l);
      subject = L(c.subject(input.reference), l);
      const body: Rich[] = [L(c.lead, l)];
      if (input.noChargeConfirmed === true) body.push(L(c.noCharge, l));
      blocks = [{ type: 'section', body }, { type: 'facts', rows: stay }, { type: 'section', body: [L(c.again, l)] }];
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
      const refund = input.refundDecision !== 'none';
      blocks = [
        { type: 'section', body: [L(c.lead, l)] },
        { type: 'facts', rows: refund ? [...stay, { label: L(C.labels.refund, l), value: input.refundAmount! }] : stay },
        { type: 'section', body: [input.refundDecision === 'refund' ? L(c.refund(input.refundAmount!), l) : refund ? L(c.refundMade(input.refundAmount!), l) : L(c.noRefund, l)] },
        ...(input.cancellationPolicy ? [{ type: 'section' as const, label: L(c.termsLabel, l), body: input.cancellationPolicy.split(/\n{2,}/) }] : []),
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
