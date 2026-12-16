/**
 * ══════════════════════════════════════════════════════════════════════════
 * ATELIER ORDERS in Control — list, timeline, and edition profitability.
 *
 * Read-only views over the Atelier's own database. Nothing here — and no
 * screen built on it — can mark an order paid, re-run fulfilment or
 * overwrite a state: an order is paid only when Stripe's verified webhook
 * says so (`confirm_order_paid`), a refund is `succeeded` only when Stripe
 * confirms it (`record_refund`). The timeline shows each of those as the
 * record that proves it.
 *
 * Money is integer cents. Fees are shown as VERIFIED only when a provider
 * figure exists; otherwise they are absent (or, where an estimate is supplied,
 * labelled "estimated" and kept out of every verified total).
 * ══════════════════════════════════════════════════════════════════════════
 */

import { deliveryStatePresentation, kindLabel, type MailDto } from '@/lib/admin/communications';

export const ORDER_NUMBER = /^ATL-[0-9A-Z]{4}-[0-9A-Z]{4}$/;

export function isOrderNumber(value: unknown): value is string {
  return typeof value === 'string' && ORDER_NUMBER.test(value);
}

export const ORDER_STATUSES = ['pending', 'paid', 'requires_review', 'expired', 'cancelled', 'refund_pending', 'refunded', 'partially_refunded'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_STATUS_LABEL: Readonly<Record<string, { label: string; tone: string }>> = {
  pending: { label: 'In checkout', tone: 'progress' },
  paid: { label: 'Paid', tone: 'positive' },
  requires_review: { label: 'Needs review', tone: 'critical' },
  expired: { label: 'Expired', tone: 'muted' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
  refund_pending: { label: 'Refund pending', tone: 'caution' },
  refunded: { label: 'Refunded', tone: 'muted' },
  partially_refunded: { label: 'Partly refunded', tone: 'caution' },
};

export function orderStatusPresentation(status: string): { label: string; tone: string } {
  return ORDER_STATUS_LABEL[status] ?? { label: status, tone: 'neutral' };
}

/* ── Rows (explicit columns; no Stripe secret, no ticket code) ────────── */

export interface OrderRow {
  id: string;
  order_number: string;
  edition_id: string;
  quantity: number;
  unit_price_cents: number;
  total_cents: number;
  currency: string;
  vat_rate_bp: number;
  status: string;
  review_reason: string | null;
  hold_expires_at: string;
  livemode: boolean;
  first_name: string;
  last_name: string;
  email: string;
  locale: string;
  stripe_session_id: string | null;
  stripe_payment_intent: string | null;
  amount_received_cents: number | null;
  refunded_cents: number;
  paid_at: string | null;
  cancelled_at: string | null;
  reminder_sent_at: string | null;
  created_at: string;
  updated_at: string;
  /** Joined. */
  edition_title?: string | null;
  edition_starts_at?: string | null;
}

export interface TicketRow {
  id: string;
  seq: number;
  status: string;
  checked_in_at: string | null;
  checked_in_by: string | null;
  voided_at: string | null;
  void_reason: string | null;
  created_at: string;
}

export interface RefundRow {
  id: string;
  stripe_refund_id: string | null;
  amount_cents: number;
  status: string;
  reason: string | null;
  requested_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface CheckinRow {
  id: number | string;
  ticket_id: string | null;
  result: string;
  operator: string;
  at: string;
}

export interface OrderAuditRow {
  at: string;
  actor: string;
  action: string;
  detail: Record<string, unknown> | null;
}

export interface OrderOpsEventRow {
  id: string;
  event_type: string;
  origin: string;
  status: string;
  occurred_at: string;
  error_code: string | null;
  provider_ref: string | null;
}

/* ── List ─────────────────────────────────────────────────────────────── */

export interface OrderListItem {
  id: string;
  orderNumber: string;
  editionId: string;
  editionTitle: string | null;
  editionStartsAt: string | null;
  status: string;
  quantity: number;
  totalCents: number;
  receivedCents: number | null;
  refundedCents: number;
  /** "Gast A, D." — list label only. */
  guestLabel: string;
  createdAt: string;
  paidAt: string | null;
  livemode: boolean;
  reviewReason: string | null;
  /** A partially refunded order whose remainder may still be owed (A-10). */
  remainderCents: number;
}

export function guestLabel(first: string | null | undefined, last: string | null | undefined): string {
  const l = String(last ?? '').trim();
  const f = String(first ?? '').trim();
  if (!l && !f) return '—';
  if (!f) return l.slice(0, 60);
  if (!l) return `${f[0].toUpperCase()}.`;
  return `${l.slice(0, 60)}, ${f[0].toUpperCase()}.`;
}

export function remainderCents(row: Pick<OrderRow, 'status' | 'amount_received_cents' | 'refunded_cents'>): number {
  if (row.status !== 'partially_refunded') return 0;
  return Math.max(0, (row.amount_received_cents ?? 0) - (row.refunded_cents ?? 0));
}

export function toOrderListItem(row: OrderRow): OrderListItem {
  return {
    id: row.id,
    orderNumber: row.order_number,
    editionId: row.edition_id,
    editionTitle: row.edition_title ?? null,
    editionStartsAt: row.edition_starts_at ?? null,
    status: row.status,
    quantity: row.quantity,
    totalCents: row.total_cents,
    receivedCents: row.amount_received_cents,
    refundedCents: row.refunded_cents ?? 0,
    guestLabel: guestLabel(row.first_name, row.last_name),
    createdAt: row.created_at,
    paidAt: row.paid_at,
    livemode: row.livemode,
    reviewReason: row.review_reason,
    remainderCents: remainderCents(row),
  };
}

export interface OrderFilter {
  status: string | null;
  q: string;
}

export function parseOrderFilter(params: Record<string, string | string[] | undefined>): OrderFilter {
  const pick = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
  const status = pick(params.status);
  return {
    status: status === 'attention' || (ORDER_STATUSES as readonly string[]).includes(status) ? status : null,
    q: pick(params.q).replace(/[^\p{L}\p{N}@._\s-]/gu, ' ').trim().slice(0, 80),
  };
}

/** Orders that need a person: in review, or partially refunded with a remainder (A-10), or a refund pending. */
export function needsPerson(item: Pick<OrderListItem, 'status' | 'remainderCents'>): boolean {
  return item.status === 'requires_review' || item.status === 'refund_pending' || (item.status === 'partially_refunded' && item.remainderCents > 0);
}

export function applyOrderFilter(items: OrderListItem[], filter: OrderFilter): OrderListItem[] {
  const q = filter.q.toLowerCase();
  return items.filter((o) => {
    if (filter.status === 'attention' && !needsPerson(o)) return false;
    if (filter.status && filter.status !== 'attention' && o.status !== filter.status) return false;
    if (q && ![o.orderNumber, o.guestLabel, o.editionTitle ?? ''].some((v) => v.toLowerCase().includes(q))) return false;
    return true;
  });
}

/* ── Timeline ─────────────────────────────────────────────────────────── */

export interface OrderTimelineEntry {
  at: string;
  actor: string;
  title: string;
  detail?: string;
  tone: 'positive' | 'progress' | 'caution' | 'critical' | 'neutral' | 'muted';
}

export interface OrderTimelineInput {
  order: OrderRow;
  tickets: TicketRow[];
  refunds: RefundRow[];
  checkins: CheckinRow[];
  mails: MailDto[] | null;
  audit: OrderAuditRow[] | null;
  events: OrderOpsEventRow[] | null;
  formatCents: (cents: number) => string;
}

const REFUND_STATE: Readonly<Record<string, { title: string; tone: OrderTimelineEntry['tone'] }>> = {
  requested: { title: 'Refund requested (not yet sent to Stripe)', tone: 'caution' },
  pending: { title: 'Refund pending at Stripe', tone: 'progress' },
  succeeded: { title: 'Refund succeeded — confirmed by Stripe', tone: 'positive' },
  failed: { title: 'Refund failed at Stripe', tone: 'critical' },
  canceled: { title: 'Refund cancelled', tone: 'muted' },
};

/** Atelier audit actions (the database functions and lib/atelier/admin-actions.ts write these). */
const AUDIT_TITLE: Readonly<Record<string, string>> = {
  'order.paid': 'Recorded as paid by the verified webhook',
  'order.requires_review': 'Sent to review by the database',
  'refund.requested': 'Refund request recorded',
  'refund.retried': 'Refund retried (same idempotency key)',
  'refund.withdrawn': 'Refund request withdrawn',
  'refund.succeeded': 'Refund recorded as succeeded',
  'refund.failed': 'Refund recorded as failed',
  'refund.currency_mismatch': 'Refund refused: currency mismatch',
  'refund.regression_refused': 'A late refund event was refused (state never regresses)',
};

export function orderTimeline(input: OrderTimelineInput): OrderTimelineEntry[] {
  const { order: o, formatCents } = input;
  const out: OrderTimelineEntry[] = [];
  out.push({
    at: o.created_at,
    actor: 'app',
    title: 'Checkout created',
    detail: `${o.quantity} × ${formatCents(o.unit_price_cents)} = ${formatCents(o.total_cents)} · seats held until ${o.hold_expires_at.slice(11, 16)} UTC${o.stripe_session_id ? ` · session ${shortId(o.stripe_session_id)}` : ''}${o.livemode ? '' : ' · test mode'}`,
    tone: 'neutral',
  });
  if (o.paid_at) {
    const amount = o.amount_received_cents;
    const matches = amount !== null && amount === o.total_cents;
    out.push({
      at: o.paid_at,
      actor: 'stripe',
      title: o.status === 'requires_review' ? 'Payment received — held for review' : 'Payment verified (Stripe webhook)',
      detail: `${amount !== null ? formatCents(amount) : 'amount not recorded'}${amount !== null ? (matches ? ' · amount matches the order' : ' · amount DIFFERS from the order') : ''}${o.stripe_payment_intent ? ` · ${shortId(o.stripe_payment_intent)}` : ''}`,
      tone: o.status === 'requires_review' || (amount !== null && !matches) ? 'critical' : 'positive',
    });
  } else if (o.status === 'requires_review') {
    out.push({ at: o.updated_at, actor: 'stripe', title: 'Held for review', detail: o.review_reason ?? undefined, tone: 'critical' });
  }
  if (o.review_reason && o.status === 'requires_review') {
    out.push({ at: o.updated_at, actor: 'app', title: 'Review reason', detail: o.review_reason, tone: 'critical' });
  }
  const issued = input.tickets.slice().sort((a, b) => a.created_at.localeCompare(b.created_at));
  if (issued.length > 0) {
    out.push({ at: issued[0].created_at, actor: 'app', title: `${issued.length} ${issued.length === 1 ? 'ticket' : 'tickets'} issued`, detail: `for ${o.quantity} ${o.quantity === 1 ? 'seat' : 'seats'}${issued.length !== o.quantity ? ' · COUNT DIFFERS from the order' : ''}`, tone: issued.length === o.quantity ? 'positive' : 'critical' });
  }
  for (const t of issued) {
    if (t.voided_at) out.push({ at: t.voided_at, actor: 'app', title: `Ticket ${t.seq} voided`, detail: t.void_reason ?? undefined, tone: 'muted' });
  }
  const ticketSeq = new Map(input.tickets.map((t) => [t.id, t.seq]));
  for (const c of input.checkins) {
    const seq = c.ticket_id ? ticketSeq.get(c.ticket_id) : undefined;
    out.push({
      at: c.at,
      actor: 'door',
      title: c.result === 'admitted' ? `Ticket ${seq ?? '?'} checked in` : `Door scan: ${c.result.replace(/_/g, ' ')}`,
      detail: `by ${c.operator}`,
      tone: c.result === 'admitted' ? 'positive' : 'caution',
    });
  }
  for (const r of input.refunds) {
    out.push({ at: r.created_at, actor: r.requested_by ?? 'operator', title: `Refund of ${formatCents(r.amount_cents)} requested`, detail: r.reason ?? undefined, tone: 'caution' });
    if (r.status !== 'requested') {
      const s = REFUND_STATE[r.status] ?? { title: `Refund ${r.status}`, tone: 'neutral' as const };
      out.push({ at: r.updated_at, actor: 'stripe', title: s.title, detail: r.stripe_refund_id ? shortId(r.stripe_refund_id) : undefined, tone: s.tone });
    }
  }
  for (const m of input.mails ?? []) {
    const p = deliveryStatePresentation(m.state, m.status);
    out.push({
      at: m.createdAt,
      actor: 'mail',
      title: `${kindLabel(m.kind)} — ${p.label.toLowerCase()}`,
      detail: [m.stateSource === 'derived' ? 'state from send status (delivery not tracked yet)' : null, m.deliveredAt ? `delivered ${m.deliveredAt.slice(0, 16).replace('T', ' ')} UTC` : null, m.providerRef, m.lastError].filter(Boolean).join(' · ') || undefined,
      tone: p.tone,
    });
  }
  for (const a of input.audit ?? []) {
    out.push({ at: a.at, actor: a.actor, title: AUDIT_TITLE[a.action] ?? a.action, tone: 'neutral' });
  }
  for (const e of input.events ?? []) {
    out.push({ at: e.occurred_at, actor: e.origin, title: e.event_type, detail: [e.provider_ref ? shortId(e.provider_ref) : null, e.error_code].filter(Boolean).join(' · ') || undefined, tone: e.status === 'failed' || e.status === 'dead' ? 'critical' : 'neutral' });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

export function shortId(id: string): string {
  if (id.length <= 12) return id;
  const prefix = id.match(/^[a-z]{1,6}_/i)?.[0] ?? '';
  return `${prefix}…${id.slice(-4)}`;
}

export interface OrderTicketSummary {
  total: number;
  valid: number;
  checkedIn: number;
  void: number;
}

export function ticketSummary(tickets: TicketRow[]): OrderTicketSummary {
  return {
    total: tickets.length,
    valid: tickets.filter((t) => t.status === 'valid').length,
    checkedIn: tickets.filter((t) => t.status === 'checked_in').length,
    void: tickets.filter((t) => t.status === 'void').length,
  };
}

/* ── Edition profitability (04 §4.8) ──────────────────────────────────── */

export const COST_CATEGORIES = ['artist', 'dj', 'staff', 'materials', 'cleaning', 'marketing', 'venue_allocation', 'drinks_cogs', 'other'] as const;
export type CostCategory = (typeof COST_CATEGORIES)[number];

export const COST_CATEGORY_LABEL: Readonly<Record<CostCategory, string>> = {
  artist: 'Artist',
  dj: 'DJ',
  staff: 'Staff',
  materials: 'Materials',
  cleaning: 'Cleaning',
  marketing: 'Marketing',
  venue_allocation: 'Venue allocation',
  drinks_cogs: 'Drinks (cost of goods)',
  other: 'Other',
};

export interface EditionCostRow {
  id: string;
  category: string;
  kind: 'budget' | 'actual' | string;
  amount_cents: number;
  supplier: string | null;
  document_ref: string | null;
  entered_by: string;
  entered_at: string;
  note: string | null;
}

export interface ProfitabilityOrder {
  status: string;
  paidAt: string | null;
  amountReceivedCents: number | null;
  refunds: Array<{ status: string; amountCents: number }>;
}

/** A fee figure with its provenance. `estimated` is never added to a verified total. */
export type FeeFigure = { basis: 'verified'; cents: number; source: string } | { basis: 'estimated'; cents: number; source: string };

export interface Profitability {
  /** Payments Stripe verified (orders with a recorded `paid_at` and amount). */
  revenueCents: number;
  paidOrders: number;
  /** Refunds Stripe confirmed (`succeeded`). */
  refundsCents: number;
  /** Refunds asked for but not yet confirmed — shown, never subtracted. */
  refundsInFlightCents: number;
  /** Verified fees only; null when none is verified. */
  feesVerifiedCents: number | null;
  /** An estimate, when one is supplied; null otherwise. Never in `contributionCents`. */
  feesEstimatedCents: number | null;
  costsActualCents: number;
  costsBudgetCents: number;
  byCategory: Array<{ category: string; budgetCents: number; actualCents: number }>;
  /** revenue − refunds − verified fees − actual costs. */
  contributionCents: number;
  /** Contribution ÷ (revenue − refunds), or null when there is no net revenue. */
  marginRatio: number | null;
  /** What is missing for the figure to be complete. Empty = complete. */
  incomplete: string[];
}

const PAID_SIDE = new Set(['paid', 'partially_refunded', 'refunded', 'refund_pending', 'requires_review']);

export function editionProfitability(input: { orders: ProfitabilityOrder[]; costs: EditionCostRow[] | null; fees: FeeFigure | null }): Profitability {
  let revenue = 0;
  let paid = 0;
  let refunds = 0;
  let inFlight = 0;
  for (const o of input.orders) {
    // Revenue: money Stripe verified. An order in review whose money arrived counts as received
    // (it is on the account), but it is flagged in the incomplete list below.
    if (o.paidAt && o.amountReceivedCents !== null && PAID_SIDE.has(o.status)) {
      revenue += Math.max(0, Math.trunc(o.amountReceivedCents));
      paid += 1;
    }
    for (const r of o.refunds) {
      if (r.status === 'succeeded') refunds += Math.max(0, Math.trunc(r.amountCents));
      else if (r.status === 'requested' || r.status === 'pending') inFlight += Math.max(0, Math.trunc(r.amountCents));
    }
  }
  const costs = input.costs ?? [];
  const cats = new Map<string, { budgetCents: number; actualCents: number }>();
  let actual = 0;
  let budget = 0;
  for (const c of costs) {
    const cents = Math.max(0, Math.trunc(c.amount_cents));
    const entry = cats.get(c.category) ?? { budgetCents: 0, actualCents: 0 };
    if (c.kind === 'actual') {
      entry.actualCents += cents;
      actual += cents;
    } else if (c.kind === 'budget') {
      entry.budgetCents += cents;
      budget += cents;
    }
    cats.set(c.category, entry);
  }
  const verifiedFees = input.fees?.basis === 'verified' ? Math.max(0, Math.trunc(input.fees.cents)) : null;
  const estimatedFees = input.fees?.basis === 'estimated' ? Math.max(0, Math.trunc(input.fees.cents)) : null;
  const net = revenue - refunds;
  const contribution = net - (verifiedFees ?? 0) - actual;

  const incomplete: string[] = [];
  if (input.costs === null) incomplete.push('costs could not be read');
  else if (actual === 0) incomplete.push('no actual costs entered');
  if (verifiedFees === null) incomplete.push(estimatedFees !== null ? 'payment fees are estimated, not verified' : 'payment fees not verified yet');
  if (inFlight > 0) incomplete.push('refunds in flight');
  if (input.orders.some((o) => o.status === 'requires_review')) incomplete.push('orders in review');

  return {
    revenueCents: revenue,
    paidOrders: paid,
    refundsCents: refunds,
    refundsInFlightCents: inFlight,
    feesVerifiedCents: verifiedFees,
    feesEstimatedCents: estimatedFees,
    costsActualCents: actual,
    costsBudgetCents: budget,
    byCategory: COST_CATEGORIES.filter((c) => cats.has(c))
      .map((c) => ({ category: c as string, ...cats.get(c)! }))
      .concat(Array.from(cats.entries()).filter(([c]) => !(COST_CATEGORIES as readonly string[]).includes(c)).map(([category, v]) => ({ category, ...v }))),
    contributionCents: contribution,
    marginRatio: net > 0 ? contribution / net : null,
    incomplete,
  };
}
