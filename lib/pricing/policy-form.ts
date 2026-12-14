/**
 * Turning the owner's form into a policy document, and back.
 *
 * Pure and import-safe from a client component. Percentages and euro amounts
 * are parsed from their TEXT into integers (basis points, cents) — never via a
 * floating-point multiplication — so "4,5 %" is exactly 450 bp and "150,00 €"
 * exactly 15 000 cents.
 */

import { policyDocumentSchema, type ExcludedPeriod, type PolicyDocument, type TierRule } from '@/lib/pricing/commercial-policy';

/** "5", "5.5", "5,25" → 500, 550, 525. Up to two decimals. null when not a percentage. */
export function parsePercentToBps(input: string): number | null {
  const s = input.trim().replace('%', '').trim().replace(',', '.');
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  return Number.parseInt(m[1], 10) * 100 + Number.parseInt((m[2] ?? '').padEnd(2, '0') || '0', 10);
}

/** "150", "150,5", "1.500,00", "1500.00" → cents. Empty → null. Malformed → undefined. */
export function parseEuroToCents(input: string): number | null | undefined {
  let s = input.trim().replace('€', '').replace(/\s/g, '');
  if (s === '') return null;
  // German grouping: "1.500,00" → "1500,00"; then decimal comma → point.
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) s = s.replace(/\./g, '');
  s = s.replace(',', '.');
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return undefined;
  return Number.parseInt(m[1], 10) * 100 + Number.parseInt((m[2] ?? '').padEnd(2, '0') || '0', 10);
}

export function formatBps(bps: number): string {
  const whole = Math.floor(bps / 100);
  const frac = bps % 100;
  return frac === 0 ? `${whole}` : `${whole},${String(frac).padStart(2, '0').replace(/0$/, '')}`;
}

export function formatCentsPlain(cents: number): string {
  const whole = Math.floor(cents / 100);
  const frac = cents % 100;
  return frac === 0 ? `${whole}` : `${whole},${String(frac).padStart(2, '0')}`;
}

/**
 * One excluded period per line: `YYYY-MM-DD YYYY-MM-DD Label`, both dates the
 * first and last excluded NIGHT. Returns the periods or the first bad line.
 */
export function parseExcludedPeriods(text: string): { ok: true; periods: ExcludedPeriod[] } | { ok: false; line: number } {
  const periods: ExcludedPeriod[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (line === '') continue;
    const m = /^(\d{4}-\d{2}-\d{2})\s*(?:–|-|—|\s)\s*(\d{4}-\d{2}-\d{2})\s+(.+)$/.exec(line);
    if (!m || m[1] > m[2]) return { ok: false, line: i + 1 };
    periods.push({ from: m[1], to: m[2], label: m[3].trim().slice(0, 80) });
  }
  return { ok: true, periods };
}

export function formatExcludedPeriods(periods: readonly ExcludedPeriod[]): string {
  return periods.map((p) => `${p.from} ${p.to} ${p.label}`).join('\n');
}

function intOrNull(input: string): number | null | undefined {
  const s = input.trim();
  if (s === '') return null;
  if (!/^\d{1,4}$/.test(s)) return undefined;
  return Number.parseInt(s, 10);
}

/** The flat field set the editor posts. Every value is the raw text the owner typed. */
export type PolicyFormFields = Record<string, string>;

export type FormParse = { ok: true; document: PolicyDocument } | { ok: false; error: string };

