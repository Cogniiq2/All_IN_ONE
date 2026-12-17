import { contact } from '@/lib/content/brand';
import { FOOTER_REASON, EMAIL_COPY } from '@/lib/email/content';
import { clock, initials, longDate, money, shortDate, time, calendarDate } from '@/lib/email/format';
import { esc, renderEmail, type EmailBlock, type EmailSpec, type FactRow, type Rich } from '@/lib/email/layout';
import { EMAIL_LINKS, absolute } from '@/lib/email/links';
import { vatContained } from '../money';
import { ATELIER_VENUE, venueLine } from '../venue';
import type { Locale, Localized } from '../types';
import {
  ATELIER_FEEDBACK_URL,
  ATELIER_MAIL as M,
  ATELIER_VAT_CONFIRMED,
  PAYMENT_PENDING_REFUND_COMMITMENT,
  PAYMENT_PENDING_RESPONSE_WINDOW,
  SCHEDULE_CHANGE_REFUND_OFFER,
} from './content';
import { parseScheduleChangeNote, type ScheduleChange, type ScheduleChangeNote } from './changes';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * Atelier emails — on the shared layout (lib/email/layout.ts).
 *
 * German first, English when the guest booked in English; internal mail in
 * German. Transactional only: no marketing rides along, whatever the guest's
 * marketing consent. Escaping happens in the layout, once.
 *
 * Honesty rules, enforced by what each function CAN say:
 *   - "gebucht" and tickets only in the confirmation and the reminder, which
 *     the outbox renders only for orders with issued, valid tickets;
 *   - the payment-pending email never says booked and carries no ticket;
 *   - cancellation and change emails say a refund is ARRANGED; only the
 *     refund email, rendered from a provider-confirmed refund, says it is done;
 *   - unconfirmed facts (VAT rate, refund commitment, response window,
 *     included items) come from content flags and are omitted when unset.
 *
 * QR codes are `cid:` inline attachments: Gmail and Outlook strip `data:`
 * images. Previews pass a data URI as `src` instead.
 * ══════════════════════════════════════════════════════════════════════════
 */

export { esc };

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
  amountReceivedCents?: number | null;
  refundedCents?: number;
}

export interface EmailEdition {
  title: string;
  theme?: string | null;
  slug: string;
  doorsAt: string;
  startsAt: string;
  endsAt: string;
  minimumAge: number | null;
  /** What the format includes — only as stored by the owners in atelier.formats. */
  includes?: string[];
}

export interface EmailTicket {
  seq: number;
  code: string;
  /** Content-ID of its inline QR attachment. */
  cid?: string;
  /** Previews only: an image source that replaces `cid:`. */
  src?: string;
}

export interface AtelierMailContext {
  siteUrl: string;
  /** Signed ticket page + calendar file (lib/atelier/ticket-link.ts). Omitted when no secret is configured. */
  links?: { page: string; calendar: string } | null;
  /** The published ticket conditions (settings `sales.terms_url`), a site path or https URL. */
  termsUrl?: string | null;
  /** Previews only. */
  banner?: string;
}

function ctxOf(ctx: AtelierMailContext | string | undefined): AtelierMailContext {
  if (typeof ctx === 'string') return { siteUrl: ctx };
  return ctx ?? { siteUrl: 'https://bolagio-residences.de' };
}

const L = (v: Localized, l: Locale) => (l === 'en' ? v.en : v.de);
const greet = (name: string, l: Locale) => L(EMAIL_COPY.greeting(name.trim().slice(0, 60)), l);
const ticketFooter = (l: Locale) => [L(FOOTER_REASON.ticketPurchase, l), L(FOOTER_REASON.transactional, l)];
const orderFooter = (l: Locale) => [L(FOOTER_REASON.ticketOrder, l), L(FOOTER_REASON.transactional, l)];

function render(spec: EmailSpec, subject: string): RenderedEmail {
  const { html, text } = renderEmail(spec);
  return { subject: subject.replace(/[\r\n]+/g, ' '), html, text };
}

function rate(bp: number, l: Locale): string {
  const whole = bp / 100;
  const s = Number.isInteger(whole) ? String(whole) : whole.toFixed(2).replace(/0+$/, '');
  return l === 'de' ? s.replace('.', ',') : s;
}

