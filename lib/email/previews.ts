import 'server-only';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * EMAIL PREVIEWS — every email the platform sends, rendered with demo data.
 *
 * For BoLaGio Control's email gallery and for the render tests: one entry per
 * email (and per meaningful variant), each rendering both locales. Guest-facing
 * Atelier and Residences mail is bilingual; internal mail is German only
 * (`locales: ['de']`) and renders German whatever locale is asked for.
 *
 * Demo data is unmistakably fake: names "Beispiel", addresses at
 * `example.invalid`, order numbers `ATL-BEISPIEL-…`, a banner on every email
 * ("Vorschau · Beispieldaten · nicht versendet"). The QR codes are real,
 * scannable QRs of the demo codes, as SVG data URIs — real mail attaches PNGs
 * by `cid:` instead (Gmail and Outlook strip data: images).
 *
 * Nothing here sends, reads a database or touches the network.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { SITE_URL } from '@/lib/content/brand';
import { EMAIL_COPY, pick, type EmailDivision, type EmailLocale, type Localized } from '@/lib/email/content';
import {
  enquiryAcknowledgement,
  enquiryNotification as residenceEnquiryNotification,
  ENQUIRY_KIND_COPY,
  GALLERY_ENQUIRY_KINDS,
  RESIDENCE_ENQUIRY_KINDS,
  type EnquiryEmailInput,
} from '@/lib/email/templates/enquiry';
import { atelierCopy } from '@/lib/atelier/content';
import { encodeScheduleChangeNote, scheduleChanges } from '@/lib/atelier/email/changes';
import { qrSvgDataUri } from '@/lib/atelier/email/qr';
import {
  cancellationAccepted,
  enquiryNotification as atelierEnquiryNotification,
  enquiryReceipt,
  eventCancelled,
  internalAlert,
  orderConfirmation,
  orderReview,
  paymentReceivedPending,
  refundConfirmation,
  refundFailed,
  refundPending,
  reminder,
  scheduleChange,
  thankYou,
  waitlistJoined,
  waitlistNextEvening,
  waitlistOpening,
  type AtelierMailContext,
  type EmailEdition,
  type EmailEnquiry,
  type EmailOrder,
  type EmailTicket,
} from '@/lib/atelier/email/templates';
import { calendarUrl, ticketPageUrl } from '@/lib/atelier/ticket-link';
import { renderMessageEmail } from '@/lib/messaging/email';
import { LIFECYCLE_KINDS, renderLifecycleEmail, type LifecycleInput, type LifecycleKind } from '@/lib/messaging/lifecycle';
import { GUEST_LIFECYCLE_KINDS, MESSAGE_KINDS, type MessageKind } from '@/lib/messaging/templates';
import type { MessageVariables } from '@/lib/messaging/render';

export interface EmailPreviewRender {
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
}

export interface EmailPreview {
  /** Stable id, e.g. `atelier.order_confirmation`. */
  id: string;
  division: EmailDivision;
  audience: 'guest' | 'internal';
  name: Localized;
  /** The locales this email is actually sent in. */
  locales: readonly EmailLocale[];
  render(locale: EmailLocale): EmailPreviewRender;
}

const BOTH = ['de', 'en'] as const;
const GERMAN = ['de'] as const;

const banner = (l: EmailLocale) => pick(EMAIL_COPY.previewBanner, l);

/* ── Atelier demo data ──────────────────────────────────────────────────── */

const EDITION: EmailEdition = {
  title: 'Atelier Abend',
  theme: 'Beispielmotiv: Stillleben in Ocker',
  slug: 'beispiel-atelier-abend',
  doorsAt: '2027-03-12T17:30:00Z',
  startsAt: '2027-03-12T18:00:00Z',
  endsAt: '2027-03-12T21:00:00Z',
  minimumAge: 18,
};

