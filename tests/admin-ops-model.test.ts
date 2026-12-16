import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { awaiting, fromFailure, isMissingInfrastructure, loaded, unknownState } from '@/lib/admin/load-state';
import { clip, deriveDeliveryState, toAtelierMailDto, toCoreMailDto, type CoreMailRow } from '@/lib/admin/communications';
import {
  ENQUIRY_REFERENCE,
  applyEnquiryFilter,
  berlinLocalToIso,
  enquiryTimeline,
  filterQuery,
  isOverdue,
  isoToBerlinLocal,
  parseEnquiryFilter,
  sortInbox,
  toEnquiryDetail,
  toEnquiryListItem,
  validateFollowUp,
  validateNote,
  validateOwner,
  validateStatusChange,
} from '@/lib/admin/enquiries';
import { fromAtelierStripeEvent, fromIntegrationEvent, fromMailEvent, fromPaymentEvent, summariseInbound } from '@/lib/admin/inbound';
import { applyOrderFilter, editionProfitability, guestLabel, isOrderNumber, needsPerson, orderTimeline, remainderCents, toOrderListItem } from '@/lib/admin/atelier-orders';
import { SCHEDULER_NOT_ENABLED, SCHEDULER_TRIGGER_ENABLED, jobBoard } from '@/lib/admin/automation-center';
import { allClear, needsPersonRows, sortIncidentsForAttention, type NeedsPersonInput } from '@/lib/admin/needs-person';
import { JOBS } from '@/lib/ops/scheduler';
import { PREVIEW_LABEL } from '@/lib/ops/preview';
import * as demo from '@/lib/admin/dev/ops-fixtures';

const NOW = new Date('2027-01-15T10:00:00Z');
const euro = (c: number) => `€${(c / 100).toFixed(2)}`;

/* ── Load states ─────────────────────────────────────────────────────── */

describe('load states: missing schema is "awaiting infrastructure", never an error or an empty list', () => {
  it.each(['PGRST205', 'PGRST202', '42P01', '42883', 'PGRST204', '42703'])('classifies %s as missing infrastructure', (code) => {
    expect(isMissingInfrastructure({ code })).toBe(true);
    const s = fromFailure({ code }, 'the enquiry ledger', NOW);
    expect(s).toEqual({ state: 'awaiting_infrastructure', what: 'the enquiry ledger', loadedAt: NOW.toISOString() });
  });

  it('turns a permission error into a sentence and anything else into a code, never a database message', () => {
    expect(fromFailure({ code: '42501', message: 'secret detail' }, 'x', NOW).state).toBe('error');
    const other = fromFailure({ code: 'XX000', message: 'row (guest@example.com) failed' }, 'x', NOW);
    expect(other.state).toBe('error');
    expect(JSON.stringify(other)).not.toContain('guest@example.com');
    expect(JSON.stringify(other)).toContain('XX000');
  });

  it('builds the other states', () => {
    expect(loaded([1], true, NOW)).toMatchObject({ state: 'ok', demo: true });
    expect(awaiting('t', NOW).state).toBe('awaiting_infrastructure');
    expect(unknownState('r', NOW)).toMatchObject({ state: 'unknown', reason: 'r' });
  });
});

/* ── Mail ledger ─────────────────────────────────────────────────────── */

const coreMail = (over: Partial<CoreMailRow> = {}): CoreMailRow => ({
  id: 'm1',
  reference: 'ENQ-VRSC-0001',
  kind: 'enquiry_ack',
  locale: 'de',
  destination_masked: 'c***@example.invalid',
  status: 'sent',
  retryable: true,
  attempts: 1,
  max_attempts: 8,
  provider_message_id: 're_1234567890abcdef',
  last_error: null,
  sent_at: NOW.toISOString(),
  created_at: NOW.toISOString(),
  ...over,
});

