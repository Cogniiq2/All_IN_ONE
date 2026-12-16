/**
 * ══════════════════════════════════════════════════════════════════════════
 * Website enquiries — Residences and Galerie 26.
 *
 *   enquiryAcknowledgement(input)  → to the guest (fixes E-04), D-style:
 *                                    "ist eingegangen … noch keine Reservierung"
 *   enquiryNotification(input)     → to the team, every kind that
 *                                    n8n/website-enquiry/render.mjs handles,
 *                                    plus the Galerie 26 enquiry; Reply-To
 *                                    the guest; deep link into Control
 *
 * Rules:
 *   - never promise availability, a date, a price or a reply time that the
 *     owners have not set (RESPONSE_PROMISE, D-8);
 *   - Galerie 26 never states availability or price (E-15): "Wir melden uns
 *     persönlich zu Verfügbarkeit und Erwerb.";
 *   - the guest's free-text message is not echoed back (the form could
 *     otherwise be used to send arbitrary text to any address);
 *   - the team email names the guest by initials only and carries no email,
 *     phone or message: those stay in Control, behind a login (05 §5.5 J).
 *     The guest address travels only as the Reply-To header.
 *
 * Input mirrors the enquiry ledger row (`bolagio_enquiries`, 07 §7.3):
 * structured fields, no HTML. Pure; import-safe anywhere.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { contact } from '@/lib/content/brand';
import { FOOTER_REASON, RESPONSE_PROMISE, pick, type EmailLocale, type Localized } from '../content';
import { calendarDate, initials } from '../format';
import { renderEmail, type EmailBlock, type FactRow, type Rich } from '../layout';
import { EMAIL_LINKS } from '../links';

export const RESIDENCE_ENQUIRY_KINDS = ['booking-request', 'waitlist', 'stay-enquiry', 'rental-enquiry', 'business-enquiry', 'appointment-request', 'message'] as const;
export const GALLERY_ENQUIRY_KINDS = ['gallery-artwork-enquiry', 'gallery-enquiry'] as const;
export type ResidenceEnquiryKind = (typeof RESIDENCE_ENQUIRY_KINDS)[number];
export type GalleryEnquiryKind = (typeof GALLERY_ENQUIRY_KINDS)[number];

export interface EnquiryEmailInput {
  /** `ENQ-XXXX-XXXX` from the ledger. */
  reference: string;
  division: 'residences' | 'galerie';
  kind: ResidenceEnquiryKind | GalleryEnquiryKind;
  locale: EmailLocale;
  name: string;
  /** Used ONLY as the notification's Reply-To; never rendered. */
  email?: string;
  receivedAt: string;
  residence?: { name: string; kind?: 'apartment' | 'commercial' } | null;
  stay?: { arrival?: string | null; departure?: string | null; nights?: number | null; guests?: number | null; bedroomPackage?: string | null } | null;
  tenancy?: {
    interest?: string | null;
    partyType?: string | null;
    company?: string | null;
    desiredStart?: string | null;
    timing?: string | null;
    expectedDuration?: string | null;
    request?: string | null;
  } | null;
  /** A stated wish only — no enquiry path takes a payment. */
  preferredPayment?: string | null;
  /** Galerie 26. */
  intent?: 'purchase' | 'interest' | 'question' | 'general' | null;
  artwork?: { title: string; artist: string | null } | null;
  hasMessage?: boolean;
  siteUrl?: string;
  banner?: string;
}

export interface RenderedEnquiryEmail {
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
}

/* ── Vocabulary (from n8n/website-enquiry/render.mjs, now bilingual) ───── */

export const ENQUIRY_KIND_COPY: Record<ResidenceEnquiryKind | GalleryEnquiryKind, { label: Localized; intro: string }> = {
  'booking-request': { label: { de: 'Buchungsanfrage', en: 'Booking request' }, intro: 'Ein Gast bittet um eine Buchung. Es ist noch nichts reserviert und nichts bezahlt: bitte die Verfügbarkeit prüfen und dem Gast antworten.' },
  waitlist: { label: { de: 'Vormerkung', en: 'Waiting list' }, intro: 'Ein Interessent möchte informiert werden, sobald die Residenz buchbar ist.' },
  'stay-enquiry': { label: { de: 'Verfügbarkeitsanfrage', en: 'Availability enquiry' }, intro: 'Anfrage zur Verfügbarkeit eines Aufenthalts.' },
  'rental-enquiry': { label: { de: 'Mietanfrage', en: 'Rental enquiry' }, intro: 'Anfrage zur langfristigen Miete (privat).' },
  'business-enquiry': { label: { de: 'Gewerbliche Anfrage', en: 'Business enquiry' }, intro: 'Anfrage eines Unternehmens oder für eine gewerbliche Fläche.' },
  'appointment-request': { label: { de: 'Terminanfrage', en: 'Appointment request' }, intro: 'Bitte um einen Termin (Beratung oder Besichtigung). Es ist noch kein Termin vereinbart.' },
  message: { label: { de: 'Nachricht', en: 'Message' }, intro: 'Allgemeine Frage über das Kontaktformular.' },
  'gallery-artwork-enquiry': { label: { de: 'Werkanfrage', en: 'Artwork enquiry' }, intro: 'Anfrage zu einem Werk der Galerie 26. Unverbindlich: es ist nichts reserviert und nichts verkauft.' },
  'gallery-enquiry': { label: { de: 'Galerie-Anfrage', en: 'Gallery enquiry' }, intro: 'Allgemeine Anfrage an die Galerie 26.' },
};

