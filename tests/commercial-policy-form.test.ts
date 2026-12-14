import { describe, expect, it } from 'vitest';
import {
  documentFromForm,
  formFromDocument,
  formatBps,
  parseEuroToCents,
  parseExcludedPeriods,
  parsePercentToBps,
  PROPOSED_POLICY_DOCUMENT,
} from '@/lib/pricing/policy-form';
import { policyDocumentSchema } from '@/lib/pricing/commercial-policy';

describe('policy form parsing', () => {
  it('parses percentages to basis points from text, exactly', () => {
    expect(parsePercentToBps('5')).toBe(500);
    expect(parsePercentToBps('4,5')).toBe(450);
    expect(parsePercentToBps('4.55 %')).toBe(455);
    expect(parsePercentToBps('0.07')).toBe(7);
    expect(parsePercentToBps('')).toBeNull();
    expect(parsePercentToBps('-5')).toBeNull();
    expect(parsePercentToBps('5.555')).toBeNull();
    expect(parsePercentToBps('abc')).toBeNull();
  });

  it('parses euro amounts to cents from text, exactly', () => {
    expect(parseEuroToCents('150')).toBe(15_000);
    expect(parseEuroToCents('150,5')).toBe(15_050);
    expect(parseEuroToCents('1.500,00')).toBe(150_000);
    expect(parseEuroToCents('1500.99 €')).toBe(150_099);
    expect(parseEuroToCents('0,29')).toBe(29); // 0.29 × 100 in floats is 28.999…
    expect(parseEuroToCents('')).toBeNull();
    expect(parseEuroToCents('-1')).toBeUndefined();
    expect(parseEuroToCents('1,234')).toBeUndefined();
  });

  it('parses excluded periods and names the bad line', () => {
    expect(parseExcludedPeriods('2027-07-25 2027-08-28 Festspiele\n\n2026-12-23 – 2027-01-02 Neujahr')).toEqual({
      ok: true,
      periods: [
        { from: '2027-07-25', to: '2027-08-28', label: 'Festspiele' },
        { from: '2026-12-23', to: '2027-01-02', label: 'Neujahr' },
      ],
    });
    expect(parseExcludedPeriods('2027-07-25 2027-08-28 ok\n25.07.2027 28.08.2027 bad')).toEqual({ ok: false, line: 2 });
    expect(parseExcludedPeriods('2027-08-28 2027-07-25 reversed')).toEqual({ ok: false, line: 1 });
  });

  it('round-trips the proposal through the form', () => {
    expect(policyDocumentSchema.safeParse(PROPOSED_POLICY_DOCUMENT).success).toBe(true);
    const fields = formFromDocument(PROPOSED_POLICY_DOCUMENT);
    expect(fields.public_percent).toBe('5');
    expect(fields.member_cap).toBe('150');
    expect(documentFromForm(fields)).toEqual({ ok: true, document: PROPOSED_POLICY_DOCUMENT });
  });

  it('refuses what the schema refuses, with a readable reason', () => {
    const fields = formFromDocument(PROPOSED_POLICY_DOCUMENT);
    expect(documentFromForm({ ...fields, public_percent: '31' })).toMatchObject({ ok: false });
    expect(documentFromForm({ ...fields, member_cap: '0' })).toMatchObject({ ok: false });
    expect(documentFromForm({ ...fields, public_min_nights: '5', public_max_nights: '2' })).toMatchObject({ ok: false });
    expect(documentFromForm({ ...fields, public_percent: 'five' })).toEqual({ ok: false, error: 'Public: the percentage is not a number (e.g. 5 or 4,5).' });
  });

  it('a disabled tier is null', () => {
    const r = documentFromForm({ ...formFromDocument(PROPOSED_POLICY_DOCUMENT), public_enabled: '' });
    expect(r.ok && r.document.tiers.public).toBeNull();
  });

  it('formats basis points for display', () => {
    expect(formatBps(500)).toBe('5');
    expect(formatBps(450)).toBe('4,5');
    expect(formatBps(455)).toBe('4,55');
  });
});

import { can } from '@/lib/admin/permissions';
import { previewAllows } from '@/lib/admin/preview';

describe('direct-rates permissions', () => {
  it('viewer reads; operator drafts and suspends; only admin approves', () => {
    expect(can('viewer', 'commercial.view')).toBe(true);
    expect(can('viewer', 'commercial.edit')).toBe(false);
    expect(can('viewer', 'commercial.suspend')).toBe(false);
    expect(can('operator', 'commercial.edit')).toBe(true);
    expect(can('operator', 'commercial.suspend')).toBe(true);
    expect(can('operator', 'commercial.approve')).toBe(false);
    expect(can('admin', 'commercial.approve')).toBe(true);
    expect(can('unknown', 'commercial.view')).toBe(false);
  });

  it('the preview demo may read and nothing else', () => {
    expect(previewAllows('commercial.view')).toBe(true);
    expect(previewAllows('commercial.edit')).toBe(false);
    expect(previewAllows('commercial.suspend')).toBe(false);
    expect(previewAllows('commercial.approve')).toBe(false);
  });
});