function order(l: EmailLocale, extra: Partial<EmailOrder> = {}): EmailOrder {
  return {
    orderNumber: 'ATL-BEISPIEL-0001',
    firstName: 'Clara',
    lastName: 'Beispiel',
    email: 'clara.beispiel@example.invalid',
    quantity: 2,
    totalCents: 9800,
    vatRateBp: 1900,
    locale: l,
    amountReceivedCents: 9800,
    ...extra,
  };
}

const DEMO_CODES = ['BSPL7K2QXR', 'BSPL4M9TWD'];

function tickets(): EmailTicket[] {
  return DEMO_CODES.map((code, i) => ({ seq: i + 1, code, src: qrSvgDataUri(code) }));
}

function atelierCtx(l: EmailLocale, withLinks = true): AtelierMailContext {
  return {
    siteUrl: SITE_URL,
    banner: banner(l),
    termsUrl: '/atelier/faq',
    links: withLinks ? { page: ticketPageUrl(SITE_URL, 'BEISPIEL'), calendar: calendarUrl(SITE_URL, 'BEISPIEL') } : null,
  };
}

const SCHEDULE_NOTE = encodeScheduleChangeNote({
  message: 'Beispiel: Der Abend beginnt eine halbe Stunde später.',
  changes: scheduleChanges(
    { doors_at: '2027-03-12T17:30:00Z', starts_at: '2027-03-12T18:00:00Z', ends_at: '2027-03-12T21:00:00Z' },
    { doors_at: '2027-03-12T18:00:00Z', starts_at: '2027-03-12T18:30:00Z', ends_at: '2027-03-12T21:30:00Z' },
  ),
});

function atelierEnquiry(l: EmailLocale, kind: 'private_atelier' | 'corporate_atelier'): EmailEnquiry {
  return {
    id: '0b5e1d2c-0000-4000-8000-00000000beef',
    kind,
    kindLabel: atelierCopy.private.kinds[kind],
    groupSize: kind === 'corporate_atelier' ? 18 : 8,
    preferredDate: '2027-04-17',
    name: 'Clara Beispiel',
    email: 'clara.beispiel@example.invalid',
    phone: null,
    company: kind === 'corporate_atelier' ? 'Beispiel GmbH' : null,
    message: 'Beispielnachricht',
    locale: l,
  };
}