const VALUES: Record<string, Record<string, Localized>> = {
  interest: { 'long-term-residential': { de: 'Wohnen, langfristig', en: 'Long-term residential' }, 'long-term-commercial': { de: 'Gewerbe, langfristig', en: 'Long-term commercial' } },
  partyType: { private: { de: 'Privatperson', en: 'Private individual' }, company: { de: 'Unternehmen', en: 'Company' } },
  expectedDuration: {
    undecided: { de: 'Noch offen', en: 'Undecided' },
    'under-1-year': { de: 'Bis 1 Jahr', en: 'Up to 1 year' },
    '1-2-years': { de: '1–2 Jahre', en: '1–2 years' },
    'over-2-years': { de: 'Über 2 Jahre', en: 'Over 2 years' },
  },
  request: {
    consultation: { de: 'Beratungsgespräch', en: 'Consultation' },
    viewing: { de: 'Besichtigung', en: 'Viewing' },
    information: { de: 'Informationen', en: 'Information' },
    appointment: { de: 'Termin (Beratung oder Besichtigung)', en: 'Appointment (consultation or viewing)' },
  },
  timing: {
    asap: { de: 'So bald wie möglich', en: 'As soon as possible' },
    '3-months': { de: 'In den nächsten drei Monaten', en: 'Within three months' },
    '6-months': { de: 'In den nächsten sechs Monaten', en: 'Within six months' },
    flexible: { de: 'Zeitlich flexibel', en: 'Flexible' },
  },
  bedroomPackage: { one_bedroom: { de: '1 Schlafzimmer', en: '1 bedroom' }, two_bedroom: { de: '2 Schlafzimmer', en: '2 bedrooms' } },
  preferredMethod: { paypal: { de: 'PayPal', en: 'PayPal' }, card: { de: 'Kreditkarte', en: 'Card' }, transfer: { de: 'Überweisung', en: 'Bank transfer' } },
  intent: {
    purchase: { de: 'Erwerb', en: 'Purchase' },
    interest: { de: 'Interesse', en: 'Interest' },
    question: { de: 'Frage', en: 'Question' },
    general: { de: 'Allgemein', en: 'General' },
  },
};

function value(group: string, raw: string | null | undefined, l: EmailLocale): string | null {
  if (!raw) return null;
  const v = VALUES[group]?.[raw];
  return v ? pick(v, l) : raw;
}

