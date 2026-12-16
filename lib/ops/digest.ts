/**
 * ══════════════════════════════════════════════════════════════════════════
 * THE DIGEST — what n8n W5 formats and sends to staff at 07:30 (daily) and
 * on Mondays (weekly). docs/platform-audit/04-target-architecture.md §4.4.
 *
 * AGGREGATE ONLY. Counts, sums in cents, references to editions by their
 * public title and date, incident counts by priority, deliveries by state.
 * No guest name, no email, no phone, no booking reference, no free text from
 * a guest. `tests/ops/digest.test.ts` feeds it personal data and asserts none
 * comes out.
 *
 * Deterministic: the window is the previous Berlin calendar day (or the
 * previous Monday–Sunday week), and `key` names it, so a second call for the
 * same period describes the same window (04 §4.4.2 W5 idempotency).
 * ══════════════════════════════════════════════════════════════════════════
 */

import type { Division } from './events';
import type { HealthState } from './health';
import type { Priority } from './incidents';

export type DigestPeriod = 'day' | 'week';

export interface DigestWindow {
  period: DigestPeriod;
  /** `day:2026-12-15` or `week:2026-12-07`. */
  key: string;
  /** Inclusive start / exclusive end, ISO, in UTC instants of Berlin midnights. */
  from: string;
  to: string;
}

const BERLIN = 'Europe/Berlin';

/** The calendar date in Berlin for an instant, as YYYY-MM-DD. */
export function berlinDate(at: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: BERLIN, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** The UTC instant of Berlin midnight starting `date` (handles CET/CEST). */
export function berlinMidnight(date: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  // Start from UTC midnight and correct by Berlin's offset at that instant (±1/2 h); two passes settle DST days.
  let guess = Date.UTC(y, m - 1, d, 0, 0, 0);
  for (let i = 0; i < 2; i += 1) {
    const local = new Intl.DateTimeFormat('en-GB', { timeZone: BERLIN, hour: '2-digit', minute: '2-digit', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(guess));
    const get = (t: string) => Number(local.find((p) => p.type === t)?.value ?? '0');
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
    guess -= asUtc - Date.UTC(y, m - 1, d, 0, 0, 0);
  }
  return new Date(guess);
}

function addDays(date: string, days: number): string {
  const t = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) + days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

export function digestWindow(period: DigestPeriod, now: Date): DigestWindow {
  const today = berlinDate(now);
  if (period === 'day') {
    const start = addDays(today, -1);
    return { period, key: `day:${start}`, from: berlinMidnight(start).toISOString(), to: berlinMidnight(today).toISOString() };
  }
  // Previous ISO week: Monday 00:00 → Monday 00:00 (Berlin).
  const weekday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  const thisMonday = addDays(today, -weekday);
  const lastMonday = addDays(thisMonday, -7);
  return { period, key: `week:${lastMonday}`, from: berlinMidnight(lastMonday).toISOString(), to: berlinMidnight(thisMonday).toISOString() };
}

/* ── Input and output ─────────────────────────────────────────────────── */

export interface EditionSales {
  /** Public title and start, as shown on the website. Never a guest. */
  title: string;
  startsAt: string;
  capacity: number;
  sold: number;
  /** Gross ticket revenue at the authoritative price, in cents. */
  grossCents: number;
}

export interface DigestInput {
  window: DigestWindow;
  generatedAt: Date;
  bookings: { created: number; confirmed: number; cancelled: number } | null;
  enquiries: { received: number; byDivision: Partial<Record<Division, number>>; pastDue: number } | null;
  /** Upcoming editions (next 30 days). */
  editions: EditionSales[] | null;
  incidents: { opened: number; resolved: number; open: Partial<Record<Priority, number>> } | null;
  deliveries: Record<string, number> | null;
  health: HealthState | null;
}

export interface Digest {
  key: string;
  period: DigestPeriod;
  window: { from: string; to: string };
  generatedAt: string;
  /** Every figure is `computed` from the ledgers unless labelled otherwise; nothing is estimated here. */
  basis: 'computed';
  bookings: { created: number; confirmed: number; cancelled: number } | null;
  enquiries: { received: number; byDivision: Record<string, number>; pastDue: number } | null;
  editions: Array<{ title: string; startsAt: string; capacity: number; sold: number; occupancyPct: number; grossCents: number }> | null;
  incidents: { opened: number; resolved: number; open: Record<Priority, number> } | null;
  deliveries: Record<string, number> | null;
  health: HealthState | 'unknown';
  /** Sections that could not be measured, named so the reader does not mistake absence for zero. */
  notMeasured: string[];
}

const COUNT = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 0);
const STATE_KEY = /^[a-z_]{1,32}$/;

/** An edition title is public copy; still, anything address-shaped is refused. */
function publicTitle(title: string): string {
  const t = String(title ?? '').slice(0, 120);
  return /@|https?:\/\//i.test(t) ? '(title withheld)' : t;
}

export function buildDigest(input: DigestInput): Digest {
  const notMeasured: string[] = [];
  if (!input.bookings) notMeasured.push('bookings');
  if (!input.enquiries) notMeasured.push('enquiries');
  if (!input.editions) notMeasured.push('atelier editions');
  if (!input.incidents) notMeasured.push('incidents');
  if (!input.deliveries) notMeasured.push('email deliveries');
  if (!input.health) notMeasured.push('health');

  const open: Record<Priority, number> = { P0: 0, P1: 0, P2: 0, P3: 0 };
  if (input.incidents) for (const p of Object.keys(open) as Priority[]) open[p] = COUNT(input.incidents.open[p]);

  const deliveries: Record<string, number> | null = input.deliveries
    ? Object.fromEntries(Object.entries(input.deliveries).filter(([k]) => STATE_KEY.test(k)).map(([k, v]) => [k, COUNT(v)]))
    : null;

  return {
    key: input.window.key,
    period: input.window.period,
    window: { from: input.window.from, to: input.window.to },
    generatedAt: input.generatedAt.toISOString(),
    basis: 'computed',
    bookings: input.bookings ? { created: COUNT(input.bookings.created), confirmed: COUNT(input.bookings.confirmed), cancelled: COUNT(input.bookings.cancelled) } : null,
    enquiries: input.enquiries
      ? {
          received: COUNT(input.enquiries.received),
          byDivision: Object.fromEntries(Object.entries(input.enquiries.byDivision).map(([k, v]) => [k, COUNT(v)])),
          pastDue: COUNT(input.enquiries.pastDue),
        }
      : null,
    editions: input.editions
      ? input.editions
          .slice()
          .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
          .slice(0, 20)
          .map((e) => ({
            title: publicTitle(e.title),
            startsAt: new Date(e.startsAt).toISOString(),
            capacity: COUNT(e.capacity),
            sold: COUNT(e.sold),
            occupancyPct: e.capacity > 0 ? Math.round((COUNT(e.sold) / COUNT(e.capacity)) * 100) : 0,
            grossCents: COUNT(e.grossCents),
          }))
      : null,
    incidents: input.incidents ? { opened: COUNT(input.incidents.opened), resolved: COUNT(input.incidents.resolved), open } : null,
    deliveries,
    health: input.health ?? 'unknown',
    notMeasured,
  };
}
