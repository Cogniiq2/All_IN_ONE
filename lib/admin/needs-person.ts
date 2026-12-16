/**
 * ══════════════════════════════════════════════════════════════════════════
 * "NEEDS A PERSON NOW" — the overview's operations line (04 §4.6.1, A-10, O-01).
 *
 * Five counts from four ledgers: open incidents (P0/P1 first), enquiries past
 * their follow-up date, Atelier orders in review, partially refunded Atelier
 * orders whose remainder is still owed, and dead-lettered outbox rows.
 *
 * Each count is a `LoadState`: a count that could not be measured is shown
 * as "awaiting infrastructure" or "unknown" — never as 0, and never folded
 * into an "all clear". `allClear` is true only when EVERY count was measured
 * and every one is zero (O-01).
 * ══════════════════════════════════════════════════════════════════════════
 */

import type { LoadState } from '@/lib/admin/load-state';
import type { Priority } from '@/lib/ops/incidents';

export interface NeedsPersonInput {
  incidents: LoadState<Record<Priority, number>>;
  enquiriesOverdue: LoadState<number>;
  ordersInReview: LoadState<number>;
  partialRefunds: LoadState<{ orders: number; remainderCents: number }>;
  deadLetters: LoadState<{ core: number | null; atelier: number | null }>;
}

export interface NeedsPersonRow {
  key: 'incidents' | 'enquiries' | 'orders_review' | 'partial_refunds' | 'dead_letters';
  label: string;
  href: string;
  /** The figure; null when not measured. */
  count: number | null;
  /** A short qualifier ("2 P0 · 1 P1", "€12.00 still owed"). */
  note: string | null;
  tone: 'critical' | 'caution' | 'neutral' | 'muted' | 'positive';
  /** For an unmeasured count: why. */
  state: 'measured' | 'awaiting_infrastructure' | 'unknown' | 'error';
  stateNote: string | null;
  demo: boolean;
}

function unmeasured(s: LoadState<unknown>): Pick<NeedsPersonRow, 'state' | 'stateNote'> {
  if (s.state === 'awaiting_infrastructure') return { state: 'awaiting_infrastructure', stateNote: `Awaiting infrastructure: ${s.what}` };
  if (s.state === 'unknown') return { state: 'unknown', stateNote: s.reason };
  if (s.state === 'error') return { state: 'error', stateNote: s.error };
  return { state: 'measured', stateNote: null };
}

export function needsPersonRows(input: NeedsPersonInput, formatCents: (cents: number) => string): NeedsPersonRow[] {
  const rows: NeedsPersonRow[] = [];

  const inc = input.incidents;
  if (inc.state === 'ok') {
    const p = inc.data;
    const total = p.P0 + p.P1 + p.P2 + p.P3;
    const parts = (['P0', 'P1', 'P2', 'P3'] as const).filter((k) => p[k] > 0).map((k) => `${p[k]} ${k}`);
    rows.push({ key: 'incidents', label: 'Open incidents', href: '/admin/system/incidents', count: total, note: parts.join(' · ') || null, tone: p.P0 > 0 ? 'critical' : p.P1 > 0 ? 'caution' : total > 0 ? 'neutral' : 'muted', state: 'measured', stateNote: null, demo: inc.demo });
  } else rows.push({ key: 'incidents', label: 'Open incidents', href: '/admin/system/incidents', count: null, note: null, tone: 'neutral', ...unmeasured(inc), demo: false });

  const enq = input.enquiriesOverdue;
  if (enq.state === 'ok') rows.push({ key: 'enquiries', label: 'Enquiries past follow-up', href: '/admin/enquiries?overdue=1', count: enq.data, note: null, tone: enq.data > 0 ? 'caution' : 'muted', state: 'measured', stateNote: null, demo: enq.demo });
  else rows.push({ key: 'enquiries', label: 'Enquiries past follow-up', href: '/admin/enquiries', count: null, note: null, tone: 'neutral', ...unmeasured(enq), demo: false });

  const rev = input.ordersInReview;
  if (rev.state === 'ok') rows.push({ key: 'orders_review', label: 'Atelier orders in review', href: '/admin/atelier/orders?status=requires_review', count: rev.data, note: rev.data > 0 ? 'paid, no ticket issued' : null, tone: rev.data > 0 ? 'critical' : 'muted', state: 'measured', stateNote: null, demo: rev.demo });
  else rows.push({ key: 'orders_review', label: 'Atelier orders in review', href: '/admin/atelier/orders', count: null, note: null, tone: 'neutral', ...unmeasured(rev), demo: false });

  const pr = input.partialRefunds;
  if (pr.state === 'ok') rows.push({ key: 'partial_refunds', label: 'Partly refunded, remainder owed', href: '/admin/atelier/orders?status=partially_refunded', count: pr.data.orders, note: pr.data.orders > 0 ? `${formatCents(pr.data.remainderCents)} not yet refunded` : null, tone: pr.data.orders > 0 ? 'caution' : 'muted', state: 'measured', stateNote: null, demo: pr.demo });
  else rows.push({ key: 'partial_refunds', label: 'Partly refunded, remainder owed', href: '/admin/atelier/orders', count: null, note: null, tone: 'neutral', ...unmeasured(pr), demo: false });

  const dl = input.deadLetters;
  if (dl.state === 'ok') {
    const core = dl.data.core;
    const atelier = dl.data.atelier;
    const measured = [core, atelier].filter((n): n is number => n !== null);
    const total = measured.reduce((a, b) => a + b, 0);
    const notes = [core !== null ? `${core} core` : 'core not measured', atelier !== null ? `${atelier} Atelier` : 'Atelier not measured'];
    rows.push({ key: 'dead_letters', label: 'Outbox dead letters', href: '/admin/automations#backlog', count: measured.length ? total : null, note: notes.join(' · '), tone: total > 0 ? 'critical' : 'muted', state: measured.length ? 'measured' : 'unknown', stateNote: measured.length ? null : 'Neither outbox could be read.', demo: dl.demo });
  } else rows.push({ key: 'dead_letters', label: 'Outbox dead letters', href: '/admin/automations#backlog', count: null, note: null, tone: 'neutral', ...unmeasured(dl), demo: false });

  return rows;
}

/** True only when every row was measured and every count is zero. */
export function allClear(rows: NeedsPersonRow[]): boolean {
  return rows.length > 0 && rows.every((r) => r.state === 'measured' && r.count === 0 && !(r.key === 'dead_letters' && r.note?.includes('not measured')));
}

/** Highest priority first; then a fixed order. */
export function sortIncidentsForAttention<T extends { priority: string; opened_at: string }>(rows: T[]): T[] {
  const rank: Record<string, number> = { P0: 0, P1: 1, P2: 2, P3: 3 };
  return rows.slice().sort((a, b) => (rank[a.priority] ?? 9) - (rank[b.priority] ?? 9) || a.opened_at.localeCompare(b.opened_at));
}
