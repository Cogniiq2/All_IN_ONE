/**
 * ══════════════════════════════════════════════════════════════════════════
 * Edition costs (04 §4.8) — the pure part: form validation and the ledger.
 *
 * Costs are an accountable record. An entry is never edited and never
 * deleted: a mistake is VOIDED (operator, time, reason) and a correction
 * voids the entry and adds its replacement, which names the entry it
 * corrects. The database enforces it (guard trigger, no DELETE grant,
 * atelier.add/void/correct_edition_cost); this module validates the operator's
 * input before it gets there and shapes the record for the screen.
 *
 * Money in integer cents, parsed from text without a float. A VAT rate only
 * when the operator types one from the supplier's document — never a default.
 * No I/O: unit-tested in tests/atelier/economics.test.ts.
 * ══════════════════════════════════════════════════════════════════════════
 */
import { EDITION_COST_CATEGORIES, type EditionCostCategory, type EditionCostKind, type EditionCostRow } from '@/lib/platform/schema';
import { parseEuroToCents, parsePercentToBp, type Parsed } from './admin-input';

export { EDITION_COST_CATEGORIES };

export const EDITION_COST_KINDS: readonly EditionCostKind[] = ['budget', 'actual'];

/** Operator-facing labels (Control is English, like the rest of the Atelier screens). */
export const COST_CATEGORY_LABELS: Readonly<Record<EditionCostCategory, string>> = {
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

export interface CostFields {
  category: EditionCostCategory;
  kind: EditionCostKind;
  amountCents: number;
  vatRateBp: number | null;
  supplier: string | null;
  documentRef: string | null;
  note: string | null;
}

/** The largest single entry the form accepts (100 000 €); the database allows 1 000 000 €. */
export const MAX_COST_CENTS = 10_000_000;

function optional(raw: string | undefined, max: number, label: string): Parsed<string | null> {
  const v = (raw ?? '').trim().replace(/\s+/g, ' ');
  if (v === '') return { ok: true, value: null };
  if (v.length > max) return { ok: false, error: `${label} is longer than ${max} characters.` };
  return { ok: true, value: v };
}

/** One cost entry from the form. Every rule the database also enforces, said in words first. */
export function costFromForm(f: Record<string, string | undefined>): Parsed<CostFields> {
  const category = (f.category ?? '').trim();
  if (!(EDITION_COST_CATEGORIES as readonly string[]).includes(category)) return { ok: false, error: 'Choose a cost category.' };
  const kind = (f.kind ?? '').trim();
  if (kind !== 'budget' && kind !== 'actual') return { ok: false, error: 'Choose budget or actual.' };
  const amount = parseEuroToCents(f.amount ?? '');
  if (!amount.ok) {
    if ((f.amount ?? '').trim() === '') return { ok: false, error: 'Enter the amount.' };
    return { ok: false, error: /out of range/.test(amount.error) ? 'The amount is out of range.' : 'The amount must look like 250 or 250,00 (€, gross).' };
  }
  if (amount.value <= 0) return { ok: false, error: 'The amount must be above 0 €. To take an entry back, void it.' };
  if (amount.value > MAX_COST_CENTS) return { ok: false, error: 'The amount is out of range.' };
  const vat = parsePercentToBp(f.vat ?? '');
  if (!vat.ok) return { ok: false, error: 'VAT must be the percentage on the document, such as 19 or 7 — or empty.' };
  const supplier = optional(f.supplier, 160, 'Supplier');
  if (!supplier.ok) return supplier;
  const documentRef = optional(f.document_ref, 200, 'Document reference');
  if (!documentRef.ok) return documentRef;
  const note = optional(f.note, 1000, 'Note');
  if (!note.ok) return note;
  return {
    ok: true,
    value: {
      category: category as EditionCostCategory,
      kind,
      amountCents: amount.value,
      vatRateBp: vat.value,
      supplier: supplier.value,
      documentRef: documentRef.value,
      note: note.value,
    },
  };
}

/** A void or correction reason: 3–500 characters, said by a person. */
export function voidReasonFrom(raw: string | undefined): Parsed<string> {
  const v = (raw ?? '').trim().replace(/\s+/g, ' ');
  if (v.length < 3) return { ok: false, error: 'Say why (at least a few words): the reason stays on the record.' };
  if (v.length > 480) return { ok: false, error: 'The reason is longer than 480 characters.' };
  return { ok: true, value: v };
}

/* ── The ledger ────────────────────────────────────────────────────────── */

export interface CostEntry {
  id: string;
  category: string;
  categoryLabel: string;
  kind: EditionCostKind | string;
  amountCents: number;
  vatRateBp: number | null;
  supplier: string | null;
  documentRef: string | null;
  note: string | null;
  enteredBy: string;
  enteredAt: string;
  voided: { at: string; by: string; reason: string } | null;
  /** The entry this one corrects, and the one that corrected this one. */
  correctsId: string | null;
  correctedById: string | null;
}

/** Every entry, oldest first, with its void and correction links. Voided entries stay visible. */
export function costLedger(rows: readonly EditionCostRow[]): CostEntry[] {
  const correctedBy = new Map<string, string>();
  for (const r of rows) if (r.corrects_id) correctedBy.set(r.corrects_id, r.id);
  return [...rows]
    .sort((a, b) => a.entered_at.localeCompare(b.entered_at) || a.id.localeCompare(b.id))
    .map((r) => ({
      id: r.id,
      category: r.category,
      categoryLabel: COST_CATEGORY_LABELS[r.category as EditionCostCategory] ?? r.category,
      kind: r.kind,
      amountCents: r.amount_cents,
      vatRateBp: r.vat_rate_bp ?? null,
      supplier: r.supplier,
      documentRef: r.document_ref,
      note: r.note,
      enteredBy: r.entered_by,
      enteredAt: r.entered_at,
      voided: r.voided_at ? { at: r.voided_at, by: r.voided_by ?? '', reason: r.void_reason ?? '' } : null,
      correctsId: r.corrects_id ?? null,
      correctedById: correctedBy.get(r.id) ?? null,
    }));
}

/** Only live (non-voided) entries count — in totals, budget vs actual and the contribution. */
export function liveCosts<T extends Pick<EditionCostRow, 'voided_at'>>(rows: readonly T[]): T[] {
  return rows.filter((r) => !r.voided_at);
}

export interface BudgetLine {
  category: string;
  label: string;
  budgetCents: number;
  actualCents: number;
  /** actual − budget; null while either side is missing. */
  varianceCents: number | null;
}

/** Budget vs actual per category, live entries only, in the fixed category order. */
export function budgetVsActual(rows: readonly EditionCostRow[]): BudgetLine[] {
  const by = new Map<string, { budget: number; actual: number; hasBudget: boolean; hasActual: boolean }>();
  for (const r of liveCosts(rows)) {
    const e = by.get(r.category) ?? { budget: 0, actual: 0, hasBudget: false, hasActual: false };
    const cents = Math.max(0, Math.trunc(r.amount_cents));
    if (r.kind === 'budget') { e.budget += cents; e.hasBudget = true; }
    else if (r.kind === 'actual') { e.actual += cents; e.hasActual = true; }
    by.set(r.category, e);
  }
  const order = [...EDITION_COST_CATEGORIES, ...Array.from(by.keys()).filter((c) => !(EDITION_COST_CATEGORIES as readonly string[]).includes(c))];
  return order
    .filter((c) => by.has(c))
    .map((c) => {
      const e = by.get(c)!;
      return {
        category: c,
        label: COST_CATEGORY_LABELS[c as EditionCostCategory] ?? c,
        budgetCents: e.budget,
        actualCents: e.actual,
        varianceCents: e.hasBudget && e.hasActual ? e.actual - e.budget : null,
      };
    });
}