function vatLine(o: EmailOrder, grossCents: number): string {
  if (ATELIER_VAT_CONFIRMED && Number.isInteger(o.vatRateBp) && o.vatRateBp > 0) {
    return L(M.inclVatRate(rate(o.vatRateBp, o.locale), money(vatContained(grossCents, o.vatRateBp), o.locale)), o.locale);
  }
  return L(M.inclVat, o.locale);
}

function timesValue(e: EmailEdition, l: Locale): string {
  const end = `${l === 'de' ? M.approx.de : M.approx.en}${clock(e.endsAt, l)}`;
  return `${clock(e.doorsAt, l)} · ${clock(e.startsAt, l)} · ${end}${l === 'de' ? ' Uhr' : ''}`;
}

function eveningRows(o: EmailOrder, e: EmailEdition, opts: { paid?: boolean; guests?: boolean } = {}): FactRow[] {
  const l = o.locale;
  const rows: FactRow[] = [
    { label: L(M.labels.evening, l), value: e.title, detail: e.theme ?? undefined },
    { label: L(M.labels.date, l), value: longDate(e.startsAt, l) },
    { label: L(M.labels.times, l), value: timesValue(e, l) },
    { label: L(M.labels.venue, l), value: ATELIER_VENUE.name, detail: venueLine },
  ];
  if (opts.guests !== false) rows.push({ label: L(M.labels.guests, l), value: L(M.persons(o.quantity), l) });
  rows.push({ label: L(M.labels.order, l), value: o.orderNumber, mono: true });
  if (opts.paid) rows.push({ label: L(M.labels.paid, l), value: money(o.totalCents, l), detail: vatLine(o, o.totalCents) });
  return rows;
}

function ticketBlock(tickets: EmailTicket[], l: Locale): EmailBlock {
  const n = tickets.length;
  return {
    type: 'tickets',
    label: L(M.section.tickets, l),
    intro: L(M.section.ticketsIntro, l),
    tickets: tickets.map((t, i) => ({
      label: L(EMAIL_COPY.ticketOf(i + 1, n), l),
      code: t.code,
      src: t.src ?? `cid:${t.cid ?? `ticket-${t.seq}@atelier`}`,
      alt: L(EMAIL_COPY.ticketQrAlt(i + 1, n), l),
    })),
  };
}

function goodToKnow(e: EmailEdition, l: Locale): EmailBlock {
  const body: Rich[] = [L(M.goodToKnow.doors, l), L(M.goodToKnow.clothes, l)];
  if (e.minimumAge) body.push(L(M.goodToKnow.age(e.minimumAge), l));
  return { type: 'section', label: L(M.section.goodToKnow, l), body };
}

function arrival(l: Locale): EmailBlock {
  return { type: 'section', label: L(M.section.arrival, l), body: [[L(M.arrivalText, l), ' ', { text: L(M.actions.directions, l), href: ATELIER_VENUE.mapsUrl }]] };
}

function included(e: EmailEdition, l: Locale): EmailBlock | null {
  const items = (e.includes ?? []).map((s) => s.trim()).filter(Boolean);
  return items.length ? { type: 'section', label: L(M.section.included, l), list: items } : null;
}

