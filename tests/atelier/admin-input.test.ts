import { describe, expect, it } from 'vitest';
import {
  berlinLocalToIso, centsToCsv, csvCell, editionFromForm, formatBpAsPercent, formatCentsAsInput,
  isoToBerlinLocal, parseEuroToCents, parsePercentToBp, toCsv,
} from '@/lib/atelier/admin-input';
import { can } from '@/lib/admin/permissions';
import { previewAllows } from '@/lib/admin/preview';

describe('money input, without floats', () => {
  it.each([
    ['59', 5900], ['59,00', 5900], ['59.00', 5900], ['59,5', 5950], ['1.190,00', 119000], ['1190', 119000], ['0,10', 10], ['69 €', 6900],
  ])('%s → %i cents', (raw, cents) => {
    expect(parseEuroToCents(raw)).toEqual({ ok: true, value: cents });
  });
  it.each(['', 'abc', '59,001', '-5', '1e3', '59,,00', '1.19,00'])('refuses %j', (raw) => {
    expect(parseEuroToCents(raw).ok).toBe(false);
  });
  it('round-trips the input format', () => {
    expect(formatCentsAsInput(5900)).toBe('59,00');
    expect(formatCentsAsInput(119005)).toBe('1190,05');
  });
});

describe('VAT is a percentage the owners set — empty stays unset', () => {
  it('parses to basis points', () => {
    expect(parsePercentToBp('19')).toEqual({ ok: true, value: 1900 });
    expect(parsePercentToBp('7')).toEqual({ ok: true, value: 700 });
    expect(parsePercentToBp('0')).toEqual({ ok: true, value: 0 });
    expect(parsePercentToBp('19,5')).toEqual({ ok: true, value: 1950 });
    expect(parsePercentToBp('')).toEqual({ ok: true, value: null });
  });
  it('refuses nonsense', () => {
    for (const bad of ['abc', '101', '19,555', '-7']) expect(parsePercentToBp(bad).ok, bad).toBe(false);
  });
  it('formats back', () => {
    expect(formatBpAsPercent(1900)).toBe('19');
    expect(formatBpAsPercent(1950)).toBe('19,5');
    expect(formatBpAsPercent(null)).toBe('');
  });
});

describe('Bayreuth wall time', () => {
  it('winter and summer offsets', () => {
    expect(berlinLocalToIso('2027-01-15T19:00')).toEqual({ ok: true, value: '2027-01-15T18:00:00.000Z' });
    expect(berlinLocalToIso('2027-07-15T19:00')).toEqual({ ok: true, value: '2027-07-15T17:00:00.000Z' });
  });
  it('refuses the hour that does not exist at the spring clock change', () => {
    expect(berlinLocalToIso('2027-03-28T02:30').ok).toBe(false);
  });
  it('round-trips', () => {
    expect(isoToBerlinLocal('2027-07-15T17:00:00.000Z')).toBe('2027-07-15T19:00');
  });
});

describe('edition form', () => {
  const base = {
    slug: 'atelier-session-januar', format_code: 'session', title_de: 'Atelier Session', starts_at: '2027-01-15T19:00',
    ends_at: '2027-01-15T22:00', capacity: '20', price: '59,00', vat: '', max_per_order: '6',
  };
  it('accepts a draft without VAT (publishing is refused in the database until it is set)', () => {
    const r = editionFromForm(base);
    expect(r.ok && r.value).toMatchObject({ priceCents: 5900, vatRateBp: null, capacity: 20, titleEn: 'Atelier Session', doorsAt: '2027-01-15T18:00:00.000Z' });
  });
  it('refuses bad slugs, reversed times and out-of-range numbers', () => {
    expect(editionFromForm({ ...base, slug: 'Bad Slug' }).ok).toBe(false);
    expect(editionFromForm({ ...base, ends_at: '2027-01-15T18:00' }).ok).toBe(false);
    expect(editionFromForm({ ...base, doors_at: '2027-01-15T19:30' }).ok).toBe(false);
    expect(editionFromForm({ ...base, capacity: '0' }).ok).toBe(false);
    expect(editionFromForm({ ...base, capacity: '501' }).ok).toBe(false);
    expect(editionFromForm({ ...base, max_per_order: '21' }).ok).toBe(false);
  });
});

describe('CSV', () => {
  it('neutralises spreadsheet formulas in guest data', () => {
    expect(csvCell('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(csvCell('+49 921')).toBe("'+49 921");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('-1')).toBe("'-1");
    expect(csvCell('Müller; Anna')).toBe('"Müller; Anna"');
    expect(csvCell(42)).toBe('42');
    expect(csvCell(null)).toBe('');
  });
  it('has a BOM, semicolons and CRLF', () => {
    expect(toCsv(['a', 'b'], [[1, 'x']])).toBe('﻿a;b\r\n1;x\r\n');
    expect(centsToCsv(23600)).toBe('236,00');
  });
});

describe('Atelier capabilities', () => {
  it('viewer reads, operator works the door, admin publishes and refunds', () => {
    expect(can('viewer', 'atelier.view')).toBe(true);
    expect(can('viewer', 'atelier.checkin')).toBe(false);
    expect(can('operator', 'atelier.checkin')).toBe(true);
    expect(can('operator', 'atelier.publish')).toBe(false);
    expect(can('operator', 'atelier.refund')).toBe(false);
    expect(can('admin', 'atelier.publish')).toBe(true);
    expect(can('admin', 'atelier.refund')).toBe(true);
  });
  it('the preview demo reaches none of it', () => {
    for (const c of ['atelier.view', 'atelier.edit', 'atelier.publish', 'atelier.checkin', 'atelier.refund', 'atelier.export'] as const) {
      expect(previewAllows(c), c).toBe(false);
    }
  });
});
