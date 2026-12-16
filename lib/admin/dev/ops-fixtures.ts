/**
 * ══════════════════════════════════════════════════════════════════════════
 * OPERATIONS-PLATFORM FIXTURES — demonstration only, never production truth.
 *
 * For Control's `fixture` and `preview` modes (lib/admin/config.ts), the
 * screens WP-C adds: enquiries, incidents, inbound events, communications,
 * Atelier orders and edition costs. Same rules as lib/admin/dev/fixtures.ts
 * and lib/ops/preview.ts:
 *
 *   - people are "Demo"/"Beispiel" names at example.invalid (a reserved
 *     domain that can never receive mail); no real guest appears;
 *   - references are visibly demonstrative (ENQ-VRSC-…, ATL-DEMO-…);
 *   - times are relative to `now`, so nothing goes stale;
 *   - incident titles and inbound/communication rows carry the preview label;
 *   - every screen that shows these also shows "Preview · demo data".
 *
 * Rows are the same snake_case shapes the tables return, so the pure mappers
 * (lib/admin/enquiries.ts, communications.ts, inbound.ts, atelier-orders.ts)
 * are exercised by the demo exactly as by a real database.
 *
 * Import-free apart from types and other pure demo modules.
 * ══════════════════════════════════════════════════════════════════════════
 */

import type { EnquiryAuditRow, EnquiryNoteRow, EnquiryOpsEventRow, EnquiryRow } from '@/lib/admin/enquiries';
import type { AtelierMailRow, CoreMailRow } from '@/lib/admin/communications';
import type { AtelierStripeEventRow, IntegrationEventInboundRow, MailEventInboundRow, PaymentEventInboundRow } from '@/lib/admin/inbound';
import type { CheckinRow, EditionCostRow, FeeFigure, OrderAuditRow, OrderOpsEventRow, OrderRow, RefundRow, TicketRow } from '@/lib/admin/atelier-orders';
import type { IncidentRow } from '@/lib/ops/incidents';
import { PREVIEW_LABEL, previewIncidents } from '@/lib/ops/preview';
import { previewAdminEditions } from '@/lib/atelier/preview';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const TAG = `${PREVIEW_LABEL.de} / ${PREVIEW_LABEL.en}`;

const ago = (now: Date, ms: number) => new Date(now.getTime() - ms).toISOString();
const ahead = (now: Date, ms: number) => new Date(now.getTime() + ms).toISOString();

/* ── Enquiries ────────────────────────────────────────────────────────── */

interface EnquirySeed {
  n: number;
  division: 'residences' | 'galerie';
  kind: string;
  status: EnquiryRow['status'];
  received: number;
  name: string;
  summary: string;
  details: Record<string, unknown>;
  owner?: string;
  followUp?: number;
  lostReason?: string;
  outcomeRef?: string;
  locale?: 'de' | 'en';
  artwork?: string;
}

const OWNER = 'demo.operator@example.invalid';