const ATELIER: EmailPreview[] = [
  {
    id: 'atelier.order_confirmation',
    division: 'atelier',
    audience: 'guest',
    name: { de: 'A · Buchungsbestätigung mit Tickets', en: 'A · Booking confirmation with tickets' },
    locales: BOTH,
    render: (l) => orderConfirmation(order(l), EDITION, tickets(), atelierCtx(l)),
  },
  {
    id: 'atelier.payment_received_pending',
    division: 'atelier',
    audience: 'guest',
    name: { de: 'B · Zahlung eingegangen, Prüfung läuft', en: 'B · Payment received, under review' },
    locales: BOTH,
    render: (l) => paymentReceivedPending(order(l), EDITION, atelierCtx(l, false)),
  },
  {
    id: 'atelier.reminder',
    division: 'atelier',
    audience: 'guest',
    name: { de: 'C · Erinnerung vor dem Abend', en: 'C · Reminder before the evening' },
    locales: BOTH,
    render: (l) => reminder(order(l), EDITION, atelierCtx(l), tickets()),
  },
  {
    id: 'atelier.enquiry_receipt',
    division: 'atelier',
    audience: 'guest',
    name: { de: 'D · Eingangsbestätigung private Anfrage', en: 'D · Private enquiry receipt' },
    locales: BOTH,
    render: (l) => enquiryReceipt(atelierEnquiry(l, 'private_atelier'), atelierCtx(l, false)),
  },
  {
    id: 'atelier.waitlist_joined',
    division: 'atelier',
    audience: 'guest',
    name: { de: 'E · Warteliste: eingetragen', en: 'E · Waitlist: joined' },
    locales: BOTH,
    render: (l) => waitlistJoined('Clara', l, EDITION.title, atelierCtx(l, false), EDITION),
  },
  {
    id: 'atelier.waitlist_opening',
    division: 'atelier',
    audience: 'guest',
    name: { de: 'F · Warteliste: Plätze frei', en: 'F · Waitlist: seats available' },
    locales: BOTH,
    render: (l) => waitlistOpening('Clara', l, EDITION, 2, atelierCtx(l, false)),
  },
  {
    id: 'atelier.waitlist_next_evening',
    division: 'atelier',
    audience: 'guest',
    name: { de: 'F′ · Warteliste: nächster Abend', en: 'F′ · Waitlist: the next evening' },
    locales: BOTH,
    render: (l) => waitlistNextEvening('Clara', l, EDITION, 4, atelierCtx(l, false)),
  },
  {
    id: 'atelier.schedule_change',
    division: 'atelier',
    audience: 'guest',
    name: { de: 'G · Programmänderung (alt → neu)', en: 'G · Schedule change (old → new)' },
    locales: BOTH,
    render: (l) =>
      scheduleChange(order(l), { ...EDITION, doorsAt: '2027-03-12T18:00:00Z', startsAt: '2027-03-12T18:30:00Z', endsAt: '2027-03-12T21:30:00Z' }, SCHEDULE_NOTE, atelierCtx(l)),
  },
  {
    id: 'atelier.event_cancelled',
    division: 'atelier',
    audience: 'guest',
    name: { de: 'H · Abend abgesagt', en: 'H · Evening cancelled' },
    locales: BOTH,
    render: (l) => eventCancelled(order(l), EDITION, 'Beispiel: Die Künstlerin ist erkrankt.', atelierCtx(l, false)),
  },
  {
    id: 'atelier.cancellation_accepted.refund',
    division: 'atelier',
    audience: 'guest',
    name: { de: 'Stornierung bestätigt (mit Erstattung)', en: 'Cancellation confirmed (with refund)' },
    locales: BOTH,
    render: (l) => cancellationAccepted(order(l), EDITION, { refundCents: 9800 }, atelierCtx(l, false)),
  },
  {
    id: 'atelier.cancellation_accepted.no_refund',
    division: 'atelier',
    audience: 'guest',
    name: { de: 'Stornierung bestätigt (ohne Erstattung)', en: 'Cancellation confirmed (no refund)' },
    locales: BOTH,
    render: (l) => cancellationAccepted(order(l), EDITION, { refundCents: 0 }, atelierCtx(l, false)),
  },
  {
    id: 'atelier.refund_pending',
    division: 'atelier',
    audience: 'guest',
    name: { de: 'Erstattung veranlasst', en: 'Refund arranged' },
    locales: BOTH,
    render: (l) => refundPending(order(l), EDITION, 9800, atelierCtx(l, false)),
  },
  {
    id: 'atelier.refund_confirmation.full',
    division: 'atelier',
    audience: 'guest',
    name: { de: 'Erstattung abgeschlossen (vollständig)', en: 'Refund completed (full)' },
    locales: BOTH,
    render: (l) => refundConfirmation(order(l), EDITION, 9800, { context: atelierCtx(l, false) }),
  },
  {
    id: 'atelier.refund_confirmation.partial',
    division: 'atelier',
    audience: 'guest',
    name: { de: 'Erstattung abgeschlossen (teilweise)', en: 'Refund completed (partial)' },
    locales: BOTH,
    render: (l) => refundConfirmation(order(l), EDITION, 4900, { totalRefundedCents: 4900, partial: true, context: atelierCtx(l, false) }),
  },
  {
    id: 'atelier.refund_failed',
    division: 'atelier',
    audience: 'guest',
    name: { de: 'Erstattung nicht möglich – wir melden uns', en: 'Refund could not be completed' },
    locales: BOTH,
    render: (l) => refundFailed(order(l), EDITION, atelierCtx(l, false)),
  },
  {
    id: 'atelier.thank_you',
    division: 'atelier',
    audience: 'guest',
    name: { de: 'I · Danke nach dem Abend', en: 'I · Thank you after the evening' },
    locales: BOTH,
    render: (l) => thankYou('Clara', l, EDITION, atelierCtx(l, false)),
  },
  {
    id: 'atelier.internal.enquiry',
    division: 'control',
    audience: 'internal',
    name: { de: 'J · Neue private Anfrage (Team)', en: 'J · New private enquiry (team)' },
    locales: GERMAN,
    render: (l) => atelierEnquiryNotification(atelierEnquiry('de', 'private_atelier'), { siteUrl: SITE_URL, banner: banner(l) }),
  },
  {
    id: 'atelier.internal.corporate_enquiry',
    division: 'control',
    audience: 'internal',
    name: { de: 'J · Neue Firmenanfrage (Team)', en: 'J · New corporate enquiry (team)' },
    locales: GERMAN,
    render: (l) => atelierEnquiryNotification(atelierEnquiry('en', 'corporate_atelier'), { siteUrl: SITE_URL, banner: banner(l) }),
  },
  {
    id: 'atelier.internal.order_review',
    division: 'control',
    audience: 'internal',
    name: { de: 'J · Bestellung prüfen (Team)', en: 'J · Order needs review (team)' },
    locales: GERMAN,
    render: (l) => orderReview('ATL-BEISPIEL-0001', 'amount_mismatch', { siteUrl: SITE_URL, banner: banner(l) }),
  },
  {
    id: 'atelier.internal.alert',
    division: 'control',
    audience: 'internal',
    name: { de: 'J · Betriebshinweis (Team)', en: 'J · Operations alert (team)' },
    locales: GERMAN,
    render: (l) =>
      internalAlert(
        { reference: 'ATL-BEISPIEL-0001', title: 'E-Mail unzustellbar', reason: 'Beispiel: Die Bestätigung konnte nicht zugestellt werden. Bitte Adresse prüfen.', priority: 'P2', link: '/admin/atelier' },
        { siteUrl: SITE_URL, banner: banner(l) },
      ),
  },
];