function tierFrom(fields: PolicyFormFields, prefix: 'public' | 'member'): { ok: true; rule: TierRule | null } | { ok: false; error: string } {
  const name = prefix === 'public' ? 'Public' : 'Member';
  if (fields[`${prefix}_enabled`] !== 'on') return { ok: true, rule: null };
  const bps = parsePercentToBps(fields[`${prefix}_percent`] ?? '');
  if (bps === null) return { ok: false, error: `${name}: the percentage is not a number (e.g. 5 or 4,5).` };
  const cap = parseEuroToCents(fields[`${prefix}_cap`] ?? '');
  if (cap === undefined) return { ok: false, error: `${name}: the cap is not an amount in euros.` };
  if (cap === 0) return { ok: false, error: `${name}: a cap of 0 € would mean no reduction; leave it empty for no cap.` };
  const minNights = intOrNull(fields[`${prefix}_min_nights`] ?? '');
  const maxNights = intOrNull(fields[`${prefix}_max_nights`] ?? '');
  if (minNights === undefined || maxNights === undefined) return { ok: false, error: `${name}: nights must be whole numbers.` };
  const periods = parseExcludedPeriods(fields[`${prefix}_excluded`] ?? '');
  if (!periods.ok) return { ok: false, error: `${name}: excluded period line ${periods.line} is not "YYYY-MM-DD YYYY-MM-DD Label".` };
  const residences = (fields[`${prefix}_residences`] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return {
    ok: true,
    rule: {
      reductionBps: bps,
      maxReductionCents: cap,
      capMode: prefix === 'member' && fields.member_cap_mode === 'above_public' ? 'above_public' : 'total',
      minNights,
      maxNights,
      unitSlugs: residences.length > 0 ? residences : null,
      excludedPeriods: periods.periods,
    },
  };
}

/** Parse and validate the editor's fields. The schema is the last word. */
export function documentFromForm(fields: PolicyFormFields): FormParse {
  const pub = tierFrom(fields, 'public');
  if (!pub.ok) return pub;
  const mem = tierFrom(fields, 'member');
  if (!mem.ok) return mem;
  const floor = parseEuroToCents(fields.floor_per_night ?? '');
  if (floor === undefined) return { ok: false, error: 'The minimum proceeds per night is not an amount in euros.' };
  const candidate = {
    schemaVersion: 1,
    currency: 'EUR',
    tiers: { public: pub.rule, member: mem.rule },
    minAccommodationCentsPerNight: floor,
  };
  const parsed = policyDocumentSchema.safeParse(candidate);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
  }
  return { ok: true, document: parsed.data };
}

/** The editor's initial values for a document. */
export function formFromDocument(doc: PolicyDocument): PolicyFormFields {
  const out: PolicyFormFields = { floor_per_night: doc.minAccommodationCentsPerNight === null ? '' : formatCentsPlain(doc.minAccommodationCentsPerNight) };
  for (const prefix of ['public', 'member'] as const) {
    const rule = doc.tiers[prefix];
    out[`${prefix}_enabled`] = rule ? 'on' : '';
    out[`${prefix}_percent`] = rule ? formatBps(rule.reductionBps) : '';
    out[`${prefix}_cap`] = rule?.maxReductionCents ? formatCentsPlain(rule.maxReductionCents) : '';
    out[`${prefix}_min_nights`] = rule?.minNights ? String(rule.minNights) : '';
    out[`${prefix}_max_nights`] = rule?.maxNights ? String(rule.maxNights) : '';
    out[`${prefix}_residences`] = rule?.unitSlugs ? rule.unitSlugs.join(', ') : '';
    out[`${prefix}_excluded`] = rule ? formatExcludedPeriods(rule.excludedPeriods) : '';
  }
  out.member_cap_mode = doc.tiers.member?.capMode ?? 'total';
  return out;
}

/**
 * The proposal in docs/booking-platform/decisions.md (D-05 – D-09), as a
 * starting point for a DRAFT. It is not a decision and prices nothing until an
 * owner approves and activates a version made from it.
 */
export const PROPOSED_POLICY_DOCUMENT: PolicyDocument = {
  schemaVersion: 1,
  currency: 'EUR',
  tiers: {
    public: {
      reductionBps: 500,
      maxReductionCents: null,
      capMode: 'total',
      minNights: null,
      maxNights: 27,
      unitSlugs: null,
      excludedPeriods: [
        { from: '2026-12-23', to: '2027-01-02', label: 'Weihnachten / Neujahr 2026' },
        { from: '2027-07-25', to: '2027-08-28', label: 'Bayreuther Festspiele 2027' },
        { from: '2027-12-23', to: '2028-01-02', label: 'Weihnachten / Neujahr 2027' },
      ],
    },
    member: {
      reductionBps: 800,
      maxReductionCents: 15_000,
      capMode: 'total',
      minNights: null,
      maxNights: 27,
      unitSlugs: null,
      excludedPeriods: [
        { from: '2026-12-23', to: '2027-01-02', label: 'Weihnachten / Neujahr 2026' },
        { from: '2027-07-25', to: '2027-08-28', label: 'Bayreuther Festspiele 2027' },
        { from: '2027-12-23', to: '2028-01-02', label: 'Weihnachten / Neujahr 2027' },
      ],
    },
  },
  minAccommodationCentsPerNight: null,
};