const ENQUIRY_SEEDS: EnquirySeed[] = [
  { n: 1, division: 'residences', kind: 'stay-enquiry', status: 'new', received: 2 * HOUR, name: 'Clara Beispiel', summary: 'Längerer Aufenthalt · 29 Nächte im Juni · 1 Gast', details: { stay: { arrival: '2027-06-01', departure: '2027-06-30', nights: 29, guests: 1 }, message: 'Beispielnachricht der Vorschau.' }, followUp: 22 * HOUR },
  { n: 2, division: 'residences', kind: 'business-enquiry', status: 'in_progress', received: 3 * DAY, name: 'Demo Firmengast', summary: 'Firmenaufenthalt · 3 Monate ab Juli · Beispiel GmbH', details: { company: 'Beispiel GmbH', timing: '3-months', request: 'consultation' }, owner: OWNER, followUp: -20 * HOUR },
  { n: 3, division: 'galerie', kind: 'gallery-artwork-enquiry', status: 'offer_sent', received: 6 * DAY, name: 'Demo Sammlerin', summary: 'Kaufinteresse · „Beispielwerk“', details: { intent: 'purchase', artwork: 'Beispielwerk' }, owner: OWNER, followUp: -2 * DAY, artwork: 'beispielwerk', locale: 'en' },
  { n: 4, division: 'residences', kind: 'booking-request', status: 'new', received: 30 * MIN, name: 'Demo Gast', summary: 'Buchungsanfrage · 2 Nächte im März · 2 Gäste', details: { stay: { arrival: '2027-03-10', departure: '2027-03-12', nights: 2, guests: 2 }, preferredPayment: 'transfer' } },
  { n: 5, division: 'residences', kind: 'rental-enquiry', status: 'won', received: 12 * DAY, name: 'Demo Mieter', summary: 'Langzeitmiete · ab Juli · Besichtigung', details: { interest: 'long-term-residential', desiredStart: '2027-07-01' }, owner: OWNER, outcomeRef: 'BLG-DEMO-0042' },
  { n: 6, division: 'galerie', kind: 'gallery-enquiry', status: 'lost', received: 20 * DAY, name: 'Demo Besucher', summary: 'Frage zur Ausstellung', details: { intent: 'question' }, owner: OWNER, lostReason: 'no_answer' },
  { n: 7, division: 'residences', kind: 'message', status: 'spam', received: 9 * DAY, name: 'Demo Spam', summary: 'Nachricht ohne Bezug', details: {} },
];

const ref = (n: number) => `ENQ-VRSC-${String(n).padStart(4, '0')}`;
const enquiryId = (n: number) => `00000000-0000-4000-8000-0000000e${String(n).padStart(4, '0')}`;

export function demoEnquiries(now: Date): EnquiryRow[] {
  return ENQUIRY_SEEDS.map((s) => ({
    id: enquiryId(s.n),
    reference: ref(s.n),
    division: s.division,
    kind: s.kind,
    status: s.status,
    received_at: ago(now, s.received),
    locale: s.locale ?? 'de',
    name: s.name,
    email: `${s.name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.invalid`,
    phone: null,
    details: s.details,
    summary: s.summary,
    artwork_slug: s.artwork ?? null,
    owner_operator: s.owner ?? null,
    follow_up_at: s.followUp === undefined ? null : ahead(now, s.followUp),
    outcome_ref: s.outcomeRef ?? null,
    lost_reason: s.lostReason ?? null,
    correlation_id: `00000000-0000-4000-8000-0000000c${String(s.n).padStart(4, '0')}`,
    updated_at: ago(now, Math.max(0, s.received - HOUR)),
  }));
}

export function demoEnquiryNotes(now: Date, enquiry: EnquiryRow): EnquiryNoteRow[] {
  const n = ENQUIRY_SEEDS.find((s) => ref(s.n) === enquiry.reference);
  if (!n || !n.owner) return [];
  return [
    { id: `${enquiry.id.slice(0, -4)}a001`, enquiry_id: enquiry.id, author: OWNER, body: `Rückruf vereinbart. (${TAG})`, created_at: ago(now, n.received - 40 * MIN) },
  ];
}

export function demoEnquiryAudit(now: Date, enquiry: EnquiryRow): EnquiryAuditRow[] {
  const n = ENQUIRY_SEEDS.find((s) => ref(s.n) === enquiry.reference);
  if (!n) return [];
  const rows: EnquiryAuditRow[] = [];
  if (n.owner) rows.push({ id: `${n.n}-a`, action: 'enquiry.assign', outcome: 'ok', operator_email: OWNER, detail: { from: null, to: n.owner }, created_at: ago(now, n.received - 30 * MIN) });
  if (n.status !== 'new') rows.push({ id: `${n.n}-s`, action: 'enquiry.status', outcome: 'ok', operator_email: OWNER, detail: { from: 'new', to: n.status, lost_reason: n.lostReason ?? null, outcome_ref: n.outcomeRef ?? null }, created_at: ago(now, n.received - 3 * HOUR) });
  if (n.followUp !== undefined && n.owner) rows.push({ id: `${n.n}-f`, action: 'enquiry.follow_up', outcome: 'ok', operator_email: OWNER, detail: { from: null, to: ahead(now, n.followUp).slice(0, 16).replace('T', ' ') }, created_at: ago(now, n.received - 3 * HOUR - MIN) });
  return rows;
}