const ACK = {
  subjectResidences: (ref: string): Localized => ({ de: `Ihre Anfrage bei BoLaGio · ${ref}`, en: `Your enquiry with BoLaGio · ${ref}` }),
  subjectGalerie: (ref: string): Localized => ({ de: `Ihre Anfrage an die Galerie 26 · ${ref}`, en: `Your enquiry to Galerie 26 · ${ref}` }),
  headline: { de: 'Ihre Anfrage ist eingegangen.', en: 'Your enquiry has reached us.' },
  lead: { de: 'vielen Dank für Ihre Anfrage. Hier ist noch einmal, was Sie uns geschickt haben.', en: 'Thank you for your enquiry. Here is a summary of what you sent us.' },
  leadMessage: { de: 'vielen Dank für Ihre Nachricht. Sie ist bei uns eingegangen.', en: 'Thank you for your message. It has reached us.' },
  notReservation: { de: 'Ihre Anfrage ist noch keine Reservierung.', en: 'Your enquiry is not yet a reservation.' },
  notContract: { de: 'Ihre Anfrage ist noch kein Vertragsangebot und keine Zusage.', en: 'Your enquiry is not yet an offer or a commitment.' },
  noAppointment: { de: 'Es ist noch kein Termin vereinbart; wir schlagen Ihnen einen vor.', en: 'No appointment has been arranged yet; we will suggest one.' },
  waitlist: { de: 'Damit ist nichts reserviert. Wir schreiben Ihnen, sobald die Residenz buchbar ist.', en: 'This does not reserve anything. We will write to you as soon as the residence can be booked.' },
  noPayment: { de: 'Es wurde keine Zahlung ausgelöst.', en: 'No payment has been taken.' },
  next: { de: 'Wir prüfen Ihre Anfrage und melden uns persönlich bei Ihnen.', en: 'We will review your enquiry and get back to you personally.' },
  galerieNext: { de: 'Wir melden uns persönlich zu Verfügbarkeit und Erwerb.', en: 'We will be in touch personally about availability and acquisition.' },
  galerieQuestion: { de: 'Wir melden uns persönlich bei Ihnen.', en: 'We will be in touch with you personally.' },
  nonBinding: { de: 'Ihre Anfrage ist unverbindlich.', en: 'Your enquiry is non-binding.' },
  nextLabel: { de: 'Wie es weitergeht', en: 'What happens next' },
  direct: { de: 'Direkt erreichen Sie uns unter ', en: 'You can reach us directly at ' },
  labels: {
    subject: { de: 'Anliegen', en: 'Enquiry' },
    reference: { de: 'Referenz', en: 'Reference' },
    residence: { de: 'Residenz', en: 'Residence' },
    space: { de: 'Fläche', en: 'Space' },
    period: { de: 'Zeitraum', en: 'Dates' },
    guests: { de: 'Gäste', en: 'Guests' },
    bedrooms: { de: 'Schlafzimmer', en: 'Bedrooms' },
    interest: { de: 'Interesse', en: 'Interest' },
    party: { de: 'Anfragende', en: 'Enquiring as' },
    company: { de: 'Unternehmen', en: 'Company' },
    start: { de: 'Gewünschter Beginn', en: 'Desired start' },
    timing: { de: 'Zeitrahmen', en: 'Timing' },
    duration: { de: 'Mietdauer', en: 'Tenancy length' },
    request: { de: 'Wunsch', en: 'Request' },
    payment: { de: 'Bevorzugte Zahlung', en: 'Preferred payment' },
    artwork: { de: 'Werk', en: 'Artwork' },
  },
  nights: (n: number): Localized => ({ de: n === 1 ? '1 Nacht' : `${n} Nächte`, en: n === 1 ? '1 night' : `${n} nights` }),
  wishOnly: { de: 'nur Wunsch – keine Zahlung erfolgt', en: 'preference only – no payment taken' },
};

function period(input: EnquiryEmailInput, l: EmailLocale): FactRow | null {
  const s = input.stay;
  if (!s || (!s.arrival && !s.departure)) return null;
  const a = s.arrival ? calendarDate(s.arrival, l) : '–';
  const d = s.departure ? calendarDate(s.departure, l) : '–';
  return { label: pick(ACK.labels.period, l), value: l === 'de' ? `${a} bis ${d}` : `${a} to ${d}`, detail: s.nights ? pick(ACK.nights(s.nights), l) : undefined };
}

function detailRows(input: EnquiryEmailInput, l: EmailLocale): FactRow[] {
  const rows: (FactRow | null)[] = [];
  const add = (label: Localized, v: string | number | null | undefined, detail?: string) => {
    if (v !== null && v !== undefined && v !== '') rows.push({ label: pick(label, l), value: String(v), detail });
  };
  add({ de: 'Anliegen', en: 'Enquiry' }, pick(ENQUIRY_KIND_COPY[input.kind].label, l));
  if (input.residence) add(input.residence.kind === 'commercial' ? ACK.labels.space : ACK.labels.residence, input.residence.name);
  if (input.artwork) add(ACK.labels.artwork, input.artwork.title, input.artwork.artist ?? undefined);
  if (input.intent) add({ de: 'Art der Anfrage', en: 'Type of enquiry' }, value('intent', input.intent, l));
  rows.push(period(input, l));
  add(ACK.labels.guests, input.stay?.guests ?? null);
  add(ACK.labels.bedrooms, value('bedroomPackage', input.stay?.bedroomPackage, l));
  const t = input.tenancy;
  if (t) {
    add(ACK.labels.interest, value('interest', t.interest, l));
    add(ACK.labels.party, value('partyType', t.partyType, l));
    add(ACK.labels.company, t.company);
    add(ACK.labels.start, t.desiredStart ? calendarDate(t.desiredStart, l) : null);
    add(ACK.labels.timing, value('timing', t.timing, l));
    add(ACK.labels.duration, value('expectedDuration', t.expectedDuration, l));
    add(ACK.labels.request, value('request', t.request, l));
  }
  if (input.preferredPayment) add(ACK.labels.payment, value('preferredMethod', input.preferredPayment, l), pick(ACK.wishOnly, l));
  add(ACK.labels.reference, input.reference);
  return rows.filter((r): r is FactRow => r !== null).map((r) => (r.label === pick(ACK.labels.reference, l) ? { ...r, mono: true } : r));
}

/* ── Guest acknowledgement ──────────────────────────────────────────────── */