describe('communications', () => {
  it('derives a conservative state from the send status when delivery is not tracked', () => {
    expect(deriveDeliveryState('pending')).toBe('queued');
    expect(deriveDeliveryState('sent')).toBe('accepted');
    expect(deriveDeliveryState('failed', true, 1, 5)).toBe('failed_retryable');
    expect(deriveDeliveryState('failed', false, 1, 5)).toBe('dead');
    expect(deriveDeliveryState('failed', true, 5, 5)).toBe('dead');
    expect(deriveDeliveryState('skipped')).toBeNull();
  });

  it('prefers the stored provider state and says where a state came from', () => {
    expect(toCoreMailDto(coreMail({ delivery_state: 'delivered' }))).toMatchObject({ state: 'delivered', stateSource: 'provider' });
    expect(toCoreMailDto(coreMail())).toMatchObject({ state: 'accepted', stateSource: 'derived' });
    expect(toAtelierMailDto({ id: 'a', kind: 'reminder', order_id: null, status: 'dead', attempts: 8, provider_id: null, last_error: null, created_at: NOW.toISOString(), sent_at: null })).toMatchObject({ state: 'dead' });
  });

  it('never shows a full provider id or an address in an error', () => {
    const dto = toCoreMailDto(coreMail({ last_error: 'rejected for someone@example.org' }));
    expect(dto.providerRef).not.toBe('re_1234567890abcdef');
    expect(dto.lastError).not.toContain('@');
    expect(clip('mail to a@b.c failed')).toContain('[address]');
  });
});

/* ── Enquiries ───────────────────────────────────────────────────────── */

describe('enquiries', () => {
  const rows = demo.demoEnquiries(NOW);

  it('uses references the database accepts (Crockford, no I/L/O/U)', () => {
    for (const r of rows) expect(r.reference).toMatch(ENQUIRY_REFERENCE);
    expect(ENQUIRY_REFERENCE.test('ENQ-ILOU-0000')).toBe(false);
  });

  it('is overdue only when open and past its follow-up date', () => {
    expect(isOverdue({ status: 'new', follow_up_at: '2027-01-15T09:00:00Z' }, NOW)).toBe(true);
    expect(isOverdue({ status: 'won', follow_up_at: '2027-01-15T09:00:00Z' }, NOW)).toBe(false);
    expect(isOverdue({ status: 'new', follow_up_at: null }, NOW)).toBe(false);
    expect(isOverdue({ status: 'offer_sent', follow_up_at: '2027-01-16T09:00:00Z' }, NOW)).toBe(false);
  });

  it('lists a short name label, the summary and the reference — not the e-mail', () => {
    const item = toEnquiryListItem(rows[0], NOW);
    expect(item.reference).toBe(rows[0].reference);
    expect(item.summary).toBe(rows[0].summary);
    expect(JSON.stringify(item)).not.toContain('@');
  });

  it('filters by division, status, owner and overdue, and sorts overdue first', () => {
    const items = rows.map((r) => toEnquiryListItem(r, NOW));
    const open = applyEnquiryFilter(items, parseEnquiryFilter({}), null);
    expect(open.every((e) => ['new', 'in_progress', 'offer_sent'].includes(e.rawStatus))).toBe(true);
    expect(applyEnquiryFilter(items, parseEnquiryFilter({ division: 'galerie', status: 'all' }), null).every((e) => e.division === 'galerie')).toBe(true);
    expect(applyEnquiryFilter(items, parseEnquiryFilter({ owner: 'unassigned' }), null).every((e) => !e.owner)).toBe(true);
    const overdue = applyEnquiryFilter(items, parseEnquiryFilter({ overdue: '1' }), null);
    expect(overdue.length).toBeGreaterThan(0);
    expect(overdue.every((e) => e.overdue)).toBe(true);
    expect(sortInbox(open)[0].overdue).toBe(true);
    expect(parseEnquiryFilter({ status: 'drop table' }).status).toBe('open');
    expect(filterQuery(parseEnquiryFilter({}), { overdue: true })).toBe('?overdue=1');
  });

  it('validates commands: lost needs a reason, an outcome belongs to a won enquiry', () => {
    expect(validateStatusChange({ status: 'lost', current: 'new' }).ok).toBe(false);
    expect(validateStatusChange({ status: 'lost', lostReason: 'price', current: 'new' })).toEqual({ ok: true, value: { status: 'lost', lostReason: 'price', outcomeRef: null } });
    expect(validateStatusChange({ status: 'in_progress', outcomeRef: 'BLG-1', current: 'new' }).ok).toBe(false);
    expect(validateStatusChange({ status: 'won', outcomeRef: 'BLG-DEMO-0042', current: 'offer_sent' }).ok).toBe(true);
    expect(validateStatusChange({ status: 'new', current: 'new' }).ok).toBe(false);
    expect(validateStatusChange({ status: 'archived', current: 'new' }).ok).toBe(false);
    expect(validateOwner('')).toEqual({ ok: true, value: null });
    expect(validateOwner('<script>').ok).toBe(false);
    expect(validateNote(' ').ok).toBe(false);
    expect(validateNote('x'.repeat(4001)).ok).toBe(false);
    expect(validateFollowUp('', berlinLocalToIso)).toEqual({ ok: true, value: null });
    expect(validateFollowUp('tomorrow', berlinLocalToIso).ok).toBe(false);
  });

  it('reads the follow-up field as Berlin wall time across both offsets', () => {
    expect(berlinLocalToIso('2027-01-05T14:30')).toBe('2027-01-05T13:30:00.000Z');
    expect(berlinLocalToIso('2027-07-05T14:30')).toBe('2027-07-05T12:30:00.000Z');
    expect(berlinLocalToIso('2027-02-30T10:00')).toBeNull();
    expect(isoToBerlinLocal('2027-07-05T12:30:00.000Z')).toBe('2027-07-05T14:30');
    expect(isoToBerlinLocal(null)).toBe('');
  });

  it('merges the records into one timeline, oldest first, each shown once', () => {
    const row = rows.find((r) => r.reference === 'ENQ-VRSC-0003')!;
    const detail = toEnquiryDetail(row, NOW);
    const mails = demo.demoCoreMails(NOW).filter((m) => m.reference === row.reference).map(toCoreMailDto);
    const timeline = enquiryTimeline({
      enquiry: detail,
      mails,
      notes: demo.demoEnquiryNotes(NOW, row),
      audit: [...demo.demoEnquiryAudit(NOW, row), { id: 'n', action: 'enquiry.note', outcome: 'ok', operator_email: 'x', detail: null, created_at: NOW.toISOString() }],
      events: [...demo.demoEnquiryEvents(NOW, row), { id: 'op', event_type: 'enquiry.status.won', origin: 'operator', status: 'ok', occurred_at: NOW.toISOString(), error_code: null }],
    });
    expect(timeline[0].kind).toBe('received');
    expect(timeline.map((t) => t.at)).toEqual(timeline.map((t) => t.at).slice().sort());
    expect(timeline.filter((t) => t.kind === 'mail')).toHaveLength(2);
    expect(timeline.some((t) => t.kind === 'mail' && t.title.toLowerCase().includes('bounced'))).toBe(true);
    expect(timeline.some((t) => t.title === 'Note added')).toBe(false); // the note is its own entry
    expect(timeline.some((t) => t.title === 'enquiry.status.won')).toBe(false); // operator changes come from the audit log
    expect(timeline.some((t) => t.kind === 'note')).toBe(true);
  });
});

