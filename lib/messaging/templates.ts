/**
 * ══════════════════════════════════════════════════════════════════════════
 * GUEST MESSAGE TEMPLATES — the catalogue.
 *
 * Five kinds, two languages, one version each. A template is data: an id,
 * a version, the variables it REQUIRES, and a subject and body written with
 * `{{variable}}` placeholders. The renderer (`render.ts`) refuses to produce
 * a message with a missing required variable or an unresolved placeholder,
 * so a guest can never receive "Dear {{firstName}}".
 *
 * ── What is deliberately absent ─────────────────────────────────────────
 * Access codes, door instructions, Wi-Fi passwords, cleaner names, review
 * links. None of those are facts this repository holds; a template that
 * invented one would be a lie in a guest's inbox. When such facts exist
 * (on the unit row, verified by the owners) they become variables here —
 * with a required flag, so their absence fails safely rather than sending a
 * message with a hole in it.
 *
 * ── Versioning ──────────────────────────────────────────────────────────
 * `id` and `version` are written to the delivery ledger with every send, so
 * "which wording did this guest receive" is a query, not a guess. Changing
 * copy means bumping `version`. Version 5 (confirmation) / 2 (others): the
 * message is sent as HTML on the shared email layout (lib/messaging/email.ts,
 * copy in MESSAGE_EMAIL_COPY below) with a matching structured text part; the
 * `text` here stays the required-variable contract and the wording reference.
 *
 * This module is import-safe from anywhere: data and types only.
 * ══════════════════════════════════════════════════════════════════════════
 */

export const MESSAGE_KINDS = ['booking_confirmation', 'prearrival', 'checkin', 'checkout', 'review_request'] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

export const MESSAGE_LOCALES = ['de', 'en'] as const;
export type MessageLocale = (typeof MESSAGE_LOCALES)[number];

export const DEFAULT_LOCALE: MessageLocale = 'de';

export function isMessageKind(value: unknown): value is MessageKind {
  return typeof value === 'string' && (MESSAGE_KINDS as readonly string[]).includes(value);
}

export function toMessageLocale(value: unknown): MessageLocale {
  return value === 'en' ? 'en' : 'de';
}

/** Every variable any template may reference. The renderer validates against this set. */
export const MESSAGE_VARIABLES = [
  'firstName',
  'lastName',
  'reference',
  'unitName',
  'checkInDate',
  'checkOutDate',
  'checkInTime',
  'checkOutTime',
  'nights',
  'adults',
  'children',
  'totalAmount',
  // How it was paid and what is still owed, in the message's language.
  'paidVia',
  'balanceDue',
  // The bedroom setup the guest chose, where the booking recorded one.
  'offerName',
  'brandName',
  'contactEmail',
  'contactPhone',
  'siteUrl',
  'daysUntilArrival',
  // The contract terms, for the booking confirmation on a durable medium
  // (§ 312f Abs. 2 BGB). Resolved BY VERSION from the terms the guest was
  // shown at checkout — never from whatever is current when the mail goes out.
  'contractingParty',
  'cancellationPolicy',
  'withdrawalNotice',
  'termsUrl',
  'privacyUrl',
] as const;
export type MessageVariable = (typeof MESSAGE_VARIABLES)[number];

export interface MessageTemplate {
  id: string;
  kind: MessageKind;
  locale: MessageLocale;
  version: string;
  /** Rendering fails if any of these is absent or empty. */
  required: readonly MessageVariable[];
  subject: string;
  text: string;
}

const CORE: readonly MessageVariable[] = ['firstName', 'reference', 'unitName', 'checkInDate', 'checkOutDate', 'brandName', 'contactEmail'];

/**
 * A booking confirmation without its contract terms is not a confirmation the
 * law recognises (§ 312f Abs. 2 BGB, Art. 246a EGBGB): the trader's identity,
 * the cancellation terms and the withdrawal notice must reach the guest on a
 * durable medium. Required, so a missing one refuses to render rather than
 * sending a confirmation with a hole where the terms should be.
 */