/* ── Residences demo data ───────────────────────────────────────────────── */

function stayVariables(l: EmailLocale): MessageVariables {
  return {
    firstName: 'Clara',
    lastName: 'Beispiel',
    reference: 'BLG-BEISPL',
    unitName: 'Beispiel-Residenz',
    checkInDate: l === 'de' ? '10.03.2027' : '10 March 2027',
    checkOutDate: l === 'de' ? '12.03.2027' : '12 March 2027',
    checkInTime: '14:00',
    checkOutTime: '11:00',
    nights: 2,
    adults: 2,
    children: 0,
    totalAmount: l === 'de' ? '320,00 €' : '€320.00',
    paidVia: l === 'de' ? 'per PayPal' : 'via PayPal',
    balanceDue: l === 'de' ? '0,00 €' : '€0.00',
    offerName: l === 'de' ? '1 Schlafzimmer' : '1 bedroom',
    brandName: 'BoLaGio',
    contactEmail: 'kontakt@example.invalid',
    contactPhone: '+49 000 0000000',
    siteUrl: SITE_URL,
    daysUntilArrival: 3,
    contractingParty: 'Beispiel: BoLaGio GmbH, Harburgerstraße 5, 95444 Bayreuth',
    cancellationPolicy:
      l === 'de'
        ? 'Beispieltext – die freigegebene Stornierungsregel wird mit der Version eingesetzt, die der Gast bei der Buchung gesehen hat.'
        : 'Sample text – the approved cancellation policy is inserted in the version the guest saw when booking.',
    withdrawalNotice:
      l === 'de'
        ? 'Beispieltext – der freigegebene Hinweis zum Widerrufsrecht wird hier eingesetzt.'
        : 'Sample text – the approved notice on the right of withdrawal is inserted here.',
    termsUrl: `${SITE_URL}/agb`,
    privacyUrl: `${SITE_URL}/datenschutz`,
  };
}