/* ── Inbound events ──────────────────────────────────────────────────── */

describe('inbound events', () => {
  it('maps explicit fields only — a payload on the row never reaches the DTO', () => {
    const withBody = { id: 'p', provider: 'paypal', provider_event_id: 'WH-1234567890123', event_type: 'PAYMENT.CAPTURE.COMPLETED', verification: 'verified', status: 'processed', attempts: 1, reference: 'BLG-1', received_at: NOW.toISOString(), processed_at: null, payload: { payer: { email_address: 'payer@example.org' } } };
    const dto = fromPaymentEvent(withBody);
    expect(JSON.stringify(dto)).not.toContain('payer');
    expect(dto).toMatchObject({ source: 'paypal', verification: 'verified', applied: 'applied' });
    const beds = fromIntegrationEvent({ id: 'i', provider: 'beds24', event_type: 'booking.new', external_id: '1', status: 'received', received_at: NOW.toISOString(), processed_at: null, payload: { guest: 'x' } } as never);
    expect(JSON.stringify(beds)).not.toContain('guest');
  });

  it('keeps unverified distinct from failed, and counts both', () => {
    const base = { id: 'p', provider: 'stripe', provider_event_id: 'evt_1', event_type: 't', status: 'pending', attempts: 0, reference: null, received_at: NOW.toISOString(), processed_at: null };
    expect(fromPaymentEvent({ ...base, verification: 'unverified' }).verification).toBe('unverified');
    expect(fromPaymentEvent({ ...base, verification: 'failed' }).verification).toBe('failed');
    expect(fromPaymentEvent({ ...base, verification: 'skipped' }).verification).toBe('unverified');
    const d = demo.demoInbound(NOW);
    const all = [...d.payments.map(fromPaymentEvent), ...d.beds24.map(fromIntegrationEvent), ...d.mailCore.map((m) => fromMailEvent(m, 'core')), ...d.stripeAtelier.map(fromAtelierStripeEvent)];
    const s = summariseInbound(all);
    expect(s.failedVerification).toBe(1);
    expect(s.failedProcessing).toBeGreaterThanOrEqual(1);
  });
});