function conditionsRich(c: AtelierMailContext, l: Locale): Rich {
  const href = c.termsUrl ? absolute(c.termsUrl, c.siteUrl) : null;
  if (!href || !/^https:\/\//.test(href)) return L(M.conditions.withoutLink, l);
  const [before, after] = l === 'de' ? M.conditions.withLink.de : M.conditions.withLink.en;
  return [before, { text: L(M.actions.terms, l), href }, after];
}

function compact<T>(items: (T | null | undefined | false)[]): T[] {
  return items.filter((x): x is T => Boolean(x));
}

/* ── A — Order confirmation ──────────────────────────────────────────────── */

export function orderConfirmation(o: EmailOrder, e: EmailEdition, tickets: EmailTicket[], context?: AtelierMailContext | string): RenderedEmail {
  const c = ctxOf(context);
  const l = o.locale;
  const subject = L(M.confirmation.subject(e.title, shortDate(e.startsAt, l)), l);
  const spec: EmailSpec = {
    locale: l,
    division: 'atelier',
    banner: c.banner,
    siteUrl: c.siteUrl,
    preheader: `${L(M.places(o.quantity), l)} · ${L(M.labels.doors, l)} ${clock(e.doorsAt, l)} · Galerie 26, Bayreuth`,
    headline: L(M.confirmation.headline, l),
    greeting: greet(o.firstName, l),
    blocks: compact<EmailBlock>([
      { type: 'section', body: [L(M.confirmation.lead, l)] },
      { type: 'facts', rows: eveningRows(o, e, { paid: true }) },
      ticketBlock(tickets, l),
      c.links
        ? { type: 'actions', primary: { label: L(M.actions.openTickets, l), href: c.links.page }, secondary: { label: L(M.actions.calendar, l), href: c.links.calendar } }
        : null,
      arrival(l),
      included(e, l),
      goodToKnow(e, l),
      { type: 'section', label: L(M.section.conditions, l), body: [conditionsRich(c, l), L(M.conditions.receipt, l)] },
    ]),
    footerReason: ticketFooter(l),
  };
  return render(spec, subject);
}

/* ── B — Payment received, confirmation pending ─────────────────────────── */

export function paymentReceivedPending(o: EmailOrder, e: EmailEdition, context?: AtelierMailContext | string): RenderedEmail {
  const c = ctxOf(context);
  const l = o.locale;
  const amount = o.amountReceivedCents ?? o.totalCents;
  const next: Rich[] = compact<Rich>([
    PAYMENT_PENDING_RESPONSE_WINDOW ? L(PAYMENT_PENDING_RESPONSE_WINDOW, l) : L(M.pending.personal, l),
    L(M.pending.nothingToDo, l),
    PAYMENT_PENDING_REFUND_COMMITMENT ? L(PAYMENT_PENDING_REFUND_COMMITMENT, l) : null,
  ]);
  const spec: EmailSpec = {
    locale: l,
    division: 'atelier',
    banner: c.banner,
    siteUrl: c.siteUrl,
    preheader: `${o.orderNumber} · ${money(amount, l)} · ${e.title}`,
    headline: L(M.pending.headline, l),
    greeting: greet(o.firstName, l),
    blocks: [
      { type: 'section', body: [L(M.pending.lead, l)] },
      {
        type: 'facts',
        rows: [
          { label: L(M.labels.evening, l), value: e.title, detail: e.theme ?? undefined },
          { label: L(M.labels.date, l), value: longDate(e.startsAt, l) },
          { label: L(M.labels.seats, l), value: L(M.places(o.quantity), l) },
          { label: L(M.labels.order, l), value: o.orderNumber, mono: true },
          { label: L(M.labels.amount, l), value: money(amount, l), detail: vatLine(o, amount) },
        ],
      },
      { type: 'section', label: L(M.section.nextSteps, l), body: next },
      { type: 'note', body: L(M.pending.notYet, l), tone: 'notice' },
    ],
    footerReason: orderFooter(l),
  };
  return render(spec, L(M.pending.subject(e.title), l));
}

/* ── C — Reminder ────────────────────────────────────────────────────────── */

export function reminder(o: EmailOrder, e: EmailEdition, context?: AtelierMailContext | string, tickets: EmailTicket[] = []): RenderedEmail {
  const c = ctxOf(context);
  const l = o.locale;
  const subject = L(M.reminder.subject(time(e.doorsAt, l)), l);
  const spec: EmailSpec = {
    locale: l,
    division: 'atelier',
    banner: c.banner,
    siteUrl: c.siteUrl,
    preheader: `${e.title} · ${L(M.labels.doors, l)} ${time(e.doorsAt, l)} · ${venueLine}`,
    headline: L(M.reminder.headline, l),
    greeting: greet(o.firstName, l),
    blocks: compact<EmailBlock>([
      { type: 'section', body: [L(M.reminder.lead, l)] },
      { type: 'facts', rows: eveningRows(o, e) },
      c.links ? { type: 'actions', primary: { label: L(M.actions.yourTicket, l), href: c.links.page }, secondary: { label: L(M.actions.directions, l), href: ATELIER_VENUE.mapsUrl } } : arrival(l),
      tickets.length ? ticketBlock(tickets, l) : null,
      included(e, l),
      goodToKnow(e, l),
    ]),
    footerReason: ticketFooter(l),
  };
  return render(spec, subject);
}

/* ── G — Schedule change ─────────────────────────────────────────────────── */

const FIELD_LABEL: Record<ScheduleChange['field'], Localized> = {
  starts_at: M.labels.start,
  doors_at: M.labels.doors,
  ends_at: M.labels.end,
  title_de: M.labels.title,
  title_en: M.labels.title,
  theme_de: M.labels.theme,
  theme_en: M.labels.theme,
};

function changeRow(ch: ScheduleChange, l: Locale): FactRow | null {
  // Show only the guest's own language for title/theme changes.
  if ((ch.field.endsWith('_de') && l === 'en') || (ch.field.endsWith('_en') && l === 'de')) return null;
  const isTime = ch.field.endsWith('_at');
  const removed = l === 'de' ? 'entfällt' : 'removed';
  const fmt = (v: string | null, other: string | null) => {
    if (v == null) return removed;
    if (!isTime) return v;
    const sameDay = other != null && longDate(v, l) === longDate(other, l);
    return sameDay ? time(v, l) : `${longDate(v, l)}, ${time(v, l)}`;
  };
  return { label: L(FIELD_LABEL[ch.field], l), value: fmt(ch.after, ch.before), previous: ch.before == null ? undefined : fmt(ch.before, ch.after) };
}

export function scheduleChange(o: EmailOrder, e: EmailEdition, note: ScheduleChangeNote | string, context?: AtelierMailContext | string): RenderedEmail {
  const c = ctxOf(context);
  const l = o.locale;
  const parsed = typeof note === 'string' ? parseScheduleChangeNote(note) : note;
  const changed = parsed.changes.map((ch) => changeRow(ch, l)).filter((r): r is FactRow => r !== null);
  const reply: Rich[] = compact<Rich>([
    SCHEDULE_CHANGE_REFUND_OFFER ? L(SCHEDULE_CHANGE_REFUND_OFFER, l) : L(M.change.reply, l),
    c.termsUrl ? conditionsRich(c, l) : null,
  ]);
  const spec: EmailSpec = {
    locale: l,
    division: 'atelier',
    banner: c.banner,
    siteUrl: c.siteUrl,
    preheader: `${e.title} · ${longDate(e.startsAt, l)} · ${L(M.labels.doors, l)} ${time(e.doorsAt, l)}`,
    headline: L(M.change.headline, l),
    greeting: greet(o.firstName, l),
    blocks: compact<EmailBlock>([
      { type: 'section', body: [L(M.change.lead, l)] },
      parsed.message.trim() ? { type: 'note', body: parsed.message.trim(), tone: 'notice' } : null,
      changed.length ? { type: 'facts', label: L(M.section.whatChanged, l), rows: changed } : null,
      { type: 'section', label: L(M.section.whatStays, l), body: [L(M.change.stays, l)] },
      { type: 'facts', rows: eveningRows(o, e) },
      c.links ? { type: 'actions', primary: { label: L(M.actions.openTickets, l), href: c.links.page }, secondary: { label: L(M.actions.calendar, l), href: c.links.calendar } } : null,
      { type: 'section', body: reply },
    ]),
    footerReason: ticketFooter(l),
  };
  return render(spec, L(M.change.subject(e.title, shortDate(e.startsAt, l)), l));
}

/* ── H — Edition cancelled by us ────────────────────────────────────────── */

/** What is still owed: received (or ordered) minus already refunded; never negative. */
export function outstandingCents(o: EmailOrder): number {
  return Math.max(0, (o.amountReceivedCents ?? o.totalCents) - (o.refundedCents ?? 0));
}

export function eventCancelled(o: EmailOrder, e: EmailEdition, note: string, context?: AtelierMailContext | string): RenderedEmail {
  const c = ctxOf(context);
  const l = o.locale;
  const day = longDate(e.startsAt, l);
  const owed = outstandingCents(o);
  const spec: EmailSpec = {
    locale: l,
    division: 'atelier',
    banner: c.banner,
    siteUrl: c.siteUrl,
    preheader: `${e.title} · ${day} · ${o.orderNumber}`,
    headline: L(M.cancelled.headline, l),
    greeting: greet(o.firstName, l),
    blocks: compact<EmailBlock>([
      { type: 'section', body: [L(M.cancelled.lead(day), l)] },
      note.trim() ? { type: 'note', body: note.trim(), tone: 'notice' } : null,
      {
        type: 'facts',
        rows: compact<FactRow>([
          { label: L(M.labels.evening, l), value: e.title, detail: e.theme ?? undefined },
          { label: L(M.labels.date, l), value: day },
          { label: L(M.labels.order, l), value: o.orderNumber, mono: true },
          owed > 0 ? { label: L(M.labels.refund, l), value: money(owed, l) } : null,
        ]),
      },
      owed > 0 ? { type: 'section', body: [L(M.cancelled.refund(money(owed, l)), l), L(M.cancelled.sorry, l)] } : { type: 'section', body: [L(M.cancelled.sorry, l)] },
    ]),
    footerReason: orderFooter(l),
  };
  return render(spec, L(M.cancelled.subject(e.title, shortDate(e.startsAt, l)), l));
}

/* ── H — Cancellation accepted (operator decision) ──────────────────────── */

export function cancellationAccepted(o: EmailOrder, e: EmailEdition, decision: { refundCents: number }, context?: AtelierMailContext | string): RenderedEmail {
  const c = ctxOf(context);
  const l = o.locale;
  const refund = Math.max(0, Math.trunc(decision.refundCents));
  const spec: EmailSpec = {
    locale: l,
    division: 'atelier',
    banner: c.banner,
    siteUrl: c.siteUrl,
    preheader: `${o.orderNumber} · ${e.title}`,
    headline: L(M.cancellationAccepted.headline, l),
    greeting: greet(o.firstName, l),
    blocks: [
      { type: 'section', body: [L(M.cancellationAccepted.lead, l)] },
      {
        type: 'facts',
        rows: compact<FactRow>([
          { label: L(M.labels.evening, l), value: e.title },
          { label: L(M.labels.date, l), value: longDate(e.startsAt, l) },
          { label: L(M.labels.order, l), value: o.orderNumber, mono: true },
          refund > 0 ? { label: L(M.labels.refund, l), value: money(refund, l) } : null,
        ]),
      },
      { type: 'section', body: compact<Rich>([refund > 0 ? L(M.cancellationAccepted.refund(money(refund, l)), l) : L(M.cancellationAccepted.noRefund, l), refund > 0 ? null : conditionsRich(c, l)]) },
    ],
    footerReason: orderFooter(l),
  };
  return render(spec, L(M.cancellationAccepted.subject(o.orderNumber), l));
}

/* ── H — Refund still pending (> 3 days) ─────────────────────────────────── */

export function refundPending(o: EmailOrder, e: EmailEdition, pendingCents: number, context?: AtelierMailContext | string): RenderedEmail {
  const c = ctxOf(context);
  const l = o.locale;
  const spec: EmailSpec = {
    locale: l,
    division: 'atelier',
    banner: c.banner,
    siteUrl: c.siteUrl,
    preheader: `${o.orderNumber} · ${money(pendingCents, l)}`,
    headline: L(M.refundPending.headline, l),
    greeting: greet(o.firstName, l),
    blocks: [
      { type: 'section', body: [L(M.refundPending.lead(money(pendingCents, l)), l)] },
      {
        type: 'facts',
        rows: [
          { label: L(M.labels.evening, l), value: e.title },
          { label: L(M.labels.order, l), value: o.orderNumber, mono: true },
          { label: L(M.labels.refund, l), value: money(pendingCents, l) },
        ],
      },
    ],
    footerReason: orderFooter(l),
  };
  return render(spec, L(M.refundPending.subject(o.orderNumber), l));
}

/* ── H — Refund completed (provider-confirmed only) ─────────────────────── */

export function refundConfirmation(
  o: EmailOrder,
  e: EmailEdition,
  refundedCents: number,
  opts: { totalRefundedCents?: number; partial?: boolean; context?: AtelierMailContext | string } = {},
): RenderedEmail {
  const c = ctxOf(opts.context);
  const l = o.locale;
  const total = opts.totalRefundedCents ?? refundedCents;
  const partial = opts.partial ?? total < (o.amountReceivedCents ?? o.totalCents);
  const spec: EmailSpec = {
    locale: l,
    division: 'atelier',
    banner: c.banner,
    siteUrl: c.siteUrl,
    preheader: `${money(refundedCents, l)} · ${o.orderNumber}`,
    headline: L(M.refunded.headline, l),
    greeting: greet(o.firstName, l),
    blocks: [
      { type: 'section', body: [L(M.refunded.lead(money(refundedCents, l), e.title), l)] },
      {
        type: 'facts',
        rows: compact<FactRow>([
          { label: L(M.labels.evening, l), value: e.title },
          { label: L(M.labels.order, l), value: o.orderNumber, mono: true },
          { label: L(M.labels.refund, l), value: money(refundedCents, l) },
          total !== refundedCents ? { label: L(M.labels.refundedSoFar, l), value: money(total, l) } : null,
        ]),
      },
      { type: 'section', body: [L(partial ? M.refunded.partial : M.refunded.full, l), L(M.refunded.timing, l)] },
    ],
    footerReason: orderFooter(l),
  };
  return render(spec, L(M.refunded.subject(o.orderNumber), l));
}

/* ── H — Refund failed: guest copy after an operator decision ───────────── */

export function refundFailed(o: EmailOrder, e: EmailEdition, context?: AtelierMailContext | string): RenderedEmail {
  const c = ctxOf(context);
  const l = o.locale;
  const spec: EmailSpec = {
    locale: l,
    division: 'atelier',
    banner: c.banner,
    siteUrl: c.siteUrl,
    preheader: `${o.orderNumber} · ${e.title}`,
    headline: L(M.refundFailed.headline, l),
    greeting: greet(o.firstName, l),
    blocks: [
      { type: 'section', body: [L(M.refundFailed.lead, l)] },
      { type: 'facts', rows: [{ label: L(M.labels.evening, l), value: e.title }, { label: L(M.labels.order, l), value: o.orderNumber, mono: true }] },
    ],
    footerReason: orderFooter(l),
  };
  return render(spec, L(M.refundFailed.subject(o.orderNumber), l));
}

/* ── E — Waitlist joined ─────────────────────────────────────────────────── */

export function waitlistJoined(name: string, l: Locale, editionTitle: string | null, context?: AtelierMailContext | string, edition?: Pick<EmailEdition, 'startsAt'> | null): RenderedEmail {
  const c = ctxOf(context);
  const subject = L(M.waitlistJoined.subject, l);
  const spec: EmailSpec = {
    locale: l,
    division: 'atelier',
    banner: c.banner,
    siteUrl: c.siteUrl,
    preheader: editionTitle ? `${L(M.labels.waitlistFor, l)} ${editionTitle}` : L(M.waitlistJoined.leadGeneral, l),
    headline: L(M.waitlistJoined.headline, l),
    greeting: greet(name, l),
    blocks: compact<EmailBlock>([
      { type: 'section', body: [editionTitle ? L(M.waitlistJoined.leadFor(editionTitle), l) : L(M.waitlistJoined.leadGeneral, l)] },
      editionTitle
        ? { type: 'facts', rows: compact<FactRow>([{ label: L(M.labels.waitlistFor, l), value: editionTitle }, edition ? { label: L(M.labels.date, l), value: longDate(edition.startsAt, l) } : null]) }
        : null,
      { type: 'section', body: [L(M.waitlistJoined.body, l)] },
    ]),
    footerReason: L(FOOTER_REASON.waitlist, l),
    help: 'reply',
  };
  return render(spec, subject);
}

/* ── F — Waitlist: seats free ────────────────────────────────────────────── */

export function waitlistOpening(name: string, l: Locale, e: EmailEdition, remaining: number, context?: AtelierMailContext | string): RenderedEmail {
  const c = ctxOf(context);
  const n = Math.max(0, Math.trunc(remaining));
  const day = longDate(e.startsAt, l);
  const eventUrl = absolute(`/atelier/events/${encodeURIComponent(e.slug)}`, c.siteUrl);
  const spec: EmailSpec = {
    locale: l,
    division: 'atelier',
    banner: c.banner,
    siteUrl: c.siteUrl,
    preheader: `${L(M.places(n), l)} · ${e.title} · ${day}`,
    headline: L(M.waitlistOpening.headline, l),
    greeting: greet(name, l),
    blocks: [
      { type: 'section', body: [L(M.waitlistOpening.lead(n, e.title, day), l)] },
      {
        type: 'facts',
        rows: [
          { label: L(M.labels.evening, l), value: e.title, detail: e.theme ?? undefined },
          { label: L(M.labels.date, l), value: day },
          { label: L(M.labels.times, l), value: timesValue(e, l) },
          { label: L(M.labels.seats, l), value: L(M.places(n), l) },
        ],
      },
      { type: 'section', body: [L(M.waitlistOpening.fairness, l)] },
      { type: 'actions', primary: { label: L(M.actions.bookNow, l), href: eventUrl } },
    ],
    footerReason: L(FOOTER_REASON.waitlist, l),
    help: 'reply',
  };
  return render(spec, L(M.waitlistOpening.subject(e.title), l));
}

/* ── F′ — General waitlist: the next evening (D-7) ───────────────────────── */

/**
 * To someone on the GENERAL waiting list, once: one evening is on sale with
 * free seats. Points at that evening; no seat is held.
 */
export function waitlistNextEvening(name: string, l: Locale, e: EmailEdition, remaining: number, context?: AtelierMailContext | string): RenderedEmail {
  const c = ctxOf(context);
  const n = Math.max(0, Math.trunc(remaining));
  const day = longDate(e.startsAt, l);
  const eventUrl = absolute(`/atelier/events/${encodeURIComponent(e.slug)}`, c.siteUrl);
  const spec: EmailSpec = {
    locale: l,
    division: 'atelier',
    banner: c.banner,
    siteUrl: c.siteUrl,
    preheader: `${e.title} · ${day} · ${L(M.places(n), l)}`,
    headline: L(M.waitlistNextEvening.headline, l),
    greeting: greet(name, l),
    blocks: [
      { type: 'section', body: [L(M.waitlistNextEvening.lead(n, e.title, day), l)] },
      {
        type: 'facts',
        rows: [
          { label: L(M.labels.evening, l), value: e.title, detail: e.theme ?? undefined },
          { label: L(M.labels.date, l), value: day },
          { label: L(M.labels.times, l), value: timesValue(e, l) },
          { label: L(M.labels.seats, l), value: L(M.places(n), l) },
        ],
      },
      { type: 'section', body: [L(M.waitlistOpening.fairness, l), L(M.waitlistNextEvening.once, l)] },
      { type: 'actions', primary: { label: L(M.actions.bookNow, l), href: eventUrl } },
    ],
    footerReason: L(FOOTER_REASON.waitlist, l),
    help: 'reply',
  };
  return render(spec, L(M.waitlistNextEvening.subject(e.title), l));
}

/* ── D — Private enquiry receipt ─────────────────────────────────────────── */

export interface EmailEnquiry {
  id?: string;
  kind: string;
  /** Localised label for `kind` (atelierCopy.private.kinds); falls back to the code. */
  kindLabel?: Localized;
  groupSize: number;
  preferredDate: string | null;
  name: string;
  email: string;
  phone: string | null;
  company: string | null;
  message: string;
  locale: Locale;
}

export function enquiryReceipt(q: EmailEnquiry, context?: AtelierMailContext | string, responsePromise?: Localized): RenderedEmail {
  const c = ctxOf(context);
  const l = q.locale;
  const kind = q.kindLabel ? L(q.kindLabel, l) : q.kind;
  const next: Rich[] = compact<Rich>([L(M.enquiry.next, l), responsePromise ? L(responsePromise, l) : null]);
  const spec: EmailSpec = {
    locale: l,
    division: 'atelier',
    banner: c.banner,
    siteUrl: c.siteUrl,
    preheader: `${kind} · ${L(M.persons(q.groupSize), l)}`,
    headline: L(M.enquiry.headline, l),
    greeting: greet(q.name, l),
    blocks: compact<EmailBlock>([
      { type: 'section', body: [L(M.enquiry.lead, l)] },
      {
        type: 'facts',
        rows: compact<FactRow>([
          { label: L(M.labels.kind, l), value: kind },
          { label: L(M.labels.groupSize, l), value: L(M.persons(q.groupSize), l) },
          q.preferredDate ? { label: L(M.labels.preferredDate, l), value: calendarDate(q.preferredDate, l) } : null,
          q.company ? { label: L(M.labels.company, l), value: q.company } : null,
        ]),
      },
      { type: 'note', body: L(M.enquiry.notReservation, l), tone: 'notice' },
      { type: 'section', label: L(M.section.nextSteps, l), body: next },
      contact.email ? { type: 'section', body: [[l === 'de' ? 'Direkt erreichen Sie uns unter ' : 'You can reach us directly at ', { text: contact.email, href: `mailto:${contact.email}` }, '.']] } : null,
    ]),
    footerReason: L(FOOTER_REASON.enquiry, l),
  };
  return render(spec, L(M.enquiry.subject, l));
}

/* ── I — Thank you (attendees who checked in) ───────────────────────────── */

export function thankYou(firstName: string, l: Locale, e: EmailEdition, context?: AtelierMailContext | string, feedbackUrl: string | undefined = ATELIER_FEEDBACK_URL): RenderedEmail {
  const c = ctxOf(context);
  const spec: EmailSpec = {
    locale: l,
    division: 'atelier',
    banner: c.banner,
    siteUrl: c.siteUrl,
    preheader: `${e.title} · ${longDate(e.startsAt, l)}`,
    headline: L(M.thankYou.headline, l),
    greeting: greet(firstName, l),
    blocks: compact<EmailBlock>([
      { type: 'section', body: [L(M.thankYou.lead(e.title), l)] },
      feedbackUrl ? { type: 'section', body: [L(M.thankYou.feedback, l)] } : null,
      feedbackUrl ? { type: 'actions', primary: { label: L(M.actions.feedback, l), href: feedbackUrl } } : null,
    ]),
    footerReason: [L(FOOTER_REASON.attended, l), L(FOOTER_REASON.transactional, l)],
    help: 'reply',
  };
  return render(spec, L(M.thankYou.subject, l));
}

/* ── J — Internal ────────────────────────────────────────────────────────── */

function internalSpec(headline: string, preheader: string, reason: string, rows: FactRow[], link: string, extra: EmailBlock[] = [], banner?: string): EmailSpec {
  return {
    locale: 'de',
    division: 'control',
    banner,
    preheader,
    headline,
    blocks: [
      { type: 'section', body: [reason] },
      { type: 'facts', rows: [{ label: 'Bereich', value: M.internal.division }, ...rows] },
      ...extra,
      { type: 'actions', primary: { label: M.actions.openInControl.de, href: link } },
      { type: 'note', body: M.internal.privacy },
    ],
    footerReason: FOOTER_REASON.internal.de,
    help: 'none',
  };
}

/** Team notification: initials only — no guest email, phone or message in the body (05 §5.5 J). Reply-To is the guest. */
export function enquiryNotification(q: EmailEnquiry, context?: AtelierMailContext | string): RenderedEmail {
  const c = ctxOf(context);
  const who = initials(q.name);
  const kind = q.kindLabel ? q.kindLabel.de : q.kind;
  const corporate = q.kind === 'corporate_atelier';
  const subject = corporate ? M.internal.corporateSubject(q.groupSize, who) : M.internal.enquirySubject(kind, q.groupSize, who);
  const ref = q.id ? q.id.slice(0, 8).toUpperCase() : null;
  const rows = compact<FactRow>([
    ref ? { label: 'Referenz', value: ref, mono: true } : null,
    { label: 'Art', value: kind },
    { label: 'Gäste', value: String(q.groupSize) },
    { label: 'Wunschtermin', value: q.preferredDate ? calendarDate(q.preferredDate, 'de') : '–' },
    { label: 'Gast', value: who },
    { label: 'Sprache', value: q.locale === 'en' ? 'Englisch – bitte auf Englisch antworten' : 'Deutsch' },
  ]);
  const spec = internalSpec(M.internal.enquiryHeadline, `${kind} · ${q.groupSize} Gäste · ${who}`, M.internal.enquiryReason, rows, EMAIL_LINKS.control.atelierEnquiries(c.siteUrl), [], c.banner);
  return render({ ...spec, siteUrl: c.siteUrl }, subject);
}

export function orderReview(orderNumber: string, reason: string, context?: AtelierMailContext | string): RenderedEmail {
  const c = ctxOf(context);
  const line = M.reviewReasons[reason] ?? reason;
  const spec = internalSpec(
    M.internal.reviewHeadline,
    `${orderNumber} · ${line}`,
    M.internal.reviewLead,
    [
      { label: 'Bestellung', value: orderNumber, mono: true },
      { label: 'Grund', value: line, detail: line === reason ? undefined : reason },
    ],
    EMAIL_LINKS.control.atelierOrder(orderNumber, c.siteUrl),
    [],
    c.banner,
  );
  return render({ ...spec, siteUrl: c.siteUrl }, M.internal.reviewSubject(orderNumber));
}

export interface InternalAlert {
  /** Order number, edition slug or another reference. */
  reference: string;
  /** Short title, e.g. "E-Mail unzustellbar". */
  title: string;
  /** One line: what happened and what is needed. */
  reason: string;
  priority?: 'P0' | 'P1' | 'P2' | 'P3';
  /** Control path or absolute https URL. */
  link?: string;
}

export function internalAlert(a: InternalAlert, context?: AtelierMailContext | string): RenderedEmail {
  const c = ctxOf(context);
  const link = a.link ? absolute(a.link, c.siteUrl) : EMAIL_LINKS.control.system(c.siteUrl);
  const spec = internalSpec(
    a.title,
    `${a.priority ? `${a.priority} · ` : ''}${a.reference} · ${a.reason}`,
    a.reason,
    compact<FactRow>([a.priority ? { label: 'Priorität', value: a.priority } : null, { label: 'Referenz', value: a.reference, mono: true }]),
    link,
    [],
    c.banner,
  );
  return render({ ...spec, siteUrl: c.siteUrl }, M.internal.alertSubject(a.title, a.reference));
}