const CONTRACT_TERMS: readonly MessageVariable[] = ['contractingParty', 'cancellationPolicy', 'withdrawalNotice', 'termsUrl', 'privacyUrl'];

export const MESSAGE_TEMPLATES: readonly MessageTemplate[] = [
  /* ── Booking confirmation ─────────────────────────────────────────────── */
  {
    id: 'booking_confirmation.de',
    kind: 'booking_confirmation',
    locale: 'de',
    version: '5',
    required: [...CORE, 'nights', 'adults', 'children', 'totalAmount', 'paidVia', 'balanceDue', 'checkInTime', 'checkOutTime', ...CONTRACT_TERMS],
    subject: 'Ihre Buchung {{reference}} bei {{brandName}} ist bestätigt',
    text: `Guten Tag {{firstName}},

vielen Dank für Ihre Buchung. Ihre Reservierung ist bestätigt.

Referenz: {{reference}}
Unterkunft: {{unitName}}
Anreise: {{checkInDate}} ab {{checkInTime}} Uhr
Abreise: {{checkOutDate}} bis {{checkOutTime}} Uhr
Nächte: {{nights}}
Gäste: {{adults}} Erwachsene, {{children}} Kinder
Bezahlt ({{paidVia}}): {{totalAmount}}
Offener Betrag: {{balanceDue}}

Ihr Vertragspartner: {{contractingParty}}

Stornierungsbedingungen:
{{cancellationPolicy}}

Widerrufsrecht:
{{withdrawalNotice}}

Es gelten unsere Allgemeinen Geschäftsbedingungen: {{termsUrl}}
Datenschutzerklärung: {{privacyUrl}}

Wir melden uns kurz vor Ihrer Anreise mit allen Details zum Check-in.

Bei Fragen erreichen Sie uns unter {{contactEmail}}.

Herzliche Grüße
{{brandName}}`,
  },
  {
    id: 'booking_confirmation.en',
    kind: 'booking_confirmation',
    locale: 'en',
    version: '5',
    required: [...CORE, 'nights', 'adults', 'children', 'totalAmount', 'paidVia', 'balanceDue', 'checkInTime', 'checkOutTime', ...CONTRACT_TERMS],
    subject: 'Your booking {{reference}} at {{brandName}} is confirmed',
    text: `Dear {{firstName}},

Thank you for your booking. Your reservation is confirmed.

Reference: {{reference}}
Apartment: {{unitName}}
Arrival: {{checkInDate}} from {{checkInTime}}
Departure: {{checkOutDate}} by {{checkOutTime}}
Nights: {{nights}}
Guests: {{adults}} adults, {{children}} children
Paid ({{paidVia}}): {{totalAmount}}
Balance due: {{balanceDue}}

Your contracting party: {{contractingParty}}

Cancellation terms:
{{cancellationPolicy}}

Right of withdrawal:
{{withdrawalNotice}}

Our terms and conditions apply: {{termsUrl}}
Privacy notice: {{privacyUrl}}

We will be in touch shortly before your arrival with the check-in details.

If you have any questions, write to us at {{contactEmail}}.

Kind regards
{{brandName}}`,
  },

  /* ── Pre-arrival ──────────────────────────────────────────────────────── */
  {
    id: 'prearrival.de',
    kind: 'prearrival',
    locale: 'de',
    version: '2',
    required: [...CORE, 'checkInTime', 'contactPhone'],
    subject: 'Ihre Anreise bei {{brandName}} – {{reference}}',
    text: `Guten Tag {{firstName}},

Ihre Anreise in {{unitName}} steht bevor.

Anreise: {{checkInDate}} ab {{checkInTime}} Uhr
Referenz: {{reference}}

Die Details zum Zugang erhalten Sie von uns persönlich vor Ihrer Ankunft. Wenn Sie Ihre voraussichtliche Ankunftszeit kennen, teilen Sie sie uns gern mit – per E-Mail an {{contactEmail}} oder telefonisch unter {{contactPhone}}.

Wir freuen uns auf Sie.

Herzliche Grüße
{{brandName}}`,
  },
  {
    id: 'prearrival.en',
    kind: 'prearrival',
    locale: 'en',
    version: '2',
    required: [...CORE, 'checkInTime', 'contactPhone'],
    subject: 'Your arrival at {{brandName}} – {{reference}}',
    text: `Dear {{firstName}},

Your stay at {{unitName}} is coming up.

Arrival: {{checkInDate}} from {{checkInTime}}
Reference: {{reference}}

We will send you the access details personally before you arrive. If you already know your approximate arrival time, let us know at {{contactEmail}} or by phone on {{contactPhone}}.

We look forward to welcoming you.

Kind regards
{{brandName}}`,
  },

  /* ── Check-in day ─────────────────────────────────────────────────────── */
  {
    id: 'checkin.de',
    kind: 'checkin',
    locale: 'de',
    version: '2',
    required: [...CORE, 'checkInTime', 'contactPhone'],
    subject: 'Heute Anreise – {{unitName}} ({{reference}})',
    text: `Guten Tag {{firstName}},

heute ist Ihr Anreisetag in {{unitName}}. Der Check-in ist ab {{checkInTime}} Uhr möglich.

Sollte etwas nicht wie erwartet sein, erreichen Sie uns jederzeit unter {{contactPhone}} oder {{contactEmail}}.

Gute Anreise!

Herzliche Grüße
{{brandName}}`,
  },
  {
    id: 'checkin.en',
    kind: 'checkin',
    locale: 'en',
    version: '2',
    required: [...CORE, 'checkInTime', 'contactPhone'],
    subject: 'Arriving today – {{unitName}} ({{reference}})',
    text: `Dear {{firstName}},

Today is your arrival day at {{unitName}}. Check-in is possible from {{checkInTime}}.

If anything is not as expected, reach us any time on {{contactPhone}} or at {{contactEmail}}.

Safe travels!

Kind regards
{{brandName}}`,
  },

  /* ── Check-out notice ─────────────────────────────────────────────────── */
  {
    id: 'checkout.de',
    kind: 'checkout',
    locale: 'de',
    version: '2',
    required: [...CORE, 'checkOutTime'],
    subject: 'Ihre Abreise am {{checkOutDate}} – {{reference}}',
    text: `Guten Tag {{firstName}},

Ihre Abreise aus {{unitName}} ist am {{checkOutDate}}. Wir bitten Sie, das Apartment bis {{checkOutTime}} Uhr zu verlassen.

Wenn Sie Fragen zur Abreise haben, schreiben Sie uns an {{contactEmail}}.

Wir hoffen, Sie hatten einen angenehmen Aufenthalt.

Herzliche Grüße
{{brandName}}`,
  },
  {
    id: 'checkout.en',
    kind: 'checkout',
    locale: 'en',
    version: '2',
    required: [...CORE, 'checkOutTime'],
    subject: 'Your departure on {{checkOutDate}} – {{reference}}',
    text: `Dear {{firstName}},

Your departure from {{unitName}} is on {{checkOutDate}}. We kindly ask you to leave the apartment by {{checkOutTime}}.

If you have any questions about your departure, write to us at {{contactEmail}}.

We hope you enjoyed your stay.

Kind regards
{{brandName}}`,
  },

  /* ── Review request ───────────────────────────────────────────────────── */
  {
    id: 'review_request.de',
    kind: 'review_request',
    locale: 'de',
    version: '2',
    required: [...CORE],
    subject: 'Wie war Ihr Aufenthalt bei {{brandName}}?',
    text: `Guten Tag {{firstName}},

vielen Dank, dass Sie in {{unitName}} zu Gast waren.

Wenn Sie einen Moment haben: Eine kurze Rückmeldung an {{contactEmail}} hilft uns, den nächsten Aufenthalt noch besser zu machen. Ihre Referenz war {{reference}}.

Wir freuen uns, Sie wiederzusehen.

Herzliche Grüße
{{brandName}}`,
  },
  {
    id: 'review_request.en',
    kind: 'review_request',
    locale: 'en',
    version: '2',
    required: [...CORE],
    subject: 'How was your stay at {{brandName}}?',
    text: `Dear {{firstName}},

Thank you for staying at {{unitName}}.

If you have a moment, a short note to {{contactEmail}} helps us make the next stay even better. Your reference was {{reference}}.

We would be glad to welcome you again.

Kind regards
{{brandName}}`,
  },
];

