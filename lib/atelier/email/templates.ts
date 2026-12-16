import { contact } from '@/lib/content/brand';
import { formatEuro } from '../money';
import { ATELIER_VENUE, venueLine } from '../venue';
import type { Locale } from '../types';

/**
 * Atelier emails — rendered in the backend, German first, English when the
 * guest booked in English. Transactional only: no marketing content rides
 * along, whatever the guest's marketing consent.
 *
 * Every value is escaped. QR codes are referenced as `cid:` inline
 * attachments: Gmail and Outlook strip `data:` images, which is why the
 * drink-paint emails would have shown no QR code at all.
 */

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export interface EmailOrder {
  orderNumber: string;
  firstName: string;
  lastName: string;
  email: string;
  quantity: number;
  totalCents: number;
  vatRateBp: number;
  locale: Locale;
}

export interface EmailEdition {
  title: string;
  slug: string;
  doorsAt: string;
  startsAt: string;
  endsAt: string;
  minimumAge: number | null;
}

export interface EmailTicket {
  seq: number;
  code: string;
  /** Content-ID of its inline QR attachment. */
  cid: string;
}

export function esc(value: string | number): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const TZ = 'Europe/Berlin';
function day(iso: string, l: Locale): string {
  return new Intl.DateTimeFormat(l === 'de' ? 'de-DE' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: TZ }).format(new Date(iso));
}
function time(iso: string, l: Locale): string {
  const t = new Intl.DateTimeFormat(l === 'de' ? 'de-DE' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZone: TZ }).format(new Date(iso));
  return l === 'de' ? `${t} Uhr` : t;
}

const INK = '#1f1c18';
const MUTED = '#6f675d';
const RULE = '#e6e0d6';

function layout(l: Locale, preheader: string, headline: string, body: string): string {
  const footer =
    l === 'de'
      ? `${esc(ATELIER_VENUE.operator)} · ${esc(venueLine)}${contact.email ? ` · ${esc(contact.email)}` : ''}<br>Diese E-Mail betrifft Ihre Buchung und wird unabhängig von Newsletter-Einstellungen versendet.`
      : `${esc(ATELIER_VENUE.operator)} · ${esc(venueLine)}${contact.email ? ` · ${esc(contact.email)}` : ''}<br>This email concerns your booking and is sent regardless of newsletter preferences.`;
  return `<!doctype html><html lang="${l}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(headline)}</title></head>
<body style="margin:0;padding:0;background:#f6f3ee;">
<span style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f3ee;"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid ${RULE};">
<tr><td style="padding:32px 32px 8px;font-family:Georgia,'Times New Roman',serif;color:${INK};">
<div style="font-family:Helvetica,Arial,sans-serif;font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:${MUTED};">BoLaGio Atelier · Drink &amp; Paint</div>
<h1 style="font-weight:400;font-size:28px;line-height:1.2;margin:16px 0 8px;">${esc(headline)}</h1>
</td></tr>
<tr><td style="padding:0 32px 32px;font-family:Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;color:${INK};">${body}</td></tr>
<tr><td style="padding:20px 32px;border-top:1px solid ${RULE};font-family:Helvetica,Arial,sans-serif;font-size:12px;line-height:1.6;color:${MUTED};">${footer}</td></tr>
</table></td></tr></table></body></html>`;
}

const p = (html: string) => `<p style="margin:0 0 14px;">${html}</p>`;
function facts(rows: [string, string][]): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 20px;border-top:1px solid ${RULE};">${rows
    .map(([k, v]) => `<tr><td style="padding:9px 12px 9px 0;border-bottom:1px solid ${RULE};color:${MUTED};font-size:13px;width:38%;vertical-align:top;">${k}</td><td style="padding:9px 0;border-bottom:1px solid ${RULE};vertical-align:top;">${v}</td></tr>`)
    .join('')}</table>`;
}
function link(href: string, label: string): string {
  return `<a href="${esc(href)}" style="color:${INK};text-decoration:underline;">${esc(label)}</a>`;
}

export function orderConfirmation(o: EmailOrder, e: EmailEdition, tickets: EmailTicket[], siteUrl: string): RenderedEmail {
  const l = o.locale;
  const de = l === 'de';
  const subject = de ? `Ihre Tickets · ${e.title} · ${day(e.startsAt, l)}` : `Your tickets · ${e.title} · ${day(e.startsAt, l)}`;
  const ticketHtml = tickets
    .map(
      (t) => `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 16px;border:1px solid ${RULE};width:100%;"><tr>
