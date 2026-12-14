'use client';

import { ActionForm } from '@/components/admin/finance/controls';
import { createDraftAction, updateDraftAction } from '@/lib/pricing/actions';
import type { PolicyFormFields } from '@/lib/pricing/policy-form';

/** `datetime-local` → ISO instant, in the operator's own time zone. Empty stays empty. */
function toInstant(fd: FormData, name: string): void {
  const raw = String(fd.get(name) ?? '').trim();
  if (!raw) return;
  const t = new Date(raw);
  if (!Number.isNaN(t.getTime())) fd.set(name, t.toISOString());
}

/** ISO instant → the `datetime-local` value in the operator's own time zone. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function TierFields({ prefix, defaults }: { prefix: 'public' | 'member'; defaults: PolicyFormFields }) {
  const member = prefix === 'member';
  return (
    <fieldset className="grid gap-3" style={{ border: '1px solid hsl(var(--bc-line))', borderRadius: 'var(--radius-sm)', padding: 12 }}>
      <legend className="bc-label" style={{ padding: '0 6px' }}>
        {member ? 'Member advantage (Residence Privileges) — the member’s TOTAL reduction' : 'Public direct advantage — every guest booking direct'}
      </legend>
      <label className="flex items-center gap-2 bc-meta">
        <input type="checkbox" name={`${prefix}_enabled`} defaultChecked={defaults[`${prefix}_enabled`] === 'on'} /> Offer this tier
      </label>
      <div className="row">
        <label className="bc-field"><span className="bc-label">Reduction %</span><input name={`${prefix}_percent`} className="bc-input" inputMode="decimal" defaultValue={defaults[`${prefix}_percent`]} placeholder={member ? '8' : '5'} /></label>
        <label className="bc-field"><span className="bc-label">Cap per stay € (empty = none)</span><input name={`${prefix}_cap`} className="bc-input" inputMode="decimal" defaultValue={defaults[`${prefix}_cap`]} /></label>
        {member && (
          <label className="bc-field">
            <span className="bc-label">The cap limits</span>
            <select name="member_cap_mode" className="bc-select" defaultValue={defaults.member_cap_mode || 'total'}>
              <option value="total">the member’s whole reduction</option>
              <option value="above_public">only the advantage above the public one</option>
            </select>
          </label>
        )}
        <label className="bc-field"><span className="bc-label">Min. nights</span><input name={`${prefix}_min_nights`} className="bc-input" inputMode="numeric" defaultValue={defaults[`${prefix}_min_nights`]} /></label>
        <label className="bc-field"><span className="bc-label">Max. nights</span><input name={`${prefix}_max_nights`} className="bc-input" inputMode="numeric" defaultValue={defaults[`${prefix}_max_nights`]} /></label>
      </div>
      <label className="bc-field">
        <span className="bc-label">Residences (slugs, comma-separated; empty = every direct-bookable residence)</span>
        <input name={`${prefix}_residences`} className="bc-input" defaultValue={defaults[`${prefix}_residences`]} placeholder="schulstrasse-i, schulstrasse-ii" />
      </label>
      <label className="bc-field">
        <span className="bc-label">Excluded periods — one per line: first night, last night, label. A stay touching one gets no reduction from this tier.</span>
        <textarea name={`${prefix}_excluded`} className="bc-input" rows={4} style={{ height: 'auto', fontFamily: 'var(--font-mono, ui-monospace)' }} defaultValue={defaults[`${prefix}_excluded`]} placeholder="2027-07-25 2027-08-28 Bayreuther Festspiele 2027" />
      </label>
    </fieldset>
  );
}

export function PolicyEditor({
  id,
  defaults,
  effectiveFrom = null,
  effectiveTo = null,
  note = null,
}: {
  /** Absent: a new draft. Present: edit that draft. */
  id?: string;
  defaults: PolicyFormFields;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  note?: string | null;
}) {
  const action = (fd: FormData) => {
    toInstant(fd, 'effective_from');
    toInstant(fd, 'effective_to');
    return id ? updateDraftAction(fd) : createDraftAction(fd);
  };
  return (
    <ActionForm
      action={action}
      submitLabel={id ? 'Save draft' : 'Create draft'}
      resetOnSuccess={false}
      success={(r) => `Draft v${String(r.version)} saved. A draft prices nothing; an owner approves and puts it in force.`}
    >
      {id && <input type="hidden" name="id" value={id} />}
      <TierFields prefix="public" defaults={defaults} />
      <TierFields prefix="member" defaults={defaults} />
      <div className="row">
        <label className="bc-field"><span className="bc-label">Minimum accommodation proceeds per night € (margin floor; empty = none)</span><input name="floor_per_night" className="bc-input" inputMode="decimal" defaultValue={defaults.floor_per_night} /></label>
        <label className="bc-field"><span className="bc-label">In force from (empty = when activated)</span><input name="effective_from" type="datetime-local" className="bc-input" defaultValue={toLocalInput(effectiveFrom)} /></label>
        <label className="bc-field"><span className="bc-label">In force until (empty = open-ended)</span><input name="effective_to" type="datetime-local" className="bc-input" defaultValue={toLocalInput(effectiveTo)} /></label>
      </div>
      <label className="bc-field"><span className="bc-label">Note for the owners</span><input name="note" className="bc-input" maxLength={500} defaultValue={note ?? ''} /></label>
    </ActionForm>
  );
}
