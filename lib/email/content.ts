/**
 * ══════════════════════════════════════════════════════════════════════════
 * EMAIL CONTENT — copy shared by every division, and the owner decisions
 * that are still open.
 *
 * Rule (docs/platform-audit/07 §7.1.4): a value the owners have not
 * confirmed is `undefined`, and the email OMITS the sentence. Never a
 * placeholder, never a guess. Search for `NEEDS CONFIRMATION`.
 * ══════════════════════════════════════════════════════════════════════════
 */

export type EmailLocale = 'de' | 'en';
export interface Localized { de: string; en: string }
export type EmailDivision = 'residences' | 'atelier' | 'galerie' | 'control';

export function pick(value: Localized, locale: EmailLocale): string {
  return locale === 'en' ? value.en : value.de;
}

/**
 * D-8 — how quickly an enquiry is answered. NEEDS CONFIRMATION by the owners.
 * While undefined, acknowledgements say nothing about timing.
 * Example once confirmed: { de: 'Sie hören innerhalb eines Werktags von uns.', en: 'You will hear from us within one working day.' }
 */
export const RESPONSE_PROMISE: Localized | undefined = undefined;

/** The line in the ink band, next to the wordmark. */
export const DIVISION_LABEL: Record<EmailDivision, Localized> = {
  residences: { de: 'Residences', en: 'Residences' },
  atelier: { de: 'Atelier', en: 'Atelier' },
  galerie: { de: 'Galerie 26', en: 'Galerie 26' },
  control: { de: 'Control', en: 'Control' },
};

export const EMAIL_COPY = {
  greeting: (name: string): Localized => ({ de: `Guten Tag ${name},`, en: `Hello ${name},` }),
  privacy: { de: 'Datenschutz', en: 'Privacy' },
  imprint: { de: 'Impressum', en: 'Imprint' },
  logoAlt: 'BoLaGio',
  help: {
    withPhone: (phone: string): Localized => ({
      de: `Fragen? Antworten Sie einfach auf diese E-Mail oder rufen Sie uns an: ${phone}.`,
      en: `Questions? Simply reply to this email or call us on ${phone}.`,
    }),
    replyOnly: {
      de: 'Fragen? Antworten Sie einfach auf diese E-Mail.',
      en: 'Questions? Simply reply to this email.',
    },
  },
  /** § 35a GmbHG: legal form, seat, register court and number, management on business letters. */
  register: {
    seat: { de: 'Sitz', en: 'Registered office' },
    management: { de: 'Geschäftsführung', en: 'Managing director' },
  },
  /** Shown above the card on previews only; real mail never carries it. */
  previewBanner: {
    de: 'Vorschau · Beispieldaten · nicht versendet',
    en: 'Preview · demo data · not sent',
  },
  ticketOf: (n: number, m: number): Localized => ({ de: `Ticket ${n} von ${m}`, en: `Ticket ${n} of ${m}` }),
  ticketQrAlt: (n: number, m: number): Localized => ({ de: `QR-Code für Ticket ${n} von ${m}`, en: `QR code for ticket ${n} of ${m}` }),
  ticketCode: { de: 'Code', en: 'Code' },
} as const;

/** Why the recipient receives an email — the footer line (fixes A-29: never "your booking" on a waitlist mail). */
export const FOOTER_REASON = {
  ticketPurchase: { de: 'Sie erhalten diese E-Mail, weil Sie Tickets gebucht haben.', en: 'You are receiving this email because you booked tickets.' },
  ticketOrder: { de: 'Sie erhalten diese E-Mail zu Ihrer Ticketbestellung.', en: 'You are receiving this email about your ticket order.' },
  attended: { de: 'Sie erhalten diese E-Mail, weil Sie an einem Atelier-Abend teilgenommen haben.', en: 'You are receiving this email because you attended an Atelier evening.' },
  waitlist: {
    de: 'Sie erhalten diese E-Mail, weil Sie sich auf die Warteliste eingetragen haben. Antworten Sie mit „Abmelden“, und wir streichen Sie.',
    en: 'You are receiving this email because you joined the waiting list. Reply with “unsubscribe” and we will remove you.',
  },
  enquiry: { de: 'Sie erhalten diese E-Mail, weil Sie uns eine Anfrage gesendet haben.', en: 'You are receiving this email because you sent us an enquiry.' },
  booking: { de: 'Sie erhalten diese E-Mail zu Ihrer Buchung bei BoLaGio.', en: 'You are receiving this email about your booking with BoLaGio.' },
  bookingAttempt: { de: 'Sie erhalten diese E-Mail zu Ihrer Buchungsanfrage bei BoLaGio.', en: 'You are receiving this email about your booking attempt with BoLaGio.' },
  stay: { de: 'Sie erhalten diese E-Mail, weil Sie bei BoLaGio zu Gast waren.', en: 'You are receiving this email because you stayed with BoLaGio.' },
  internal: { de: 'Interne Benachrichtigung aus BoLaGio Control. Nicht weiterleiten.', en: 'Internal notification from BoLaGio Control. Do not forward.' },
  transactional: {
    de: 'Diese E-Mail ist eine Service-Nachricht und wird unabhängig von Newsletter-Einstellungen versendet.',
    en: 'This is a service message and is sent regardless of newsletter preferences.',
  },
} satisfies Record<string, Localized>;