export function findTemplate(kind: MessageKind, locale: MessageLocale): MessageTemplate | undefined {
  return MESSAGE_TEMPLATES.find((t) => t.kind === kind && t.locale === locale);
}


/* ══════════════════════════════════════════════════════════════════════════
 * HTML EMAIL COPY — the same messages on the shared layout (lib/email).
 *
 * Rendered by lib/messaging/email.ts from the SAME validated variables as the
 * text templates above: a message that would fail to render as text never
 * renders as HTML either. Copy only states what the variables carry.
 * ══════════════════════════════════════════════════════════════════════════ */

export interface Localized { de: string; en: string }

export const MESSAGE_EMAIL_COPY = {
  labels: {
    reference: { de: 'Referenz', en: 'Reference' },
    apartment: { de: 'Unterkunft', en: 'Apartment' },
    arrival: { de: 'Anreise', en: 'Arrival' },
    departure: { de: 'Abreise', en: 'Departure' },
    nights: { de: 'Nächte', en: 'Nights' },
    guests: { de: 'Gäste', en: 'Guests' },
    totalPaid: { de: 'Bezahlt', en: 'Paid' },
    balance: { de: 'Offener Betrag', en: 'Balance due' },
    offer: { de: 'Ausstattung', en: 'Setup' },
    contractingParty: { de: 'Ihr Vertragspartner', en: 'Your contracting party' },
    cancellation: { de: 'Stornierungsbedingungen', en: 'Cancellation terms' },
    withdrawal: { de: 'Widerrufsrecht', en: 'Right of withdrawal' },
    legal: { de: 'Bedingungen', en: 'Terms' },
    nextSteps: { de: 'Wie es weitergeht', en: 'What happens next' },
    amount: { de: 'Betrag', en: 'Amount' },
    refund: { de: 'Erstattung', en: 'Refund' },
    holdUntil: { de: 'Reserviert bis', en: 'Held until' },
  },
  from: (t: string): Localized => ({ de: `ab ${t} Uhr`, en: `from ${t}` }),
  until: (t: string): Localized => ({ de: `bis ${t} Uhr`, en: `by ${t}` }),
  /** By the provider that took the money; a card, Apple Pay or Google Pay all arrive through Stripe. */
  paidVia: {
    paypal: { de: 'per PayPal', en: 'via PayPal' },
    stripe: { de: 'online per Karte oder Wallet', en: 'online by card or wallet' },
  },
  offers: {
    one_bedroom: { de: '1 Schlafzimmer', en: '1 bedroom' },
    two_bedroom: { de: '2 Schlafzimmer', en: '2 bedrooms' },
  },
  adults: (n: number, c: number): Localized => ({
    de: `${n} ${n === 1 ? 'Erwachsene/r' : 'Erwachsene'}${c > 0 ? `, ${c} ${c === 1 ? 'Kind' : 'Kinder'}` : ''}`,
    en: `${n} ${n === 1 ? 'adult' : 'adults'}${c > 0 ? `, ${c} ${c === 1 ? 'child' : 'children'}` : ''}`,
  }),
  termsLinks: {
    de: ['Es gelten unsere ', 'Allgemeinen Geschäftsbedingungen', '. Informationen zum Datenschutz finden Sie in unserer ', 'Datenschutzerklärung', '.'],
    en: ['Our ', 'terms and conditions', ' apply. Information on data protection is in our ', 'privacy notice', '.'],
  },
  booking_confirmation: {
    headline: { de: 'Ihre Buchung ist bestätigt.', en: 'Your booking is confirmed.' },
    lead: { de: 'vielen Dank für Ihre Buchung. Ihre Reservierung ist bestätigt.', en: 'Thank you for your booking. Your reservation is confirmed.' },
    next: { de: 'Wir melden uns kurz vor Ihrer Anreise mit allen Details zum Check-in.', en: 'We will be in touch shortly before your arrival with the check-in details.' },
  },
  prearrival: {
    headline: { de: 'Ihre Anreise steht bevor.', en: 'Your arrival is coming up.' },
    lead: (unit: string): Localized => ({ de: `Ihre Anreise in ${unit} steht bevor.`, en: `Your stay at ${unit} is coming up.` }),
    access: {
      de: 'Die Details zum Zugang erhalten Sie von uns persönlich vor Ihrer Ankunft.',
      en: 'We will send you the access details personally before you arrive.',
    },
    eta: (email: string, phone: string): Localized => ({
      de: `Wenn Sie Ihre voraussichtliche Ankunftszeit kennen, teilen Sie sie uns gern mit – per E-Mail an ${email} oder telefonisch unter ${phone}.`,
      en: `If you already know your approximate arrival time, let us know at ${email} or by phone on ${phone}.`,
    }),
  },
  checkin: {
    headline: { de: 'Heute ist Ihr Anreisetag.', en: 'Today is your arrival day.' },
    lead: (unit: string, t: string): Localized => ({
      de: `heute ist Ihr Anreisetag in ${unit}. Der Check-in ist ab ${t} Uhr möglich.`,
      en: `Today is your arrival day at ${unit}. Check-in is possible from ${t}.`,
    }),
    help: (phone: string, email: string): Localized => ({
      de: `Sollte etwas nicht wie erwartet sein, erreichen Sie uns unter ${phone} oder ${email}.`,
      en: `If anything is not as expected, reach us on ${phone} or at ${email}.`,
    }),
  },
  checkout: {
    headline: { de: 'Ihre Abreise.', en: 'Your departure.' },
    lead: (unit: string, d: string, t: string): Localized => ({
      de: `Ihre Abreise aus ${unit} ist am ${d}. Wir bitten Sie, das Apartment bis ${t} Uhr zu verlassen.`,
      en: `Your departure from ${unit} is on ${d}. We kindly ask you to leave the apartment by ${t}.`,
    }),
    hope: { de: 'Wir hoffen, Sie hatten einen angenehmen Aufenthalt.', en: 'We hope you enjoyed your stay.' },
  },
  review_request: {
    headline: { de: 'Wie war Ihr Aufenthalt?', en: 'How was your stay?' },
    lead: (unit: string): Localized => ({ de: `vielen Dank, dass Sie in ${unit} zu Gast waren.`, en: `Thank you for staying at ${unit}.` }),
    ask: (email: string): Localized => ({
      de: `Wenn Sie einen Moment haben: Eine kurze Rückmeldung an ${email} hilft uns, den nächsten Aufenthalt noch besser zu machen.`,
      en: `If you have a moment, a short note to ${email} helps us make the next stay even better.`,
    }),
  },
} as const;

