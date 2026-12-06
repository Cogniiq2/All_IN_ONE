import 'server-only';
import type { Artwork, GalleryContent } from '@/lib/gallery/types';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * PRIVATE TEST FIXTURES — never public.
 *
 * Used only on a developer machine (APP_ENV=local and GALLERY_FIXTURES=true,
 * see lib/gallery/source.ts) to judge layouts with real-world variety:
 * portrait, landscape, square and extreme proportions; sold and reserved
 * works; short and very long texts. The "paintings" are generated abstract
 * compositions, not artworks, and every page that shows them carries a
 * visible "Testdaten" ribbon. Titles are deliberately generic.
 * ══════════════════════════════════════════════════════════════════════════
 */

type Palette = [string, string, string, string];

const PALETTES: Palette[] = [
  ['#e9e1d3', '#b0482f', '#26221f', '#d8b36a'],
  ['#1c2430', '#3f5d7d', '#c9c1b2', '#8c3b2e'],
  ['#d9d4c7', '#6b7d5c', '#2b2b26', '#c79a4e'],
  ['#efe9df', '#1f3a5f', '#d4cdbf', '#a1442b'],
  ['#2a1f1a', '#7c2d1f', '#d9a441', '#e8dcc6'],
  ['#c8cfd1', '#3d4a52', '#eae6dd', '#9a6b3f'],
  ['#e4dccb', '#8a8f6a', '#3a2f28', '#c46a3c'],
  ['#14161a', '#e2dccf', '#5b6b7a', '#b5893f'],
];

/** A deterministic, painterly abstract composition as an SVG data URI. */
function composition(seed: number, width: number, height: number): string {
  let s = seed * 9301 + 49297;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const [ground, a, b, c] = PALETTES[seed % PALETTES.length];
  const fields: string[] = [];
  const n = 3 + Math.floor(rnd() * 3);
  for (let i = 0; i < n; i += 1) {
    const color = [a, b, c][i % 3];
    const x = Math.round(rnd() * width * 0.5);
    const y = Math.round(rnd() * height * 0.6);
    const w = Math.round(width * (0.3 + rnd() * 0.6));
    const h = Math.round(height * (0.12 + rnd() * 0.45));
    fields.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}" opacity="${(0.55 + rnd() * 0.4).toFixed(2)}" filter="url(#b)"/>`);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<defs><filter id="b" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${Math.round(Math.min(width, height) / 60)}"/></filter>
<filter id="g"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="${seed}"/><feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.09 0"/></filter></defs>
<rect width="100%" height="100%" fill="${ground}"/>${fields.join('')}<rect width="100%" height="100%" filter="url(#g)"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const LONG = {
  de: 'Die Arbeit entstand über mehrere Monate in Schichten, die einander teilweise wieder verdecken. Was zuerst aufgetragen wurde, bleibt an den Rändern sichtbar und bestimmt den Rhythmus der Fläche.\n\nAus der Nähe zeigt sich die Spur des Werkzeugs; aus der Distanz schließt sich das Bild zu einer ruhigen, beinahe architektonischen Ordnung. Zwischen beiden Lesarten bewegt sich der Betrachter — und genau dieser Abstand ist Teil der Arbeit.\n\nDieser Text ist ein Platzhalter für Testzwecke und beschreibt kein reales Werk.',
  en: 'The work was built up over several months in layers that partly cover one another again. What was applied first remains visible at the edges and sets the rhythm of the surface.\n\nUp close, the trace of the tool shows; from a distance, the picture closes into a calm, almost architectural order. The viewer moves between the two readings — and that distance is part of the work.\n\nThis text is a placeholder for testing and describes no real work.',
};
const SHORT = { de: 'Platzhaltertext für Testzwecke.', en: 'Placeholder text for testing.' };

const SPECS: Array<[number, number, Artwork['availability'], number | undefined, 'long' | 'short' | 'none']> = [
  [100, 80, 'available', 4800, 'long'],
  [60, 90, 'available', 2900, 'short'],
  [120, 120, 'reserved', 6400, 'long'],
  [40, 30, 'available', 1200, 'none'],
  [150, 100, 'sold', undefined, 'short'],
  [70, 140, 'available', 5200, 'long'],
  [80, 60, 'available', 2400, 'none'],
  [200, 70, 'available', 7800, 'short'],
  [50, 50, 'available', 1800, 'long'],
  [90, 120, 'sold', undefined, 'none'],
  [110, 85, 'available', 3900, 'short'],
  [30, 24, 'available', 950, 'none'],
];

export function fixtureGallery(base: GalleryContent): GalleryContent {
  const artworks: Artwork[] = SPECS.map(([heightCm, widthCm, availability, priceEur, text], i) => {
    const number = i + 1;
    const pxW = 1200;
    const pxH = Math.round((pxW * heightCm) / widthCm);
    const texts = text === 'long' ? { about: LONG, technique: SHORT, interpretation: LONG } : text === 'short' ? { about: SHORT } : undefined;
    return {
      slug: `testwerk-${String(number).padStart(2, '0')}`,
      number,
      artistSlug: 'milan-marin',
      title: `Testwerk ${String(number).padStart(2, '0')}${number === 6 ? ' — Komposition mit sehr langem Titel zur Prüfung des Zeilenumbruchs' : ''}`,
      year: 2019 + (i % 6),
      technique: { de: 'Öl auf Leinwand (Testdaten)', en: 'Oil on canvas (test data)' },
      materials: number % 3 === 0 ? { de: 'Leinwand, Keilrahmen (Testdaten)', en: 'Canvas, stretcher (test data)' } : undefined,
      style: number % 4 === 0 ? { de: 'Abstrakt (Testdaten)', en: 'Abstract (test data)' } : undefined,
      dimensions: { heightCm, widthCm, depthCm: number % 2 === 0 ? 4 : undefined },
      availability,
      priceEur,
      image: { src: composition(number, pxW, pxH), width: pxW, height: pxH, alt: { de: `Generierte Testkomposition ${number}`, en: `Generated test composition ${number}` } },
      texts,
    };
  });
  return {
    ...base,
    exhibition: { ...base.exhibition, artistSlugs: base.exhibition?.artistSlugs ?? ['milan-marin'], title: { de: 'Ausstellungstitel (Testdaten)', en: 'Exhibition title (test data)' } },
    artists: base.artists.map((a) => ({ ...a, biography: LONG })),
    artworks,
    priceNote: { de: 'inkl. MwSt. (Testdaten)', en: 'incl. VAT (test data)' },
  };
}
