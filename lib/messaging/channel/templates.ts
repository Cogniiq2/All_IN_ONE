/**
 * ══════════════════════════════════════════════════════════════════════════
 * CHANNEL GUEST MESSAGES — the wording.
 *
 * Messages to guests who booked on Airbnb (and, once switched on, Booking.com)
 * go into the channel's own message thread through Beds24. The channel does
 * not tell us the guest's language, so every message is written once in
 * German and once in English, in that order, in a single post.
 *
 * ── What these messages never contain ───────────────────────────────────
 *   • a link, an email address or a phone number — Airbnb's off-platform
 *     rules, and nothing a guest needs that the thread does not already give
 *   • a payment request of any kind: the channel collected the money
 *   • a review request: the channel sends its own, and an extra one is noise
 *   • an access code — EXCEPT the `checkin` message, which takes the unit's
 *     access instructions from a server-side secret at send time. Without
 *     that secret the check-in message is not sent at all (see `render`).
 *
 * `tests/channel-messages.test.ts` asserts all of this on every template.
 *
 * `id` and `version` are written to the ledger with every send. Changing the
 * wording means bumping `version`. Pure data and pure functions: no I/O.
 * ══════════════════════════════════════════════════════════════════════════
 */

export const CHANNEL_MESSAGE_KINDS = ['welcome', 'prearrival', 'checkin', 'checkout', 'post_stay'] as const;
export type ChannelMessageKind = (typeof CHANNEL_MESSAGE_KINDS)[number];

export function isChannelMessageKind(value: unknown): value is ChannelMessageKind {
  return typeof value === 'string' && (CHANNEL_MESSAGE_KINDS as readonly string[]).includes(value);
}

export interface Bilingual {
  de: string;
  en: string;
}

/** What a claimed ledger row carries, plus the unit facts resolved in the worker. */
export interface ChannelMessageContext {
  kind: ChannelMessageKind;
  unitName: Bilingual;
  checkIn: string; // YYYY-MM-DD
  checkOut: string; // YYYY-MM-DD
  checkInTime: string; // HH:MM
  checkOutTime: string; // HH:MM
  /** Server-side secret, checkin only. Never logged, never stored. */
  accessInstructions?: Bilingual;
  /** Optional, owner-verified. Omitted from the text when absent. */
  parkingInstructions?: Bilingual;
}

export interface RenderedChannelMessage {
  templateId: string;
  templateVersion: string;
  text: string;
}

export class ChannelMessageRenderError extends Error {
  constructor(
    message: string,
    /** A fact the message needs is not configured: retrying will not help. */
    readonly missing: 'access_instructions' | 'unit' | 'dates'
  ) {
    super(message);
    this.name = 'ChannelMessageRenderError';
  }
}

export const CHANNEL_TEMPLATE_VERSION = '1';

const SIGN_OFF: Bilingual = {
  de: 'Herzliche Grüße\nIhr BoLaGio-Team',
  en: 'Kind regards\nThe BoLaGio team',
};

const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function parts(iso: string): [number, number, number] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) throw new ChannelMessageRenderError('invalid date', 'dates');
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function formatDateDe(iso: string): string {
  const [y, m, d] = parts(iso);
  return `${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${y}`;
}

export function formatDateEn(iso: string): string {
  const [y, m, d] = parts(iso);
  return `${d} ${MONTHS_EN[m - 1]} ${y}`;
}

function clean(value: string | undefined): string | undefined {
  const v = value?.trim();
  return v ? v : undefined;
}

function compose(de: string[], en: string[]): string {
  return [...de, SIGN_OFF.de, '', '— English —', '', ...en, SIGN_OFF.en].join('\n');
}

/**
 * Render one message. Throws `ChannelMessageRenderError` when a required
 * fact is missing, so a guest never receives a message with a hole in it.
 */