/* ══════════════════════════════════════════════════════════════════════════
 * LIFECYCLE MESSAGES — about a payment, a cancellation or a refund.
 *
 * GUEST_LIFECYCLE_KINDS are sent (the ledger admits them since migration
 * 20261228120000). `payment_pending`, `refund_initiated` and `refund_failed`
 * are layouts only: no event asks for them, because the first would chase an
 * unfinished checkout and the other two add nothing a guest can act on.
 * ══════════════════════════════════════════════════════════════════════════ */

export const GUEST_LIFECYCLE_KINDS = ['payment_received', 'payment_failed', 'hold_expired', 'cancellation_confirmed', 'refund_completed'] as const;
export type GuestLifecycleKind = (typeof GUEST_LIFECYCLE_KINDS)[number];

/** Every message a booking guest can receive. */
export type GuestMailKind = MessageKind | GuestLifecycleKind;

export const LIFECYCLE_KINDS = ['payment_pending', 'payment_received', 'payment_failed', 'hold_expired', 'cancellation_confirmed', 'refund_initiated', 'refund_completed', 'refund_failed'] as const;
export type LifecycleKind = (typeof LIFECYCLE_KINDS)[number];

export const LIFECYCLE_TEMPLATE_VERSION = '2';

export const LIFECYCLE_COPY = {
  payment_received: {
    subject: (ref: string): Localized => ({ de: `Ihre Zahlung ist eingegangen – ${ref}`, en: `We have received your payment – ${ref}` }),
    headline: { de: 'Ihre Zahlung ist eingegangen.', en: 'We have received your payment.' },
    lead: {
      de: 'Ihre Zahlung ist bei uns eingegangen. Die Bestätigung Ihrer Buchung dauert länger als üblich; wir prüfen das und melden uns bei Ihnen.',
      en: 'We have received your payment. Confirming your booking is taking longer than usual; we are looking into it and will be in touch.',
    },
    noAction: {
      de: 'Bitte zahlen Sie nicht noch einmal und buchen Sie nicht erneut. Die verbindliche Bestätigung erhalten Sie in einer eigenen E-Mail.',
      en: 'Please do not pay or book again. You will receive the binding confirmation in a separate email.',
    },
  },
  payment_failed: {
    subject: (ref: string): Localized => ({ de: `Ihre Zahlung wurde nicht ausgeführt – ${ref}`, en: `Your payment did not go through – ${ref}` }),
    headline: { de: 'Ihre Zahlung wurde nicht ausgeführt.', en: 'Your payment did not go through.' },
    lead: {
      de: 'Ihre Zahlung wurde vom Zahlungsanbieter abgelehnt. Die vorläufige Reservierung ist beendet, es ist keine Buchung zustande gekommen.',
      en: 'Your payment was declined by the payment provider. The provisional reservation has ended and no booking has been made.',
    },
    noCharge: { de: 'Es wurde nichts berechnet.', en: 'Nothing has been charged.' },
    again: {
      de: 'Möchten Sie es erneut versuchen, antworten Sie einfach auf diese E-Mail – wir prüfen die Verfügbarkeit gern für Sie.',
      en: 'If you would like to try again, simply reply to this email – we will gladly check availability for you.',
    },
  },
  payment_pending: {
    subject: (ref: string): Localized => ({ de: `Ihre Zahlung ist noch offen – ${ref}`, en: `Your payment is still open – ${ref}` }),
    headline: { de: 'Ihre Zahlung ist noch nicht abgeschlossen.', en: 'Your payment is not complete yet.' },
    lead: {
      de: 'Ihre Buchung ist noch nicht bestätigt, weil die Zahlung noch nicht abgeschlossen ist.',
      en: 'Your booking is not confirmed yet because the payment has not been completed.',
    },
    hold: (until: string): Localized => ({ de: `Wir halten die Unterkunft bis ${until} für Sie frei.`, en: `We are holding the apartment for you until ${until}.` }),
    resume: { de: 'Zahlung abschließen', en: 'Complete payment' },
    noAction: {
      de: 'Möchten Sie nicht buchen, müssen Sie nichts tun; die Reservierung verfällt dann von selbst.',
      en: 'If you do not wish to book, there is nothing you need to do; the reservation then lapses on its own.',
    },
  },
  hold_expired: {
    subject: (ref: string): Localized => ({ de: `Ihre Reservierung ist abgelaufen – ${ref}`, en: `Your reservation has lapsed – ${ref}` }),
    headline: { de: 'Ihre Reservierung ist abgelaufen.', en: 'Your reservation has lapsed.' },
    lead: {
      de: 'Ihre vorläufige Reservierung ist abgelaufen, weil die Zahlung nicht rechtzeitig abgeschlossen wurde. Es ist keine Buchung zustande gekommen.',
      en: 'Your provisional reservation has lapsed because the payment was not completed in time. No booking has been made.',
    },
    noCharge: { de: 'Es wurde nichts berechnet.', en: 'Nothing has been charged.' },
    again: {
      de: 'Möchten Sie es erneut versuchen, antworten Sie einfach auf diese E-Mail – wir prüfen die Verfügbarkeit gern für Sie.',
      en: 'If you would like to try again, simply reply to this email – we will gladly check availability for you.',
    },
  },
  cancellation_confirmed: {
    subject: (ref: string): Localized => ({ de: `Ihre Stornierung ist bestätigt – ${ref}`, en: `Your cancellation is confirmed – ${ref}` }),
    headline: { de: 'Ihre Stornierung ist bestätigt.', en: 'Your cancellation is confirmed.' },
    lead: { de: 'wir bestätigen die Stornierung Ihrer Buchung.', en: 'We confirm the cancellation of your booking.' },
    refund: (amount: string): Localized => ({
      de: `Die Erstattung von ${amount} veranlassen wir. Sie erhalten eine Bestätigung, sobald sie durchgeführt ist.`,
      en: `We are arranging the refund of ${amount}. You will receive a confirmation as soon as it has been made.`,
    }),
    refundMade: (amount: string): Localized => ({
      de: `Die Erstattung von ${amount} ist bereits durchgeführt.`,
      en: `The refund of ${amount} has already been made.`,
    }),
    termsLabel: { de: 'Vereinbarte Stornierungsbedingungen', en: 'Agreed cancellation terms' },
    noRefund: {
      de: 'Nach den bei der Buchung vereinbarten Stornierungsbedingungen ist keine Erstattung vorgesehen.',
      en: 'Under the cancellation terms agreed at booking, no refund is provided.',
    },
  },
  refund_initiated: {
    subject: (ref: string): Localized => ({ de: `Ihre Erstattung ist veranlasst – ${ref}`, en: `Your refund has been initiated – ${ref}` }),
    headline: { de: 'Ihre Erstattung ist veranlasst.', en: 'Your refund has been initiated.' },
    lead: (amount: string): Localized => ({
      de: `wir haben die Erstattung von ${amount} veranlasst. Sobald der Zahlungsdienstleister sie bestätigt, erhalten Sie eine weitere E-Mail.`,
      en: `We have initiated the refund of ${amount}. As soon as the payment provider confirms it, you will receive another email.`,
    }),
  },
  refund_completed: {
    subject: (ref: string): Localized => ({ de: `Erstattung durchgeführt – ${ref}`, en: `Refund completed – ${ref}` }),
    headline: { de: 'Ihre Erstattung ist durchgeführt.', en: 'Your refund has been made.' },
    lead: (amount: string): Localized => ({ de: `wir haben ${amount} auf Ihr Zahlungsmittel erstattet.`, en: `We have refunded ${amount} to your payment method.` }),
    timing: {
      de: 'Je nach Zahlungsmittel kann es einige Werktage dauern, bis die Gutschrift sichtbar ist.',
      en: 'Depending on your payment method, it can take a few working days for the credit to appear.',
    },
  },
  refund_failed: {
    subject: (ref: string): Localized => ({ de: `Ihre Erstattung – ${ref}`, en: `Your refund – ${ref}` }),
    headline: { de: 'Wir melden uns persönlich.', en: 'We will be in touch personally.' },
    lead: {
      de: 'wir konnten Ihre Erstattung nicht automatisch durchführen. Wir kümmern uns darum und melden uns persönlich bei Ihnen.',
      en: 'We could not complete your refund automatically. We are taking care of it and will contact you personally.',
    },
  },
} as const;
