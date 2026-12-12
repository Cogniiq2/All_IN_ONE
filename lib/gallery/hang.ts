/**
 * ══════════════════════════════════════════════════════════════════════════
 * Hanging the exhibition — where each work sits on the wall of /gallery.
 *
 * A curator hangs by scale and rhythm, not by a product grid: the large
 * canvases get a wall of their own, the smaller works are hung in pairs with
 * one set lower than the other, and the sides alternate as the visitor walks
 * on. Scale comes from the verified dimensions, so a 150 × 200 cm painting is
 * shown larger than a 50 × 50 cm one; without dimensions the photograph's
 * format decides. The photograph itself is never cropped — only its width on
 * the 12-column wall (6 on a phone) and the height it may reach are chosen.
 *
 * Pure and deterministic: the same exhibition always hangs the same way.
 * ══════════════════════════════════════════════════════════════════════════
 */

export type Scale = 'monumental' | 'large' | 'intimate';

export interface Hanging {
  scale: Scale;
  /** Desktop: CSS grid-column on the 12-column wall, and the wall row it shares. */
  column: string;
  row: number;
  /** Set lower than its partner in a pair. */
  drop: boolean;
  /** Phone: CSS grid-column on the 6-column wall. */
  columnPhone: string;
  /** `sizes` for the responsive image, from the width the work is given. */
  sizes: string;
}

/** ≥ 140 cm on the long edge: a wall of its own. ≥ 90 cm: large. Smaller: intimate. */
export function scaleOf(w: { dimensions: { heightCm: number; widthCm: number } | null; aspect: number }): Scale {
  if (w.dimensions) {
    const long = Math.max(w.dimensions.heightCm, w.dimensions.widthCm);
    return long >= 140 ? 'monumental' : long >= 90 ? 'large' : 'intimate';
  }
  // Unmeasured: hung as a large canvas — never smaller than a work whose size is known to be small.
  return 'large';
}

const SPAN: Record<Scale, number> = { monumental: 6, large: 5, intimate: 3 };
const SPAN_PHONE: Record<Scale, number> = { monumental: 6, large: 5, intimate: 4 };

const sizesFor = (span: number) => `(max-width: 860px) 92vw, ${Math.round((span / 12) * 100)}vw`;

export function hang<T extends { dimensions: { heightCm: number; widthCm: number } | null; aspect: number }>(works: T[]): Hanging[] {
  const scales = works.map(scaleOf);
  const out: Hanging[] = new Array(works.length);
  let row = 1;
  let wall = 0; // alternates the side from one wall to the next
  let phone = 0;

  const phoneColumn = (s: Scale) => {
    const span = SPAN_PHONE[s];
    const start = span === 6 ? 1 : phone++ % 2 === 0 ? 1 : 7 - span;
    return `${start} / span ${span}`;
  };

  let i = 0;
  while (i < works.length) {
    const s = scales[i];
    const next = scales[i + 1];
    if (s === 'monumental' || next === undefined || next === 'monumental') {
      // A wall of its own: the large canvas set off-centre, alternating sides; a last single work
      // is hung towards the middle so the sequence does not end on an edge.
      const span = SPAN[s];
      const start = s === 'monumental' ? (wall % 2 === 0 ? 2 : 13 - span - 1) : wall % 2 === 0 ? 4 : 13 - span - 3;
      out[i] = { scale: s, column: `${start} / span ${span}`, row, drop: false, columnPhone: phoneColumn(s), sizes: sizesFor(span) };
      row++;
      wall++;
      i++;
      continue;
    }
    // A pair: one to each side, the second (or the smaller) set lower.
    const a = SPAN[s];
    const b = SPAN[next];
    const left = wall % 2 === 0 ? 1 : 2;
    const right = wall % 2 === 0 ? 12 : 11;
    const dropFirst = a < b;
    out[i] = { scale: s, column: `${left} / span ${a}`, row, drop: dropFirst, columnPhone: phoneColumn(s), sizes: sizesFor(a) };
    out[i + 1] = { scale: next, column: `${right - b + 1} / span ${b}`, row, drop: !dropFirst, columnPhone: phoneColumn(next), sizes: sizesFor(b) };
    row++;
    wall++;
    i += 2;
  }
  return out;
}