export function demoEnquiryEvents(now: Date, enquiry: EnquiryRow): EnquiryOpsEventRow[] {
  const n = ENQUIRY_SEEDS.find((s) => ref(s.n) === enquiry.reference);
  if (!n || n.followUp === undefined || n.followUp > 0 || !['new', 'in_progress', 'offer_sent'].includes(n.status)) return [];
  return [{ id: `${enquiry.id.slice(0, -4)}b001`, event_type: 'enquiry.sla_due', origin: 'cron', status: 'ok', occurred_at: ahead(now, n.followUp + 5 * MIN), error_code: null }];
}

/* ── The core mail ledger ─────────────────────────────────────────────── */

export function demoCoreMails(now: Date): CoreMailRow[] {
  const rows: CoreMailRow[] = [];
  const base = (over: Partial<CoreMailRow> & Pick<CoreMailRow, 'id' | 'reference' | 'kind' | 'status' | 'created_at'>): CoreMailRow => ({
    locale: 'de',
    destination_masked: null,
    retryable: true,
    attempts: 1,
    max_attempts: 8,
    provider_message_id: null,
    last_error: null,
    sent_at: null,
    division: null,
    delivery_state: null,
    delivered_at: null,
    last_event_at: null,
    ...over,
  });
  for (const s of ENQUIRY_SEEDS) {
    const at = ago(now, s.received - 5_000);
    const email = `${s.name[0].toLowerCase()}***@example.invalid`;
    const n = String(s.n).padStart(4, '0');
    const ackState = s.n === 3 ? 'bounced' : s.n === 4 ? 'accepted' : s.n === 7 ? 'suppressed' : 'delivered';
    rows.push(base({ id: `00000000-0000-4000-8000-0000000d${n}`, reference: ref(s.n), kind: 'enquiry_ack', status: ackState === 'suppressed' ? 'suppressed' : 'sent', created_at: at, sent_at: ackState === 'suppressed' ? null : at, locale: s.locale ?? 'de', destination_masked: email, division: s.division, delivery_state: ackState, delivered_at: ackState === 'delivered' ? ago(now, s.received - 11_000) : null, last_event_at: ago(now, s.received - 11_000), provider_message_id: ackState === 'suppressed' ? null : `re_demo${n}ack0000`, last_error: ackState === 'bounced' ? `Demo bounce (${TAG})` : null }));
    rows.push(base({ id: `00000000-0000-4000-8000-0000000f${n}`, reference: ref(s.n), kind: 'enquiry_notify', status: 'sent', created_at: at, sent_at: at, division: s.division, delivery_state: 'delivered', delivered_at: ago(now, s.received - 9_000), last_event_at: ago(now, s.received - 9_000), provider_message_id: `re_demo${n}ntf0000` }));
  }
  rows.push(base({ id: '00000000-0000-4000-8000-0000000d9001', reference: 'BLG-DEMO-0042', kind: 'booking_confirmation', status: 'sent', created_at: ago(now, 26 * HOUR), sent_at: ago(now, 26 * HOUR), destination_masked: 'd***@example.invalid', division: 'residences', delivery_state: 'delivered', delivered_at: ago(now, 26 * HOUR - 8_000), provider_message_id: 're_demo9001conf000' }));
  rows.push(base({ id: '00000000-0000-4000-8000-0000000d9002', reference: 'BLG-DEMO-0043', kind: 'prearrival', status: 'failed', retryable: false, attempts: 8, created_at: ago(now, 5 * HOUR), destination_masked: 'g***@example.invalid', division: 'residences', delivery_state: 'dead', last_error: `Demo: retries exhausted (${TAG})` }));
  rows.push(base({ id: '00000000-0000-4000-8000-0000000d9003', reference: 'BLG-DEMO-0044', kind: 'checkin', status: 'pending', attempts: 0, created_at: ago(now, 4 * MIN), destination_masked: 'h***@example.invalid', division: 'residences', delivery_state: 'queued' }));
  return rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/* ── Incidents ────────────────────────────────────────────────────────── */

export function demoIncidents(now: Date): IncidentRow[] {
  const blank = { acknowledged_by: null, acknowledged_at: null, resolved_by: null, resolved_at: null, resolution_note: null, verification: null };
  return [
    {
      ...blank,
      id: '00000000-0000-4000-8000-0000000000a3',
      dedupe_key: 'recon:money_without_order:pi_demo_0001',
      priority: 'P0',
      title: `${TAG}: money without order (Stripe · Atelier)`,
      division: 'atelier',
      subject_ref: 'ATL-DEMO-1005',
      opened_at: ago(now, 35 * MIN),
      last_seen_at: ago(now, 5 * MIN),
      occurrences: 7,
    },
    ...previewIncidents(now),
    {
      ...blank,
      id: '00000000-0000-4000-8000-0000000000a4',
      dedupe_key: 'enquiry:sla:ENQ-VRSC-0003',
      priority: 'P2',
      title: `${TAG}: enquiry past its follow-up date`,
      division: 'galerie',
      subject_ref: 'ENQ-VRSC-0003',
      opened_at: ago(now, 2 * DAY),
      last_seen_at: ago(now, 5 * MIN),
      occurrences: 570,
    },
    {
      id: '00000000-0000-4000-8000-0000000000a5',
      dedupe_key: 'alert:PREVIEW_WEBHOOK_BACKLOG',
      priority: 'P1',
      title: `${TAG}: payment webhook backlog`,
      division: 'residences',
      subject_ref: null,
      opened_at: ago(now, 3 * DAY),
      last_seen_at: ago(now, 3 * DAY - 40 * MIN),
      occurrences: 9,
      acknowledged_by: 'demo.operator@example.invalid',
      acknowledged_at: ago(now, 3 * DAY - 10 * MIN),
      resolved_by: 'system',
      resolved_at: ago(now, 3 * DAY - 45 * MIN),
      resolution_note: 'Condition no longer observed.',
      verification: `auto: condition clear (${TAG})`,
    },
  ];
}

/* ── Inbound events ───────────────────────────────────────────────────── */

export function demoInbound(now: Date): {
  payments: PaymentEventInboundRow[];
  beds24: IntegrationEventInboundRow[];
  mailCore: MailEventInboundRow[];
  stripeAtelier: AtelierStripeEventRow[];
  mailAtelier: MailEventInboundRow[];
} {
  return {
    payments: [
      { id: 'p-demo-1', provider: 'stripe', provider_event_id: 'evt_demo_00000000res1', event_type: 'checkout.session.completed', verification: 'verified', status: 'processed', attempts: 1, reference: 'BLG-DEMO-0042', received_at: ago(now, 26 * HOUR), processed_at: ago(now, 26 * HOUR - 2_000) },
      { id: 'p-demo-2', provider: 'paypal', provider_event_id: 'WH-DEMO-0000000002', event_type: 'PAYMENT.CAPTURE.COMPLETED', verification: 'verified', status: 'pending', attempts: 0, reference: 'BLG-DEMO-0043', received_at: ago(now, 3 * MIN), processed_at: null },
      { id: 'p-demo-3', provider: 'paypal', provider_event_id: 'WH-DEMO-0000000003', event_type: 'PAYMENT.CAPTURE.REFUNDED', verification: 'failed', status: 'failed', attempts: 1, reference: null, received_at: ago(now, 7 * HOUR), processed_at: null },
    ],
    beds24: [
      { id: '00000000-0000-4000-8000-0000000b2401', provider: 'beds24', event_type: 'booking.modified', external_id: '90000001', status: 'processed', received_at: ago(now, 40 * MIN), processed_at: ago(now, 39 * MIN) },
      { id: '00000000-0000-4000-8000-0000000b2402', provider: 'beds24', event_type: 'booking.new', external_id: '90000002', status: 'processed', received_at: ago(now, 5 * HOUR), processed_at: ago(now, 5 * HOUR - MIN) },
    ],
    mailCore: [
      { id: 'evt_demo_resend_core_1', type: 'email.delivered', provider_message_id: 're_demo0001ack0000', received_at: ago(now, 2 * HOUR - 11_000), applied: true },
      { id: 'evt_demo_resend_core_2', type: 'email.bounced', provider_message_id: 're_demo0003ack0000', received_at: ago(now, 6 * DAY - 11_000), applied: true },
      { id: 'evt_demo_resend_core_3', type: 'email.opened', provider_message_id: 're_demo0001ack0000', received_at: ago(now, 90 * MIN), applied: false },
    ],
    stripeAtelier: [
      { event_id: 'evt_demo_atelier_000001', type: 'checkout.session.completed', livemode: false, status: 'processed', attempts: 1, received_at: ago(now, 2 * DAY), updated_at: ago(now, 2 * DAY - 1_000) },
      { event_id: 'evt_demo_atelier_000002', type: 'charge.refunded', livemode: false, status: 'processed', attempts: 1, received_at: ago(now, 20 * HOUR), updated_at: ago(now, 20 * HOUR - 1_000) },
      { event_id: 'evt_demo_atelier_000003', type: 'checkout.session.completed', livemode: false, status: 'failed', attempts: 3, received_at: ago(now, 35 * MIN), updated_at: ago(now, 30 * MIN) },
    ],
    mailAtelier: [{ id: 'evt_demo_resend_atl_1', type: 'email.delivered', provider_message_id: 're_demoatl1001conf', received_at: ago(now, 2 * DAY - 9_000), applied: true }],
  };
}

/* ── Atelier: orders, tickets, refunds, mail, costs ───────────────────── */

interface OrderSeed {
  n: number;
  edition: 0 | 1;
  quantity: number;
  status: OrderRow['status'];
  guest: string;
  hoursAgo: number;
  refunded?: number;
  review?: string;
  checkedIn?: number;
}

const ORDER_SEEDS: OrderSeed[] = [
  // The same four the Atelier preview shows (lib/atelier/preview.ts), plus three states worth reviewing.
  { n: 1001, edition: 0, quantity: 2, status: 'paid', guest: 'A', hoursAgo: 48 },
  { n: 1002, edition: 0, quantity: 4, status: 'paid', guest: 'B', hoursAgo: 24 },
  { n: 1003, edition: 0, quantity: 1, status: 'expired', guest: 'C', hoursAgo: 24 },
  { n: 1004, edition: 1, quantity: 3, status: 'paid', guest: 'D', hoursAgo: 24 },
  { n: 1005, edition: 0, quantity: 2, status: 'requires_review', guest: 'E', hoursAgo: 1, review: 'edition_not_published' },
  { n: 1006, edition: 1, quantity: 2, status: 'partially_refunded', guest: 'F', hoursAgo: 72, refunded: 1 },
  { n: 1007, edition: 1, quantity: 1, status: 'refunded', guest: 'G', hoursAgo: 96, refunded: 1 },
];

const orderId = (n: number) => `00000000-0000-4000-8000-0000000b${n}`;

export function demoOrders(now: Date): OrderRow[] {
  const editions = previewAdminEditions(now).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  return ORDER_SEEDS.map((s) => {
    const e = editions[s.edition];
    const created = ago(now, s.hoursAgo * HOUR);
    const paid = s.status !== 'expired' && s.status !== 'pending';
    const total = e.priceCents * s.quantity;
    return {
      id: orderId(s.n),
      order_number: `ATL-DEMO-${s.n}`,
      edition_id: e.id,
      quantity: s.quantity,
      unit_price_cents: e.priceCents,
      total_cents: total,
      currency: 'EUR',
      vat_rate_bp: 0,
      status: s.status,
      review_reason: s.review ?? null,
      hold_expires_at: new Date(Date.parse(created) + 15 * MIN).toISOString(),
      livemode: false,
      first_name: 'Demo',
      last_name: `Gast ${s.guest}`,
      email: `demo-${s.guest.toLowerCase()}@example.invalid`,
      locale: 'de',
      stripe_session_id: `cs_test_demo${s.n}000000`,
      stripe_payment_intent: paid ? `pi_test_demo${s.n}000000` : null,
      amount_received_cents: paid ? total : null,
      refunded_cents: s.refunded ? e.priceCents * s.refunded : 0,
      paid_at: paid ? new Date(Date.parse(created) + 3 * MIN).toISOString() : null,
      cancelled_at: null,
      reminder_sent_at: null,
      created_at: created,
      updated_at: new Date(Date.parse(created) + (s.refunded ? 20 * HOUR : 3 * MIN)).toISOString(),
      edition_title: e.titleDe,
      edition_starts_at: e.startsAt,
    };
  });
}

export function demoOrderDetail(now: Date, orderNumber: string): {
  order: OrderRow;
  tickets: TicketRow[];
  refunds: RefundRow[];
  checkins: CheckinRow[];
  mails: AtelierMailRow[];
  audit: OrderAuditRow[];
  events: OrderOpsEventRow[];
} | null {
  const order = demoOrders(now).find((o) => o.order_number === orderNumber);
  if (!order) return null;
  const seed = ORDER_SEEDS.find((s) => `ATL-DEMO-${s.n}` === orderNumber)!;
  const paidAt = order.paid_at;
  const issued = paidAt && order.status !== 'requires_review';
  const tickets: TicketRow[] = issued
    ? Array.from({ length: order.quantity }, (_, i) => {
        const voided = seed.refunded !== undefined && i >= order.quantity - seed.refunded;
        return {
          id: `${order.id.slice(0, -4)}t${String(i + 1).padStart(3, '0')}`,
          seq: i + 1,
          status: voided ? 'void' : 'valid',
          checked_in_at: null,
          checked_in_by: null,
          voided_at: voided ? order.updated_at : null,
          void_reason: voided ? 'refund_succeeded' : null,
          created_at: new Date(Date.parse(paidAt) + 400).toISOString(),
        };
      })
    : [];
  const refunds: RefundRow[] = seed.refunded
    ? [{ id: `${order.id.slice(0, -4)}r001`, stripe_refund_id: `re_test_demo${seed.n}000`, amount_cents: order.refunded_cents, status: 'succeeded', reason: `Demo-Erstattung (${TAG})`, requested_by: 'demo.operator@example.invalid', created_at: new Date(Date.parse(order.updated_at) - 20 * MIN).toISOString(), updated_at: order.updated_at }]
    : [];
  const mails: AtelierMailRow[] = [];
  const mail = (k: string, at: string, state: string, i: number): AtelierMailRow => ({ id: `${order.id.slice(0, -4)}m${String(i).padStart(3, '0')}`, kind: k, order_id: order.id, status: state === 'queued' ? 'pending' : 'sent', attempts: state === 'queued' ? 0 : 1, provider_id: null, last_error: null, created_at: at, sent_at: state === 'queued' ? null : at, delivery_state: state, provider_message_id: state === 'queued' ? null : `re_demoatl${seed.n}m${i}0`, delivered_at: state === 'delivered' ? new Date(Date.parse(at) + 6_000).toISOString() : null, last_event_at: state === 'queued' ? null : new Date(Date.parse(at) + 6_000).toISOString(), order_number: orderNumber });
  if (issued) mails.push(mail('order_confirmation', new Date(Date.parse(paidAt!) + 1_000).toISOString(), 'delivered', 1));
  if (order.status === 'requires_review') {
    mails.push(mail('payment_received_pending', new Date(Date.parse(paidAt!) + 1_000).toISOString(), 'accepted', 1));
    mails.push(mail('order_review', new Date(Date.parse(paidAt!) + 1_000).toISOString(), 'delivered', 2));
  }
  if (seed.refunded) mails.push(mail('refund_confirmation', order.updated_at, 'delivered', 3));
  const audit: OrderAuditRow[] = [];
  if (paidAt) audit.push({ at: paidAt, actor: 'stripe-webhook', action: order.status === 'requires_review' ? 'order.requires_review' : 'order.paid', detail: { preview: true } });
  const checkins: CheckinRow[] = [];
  const events: OrderOpsEventRow[] = paidAt ? [{ id: `${order.id.slice(0, -4)}e001`, event_type: 'payment.verified', origin: 'stripe', status: order.status === 'requires_review' ? 'failed' : 'ok', occurred_at: paidAt, error_code: order.status === 'requires_review' ? 'EDITION_NOT_PUBLISHED' : null, provider_ref: `evt_test_demo${seed.n}` }] : [];
  return { order, tickets, refunds, checkins, mails, audit, events };
}

export function demoAtelierMails(now: Date): AtelierMailRow[] {
  return demoOrders(now)
    .flatMap((o) => demoOrderDetail(now, o.order_number)?.mails ?? [])
    .concat([
      { id: '00000000-0000-4000-8000-0000000a9001', kind: 'reminder', order_id: orderId(1002), status: 'failed', attempts: 8, provider_id: null, last_error: `Demo: retries exhausted (${TAG})`, created_at: ago(now, 3 * HOUR), sent_at: null, delivery_state: 'dead', provider_message_id: null, delivered_at: null, last_event_at: null, order_number: 'ATL-DEMO-1002' },
      { id: '00000000-0000-4000-8000-0000000a9002', kind: 'waitlist_opening', order_id: null, status: 'pending', attempts: 0, provider_id: null, last_error: null, created_at: ago(now, 6 * MIN), sent_at: null, delivery_state: 'queued', provider_message_id: null, delivered_at: null, last_event_at: null, order_number: null },
    ])
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/** Budget and actual costs for the first demo evening; budget only for the second. Round demo figures, labelled. */
export function demoEditionCosts(now: Date, editionId: string): EditionCostRow[] {
  const editions = previewAdminEditions(now).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const index = editions.findIndex((e) => e.id === editionId);
  const row = (i: number, category: string, kind: 'budget' | 'actual', cents: number): EditionCostRow => ({ id: `${editionId.slice(0, -4)}c${String(i).padStart(3, '0')}`, category, kind, amount_cents: cents, supplier: null, document_ref: null, entered_by: 'demo.operator@example.invalid', entered_at: ago(now, 2 * DAY), note: TAG });
  if (index === 0) {
    return [row(1, 'artist', 'budget', 25000), row(2, 'materials', 'budget', 12000), row(3, 'drinks_cogs', 'budget', 8000), row(4, 'artist', 'actual', 25000), row(5, 'materials', 'actual', 10850)];
  }
  if (index === 1) return [row(1, 'artist', 'budget', 25000), row(2, 'dj', 'budget', 20000), row(3, 'materials', 'budget', 9000)];
  return [];
}

/** A verified demo fee for the first evening (labelled), none for the others — so both states can be reviewed. */
export function demoEditionFees(now: Date, editionId: string): FeeFigure | null {
  const editions = previewAdminEditions(now).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  if (editions[0]?.id === editionId) return { basis: 'verified', cents: 344, source: `Stripe balance transactions (${TAG})` };
  return null;
}