export function renderChannelMessage(ctx: ChannelMessageContext): RenderedChannelMessage {
  if (!clean(ctx.unitName.de) || !clean(ctx.unitName.en)) throw new ChannelMessageRenderError('unit name missing', 'unit');
  const inDe = formatDateDe(ctx.checkIn);
  const outDe = formatDateDe(ctx.checkOut);
  const inEn = formatDateEn(ctx.checkIn);
  const outEn = formatDateEn(ctx.checkOut);
  const parkingDe = clean(ctx.parkingInstructions?.de);
  const parkingEn = clean(ctx.parkingInstructions?.en);

  let de: string[];
  let en: string[];

  switch (ctx.kind) {
    case 'welcome':
      de = [
        'Hallo und herzlich willkommen bei BoLaGio!',
        '',
        `Vielen Dank für Ihre Buchung: ${ctx.unitName.de}, ${inDe} bis ${outDe}.`,
        `Check-in ist ab ${ctx.checkInTime} Uhr möglich, Check-out bis ${ctx.checkOutTime} Uhr.`,
        'Einige Tage vor Ihrer Anreise senden wir Ihnen hier alle Informationen zur Anreise. Ihren Zugangscode erhalten Sie am Anreisetag.',
        'Wenn Sie Fragen haben, schreiben Sie uns gern hier.',
        '',
      ];
      en = [
        'Hello and welcome to BoLaGio!',
        '',
        `Thank you for your booking: ${ctx.unitName.en}, ${inEn} to ${outEn}.`,
        `Check-in is from ${ctx.checkInTime}, check-out by ${ctx.checkOutTime}.`,
        'A few days before you arrive we will send all arrival details here. You will receive your access code on the day of arrival.',
        'If you have any questions, just write to us here.',
        '',
      ];
      break;

    case 'prearrival':
      de = [
        'Hallo,',
        '',
        `Ihre Anreise rückt näher: ${ctx.unitName.de}, ab ${inDe}.`,
        `Check-in ist ab ${ctx.checkInTime} Uhr möglich. Der Check-in erfolgt kontaktlos über eine Schlüsselbox; die genaue Position und Ihren Zugangscode senden wir Ihnen am Anreisetag hier.`,
        ...(parkingDe ? [parkingDe] : []),
        'Teilen Sie uns gern Ihre voraussichtliche Ankunftszeit mit.',
        '',
      ];
      en = [
        'Hello,',
        '',
        `Your stay is coming up: ${ctx.unitName.en}, from ${inEn}.`,
        `Check-in is from ${ctx.checkInTime}. Check-in is contactless via a key box; we will send its exact location and your access code here on the day of arrival.`,
        ...(parkingEn ? [parkingEn] : []),
        'Feel free to let us know your expected arrival time.',
        '',
      ];
      break;

    case 'checkin': {
      const accessDe = clean(ctx.accessInstructions?.de);
      const accessEn = clean(ctx.accessInstructions?.en);
      if (!accessDe || !accessEn) {
        throw new ChannelMessageRenderError('access instructions not configured for this unit', 'access_instructions');
      }
      de = [
        'Hallo,',
        '',
        `heute ist Ihr Anreisetag – wir freuen uns auf Sie. Check-in ist ab ${ctx.checkInTime} Uhr möglich.`,
        '',
        accessDe,
        '',
        `Check-out ist am ${outDe} bis ${ctx.checkOutTime} Uhr. Bei Fragen erreichen Sie uns jederzeit hier.`,
        '',
      ];
      en = [
        'Hello,',
        '',
        `today is your arrival day – we look forward to welcoming you. Check-in is from ${ctx.checkInTime}.`,
        '',
        accessEn,
        '',
        `Check-out is on ${outEn} by ${ctx.checkOutTime}. If you need anything, you can reach us here at any time.`,
        '',
      ];
      break;
    }

    case 'checkout':
      de = [
        'Hallo,',
        '',
        `wir hoffen, Sie genießen Ihren Aufenthalt. Ihr Check-out ist am ${outDe} bis ${ctx.checkOutTime} Uhr.`,
        'Bitte schalten Sie Klimaanlage und Licht aus, schließen Sie Fenster und Außentüren und geben Sie die Schlüssel so zurück, wie beim Check-in beschrieben.',
        'Wenn Sie Ihr Gepäck noch kurz unterstellen möchten, fragen Sie uns gern hier.',
        '',
      ];
      en = [
        'Hello,',
        '',
        `we hope you are enjoying your stay. Your check-out is on ${outEn} by ${ctx.checkOutTime}.`,
        'Please switch off the air conditioning and lights, close the windows and outdoor doors, and return the keys as described at check-in.',
        'If you would like to leave your luggage for a short while, just ask us here.',
        '',
      ];
      break;

    case 'post_stay':
      de = [
        'Hallo,',
        '',
        `vielen Dank, dass Sie bei BoLaGio zu Gast waren. Wir hoffen, Sie hatten eine schöne Zeit in Bayreuth und kommen gut nach Hause.`,
        'Wenn Ihnen etwas aufgefallen ist, das wir besser machen können, schreiben Sie uns gern hier.',
        '',
      ];
      en = [
        'Hello,',
        '',
        'thank you for staying with BoLaGio. We hope you had a lovely time in Bayreuth and a good journey home.',
        'If you noticed anything we could do better, we would be glad to hear it here.',
        '',
      ];
      break;
  }

  return { templateId: `channel.${ctx.kind}`, templateVersion: CHANNEL_TEMPLATE_VERSION, text: compose(de, en) };
}