const MESSAGE_NAMES: Record<MessageKind, Localized> = {
  booking_confirmation: { de: 'Buchungsbestätigung (mit Vertragsbedingungen)', en: 'Booking confirmation (with contract terms)' },
  prearrival: { de: 'Vor der Anreise', en: 'Before arrival' },
  checkin: { de: 'Check-in-Informationen', en: 'Check-in information' },
  checkout: { de: 'Vor der Abreise', en: 'Before departure' },
  review_request: { de: 'Bitte um Bewertung', en: 'Review request' },
};

const LIFECYCLE_NAMES: Record<LifecycleKind, Localized> = {
  payment_pending: { de: 'Zahlung ausstehend (Reservierung gehalten)', en: 'Payment pending (hold)' },
  payment_received: { de: 'Zahlung eingegangen, Bestätigung verzögert', en: 'Payment received, confirmation delayed' },
  payment_failed: { de: 'Zahlung abgelehnt', en: 'Payment declined' },
  hold_expired: { de: 'Reservierung abgelaufen', en: 'Hold expired' },
  cancellation_confirmed: { de: 'Stornierung bestätigt', en: 'Cancellation confirmed' },
  refund_initiated: { de: 'Erstattung veranlasst', en: 'Refund initiated' },
  refund_completed: { de: 'Erstattung abgeschlossen', en: 'Refund completed' },
  refund_failed: { de: 'Erstattung nicht möglich', en: 'Refund failed' },
};

function lifecycleInput(l: EmailLocale): LifecycleInput {
  const v = stayVariables(l);
  return {
    firstName: 'Clara',
    reference: String(v.reference),
    unitName: String(v.unitName),
    checkInDate: String(v.checkInDate),
    checkOutDate: String(v.checkOutDate),
    amount: String(v.totalAmount),
    refundAmount: String(v.totalAmount),
    holdUntil: l === 'de' ? '01.03.2027, 14:30 Uhr' : '1 March 2027, 2:30 pm',
    resumeUrl: `${SITE_URL}/book-direct`,
    noChargeConfirmed: true,
    refundDecision: 'refund',
    siteUrl: SITE_URL,
    banner: banner(l),
  };
}

const RESIDENCES: EmailPreview[] = [
  ...MESSAGE_KINDS.map(
    (kind): EmailPreview => ({
      id: `residences.${kind}`,
      division: 'residences',
      audience: 'guest',
      name: MESSAGE_NAMES[kind],
      locales: BOTH,
      render: (l) => {
        const m = renderMessageEmail(kind, l, stayVariables(l), { siteUrl: SITE_URL, banner: banner(l) });
        return { subject: m.subject, html: m.html, text: m.text };
      },
    }),
  ),
  ...LIFECYCLE_KINDS.map(
    (kind): EmailPreview => ({
      id: `residences.lifecycle.${kind}`,
      division: 'residences',
      audience: 'guest',
      name: (GUEST_LIFECYCLE_KINDS as readonly string[]).includes(kind)
        ? LIFECYCLE_NAMES[kind]
        : { de: `${LIFECYCLE_NAMES[kind].de} · nur Entwurf`, en: `${LIFECYCLE_NAMES[kind].en} · layout only` },
      locales: BOTH,
      render: (l) => {
        const m = renderLifecycleEmail(kind, l, lifecycleInput(l));
        return { subject: m.subject, html: m.html, text: m.text };
      },
    }),
  ),
];

/* ── Website enquiries (Residences + Galerie 26) ────────────────────────── */

