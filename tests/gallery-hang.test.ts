import { describe, expect, it } from 'vitest';
import { hang, scaleOf, type Hanging } from '@/lib/gallery/hang';
import { formatOpening } from '@/lib/gallery/format';

const w = (h: number | null, wd: number | null = h) => ({ dimensions: h && wd ? { heightCm: h, widthCm: wd } : null, aspect: 1 });

describe('hang — scale from verified dimensions', () => {
  it('classifies by the long edge', () => {
    expect(scaleOf(w(200, 150))).toBe('monumental');
    expect(scaleOf(w(140, 140))).toBe('monumental');
    expect(scaleOf(w(100, 100))).toBe('large');
    expect(scaleOf(w(50, 50))).toBe('intimate');
    expect(scaleOf(w(null))).toBe('large');
  });
});

describe('hang — the wall', () => {
  const works = [w(200, 150), w(100), w(50), w(50), w(140, 140), w(100)];
  const out = hang(works);

  it('places every work exactly once, deterministically', () => {
    expect(out).toHaveLength(works.length);
    expect(hang(works)).toEqual(out);
  });

  it('gives a monumental canvas a wall of its own', () => {
    const rows = out.map((h) => h.row);
    expect(rows.filter((r) => r === out[0].row)).toHaveLength(1);
    expect(rows.filter((r) => r === out[4].row)).toHaveLength(1);
  });

  it('hangs pairs with exactly one work dropped, and never overlapping on the 12-column wall', () => {
    const byRow = new Map<number, typeof out>();
    for (const h of out) byRow.set(h.row, [...(byRow.get(h.row) ?? []), h]);
    for (const group of Array.from(byRow.values())) {
      const spans = group.map((h: Hanging) => {
        const [start, span] = h.column.split(' / span ').map(Number);
        expect(start).toBeGreaterThanOrEqual(1);
        expect(start + span - 1).toBeLessThanOrEqual(12);
        return [start, start + span - 1];
      });
      if (group.length === 2) {
        expect(group.filter((h: Hanging) => h.drop)).toHaveLength(1);
        expect(spans[0][1]).toBeLessThan(spans[1][0]);
      }
    }
  });

  it('keeps every phone column on the 6-column wall', () => {
    for (const h of out) {
      const [start, span] = h.columnPhone.split(' / span ').map(Number);
      expect(start + span - 1).toBeLessThanOrEqual(6);
    }
  });

  it('shows a larger canvas wider than a smaller one', () => {
    const span = (i: number) => Number(out[i].column.split(' / span ')[1]);
    expect(span(0)).toBeGreaterThan(span(1));
    expect(span(1)).toBeGreaterThan(span(2));
  });

  it('handles an empty and a single-work exhibition', () => {
    expect(hang([])).toEqual([]);
    expect(hang([w(50)])).toHaveLength(1);
  });
});

describe('formatOpening', () => {
  it('states the opening in Bayreuth time, in both languages', () => {
    const iso = '2026-12-12T14:00:00+01:00';
    expect(formatOpening(iso, 'de')).toBe('Samstag, 12. Dezember 2026, ab 14 Uhr');
    expect(formatOpening(iso, 'en')).toBe('Saturday, 12 December 2026, from 2 pm');
  });
});