/* ── Atelier orders and profitability ────────────────────────────────── */

describe('Atelier orders', () => {
  const orders = demo.demoOrders(NOW);

  it('matches the Atelier preview’s demo orders and uses demo identities only', () => {
    for (const o of orders) {
      expect(isOrderNumber(o.order_number)).toBe(true);
      expect(o.email.endsWith('@example.invalid')).toBe(true);
      expect(o.livemode).toBe(false);
    }
    expect(orders.map((o) => o.order_number)).toEqual(expect.arrayContaining(['ATL-DEMO-1001', 'ATL-DEMO-1002', 'ATL-DEMO-1003', 'ATL-DEMO-1004']));
  });

  it('owes a remainder only on a partly refunded order (A-10) and flags it with review and pending refunds', () => {
    expect(remainderCents({ status: 'partially_refunded', amount_received_cents: 11800, refunded_cents: 5900 })).toBe(5900);
    expect(remainderCents({ status: 'refunded', amount_received_cents: 5900, refunded_cents: 5900 })).toBe(0);
    expect(remainderCents({ status: 'paid', amount_received_cents: 5900, refunded_cents: 0 })).toBe(0);
    const items = orders.map(toOrderListItem);
    const attention = applyOrderFilter(items, { status: 'attention', q: '' });
    expect(attention.map((o) => o.status).sort()).toEqual(['partially_refunded', 'requires_review']);
    expect(needsPerson({ status: 'refund_pending', remainderCents: 0 })).toBe(true);
    expect(guestLabel('Demo', 'Gast A')).toBe('Gast A, D.');
  });

  it('shows a refund as succeeded only with Stripe’s confirmation, and offers no state override', () => {
    const d = demo.demoOrderDetail(NOW, 'ATL-DEMO-1006')!;
    const t = orderTimeline({ ...d, mails: d.mails.map(toAtelierMailDto), formatCents: euro });
    expect(t.some((e) => e.title.includes('confirmed by Stripe'))).toBe(true);
    const pending = orderTimeline({ ...d, refunds: d.refunds.map((r) => ({ ...r, status: 'pending' })), mails: null, formatCents: euro });
    expect(pending.some((e) => e.title.includes('succeeded'))).toBe(false);
    const review = demo.demoOrderDetail(NOW, 'ATL-DEMO-1005')!;
    expect(review.tickets).toHaveLength(0);
  });

  it('counts verified money only: estimated fees and refunds in flight are never subtracted', () => {
    const base = { orders: [{ status: 'paid', paidAt: NOW.toISOString(), amountReceivedCents: 11800, refunds: [{ status: 'pending', amountCents: 5900 }] }], costs: [{ id: 'c', category: 'artist', kind: 'actual', amount_cents: 5000, supplier: null, document_ref: null, entered_by: 'x', entered_at: '', note: null }, { id: 'b', category: 'artist', kind: 'budget', amount_cents: 9000, supplier: null, document_ref: null, entered_by: 'x', entered_at: '', note: null }] };
    const est = editionProfitability({ ...base, fees: { basis: 'estimated', cents: 300, source: 'rate card' } });
    expect(est.contributionCents).toBe(11800 - 5000);
    expect(est.feesVerifiedCents).toBeNull();
    expect(est.feesEstimatedCents).toBe(300);
    expect(est.refundsInFlightCents).toBe(5900);
    expect(est.incomplete).toEqual(expect.arrayContaining(['payment fees are estimated, not verified', 'refunds in flight']));
    const ver = editionProfitability({ ...base, fees: { basis: 'verified', cents: 344, source: 'stripe' } });
    expect(ver.contributionCents).toBe(11800 - 344 - 5000);
    expect(Number.isInteger(ver.contributionCents)).toBe(true);
    expect(ver.costsBudgetCents).toBe(9000);
    const unread = editionProfitability({ orders: [], costs: null, fees: null });
    expect(unread.incomplete).toContain('costs could not be read');
    expect(unread.marginRatio).toBeNull();
  });
});

/* ── Automation Center ───────────────────────────────────────────────── */