export function enquiryAcknowledgement(input: EnquiryEmailInput): RenderedEnquiryEmail {
  const l = input.locale;
  const galerie = input.division === 'galerie';
  const notice: Localized | null = galerie
    ? ACK.nonBinding
    : input.kind === 'booking-request' || input.kind === 'stay-enquiry'
      ? ACK.notReservation
      : input.kind === 'rental-enquiry' || input.kind === 'business-enquiry'
        ? ACK.notContract
        : input.kind === 'appointment-request'
          ? ACK.noAppointment
          : input.kind === 'waitlist'
            ? ACK.waitlist
            : null;
  const next: Rich[] = [];
  if (galerie) next.push(pick(input.intent === 'question' || input.intent === 'general' || !input.artwork ? ACK.galerieQuestion : ACK.galerieNext, l));
  else next.push(pick(ACK.next, l));
  if (RESPONSE_PROMISE) next.push(pick(RESPONSE_PROMISE, l));
  if (input.preferredPayment) next.push(pick(ACK.noPayment, l));
  if (contact.email) next.push([pick(ACK.direct, l), { text: contact.email, href: `mailto:${contact.email}` }, '.']);

  const blocks: EmailBlock[] = [
    { type: 'section', body: [pick(input.kind === 'message' ? ACK.leadMessage : ACK.lead, l)] },
    { type: 'facts', rows: detailRows(input, l) },
  ];
  if (notice) blocks.push({ type: 'note', body: pick(notice, l), tone: 'notice' });
  blocks.push({ type: 'section', label: pick(ACK.nextLabel, l), body: next });

  const subject = pick(galerie ? ACK.subjectGalerie(input.reference) : ACK.subjectResidences(input.reference), l);
  const { html, text } = renderEmail({
    locale: l,
    division: input.division,
    preheader: `${pick(ENQUIRY_KIND_COPY[input.kind].label, l)} · ${input.reference}`,
    headline: pick(ACK.headline, l),
    greeting: l === 'de' ? `Guten Tag ${input.name.trim().slice(0, 60)},` : `Hello ${input.name.trim().slice(0, 60)},`,
    blocks,
    footerReason: pick(FOOTER_REASON.enquiry, l),
    siteUrl: input.siteUrl,
    banner: input.banner,
    title: subject,
  });
  return { subject, html, text };
}

/* ── Team notification ──────────────────────────────────────────────────── */

export function enquiryNotification(input: EnquiryEmailInput, env: { environment: string; test: boolean }): RenderedEnquiryEmail {
  const k = ENQUIRY_KIND_COPY[input.kind];
  const who = initials(input.name);
  const dates =
    input.stay?.arrival && input.stay?.departure ? `${calendarDate(input.stay.arrival, 'de')}–${calendarDate(input.stay.departure, 'de')}` : '';
  const subject = [env.test ? `[TEST] ${k.label.de}` : k.label.de, input.residence?.name ?? input.artwork?.title ?? '', dates, who, input.locale === 'en' ? 'EN' : '']
    .filter(Boolean)
    .join(' · ')
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 200);
  const received = new Date(input.receivedAt);
  const receivedText = Number.isNaN(received.getTime())
    ? input.receivedAt
    : received.toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'short' });

  const rows: FactRow[] = [
    { label: 'Referenz', value: input.reference, mono: true },
    { label: 'Bereich', value: input.division === 'galerie' ? 'Galerie 26' : 'Residences' },
    { label: 'Eingang', value: receivedText },
    { label: 'Gast', value: who },
    { label: 'Sprache', value: input.locale === 'en' ? 'Englisch – bitte auf Englisch antworten' : 'Deutsch' },
    ...detailRows(input, 'de').filter((r) => r.label !== 'Referenz'),
  ];
  if (input.hasMessage) rows.push({ label: 'Nachricht', value: 'vorhanden – in Control lesen' });

  const { html, text } = renderEmail({
    locale: 'de',
    division: 'control',
    banner: env.test ? `Test · ${env.environment} – keine echte Anfrage` : input.banner,
    preheader: `${k.label.de} · ${input.reference} · ${who}`,
    headline: k.label.de,
    blocks: [
      { type: 'section', body: [k.intro] },
      { type: 'facts', rows },
      { type: 'actions', primary: { label: 'In Control öffnen', href: EMAIL_LINKS.control.enquiry(input.reference, input.siteUrl) } },
      {
        type: 'note',
        body: 'Kontaktdaten und Nachricht stehen nur in Control. „Antworten“ schreibt direkt an den Gast – die Antwortadresse ist gesetzt.',
      },
    ],
    footerReason: FOOTER_REASON.internal.de,
    help: 'none',
    siteUrl: input.siteUrl,
    title: subject,
  });
  const replyTo = input.email && /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(input.email) ? input.email : undefined;
  return { subject, html, text, ...(replyTo ? { replyTo } : {}) };
}