function enquiryInput(kind: EnquiryEmailInput['kind'], l: EmailLocale): EnquiryEmailInput {
  const base: EnquiryEmailInput = {
    reference: 'ENQ-BSPL-0001',
    division: 'residences',
    kind,
    locale: l,
    name: 'Clara Beispiel',
    email: 'clara.beispiel@example.invalid',
    receivedAt: '2027-02-01T09:15:00Z',
    hasMessage: true,
    siteUrl: SITE_URL,
    banner: banner(l),
  };
  switch (kind) {
    case 'booking-request':
      return {
        ...base,
        residence: { name: 'Beispiel-Residenz', kind: 'apartment' },
        stay: { arrival: '2027-03-10', departure: '2027-03-12', nights: 2, guests: 2, bedroomPackage: 'two_bedroom' },
        preferredPayment: 'transfer',
      };
    case 'waitlist':
      return { ...base, residence: { name: 'Beispiel-Residenz', kind: 'apartment' }, stay: { arrival: '2027-05-01', departure: '2027-05-04', nights: 3, guests: 2 } };
    case 'stay-enquiry':
      return { ...base, stay: { arrival: '2027-06-01', departure: '2027-06-30', nights: 29, guests: 1 } };
    case 'rental-enquiry':
      return { ...base, residence: { name: 'Beispiel-Residenz', kind: 'apartment' }, tenancy: { interest: 'long-term-residential', partyType: 'private', desiredStart: '2027-07-01', expectedDuration: '1-2-years', request: 'viewing' } };
    case 'business-enquiry':
      return {
        ...base,
        residence: { name: 'Beispiel-Gewerbefläche', kind: 'commercial' },
        tenancy: { interest: 'long-term-commercial', partyType: 'company', company: 'Beispiel GmbH', timing: '3-months', request: 'consultation' },
      };
    case 'appointment-request':
      return { ...base, tenancy: { request: 'appointment', timing: 'flexible' } };
    case 'message':
      return base;
    case 'gallery-artwork-enquiry':
      return { ...base, division: 'galerie', intent: 'purchase', artwork: { title: 'Beispielwerk', artist: 'Beispielkünstlerin' } };
    case 'gallery-enquiry':
      return { ...base, division: 'galerie', intent: 'question' };
  }
}

const ENQUIRY_KINDS: EnquiryEmailInput['kind'][] = [...RESIDENCE_ENQUIRY_KINDS, ...GALLERY_ENQUIRY_KINDS];

const ENQUIRIES: EmailPreview[] = [
  ...ENQUIRY_KINDS.map(
    (kind): EmailPreview => {
      const division: EmailDivision = kind.startsWith('gallery') ? 'galerie' : 'residences';
      return {
        id: `enquiry.acknowledgement.${kind}`,
        division,
        audience: 'guest',
        name: { de: `Eingangsbestätigung · ${ENQUIRY_KIND_COPY[kind].label.de}`, en: `Acknowledgement · ${ENQUIRY_KIND_COPY[kind].label.en}` },
        locales: BOTH,
        render: (l) => enquiryAcknowledgement(enquiryInput(kind, l)),
      };
    },
  ),
  ...ENQUIRY_KINDS.map(
    (kind): EmailPreview => ({
      id: `enquiry.notification.${kind}`,
      division: 'control',
      audience: 'internal',
      name: { de: `Team-Benachrichtigung · ${ENQUIRY_KIND_COPY[kind].label.de}`, en: `Team notification · ${ENQUIRY_KIND_COPY[kind].label.en}` },
      locales: GERMAN,
      render: (l) => residenceEnquiryNotification(enquiryInput(kind, l === 'en' ? 'en' : 'de'), { environment: 'preview', test: false }),
    }),
  ),
];

export const EMAIL_PREVIEWS: readonly EmailPreview[] = [...ATELIER, ...RESIDENCES, ...ENQUIRIES];

export function findEmailPreview(id: string): EmailPreview | undefined {
  return EMAIL_PREVIEWS.find((p) => p.id === id);
}
