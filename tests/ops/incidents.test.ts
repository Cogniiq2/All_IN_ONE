/**
 * lib/ops/incidents: one open incident per dedupe key, priority escalation,
 * money incidents that never auto-resolve, the stateless page schedule (P0
 * every 15 min, P1 after 4 h, P2/P3 never), and the operator commands.
 */

import { describe, expect, it } from 'vitest';
import {
  acknowledgeIncident,
  alertToCondition,
  isMoneyIncident,
  materialise,
  notificationDue,
  notificationPayload,
  planMaterialisation,
  resolveIncident,
  type Condition,
  type IncidentRow,
} from '@/lib/ops/incidents';
import { atelierTarget, coreTarget } from '@/lib/ops/db';
import { fakeDb } from './fake-db';

const NOW = new Date('2026-12-15T12:00:00.000Z');
const MIN = 60_000;
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * MIN).toISOString();
const ID = '22222222-2222-4222-8222-222222222222';

const incident = (over: Partial<IncidentRow> = {}): IncidentRow => ({
  id: ID,
  dedupe_key: 'alert:OUTBOX_BACKLOG',
  priority: 'P2',
  title: 'Outbox backlog',
  division: 'platform',
  subject_ref: null,
  opened_at: ago(30),
  last_seen_at: ago(5),
  occurrences: 3,
  acknowledged_by: null,
  acknowledged_at: null,
  resolved_by: null,
  resolved_at: null,
  resolution_note: null,
  verification: null,
  ...over,
});
const cond = (over: Partial<Condition> = {}): Condition => ({ dedupeKey: 'alert:OUTBOX_BACKLOG', priority: 'P2', title: 'Outbox backlog', division: 'platform', ...over });

describe('classification', () => {
  it('money: reconciliation findings, money alert codes, and anything unknown', () => {
    expect(isMoneyIncident('recon:money_without_order:cs_1')).toBe(true);
    expect(isMoneyIncident('alert:PAID_UNFINALIZED')).toBe(true);
    expect(isMoneyIncident('alert:OUTBOX_BACKLOG')).toBe(false);
    expect(isMoneyIncident('something:else')).toBe(true);
  });

  it('maps an alert to a condition with an explicit priority where defined', () => {
    expect(alertToCondition({ level: 'CRITICAL', code: 'PAID_UNFINALIZED', title: 'Paid, not finalised', references: ['BLG-AAAAAA'] } as never)).toEqual({
      dedupeKey: 'alert:PAID_UNFINALIZED',
      priority: 'P0',
      title: 'Paid, not finalised',
      division: 'residences',
      subjectRef: 'BLG-AAAAAA',
    });
    expect(alertToCondition({ level: 'CRITICAL', code: 'MANUAL_REVIEW', title: 't', references: ['a', 'b'] } as never)).toMatchObject({ priority: 'P1', subjectRef: null });
    expect(alertToCondition({ level: 'MEDIUM', code: 'TAX_X', title: 't' } as never)).toMatchObject({ priority: 'P2', division: 'platform' });
  });
});

describe('planMaterialisation', () => {
  it('opens new, bumps existing (keeping the higher priority), and de-duplicates conditions', () => {
    const plan = planMaterialisation([incident()], [cond({ priority: 'P1' }), cond(), cond({ dedupeKey: 'alert:NEW' })], NOW);
    expect(plan.open.map((c) => c.dedupeKey)).toEqual(['alert:NEW']);
    expect(plan.bump).toEqual([{ id: ID, occurrences: 4, lastSeenAt: NOW.toISOString(), priority: 'P1' }]);
  });

  it('escalates a P2 open for more than 48 h to P1', () => {
    const plan = planMaterialisation([incident({ opened_at: ago(49 * 60) })], [cond()], NOW);
    expect(plan.bump[0].priority).toBe('P1');
  });

  it('auto-resolves a cleared operational incident, but holds a money incident for a person', () => {
    const plan = planMaterialisation([incident(), incident({ id: 'm', dedupe_key: 'recon:refund_mismatch:o1', priority: 'P1' })], [], NOW);
    expect(plan.autoResolve).toEqual([{ id: ID, verification: `auto: condition clear at ${NOW.toISOString()}` }]);
    expect(plan.heldForOperator).toEqual(['m']);
  });
});

