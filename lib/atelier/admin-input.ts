/**
 * Pure parsing for the Atelier screens in BoLaGio Control. No I/O, so every
 * rule here is unit-tested (tests/atelier/admin-input.test.ts).
 *
 * Money never passes through a float: "59,00" → 5900 by string arithmetic.
 * VAT is typed as a percentage ("19", "7", "0") and stored in basis points;
 * it is the Steuerberater's decision, so an empty field stays NULL and the
 * database refuses to publish until it is set.
 */

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** "59" · "59,00" · "59.00" · "1.190,00" · "1190" → cents. Two decimals at most. */
export function parseEuroToCents(raw: string): Parsed<number> {
  const s = raw.trim().replace(/\s|€/g, '');
  if (s === '') return { ok: false, error: 'Enter a price.' };
  // German grouping "1.190,00" or plain "1190,5" / "1190.50".
  let intPart: string;
  let frac = '';
  const m = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:[,.](\d{1,2}))?$/.exec(s);
  if (!m) return { ok: false, error: 'Price must look like 59 or 59,00.' };
  intPart = m[1].replace(/\./g, '');
  frac = m[2] ?? '';
  const cents = Number(intPart) * 100 + Number(frac.padEnd(2, '0') || '0');
  if (!Number.isSafeInteger(cents) || cents > 10_000_000) return { ok: false, error: 'Price is out of range.' };
  return { ok: true, value: cents };
}

/** "19" · "7" · "0" · "19,0" → basis points; "" → null (not configured). */
export function parsePercentToBp(raw: string): Parsed<number | null> {
  const s = raw.trim().replace('%', '');
  if (s === '') return { ok: true, value: null };
  const m = /^(\d{1,2}|100)(?:[,.](\d{1,2}))?$/.exec(s);
  if (!m) return { ok: false, error: 'VAT must be a percentage such as 19 or 7.' };
  const bp = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
  if (bp > 10_000) return { ok: false, error: 'VAT cannot exceed 100 %.' };
  return { ok: true, value: bp };
}

export function formatBpAsPercent(bp: number | null): string {
  if (bp === null) return '';
  const whole = Math.floor(bp / 100);
  const rest = bp % 100;
  return rest === 0 ? String(whole) : `${whole},${String(rest).padStart(2, '0').replace(/0$/, '')}`;
}

export function formatCentsAsInput(cents: number): string {
  return `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')}`;
}

/* ── Europe/Berlin wall time ⇄ instant ─────────────────────────────────── */

const TZ = 'Europe/Berlin';

function offsetMinutes(instant: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(instant);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
  return Math.round((asUtc - instant.getTime()) / 60_000);
}

/**
 * "2027-01-15T19:00" typed in Bayreuth → the ISO instant. Two passes settle
 * the offset across a DST change; a wall time that does not exist (the
 * spring-forward hour) is refused rather than silently moved.
 */
export function berlinLocalToIso(local: string): Parsed<string> {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local.trim());
  if (!m) return { ok: false, error: 'Enter a date and time.' };
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  let t = wall - offsetMinutes(new Date(wall)) * 60_000;
  t = wall - offsetMinutes(new Date(t)) * 60_000;
  if (isoToBerlinLocal(new Date(t).toISOString()) !== local.trim()) return { ok: false, error: 'That time does not exist in Bayreuth (clock change).' };
  return { ok: true, value: new Date(t).toISOString() };
}

