/**
 * ══════════════════════════════════════════════════════════════════════════
 * GUEST MESSAGES AS EMAIL — HTML + a matching text part (fixes F-10).
 *
 *   renderMessageEmail(kind, locale, variables) → { subject, html, text, … }
 *
 * First the versioned text template is rendered (lib/messaging/render.ts):
 * that is where every required variable is enforced, so a message that
 * would be refused as text is refused here too — a confirmation without its
 * five contract terms never renders. Then the same variables are laid out on
 * the shared email layout (lib/email/layout.ts); the text part is the
 * layout's structured text, so HTML and text carry the same facts.
 *
 * Pure: no I/O, no environment. Import-safe anywhere.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { FOOTER_REASON } from '@/lib/email/content';
import { renderEmail, type EmailBlock, type EmailSpec, type FactRow, type Rich } from '@/lib/email/layout';
import { renderMessage, type MessageVariables, type RenderedMessage } from './render';
import { MESSAGE_EMAIL_COPY as C, type Localized, type MessageKind, type MessageLocale } from './templates';

export interface RenderedMessageEmail extends RenderedMessage {
  html: string;
}

export interface MessageEmailOptions {
  siteUrl?: string;
  /** Previews only. */
  banner?: string;
}

const L = (v: Localized, l: MessageLocale) => (l === 'en' ? v.en : v.de);

function str(vars: MessageVariables, name: keyof MessageVariables): string {
  const v = vars[name];
  return v === null || v === undefined ? '' : String(v);
}