describe('notificationDue', () => {
  const p0 = (minutesOpen: number, over: Partial<IncidentRow> = {}) => notificationDue(incident({ priority: 'P0', opened_at: ago(minutesOpen), ...over }), NOW);

  it('pages a new P0 once, then on exactly one tick per 15-minute slot', () => {
    expect(p0(0)).toEqual({ kind: 'incident.opened', slot: 0 });
    expect(p0(4)).toEqual({ kind: 'incident.opened', slot: 0 });
    expect(p0(5)).toBeNull();
    expect(p0(10)).toBeNull();
    expect(p0(15)).toEqual({ kind: 'incident.repeat', slot: 1 });
    expect(p0(19)).toEqual({ kind: 'incident.repeat', slot: 1 });
    expect(p0(20)).toBeNull();
    expect(p0(30)).toEqual({ kind: 'incident.repeat', slot: 2 });
    // Over a day of 5-minute ticks, one page per slot and no more.
    const pages = Array.from({ length: 288 }, (_, i) => p0(i * 5)).filter(Boolean);
    expect(pages).toHaveLength(96);
  });

  it('stops once acknowledged or resolved', () => {
    expect(p0(15, { acknowledged_at: ago(1) })).toBeNull();
    expect(p0(15, { resolved_at: ago(1) })).toBeNull();
  });

  it('P1: paged on opening, repeated only after 4 h unacknowledged; P2/P3 never page', () => {
    const p1 = (m: number) => notificationDue(incident({ priority: 'P1', opened_at: ago(m) }), NOW);
    expect(p1(0)).toEqual({ kind: 'incident.opened', slot: 0 });
    expect(p1(15)).toBeNull();
    expect(p1(235)).toBeNull();
    expect(p1(240)).toEqual({ kind: 'incident.repeat', slot: 16 });
    for (const priority of ['P2', 'P3'] as const) expect(notificationDue(incident({ priority, opened_at: ago(0) }), NOW)).toBeNull();
  });

  it('the payload is a reference, a priority and a Control deep link — nothing else', () => {
    const row = incident({ priority: 'P0', dedupe_key: 'recon:money_without_order:cs_1', subject_ref: 'cs_1' });
    expect(notificationPayload(row, { kind: 'incident.repeat', slot: 3 })).toEqual({
      incidentId: ID,
      priority: 'P0',
      title: 'Outbox backlog',
      code: 'recon',
      reference: 'cs_1',
      division: 'platform',
      occurrences: 3,
      slot: 3,
      controlPath: `/admin/system?tab=incidents&incident=${ID}`,
    });
  });
});

describe('materialise', () => {
  it('writes incidents and pages through the outbox as aggregate_type incident', async () => {
    const { db, writes } = fakeDb({ rows: { bolagio_incidents: [incident({ id: 'old', dedupe_key: 'alert:GONE', priority: 'P2' })] } });
    const result = await materialise(coreTarget(db), [cond({ dedupeKey: 'alert:PAID_UNFINALIZED', priority: 'P0', title: 'Paid, not finalised' })], NOW, { newId: () => ID });
    expect(result).toEqual({ opened: 1, bumped: 0, autoResolved: 1, heldForOperator: 0, notified: 1, errors: 0 });
    const page = writes.find((w) => w.table === 'bolagio_outbox_events')!;
    expect(page.values).toMatchObject({ event_type: 'incident.opened', aggregate_type: 'incident', aggregate_id: ID, payload: { slot: 0, priority: 'P0' } });
    const resolved = writes.find((w) => w.op === 'update')!;
    expect(resolved.values).toMatchObject({ resolved_by: 'system' });
    expect(resolved.filters).toContainEqual(['is', 'resolved_at', null]);
  });

  it('counts a failed write and carries on; refuses the Atelier database', async () => {
    const { db } = fakeDb({ failOn: ['bolagio_incidents'] });
    const result = await materialise(coreTarget(db), [cond({ dedupeKey: 'alert:A' }), cond({ dedupeKey: 'alert:B' })], NOW, { newId: () => ID });
    expect(result).toMatchObject({ opened: 0, errors: 2 });
    await expect(materialise(atelierTarget(db), [], NOW)).rejects.toThrow(/core database only/);
  });
});

describe('operator commands', () => {
  const op = { incidentId: ID, operatorId: 'op-1', note: 'Looked at it' };

  it('acknowledge needs an operator and a note, and refuses a resolved incident', async () => {
    const { db } = fakeDb({ rows: { bolagio_incidents: [incident()] } });
    expect(await acknowledgeIncident(coreTarget(db), { ...op, operatorId: '' })).toEqual({ ok: false, reason: 'operator_required' });
    expect(await acknowledgeIncident(coreTarget(db), { ...op, note: ' ' })).toEqual({ ok: false, reason: 'note_required' });
    expect(await acknowledgeIncident(coreTarget(db), op, NOW)).toEqual({ ok: true });
    const done = fakeDb({ rows: { bolagio_incidents: [incident({ resolved_at: ago(1) })] } });
    expect(await acknowledgeIncident(coreTarget(done.db), op)).toEqual({ ok: false, reason: 'already_resolved' });
    expect(await acknowledgeIncident(coreTarget(fakeDb().db), op)).toEqual({ ok: false, reason: 'not_found' });
  });

  it('resolving a money incident requires a verification reference', async () => {
    const { db, writes } = fakeDb({ rows: { bolagio_incidents: [incident({ dedupe_key: 'recon:refund_mismatch:o1' })] } });
    expect(await resolveIncident(coreTarget(db), op, NOW)).toEqual({ ok: false, reason: 'verification_required' });
    expect(await resolveIncident(coreTarget(db), { ...op, verification: 'ch_demo_refund' }, NOW)).toEqual({ ok: true });
    expect(writes.at(-1)!.values).toMatchObject({ resolved_by: 'op-1', verification: 'ch_demo_refund' });
  });

  it('an operational incident resolves with a note alone', async () => {
    const { db } = fakeDb({ rows: { bolagio_incidents: [incident()] } });
    expect(await resolveIncident(coreTarget(db), op, NOW)).toEqual({ ok: true });
  });
});