export function isoToBerlinLocal(iso: string | null | undefined): string {
  if (!iso) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(iso));
  const v = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${v('year')}-${v('month')}-${v('day')}T${v('hour')}:${v('minute')}`;
}

/* ── Edition form ──────────────────────────────────────────────────────── */

export interface EditionFields {
  slug: string;
  formatCode: string;
  titleDe: string;
  titleEn: string;
  themeDe: string | null;
  themeEn: string | null;
  descriptionDe: string;
  descriptionEn: string;
  doorsAt: string;
  startsAt: string;
  endsAt: string;
  capacity: number;
  priceCents: number;
  vatRateBp: number | null;
  maxPerOrder: number;
  minimumAge: number | null;
  salesOpenAt: string | null;
  salesCloseAt: string | null;
}

const SLUG = /^[a-z0-9][a-z0-9-]{2,80}$/;

function intIn(raw: string | undefined, min: number, max: number, label: string): Parsed<number> {
  const s = (raw ?? '').trim();
  if (!/^\d{1,4}$/.test(s)) return { ok: false, error: `${label} must be a whole number.` };
  const n = Number(s);
  if (n < min || n > max) return { ok: false, error: `${label} must be between ${min} and ${max}.` };
  return { ok: true, value: n };
}

export function editionFromForm(f: Record<string, string | undefined>): Parsed<EditionFields> {
  const text = (k: string, max: number) => (f[k] ?? '').trim().slice(0, max);
  const slug = text('slug', 82).toLowerCase();
  if (!SLUG.test(slug)) return { ok: false, error: 'The address (slug) uses lowercase letters, digits and hyphens, at least 3 characters.' };
  const formatCode = text('format_code', 32);
  if (!/^[a-z][a-z_]{1,30}$/.test(formatCode)) return { ok: false, error: 'Choose a format.' };
  const titleDe = text('title_de', 160);
  const titleEn = text('title_en', 160) || titleDe;
  if (!titleDe) return { ok: false, error: 'Enter a German title.' };

  const starts = berlinLocalToIso(f.starts_at ?? '');
  if (!starts.ok) return { ok: false, error: `Start: ${starts.error}` };
  const doors = (f.doors_at ?? '').trim() ? berlinLocalToIso(f.doors_at ?? '') : starts;
  if (!doors.ok) return { ok: false, error: `Doors: ${doors.error}` };
  const ends = berlinLocalToIso(f.ends_at ?? '');
  if (!ends.ok) return { ok: false, error: `End: ${ends.error}` };
  if (doors.value > starts.value) return { ok: false, error: 'Doors cannot open after the start.' };
  if (ends.value <= starts.value) return { ok: false, error: 'The evening must end after it starts.' };

  const capacity = intIn(f.capacity, 1, 500, 'Capacity');
  if (!capacity.ok) return capacity;
  const price = parseEuroToCents(f.price ?? '');
  if (!price.ok) return price;
  const vat = parsePercentToBp(f.vat ?? '');
  if (!vat.ok) return vat;
  const maxPerOrder = intIn(f.max_per_order || '6', 1, 20, 'Seats per order');
  if (!maxPerOrder.ok) return maxPerOrder;
  let minimumAge: number | null = null;
  if ((f.minimum_age ?? '').trim()) {
    const age = intIn(f.minimum_age, 0, 99, 'Minimum age');
    if (!age.ok) return age;
    minimumAge = age.value;
  }
  let salesOpenAt: string | null = null;
  let salesCloseAt: string | null = null;
  if ((f.sales_open_at ?? '').trim()) {
    const v = berlinLocalToIso(f.sales_open_at ?? '');
    if (!v.ok) return { ok: false, error: `Sales open: ${v.error}` };
    salesOpenAt = v.value;
  }
  if ((f.sales_close_at ?? '').trim()) {
    const v = berlinLocalToIso(f.sales_close_at ?? '');
    if (!v.ok) return { ok: false, error: `Sales close: ${v.error}` };
    salesCloseAt = v.value;
  }
  if (salesOpenAt && salesCloseAt && salesCloseAt <= salesOpenAt) return { ok: false, error: 'Sales must close after they open.' };

  return {
    ok: true,
    value: {
      slug, formatCode, titleDe, titleEn,
      themeDe: text('theme_de', 160) || null,
      themeEn: text('theme_en', 160) || null,
      descriptionDe: text('description_de', 4000),
      descriptionEn: text('description_en', 4000),
      doorsAt: doors.value, startsAt: starts.value, endsAt: ends.value,
      capacity: capacity.value, priceCents: price.value, vatRateBp: vat.value,
      maxPerOrder: maxPerOrder.value, minimumAge, salesOpenAt, salesCloseAt,
    },
  };
}

/* ── CSV ───────────────────────────────────────────────────────────────── */

/**
 * One CSV cell. A value a spreadsheet would run as a formula (= + - @, tab,
 * CR) is prefixed with an apostrophe — a guest's name is data, never code.
 */
export function csvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",;\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Semicolon-separated with a BOM: what German Excel opens without a wizard. */
export function toCsv(header: string[], rows: Array<Array<string | number | boolean | null | undefined>>): string {
  return '﻿' + [header, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n') + '\r\n';
}

export function centsToCsv(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const a = Math.abs(cents);
  return `${sign}${Math.floor(a / 100)},${String(a % 100).padStart(2, '0')}`;
}