function paragraphs(text: string): Rich[] {
  return text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function stayRows(vars: MessageVariables, l: MessageLocale, opts: { totals?: boolean } = {}): FactRow[] {
  const rows: FactRow[] = [
    { label: L(C.labels.reference, l), value: str(vars, 'reference'), mono: true },
    { label: L(C.labels.apartment, l), value: str(vars, 'unitName') },
    { label: L(C.labels.arrival, l), value: str(vars, 'checkInDate'), detail: vars.checkInTime ? L(C.from(str(vars, 'checkInTime')), l) : undefined },
    { label: L(C.labels.departure, l), value: str(vars, 'checkOutDate'), detail: vars.checkOutTime ? L(C.until(str(vars, 'checkOutTime')), l) : undefined },
  ];
  if (opts.totals) {
    if (vars.nights !== undefined && vars.nights !== null && vars.nights !== '') rows.push({ label: L(C.labels.nights, l), value: str(vars, 'nights') });
    const adults = Number(vars.adults);
    if (Number.isInteger(adults) && adults > 0) rows.push({ label: L(C.labels.guests, l), value: L(C.adults(adults, Number(vars.children) || 0), l) });
    if (str(vars, 'offerName')) rows.push({ label: L(C.labels.offer, l), value: str(vars, 'offerName') });
    rows.push({ label: L(C.labels.totalPaid, l), value: str(vars, 'totalAmount'), detail: str(vars, 'paidVia') });
    rows.push({ label: L(C.labels.balance, l), value: str(vars, 'balanceDue') });
  }
  return rows;
}

function specFor(kind: MessageKind, l: MessageLocale, vars: MessageVariables, subject: string): EmailSpec {
  const greeting = l === 'de' ? `Guten Tag ${str(vars, 'firstName')},` : `Dear ${str(vars, 'firstName')},`;
  const base = { locale: l, division: 'residences' as const, greeting };
  const unit = str(vars, 'unitName');
  switch (kind) {
    case 'booking_confirmation': {
      const [a, termsText, b, privacyText, c] = l === 'de' ? C.termsLinks.de : C.termsLinks.en;
      const blocks: EmailBlock[] = [
        { type: 'section', body: [L(C.booking_confirmation.lead, l)] },
        { type: 'facts', rows: stayRows(vars, l, { totals: true }) },
        { type: 'section', label: L(C.labels.contractingParty, l), body: [str(vars, 'contractingParty')] },
        { type: 'section', label: L(C.labels.cancellation, l), body: paragraphs(str(vars, 'cancellationPolicy')) },
        { type: 'section', label: L(C.labels.withdrawal, l), body: paragraphs(str(vars, 'withdrawalNotice')) },
        {
          type: 'section',
          label: L(C.labels.legal, l),
          body: [[a, { text: termsText, href: str(vars, 'termsUrl') }, b, { text: privacyText, href: str(vars, 'privacyUrl') }, c]],
        },
        { type: 'section', label: L(C.labels.nextSteps, l), body: [L(C.booking_confirmation.next, l)] },
      ];
      return { ...base, preheader: `${str(vars, 'reference')} · ${unit} · ${str(vars, 'checkInDate')}–${str(vars, 'checkOutDate')}`, headline: L(C.booking_confirmation.headline, l), blocks, footerReason: L(FOOTER_REASON.booking, l), title: subject };
    }
    case 'prearrival':
      return {
        ...base,
        preheader: `${unit} · ${str(vars, 'checkInDate')} · ${str(vars, 'reference')}`,
        headline: L(C.prearrival.headline, l),
        blocks: [
          { type: 'section', body: [L(C.prearrival.lead(unit), l)] },
          { type: 'facts', rows: stayRows(vars, l) },
          { type: 'section', body: [L(C.prearrival.access, l), L(C.prearrival.eta(str(vars, 'contactEmail'), str(vars, 'contactPhone')), l)] },
        ],
        footerReason: L(FOOTER_REASON.booking, l),
        title: subject,
      };
    case 'checkin':
      return {
        ...base,
        preheader: `${unit} · ${str(vars, 'checkInDate')} · ${str(vars, 'reference')}`,
        headline: L(C.checkin.headline, l),
        blocks: [
          { type: 'section', body: [L(C.checkin.lead(unit, str(vars, 'checkInTime')), l)] },
          { type: 'facts', rows: stayRows(vars, l) },
          { type: 'section', body: [L(C.checkin.help(str(vars, 'contactPhone'), str(vars, 'contactEmail')), l)] },
        ],
        footerReason: L(FOOTER_REASON.booking, l),
        title: subject,
      };
    case 'checkout':
      return {
        ...base,
        preheader: `${unit} · ${str(vars, 'checkOutDate')} · ${str(vars, 'reference')}`,
        headline: L(C.checkout.headline, l),
        blocks: [
          { type: 'section', body: [L(C.checkout.lead(unit, str(vars, 'checkOutDate'), str(vars, 'checkOutTime')), l)] },
          { type: 'facts', rows: stayRows(vars, l) },
          { type: 'section', body: [L(C.checkout.hope, l)] },
        ],
        footerReason: L(FOOTER_REASON.booking, l),
        title: subject,
        help: 'reply',
      };
    case 'review_request':
      return {
        ...base,
        preheader: `${unit} · ${str(vars, 'reference')}`,
        headline: L(C.review_request.headline, l),
        blocks: [
          { type: 'section', body: [L(C.review_request.lead(unit), l), L(C.review_request.ask(str(vars, 'contactEmail')), l)] },
          { type: 'facts', rows: [{ label: L(C.labels.reference, l), value: str(vars, 'reference'), mono: true }, { label: L(C.labels.apartment, l), value: unit }] },
        ],
        footerReason: L(FOOTER_REASON.stay, l),
        title: subject,
        help: 'none',
      };
  }
}

/** Throws TemplateRenderError exactly where renderMessage does. */
export function renderMessageEmail(kind: MessageKind, locale: MessageLocale, variables: MessageVariables, opts: MessageEmailOptions = {}): RenderedMessageEmail {
  const message = renderMessage(kind, locale, variables);
  const spec = specFor(kind, locale, variables, message.subject);
  const { html, text } = renderEmail({ ...spec, siteUrl: opts.siteUrl ?? (str(variables, 'siteUrl') || undefined), banner: opts.banner });
  return { ...message, html, text };
}