describe('Automation Center', () => {
  it('pins the scheduler constant to wrangler.jsonc (no uncommented triggers block)', () => {
    const src = readFileSync(path.resolve(__dirname, '..', 'wrangler.jsonc'), 'utf8');
    const uncommented = src
      .split('\n')
      .map((l) => l.replace(/\/\/.*$/, ''))
      .join('\n');
    expect(/"triggers"\s*:/.test(uncommented)).toBe(SCHEDULER_TRIGGER_ENABLED);
  });

  it('shows every job as "not enabled" while the trigger is off — never late', () => {
    const board = jobBoard(JOBS, new Map(), NOW, { triggerEnabled: false });
    expect(board).toHaveLength(JOBS.length);
    expect(board.every((j) => j.state === 'not_enabled' && j.reason.startsWith(SCHEDULER_NOT_ENABLED))).toBe(true);
  });

  it('is unknown, not healthy, when heartbeats cannot be read; not configured when a prerequisite is missing', () => {
    const board = jobBoard(JOBS, null, NOW, { triggerEnabled: true, prerequisites: { [JOBS[0].key]: 'no secret' } });
    expect(board[0].state).toBe('not_configured');
    expect(board.slice(1).every((j) => j.state === 'unknown')).toBe(true);
  });
});

/* ── Needs a person now ──────────────────────────────────────────────── */

describe('needs a person now (O-01, A-10)', () => {
  const measured: NeedsPersonInput = {
    incidents: loaded({ P0: 0, P1: 0, P2: 0, P3: 0 }, false, NOW),
    enquiriesOverdue: loaded(0, false, NOW),
    ordersInReview: loaded(0, false, NOW),
    partialRefunds: loaded({ orders: 0, remainderCents: 0 }, false, NOW),
    deadLetters: loaded({ core: 0, atelier: 0 }, false, NOW),
  };

  it('is all clear only when every count was measured and is zero', () => {
    expect(allClear(needsPersonRows(measured, euro))).toBe(true);
    expect(allClear(needsPersonRows({ ...measured, enquiriesOverdue: awaiting('the enquiry ledger', NOW) }, euro))).toBe(false);
    expect(allClear(needsPersonRows({ ...measured, deadLetters: loaded({ core: 0, atelier: null }, false, NOW) }, euro))).toBe(false);
    expect(allClear(needsPersonRows({ ...measured, ordersInReview: loaded(1, false, NOW) }, euro))).toBe(false);
  });

  it('never shows an unmeasured count as zero', () => {
    const rows = needsPersonRows({ ...measured, incidents: awaiting('the incident table', NOW), ordersInReview: unknownState('no db', NOW) }, euro);
    const inc = rows.find((r) => r.key === 'incidents')!;
    expect(inc.count).toBeNull();
    expect(inc.state).toBe('awaiting_infrastructure');
    expect(inc.stateNote).toContain('the incident table');
    expect(rows.find((r) => r.key === 'orders_review')!.count).toBeNull();
  });

  it('names the remainder still owed and puts P0 first', () => {
    const rows = needsPersonRows({ ...measured, partialRefunds: loaded({ orders: 1, remainderCents: 5900 }, true, NOW), incidents: loaded({ P0: 1, P1: 2, P2: 0, P3: 0 }, true, NOW) }, euro);
    expect(rows.find((r) => r.key === 'partial_refunds')!.note).toContain('€59.00');
    expect(rows.find((r) => r.key === 'incidents')!.tone).toBe('critical');
    const sorted = sortIncidentsForAttention(demo.demoIncidents(NOW).filter((r) => !r.resolved_at));
    expect(sorted[0].priority).toBe('P0');
  });
});

/* ── Demo data hygiene ───────────────────────────────────────────────── */

describe('operations demo data', () => {
  it('uses example.invalid addresses and labels what an operator could mistake for real', () => {
    const everything = JSON.stringify({
      e: demo.demoEnquiries(NOW),
      m: demo.demoCoreMails(NOW),
      a: demo.demoAtelierMails(NOW),
      o: demo.demoOrders(NOW),
    });
    const addresses = everything.match(/[A-Za-z0-9._%+*-]+@[A-Za-z0-9.-]+/g) ?? [];
    expect(addresses.length).toBeGreaterThan(0);
    for (const a of addresses) expect(a.endsWith('@example.invalid')).toBe(true);
    for (const i of demo.demoIncidents(NOW)) expect(i.title).toMatch(new RegExp(PREVIEW_LABEL.en.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  });

  it('keeps all money in integer cents', () => {
    for (const o of demo.demoOrders(NOW)) {
      for (const v of [o.total_cents, o.unit_price_cents, o.refunded_cents, o.amount_received_cents ?? 0]) expect(Number.isInteger(v)).toBe(true);
    }
  });
});