<td style="padding:14px;width:150px;"><img src="cid:${esc(t.cid)}" width="140" height="140" alt="${de ? 'QR-Code für Ticket' : 'QR code for ticket'} ${t.seq}" style="display:block;border:0;"></td>
<td style="padding:14px;vertical-align:top;"><div style="font-size:12px;color:${MUTED};">${de ? `Ticket ${t.seq} von ${tickets.length}` : `Ticket ${t.seq} of ${tickets.length}`}</div>
<div style="font-family:'Courier New',monospace;font-size:15px;margin-top:6px;letter-spacing:.04em;">${esc(t.code)}</div></td></tr></table>`,
    )
    .join('');
  const total = formatEuro(o.totalCents, l);
  const body =
    p(de ? `Guten Tag ${esc(o.firstName)}, Ihre Zahlung ist bestätigt und Ihre Plätze sind gebucht.` : `Hello ${esc(o.firstName)}, your payment is confirmed and your seats are booked.`) +
    facts([
      [de ? 'Abend' : 'Evening', `<strong>${esc(e.title)}</strong>`],
      [de ? 'Datum' : 'Date', esc(day(e.startsAt, l))],
      [de ? 'Einlass · Beginn' : 'Doors · Start', `${esc(time(e.doorsAt, l))} · ${esc(time(e.startsAt, l))}`],
      [de ? 'Ort' : 'Venue', `${esc(ATELIER_VENUE.name)}<br>${esc(venueLine)}`],
      ['Tickets', String(o.quantity)],
      [de ? 'Bezahlt' : 'Paid', `${esc(total)} ${de ? 'inkl. MwSt.' : 'incl. VAT'}`],
      [de ? 'Buchungsnummer' : 'Booking number', `<span style="font-family:'Courier New',monospace;">${esc(o.orderNumber)}</span>`],
    ]) +
    (e.minimumAge ? p(de ? `Teilnahme ab ${e.minimumAge} Jahren. Bitte bringen Sie einen Ausweis mit.` : `Minimum age ${e.minimumAge}. Please bring photo ID.`) : '') +
    p(de ? 'Jedes Ticket hat einen eigenen QR-Code. Zeigen Sie ihn am Einlass vor – auf dem Telefon genügt.' : 'Each ticket has its own QR code. Show it at the door — on your phone is fine.') +
    ticketHtml +
    p(`${link(ATELIER_VENUE.mapsUrl, de ? 'Route öffnen' : 'Directions')} · ${link(`${siteUrl}/atelier/events/${e.slug}`, de ? 'Zum Abend' : 'Evening details')}`);
  const text = [
    de ? `Guten Tag ${o.firstName}, Ihre Zahlung ist bestätigt.` : `Hello ${o.firstName}, your payment is confirmed.`,
    '',
    e.title,
    day(e.startsAt, l),
    `${de ? 'Einlass' : 'Doors'} ${time(e.doorsAt, l)} · ${de ? 'Beginn' : 'Start'} ${time(e.startsAt, l)}`,
    `${ATELIER_VENUE.name}, ${venueLine}`,
    `Tickets: ${o.quantity} · ${total}`,
    `${de ? 'Buchungsnummer' : 'Booking number'}: ${o.orderNumber}`,
    '',
    ...tickets.map((t) => `Ticket ${t.seq}: ${t.code}`),
  ].join('\n');
  return { subject, html: layout(l, `${e.title} · ${day(e.startsAt, l)}`, de ? 'Ihre Plätze sind gebucht.' : 'Your seats are booked.', body), text };
}

export function reminder(o: EmailOrder, e: EmailEdition): RenderedEmail {
  const l = o.locale;
  const de = l === 'de';
  const subject = de ? `Morgen: ${e.title} · Einlass ${time(e.doorsAt, l)}` : `Tomorrow: ${e.title} · doors ${time(e.doorsAt, l)}`;
  const body =
    p(de ? `Guten Tag ${esc(o.firstName)}, wir freuen uns auf morgen.` : `Hello ${esc(o.firstName)}, we look forward to tomorrow.`) +
    facts([
      [de ? 'Einlass' : 'Doors', esc(time(e.doorsAt, l))],
      [de ? 'Ort' : 'Venue', esc(venueLine)],
      ['Tickets', String(o.quantity)],
    ]) +
    p(de ? 'Kleidung, die Farbe vertragen kann, ist eine gute Idee. Alles andere liegt bereit. Ihre QR-Codes finden Sie in der Buchungsbestätigung.' : 'Clothes that can take a little paint are a good idea. Everything else is ready. Your QR codes are in your booking confirmation.');
  return { subject, html: layout(l, subject, de ? 'Bis morgen.' : 'See you tomorrow.', body), text: `${subject}\n${day(e.startsAt, l)}\n${venueLine}` };
}

export function scheduleChange(o: EmailOrder, e: EmailEdition, note: string): RenderedEmail {
  const l = o.locale;
  const de = l === 'de';
  const subject = de ? `Änderung: ${e.title}` : `Change: ${e.title}`;
  const body =
    p(de ? `Guten Tag ${esc(o.firstName)}, zu Ihrem Abend gibt es eine Änderung.` : `Hello ${esc(o.firstName)}, there is a change to your evening.`) +
    p(esc(note)) +
    facts([
      [de ? 'Datum' : 'Date', esc(day(e.startsAt, l))],
      [de ? 'Einlass' : 'Doors', esc(time(e.doorsAt, l))],
      [de ? 'Buchungsnummer' : 'Booking number', esc(o.orderNumber)],
    ]) +
    p(de ? 'Ihre Tickets bleiben gültig. Passt der neue Termin nicht, antworten Sie einfach auf diese E-Mail.' : 'Your tickets remain valid. If the new time does not suit you, simply reply to this email.');
  return { subject, html: layout(l, subject, de ? 'Eine Änderung.' : 'A change.', body), text: `${subject}\n\n${note}\n\n${day(e.startsAt, l)}` };
}

export function eventCancelled(o: EmailOrder, e: EmailEdition, note: string): RenderedEmail {
  const l = o.locale;
  const de = l === 'de';
  const subject = de ? `Abgesagt: ${e.title} · ${day(e.startsAt, l)}` : `Cancelled: ${e.title} · ${day(e.startsAt, l)}`;
  const body =
    p(de ? `Guten Tag ${esc(o.firstName)}, leider müssen wir diesen Abend absagen.` : `Hello ${esc(o.firstName)}, unfortunately we have to cancel this evening.`) +
    p(esc(note)) +
    p(de ? `Wir erstatten den vollen Betrag auf Ihr Zahlungsmittel und bestätigen die Erstattung in einer eigenen E-Mail. Buchungsnummer: ${esc(o.orderNumber)}.` : `We will refund the full amount to your payment method and confirm the refund in a separate email. Booking number: ${esc(o.orderNumber)}.`);
  return { subject, html: layout(l, subject, de ? 'Das tut uns leid.' : 'We are sorry.', body), text: `${subject}\n\n${note}\n\n${o.orderNumber}` };
}

export function refundConfirmation(o: EmailOrder, e: EmailEdition, refundedCents: number): RenderedEmail {
  const l = o.locale;
  const de = l === 'de';
  const subject = de ? `Erstattung · ${o.orderNumber}` : `Refund · ${o.orderNumber}`;
  const body =
    p(de ? `Guten Tag ${esc(o.firstName)}, wir haben ${esc(formatEuro(refundedCents, l))} für „${esc(e.title)}“ erstattet.` : `Hello ${esc(o.firstName)}, we have refunded ${esc(formatEuro(refundedCents, l))} for “${esc(e.title)}”.`) +
    p(de ? 'Je nach Bank dauert es einige Werktage, bis der Betrag sichtbar ist. Ihre Tickets sind damit ungültig.' : 'Depending on your bank it can take a few working days to appear. Your tickets are no longer valid.');
  return { subject, html: layout(l, subject, de ? 'Erstattet.' : 'Refunded.', body), text: `${subject}\n\n${formatEuro(refundedCents, l)} — ${e.title}` };
}

export function waitlistJoined(name: string, l: Locale, editionTitle: string | null): RenderedEmail {
  const de = l === 'de';
  const subject = de ? 'Sie stehen auf der Warteliste' : 'You are on the waiting list';
  const body =
    p(de ? `Guten Tag ${esc(name)}, Sie stehen auf der Warteliste${editionTitle ? ` für „${esc(editionTitle)}“` : ''}.` : `Hello ${esc(name)}, you are on the waiting list${editionTitle ? ` for “${esc(editionTitle)}”` : ''}.`) +
    p(de ? 'Wird ein Platz frei oder öffnet ein neuer Abend, schreiben wir Ihnen. Keine Zahlung, keine Verpflichtung.' : 'If a seat becomes free or a new evening opens, we will write to you. No payment, no obligation.');
  return { subject, html: layout(l, subject, de ? 'Notiert.' : 'Noted.', body), text: subject };
}

export function waitlistOpening(name: string, l: Locale, e: EmailEdition, remaining: number, siteUrl: string): RenderedEmail {
  const de = l === 'de';
  const subject = de ? `Plätze frei: ${e.title}` : `Seats available: ${e.title}`;
  const body =
    p(de ? `Guten Tag ${esc(name)}, für „${esc(e.title)}“ am ${esc(day(e.startsAt, l))} sind wieder ${remaining} ${remaining === 1 ? 'Platz' : 'Plätze'} frei.` : `Hello ${esc(name)}, ${remaining} ${remaining === 1 ? 'seat is' : 'seats are'} available again for “${esc(e.title)}” on ${esc(day(e.startsAt, l))}.`) +
    p(de ? 'Wir können keinen Platz zurückhalten – wer zuerst bucht, ist dabei.' : 'We cannot hold a seat — first to book is in.') +
    p(link(`${siteUrl}/atelier/events/${e.slug}`, de ? 'Zum Abend' : 'To the evening'));
  return { subject, html: layout(l, subject, de ? 'Es ist wieder Platz.' : 'There is room again.', body), text: `${subject}\n${siteUrl}/atelier/events/${e.slug}` };
}

export interface EmailEnquiry {
  kind: string;
  groupSize: number;
  preferredDate: string | null;
  name: string;
  email: string;
  phone: string | null;
  company: string | null;
  message: string;
  locale: Locale;
}

export function enquiryReceipt(q: EmailEnquiry): RenderedEmail {
  const de = q.locale === 'de';
  const subject = de ? 'Ihre Anfrage für einen privaten Atelier-Abend' : 'Your private Atelier enquiry';
  const body =
    p(de ? `Guten Tag ${esc(q.name)}, danke für Ihre Anfrage für ${q.groupSize} Gäste.` : `Hello ${esc(q.name)}, thank you for your enquiry for ${q.groupSize} guests.`) +
    p(de ? 'Wir prüfen den Termin und melden uns persönlich mit einem Vorschlag. Ihre Anfrage ist noch keine Buchung.' : 'We will check the date and reply personally with a proposal. Your enquiry is not yet a booking.');
  return { subject, html: layout(q.locale, subject, de ? 'Danke.' : 'Thank you.', body), text: subject };
}

export function enquiryNotification(q: EmailEnquiry): RenderedEmail {
  const subject = `Atelier-Anfrage: ${q.kind} · ${q.groupSize} Gäste · ${q.name}`;
  const body = facts([
    ['Art', esc(q.kind)],
    ['Gäste', String(q.groupSize)],
    ['Wunschtermin', esc(q.preferredDate ?? '–')],
    ['Name', esc(q.name)],
    ['Firma', esc(q.company ?? '–')],
    ['E-Mail', esc(q.email)],
    ['Telefon', esc(q.phone ?? '–')],
  ]) + p(esc(q.message).replace(/\n/g, '<br>'));
  return { subject, html: layout('de', subject, 'Neue Anfrage.', body), text: `${subject}\n\n${q.email}\n${q.message}` };
}

export function orderReview(orderNumber: string, reason: string): RenderedEmail {
  const subject = `Atelier: Bestellung prüfen · ${orderNumber}`;
  const body =
    p(`Für ${esc(orderNumber)} ist eine Zahlung eingegangen, die nicht automatisch zu Tickets geführt hat (Grund: <strong>${esc(reason)}</strong>).`) +
    p('Bitte in BoLaGio Control unter Atelier → Bestellungen prüfen. Keine Tickets wurden ausgestellt; eine Erstattung erfolgt nur über Control.');
  return { subject, html: layout('de', subject, 'Bitte prüfen.', body), text: subject };
}
