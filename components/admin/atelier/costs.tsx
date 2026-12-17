'use client';

import type { ReactNode } from 'react';
import { ActionForm } from '@/components/admin/finance/controls';
import * as A from '@/lib/atelier/admin-actions';
import type { ActionResult } from '@/lib/atelier/admin-actions';
import { COST_CATEGORY_LABELS, EDITION_COST_CATEGORIES, type CostEntry } from '@/lib/atelier/costs';
import { formatBpAsPercent, formatCentsAsInput } from '@/lib/atelier/admin-input';

/**
 * Edition cost entry in Control (04 §4.8). Add, void and correct — never edit
 * or delete. Every command is validated again on the server, needs
 * `atelier.edit`, writes an audit row in the same transaction, and is refused
 * in any preview ("Preview — read-only").
 */

type R = ActionResult<Record<string, unknown>>;

function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <label className="bc-field" style={wide ? { gridColumn: '1 / -1' } : undefined}>
      <span className="bc-label">{label}</span>
      {children}
    </label>
  );
}

interface Defaults {
  category?: string;
  kind?: string;
  amount?: string;
  vat?: string;
  supplier?: string;
  document_ref?: string;
  note?: string;
}

function CostFields({ d = {} }: { d?: Defaults }) {
  return (
    <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
      <Field label="Category">
        <select name="category" className="bc-input" defaultValue={d.category ?? 'materials'} required>
          {EDITION_COST_CATEGORIES.map((c) => <option key={c} value={c}>{COST_CATEGORY_LABELS[c]}</option>)}
        </select>
      </Field>
      <Field label="Budget or actual">
        <select name="kind" className="bc-input" defaultValue={d.kind ?? 'actual'} required>
          <option value="actual">Actual (invoice, receipt)</option>
          <option value="budget">Budget (planned)</option>
        </select>
      </Field>
      <Field label="Amount, € gross"><input name="amount" className="bc-input" inputMode="decimal" required placeholder="250,00" defaultValue={d.amount} /></Field>
      <Field label="VAT % (only if on the document)"><input name="vat" className="bc-input" inputMode="decimal" placeholder="leave empty" defaultValue={d.vat} /></Field>
      <Field label="Supplier (optional)"><input name="supplier" className="bc-input" maxLength={160} defaultValue={d.supplier} /></Field>
      <Field label="Document reference (optional)"><input name="document_ref" className="bc-input" maxLength={200} placeholder="invoice no." defaultValue={d.document_ref} /></Field>
      <Field label="Note (optional)" wide><input name="note" className="bc-input" maxLength={1000} defaultValue={d.note} /></Field>
    </div>
  );
}

function ReadOnly({ readOnly }: { readOnly: boolean }) {
  return readOnly ? <p className="bc-meta">Preview — read-only. The form can be tried; nothing is saved.</p> : null;
}

export function AddCostForm({ editionId, readOnly }: { editionId: string; readOnly: boolean }) {
  return (
    <ActionForm action={A.addEditionCostAction as (fd: FormData) => Promise<R>} submitLabel="Add cost" success={() => 'Cost recorded.'}>
      <input type="hidden" name="edition_id" value={editionId} />
      <ReadOnly readOnly={readOnly} />
      <CostFields />
      <p className="bc-meta">Gross amount in euro and cent. A VAT rate is stored only when you type the one stated on the document — it is never assumed.</p>
    </ActionForm>
  );
}

/** Void or correct one live entry. A voided entry stays on the record, struck through. */
export function CostEntryActions({ editionId, entry, readOnly }: { editionId: string; entry: CostEntry; readOnly: boolean }) {
  if (entry.voided) return null;
  return (
    <div className="grid gap-2" style={{ minWidth: 0 }}>
      <details className="bc-details">
        <summary>Correct</summary>
        <ActionForm
          action={A.correctEditionCostAction as (fd: FormData) => Promise<R>}
          submitLabel="Void and replace"
          resetOnSuccess={false}
          success={() => 'Corrected: the old entry is voided, the replacement recorded.'}
        >
          <input type="hidden" name="edition_id" value={editionId} />
          <input type="hidden" name="cost_id" value={entry.id} />
          <ReadOnly readOnly={readOnly} />
          <CostFields
            d={{
              category: entry.category,
              kind: entry.kind,
              amount: formatCentsAsInput(entry.amountCents),
              vat: formatBpAsPercent(entry.vatRateBp),
              supplier: entry.supplier ?? '',
              document_ref: entry.documentRef ?? '',
              note: entry.note ?? '',
            }}
          />
          <Field label="Why is it corrected? (kept on the record)" wide><input name="reason" className="bc-input" required minLength={3} maxLength={480} /></Field>
        </ActionForm>
      </details>
      <details className="bc-details">
        <summary>Void</summary>
        <ActionForm
          action={A.voidEditionCostAction as (fd: FormData) => Promise<R>}
          submitLabel="Void entry"
          danger
          confirm="Void this entry? It stays on the record, struck through, and no longer counts."
          success={() => 'Voided. The entry stays on the record.'}
        >
          <input type="hidden" name="edition_id" value={editionId} />
          <input type="hidden" name="cost_id" value={entry.id} />
          <ReadOnly readOnly={readOnly} />
          <Field label="Why is it voided? (kept on the record)" wide><input name="reason" className="bc-input" required minLength={3} maxLength={480} /></Field>
        </ActionForm>
      </details>
    </div>
  );
}
