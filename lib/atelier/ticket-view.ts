/**
 * ══════════════════════════════════════════════════════════════════════════
 * The ticket page's view of one order — pure, so every state is tested.
 *
 * Input is the LIVE record (order, edition, tickets) the page reads on every
 * request; nothing here is cached or copied from the email. A ticket shows a
 * scannable QR code only while it can actually be used at the door:
 *
 *   ticket valid   + order paid / partially refunded / refund pending
 *                  + evening not cancelled                         → valid (QR)
 *   ticket checked_in                                              → checked in
 *   ticket void    + order refunded / partially refunded / pending → refunded
 *   anything else (cancelled evening, voided ticket, an order in a
 *   state that never carries tickets)                              → cancelled
 *
 * An order with no tickets at all (pending, expired, held for review) has no
 * ticket page: the caller answers with the same not-found as for a bad token.
 * ══════════════════════════════════════════════════════════════════════════
 */
import { buildEventIcs } from './ics';
import type { Localized, OrderStatus } from './types';
import { ATELIER_VENUE, venueLine } from './venue';

export type TicketState = 'valid' | 'checked_in' | 'refunded' | 'cancelled';

/** The states the staging preview's demo ticket can show (/atelier/tickets/demo?state=…). */
export const PREVIEW_TICKET_STATES = ['valid', 'checked_in', 'refunded', 'cancelled'] as const;
export type PreviewTicketState = (typeof PREVIEW_TICKET_STATES)[number];

export interface TicketRecord {
  order: { id: string; order_number: string; status: OrderStatus; quantity: number };
  edition: {
    slug: string;
    title_de: string;
    title_en: string | null;
    theme_de: string | null;
    theme_en: string | null;
    doors_at: string;
    starts_at: string;
    ends_at: string;
    status: string;
    updated_at: string | null;
  };
  tickets: Array<{ seq: number; code: string; status: 'valid' | 'checked_in' | 'void'; checked_in_at: string | null }>;
}

export interface TicketView {
  seq: number;
  code: string;
  state: TicketState;
  checkedInAt: string | null;
  /** True only for `valid`: no other state may carry a QR code. */
  scannable: boolean;
}

export interface TicketPageView {
  orderId: string;
  orderNumber: string;
  quantity: number;
  /** Staging preview demonstration (lib/atelier/preview.ts). Never true with a database. */
  demo: boolean;
  edition: {
    slug: string;
    title: Localized;
    theme: Localized | null;
    doorsAt: string;
    startsAt: string;
    endsAt: string;
    cancelled: boolean;
    /** Calendar SEQUENCE: grows with every change of the evening. */
    sequence: number;
  };
  tickets: TicketView[];
}

const REFUND_STATES: OrderStatus[] = ['refunded', 'partially_refunded', 'refund_pending'];
const HOLDS_SEATS: OrderStatus[] = ['paid', 'partially_refunded', 'refund_pending'];

export function ticketState(
  ticket: Pick<TicketRecord['tickets'][number], 'status'>,
  orderStatus: OrderStatus,
  editionStatus: string,
): TicketState {
  if (ticket.status === 'checked_in') return 'checked_in';
  if (ticket.status === 'void') return REFUND_STATES.includes(orderStatus) ? 'refunded' : 'cancelled';
  if (editionStatus === 'cancelled') return 'cancelled';
  if (HOLDS_SEATS.includes(orderStatus)) return 'valid';
  // A valid ticket on an order that no longer holds seats is never shown as usable.
  return orderStatus === 'refunded' ? 'refunded' : 'cancelled';
}

function loc(de: string, en: string | null): Localized {
  return { de, en: en || de };
}

export function toTicketPageView(record: TicketRecord, demo = false): TicketPageView | null {
  const tickets = [...record.tickets].sort((a, b) => a.seq - b.seq);
  if (tickets.length === 0) return null;
  const e = record.edition;
  const updated = e.updated_at ? Date.parse(e.updated_at) : NaN;
  return {
    orderId: record.order.id,
    orderNumber: record.order.order_number,
    quantity: record.order.quantity,
    demo,
    edition: {
      slug: e.slug,
      title: loc(e.title_de, e.title_en),
      theme: e.theme_de ? loc(e.theme_de, e.theme_en) : null,
      doorsAt: e.doors_at,
      startsAt: e.starts_at,
      endsAt: e.ends_at,
      cancelled: e.status === 'cancelled',
      sequence: Number.isFinite(updated) ? Math.floor(updated / 1000) % 2_000_000_000 : 0,
    },
    tickets: tickets.map((t) => {
      const state = ticketState(t, record.order.status, e.status);
      return { seq: t.seq, code: t.code, state, checkedInAt: t.checked_in_at, scannable: state === 'valid' };
    }),
  };
}

/** The calendar file for the page: the EVENT only — no name, no email, no ticket code. */
export function ticketIcs(view: TicketPageView, pageUrl: string | undefined, now: Date, locale: 'de' | 'en' = 'de'): string {
  const usable = view.tickets.some((t) => t.state === 'valid' || t.state === 'checked_in');
  return buildEventIcs({
    orderId: view.orderId,
    title: `${view.edition.title[locale]} · BoLaGio Atelier`,
    description: view.edition.theme?.[locale],
    startsAt: view.edition.startsAt,
    endsAt: view.edition.endsAt,
    location: `${ATELIER_VENUE.name}, ${venueLine}`,
    url: pageUrl,
    stamp: now,
    sequence: view.edition.sequence,
    cancelled: view.edition.cancelled || !usable,
  });
}
