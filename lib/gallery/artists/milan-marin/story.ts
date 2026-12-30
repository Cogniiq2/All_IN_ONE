import type { L } from '@/lib/gallery/register';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * "Spuren eines Lebens" / "Traces of a Life" — Galerie 26's editorial title for
 * Milan Marin's page. Not an exhibition of his and never attributed to him: the
 * motif comes from his exhibitions titled „Tragovi" (Grožnjan 2002, Umag 2003,
 * Umag 2010; S010, S011, S014).
 *
 * Every date on the page is a row of his supplied exhibition record, named
 * here by its source reference and resolved on the server (the reference
 * itself is never sent to the browser). Every painting is a record of the live
 * catalogue, named by its permanent id: a work that is not published is left
 * out entirely — image, title, link and caption.
 *
 * Details are rectangles of the photograph in fractions of its width and
 * height, chosen by looking at the works (docs: content/gallery/artists/
 * milan-marin/README.md → Details). A detail is always labelled and always
 * followed by the whole, undistorted painting; it never asks for more pixels
 * than the photograph has (tests/gallery-artist.test.ts).
 * ══════════════════════════════════════════════════════════════════════════
 */

export interface Region {
  /** Left, top and size as fractions of the photograph (square details). */
  x: number;
  y: number;
  size: number;
}

export interface Encounter {
  artworkId: string;
  /** How the painting is met — four different compositions, no repeated trick. */
  form: 'opening-detail' | 'horizon' | 'paired-detail' | 'still';
  /** A detail rectangle (opening-detail, paired-detail). */
  detail?: Region;
  /** The observed horizon as a fraction of the photograph's height (horizon). */
  horizon?: number;
  /** What the composition points at — said in the caption, never invented about the work. */
  note: L;
}

export const MILAN_MARIN_STORY = {
  title: { de: 'Spuren eines Lebens', en: 'Traces of a Life' },

  /** 1996–2003 — the first dated rows of the supplied lists, never called his first show. */
  early: {
    lead: 'S001',
    then: ['S008', 'G013'],
  },

  /** 2002 · 2003 · 2010 — the three exhibitions titled „Tragovi". */
  tragovi: {
    rows: ['S010', 'S011', 'S014'],
    /**
     * A current painting beside the three dates: a curatorial juxtaposition by Galerie 26,
     * not a work from those exhibitions. Imaginary Landscape 90 (2023): incised lines.
     */
    juxtaposition: { artworkId: 'g26-004', detail: { x: 0.17, y: 0.05, size: 0.48 } satisfies Region },
  },

  /** 2016–2023 — the bodies of work in the supplied record, and paintings from them in Bayreuth. */
  bodies: {
    rows: ['S025', 'S032', 'S033'],
    encounters: [
      {
        artworkId: 'g26-001',
        form: 'opening-detail',
        detail: { x: 0.24, y: 0.39, size: 0.48 },
        note: { de: 'Die helle Passage zwischen den dunklen Massen.', en: 'The pale passage between the dark masses.' },
      },
      {
        artworkId: 'g26-003',
        form: 'horizon',
        horizon: 0.295,
        note: { de: 'Eine Linie auf der Höhe des Horizonts im Bild.', en: 'A rule at the height of the painting’s horizon.' },
      },
      {
        artworkId: 'g26-015',
        form: 'paired-detail',
        detail: { x: 0.44, y: 0.25, size: 0.54 },
        note: { de: 'V-Formen und Kreuze, Reihe an Reihe.', en: 'V forms and crosses, row upon row.' },
      },
      {
        artworkId: 'g26-013',
        form: 'still',
        note: { de: 'Der weiße Bogen führt zum Rand.', en: 'The white arc leads to the edge.' },
      },
    ] satisfies Encounter[],
  },

  /** 2019–2026 — curatorial projects, labelled as his work as a curator. */
  curatorial: ['C001', 'C002', 'C014'],
} as const;
