import 'server-only';
import type { Artwork } from '@/lib/gallery/schema';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * THE DEMONSTRATION CATALOGUE — twenty test works, never real, never public.
 *
 * Exists so the owners can walk the complete exhibition before the real
 * photographs arrive. It is a separate catalogue with its own ids
 * ("demo-01" …, never "g26-…"), its own artist ("Demonstration — kein Werk
 * von Milan Marin") and generated abstract images that carry the word
 * DEMONSTRATION. It is only reachable through /gallery/vorschau, which
 * requires a signed preview cookie issued to a signed-in BoLaGio Control
 * operator, and which answers 404 on production whatever the cookie says
 * (lib/gallery/preview.ts). It renders through the same components as the
 * real exhibition.
 * ══════════════════════════════════════════════════════════════════════════
 */

export const DEMO_ARTIST = { id: 'demonstration', name: 'Demonstration' } as const;
export const DEMO_BASE = '/gallery/vorschau';

type Spec = {
  title: string;
  px: [number, number];          // source pixel size: varied resolutions, incl. a deliberately small one
  cm: [number, number, number?]; // height, width, depth
  year: number;
  technique: string;
  availability: Artwork['availability'];
  priceEur: number | null;
  display: Artwork['priceDisplay'];
  text: 'none' | 'short' | 'long';
};

const SPECS: Spec[] = [
  { title: 'Studie in Ocker', px: [3200, 4000], cm: [100, 80, 4], year: 2021, technique: 'Öl auf Leinwand', availability: 'available', priceEur: 4800, display: 'shown', text: 'long' },
  { title: 'Horizont, früh', px: [4500, 3000], cm: [60, 90], year: 2022, technique: 'Acryl auf Leinwand', availability: 'available', priceEur: 2900, display: 'shown', text: 'short' },
  { title: 'Quadrat I', px: [3000, 3000], cm: [80, 80, 3], year: 2020, technique: 'Öl und Wachs auf Holz', availability: 'reserved', priceEur: 3600, display: 'shown', text: 'long' },
  { title: 'Band', px: [6000, 2000], cm: [50, 150], year: 2023, technique: 'Mischtechnik auf Leinwand', availability: 'available', priceEur: 7400, display: 'shown', text: 'short' },
  { title: 'Stehende Figur, grau', px: [2000, 5000], cm: [200, 80, 4], year: 2019, technique: 'Öl auf Leinwand', availability: 'sold', priceEur: null, display: 'hidden', text: 'long' },
  { title: 'Kleine Nachtarbeit', px: [900, 1125], cm: [30, 24], year: 2024, technique: 'Gouache auf Papier', availability: 'available', priceEur: 450, display: 'shown', text: 'none' },
  { title: 'Was das Licht übrig lässt, wenn der Raum sich schließt', px: [4000, 3000], cm: [90, 120], year: 2023, technique: 'Öl auf Leinwand', availability: 'available', priceEur: 12800, display: 'shown', text: 'long' },
  { title: 'Rot über Blau', px: [3000, 3750], cm: [125, 100, 4], year: 2022, technique: 'Acryl und Pigment auf Leinwand', availability: 'available', priceEur: null, display: 'on_request', text: 'short' },
  { title: 'Fenster', px: [2400, 2400], cm: [40, 40], year: 2021, technique: 'Öl auf Holz', availability: 'sold', priceEur: null, display: 'hidden', text: 'short' },
  { title: 'Landschaft ohne Ort', px: [5400, 3600], cm: [120, 180, 5], year: 2024, technique: 'Öl auf Leinwand', availability: 'available', priceEur: 38000, display: 'shown', text: 'long' },
  { title: 'Notiz', px: [1600, 2000], cm: [50, 40], year: 2020, technique: 'Tusche auf Papier', availability: 'not_for_sale', priceEur: null, display: 'hidden', text: 'short' },
  { title: 'Zwei Stimmen', px: [4200, 2800], cm: [80, 120], year: 2023, technique: 'Acryl auf Leinwand', availability: 'reserved', priceEur: 6900, display: 'shown', text: 'none' },
  { title: 'Ruhepunkt', px: [3000, 3000], cm: [100, 100, 4], year: 2022, technique: 'Öl auf Leinwand', availability: 'available', priceEur: 5600, display: 'shown', text: 'long' },
  { title: 'Steigend', px: [1800, 4500], cm: [180, 72], year: 2021, technique: 'Mischtechnik auf Leinwand', availability: 'available', priceEur: 8200, display: 'shown', text: 'short' },
  { title: 'Fragment XII', px: [1200, 1500], cm: [35, 28], year: 2024, technique: 'Öl auf Karton', availability: 'available', priceEur: 980, display: 'shown', text: 'none' },
  { title: 'Ufer', px: [6000, 2400], cm: [60, 150], year: 2023, technique: 'Acryl auf Leinwand', availability: 'sold', priceEur: null, display: 'hidden', text: 'long' },
  { title: 'Ohne Titel (Grün)', px: [3200, 4000], cm: [100, 80], year: 2020, technique: 'Öl auf Leinwand', availability: 'available', priceEur: null, display: 'on_request', text: 'short' },
  { title: 'Abend', px: [3600, 2700], cm: [60, 80], year: 2022, technique: 'Öl auf Leinwand', availability: 'reserved', priceEur: 4200, display: 'shown', text: 'short' },
  { title: 'Gegenüber', px: [2800, 3500], cm: [150, 120, 5], year: 2024, technique: 'Öl und Acryl auf Leinwand', availability: 'available', priceEur: 16500, display: 'shown', text: 'long' },
  { title: 'Letzte Fläche', px: [3000, 3000], cm: [60, 60], year: 2019, technique: 'Pigment und Bindemittel auf Leinwand', availability: 'available', priceEur: 2400, display: 'shown', text: 'short' },
];

const T = (de: string, en: string) => ({ de, en });
const DEMO_NOTE = ' (Demonstration — kein reales Werk.)';
const SHORT = T('Kurzer Demonstrationstext. Er beschreibt kein reales Werk.', 'Short demonstration text. It describes no real work.');
const LONG = T(
  'Die Arbeit ist in Schichten aufgebaut, die einander teilweise wieder verdecken. Was zuerst aufgetragen wurde, bleibt an den Rändern sichtbar und bestimmt den Rhythmus der Fläche.\n\nAus der Nähe zeigt sich die Spur des Werkzeugs; aus der Distanz schließt sich das Bild zu einer ruhigen, beinahe architektonischen Ordnung. Zwischen beiden Lesarten bewegt sich der Betrachter — und dieser Abstand ist Teil der Arbeit.\n\nDieser Text ist ein Demonstrationstext und beschreibt kein reales Werk.',
  'The work is built up in layers that partly cover one another again. What was applied first remains visible at the edges and sets the rhythm of the surface.\n\nUp close, the trace of the tool shows; from a distance, the picture closes into a calm, almost architectural order. The viewer moves between the two readings — and that distance is part of the work.\n\nThis is a demonstration text and describes no real work.'
);

export const DEMO_WIDTHS = [640, 1280, 2400] as const;

function demoImage(id: string, [w, h]: [number, number], n: number): Artwork['image'] {
  const widths = DEMO_WIDTHS.filter((x) => x <= w);
  const sizes = widths.length ? widths : [w];
  return {
    original: `demonstration/${id}.svg`,
    width: w,
    height: h,
    variants: sizes.map((width) => ({ width, src: `${DEMO_BASE}/bild/${id}-${width}.svg` })),
    hiRes: `${DEMO_BASE}/bild/${id}-${Math.min(w, 3200)}.svg`,
    alt: T(`Generierte Demonstrationskomposition ${n}, kein Kunstwerk`, `Generated demonstration composition ${n}, not an artwork`),
    caption: null,
  };
}

export const DEMO_ARTWORKS: Artwork[] = SPECS.map((s, i) => {
  const n = i + 1;
  const id = `demo-${String(n).padStart(2, '0')}`;
  const [heightCm, widthCm, depthCm] = s.cm;
  return {
    id,
    displayOrder: n,
    artistId: DEMO_ARTIST.id,
    exhibitionId: 'demonstration',
    publication: 'published',
    publishedAt: '2026-12-01T00:00:00+01:00',
    contentReview: 'approved',
    title: `${s.title}`,
    titleTranslation: null,
    subtitle: s.text === 'long' ? T('Demonstration eines Untertitels', 'A demonstration subtitle') : null,
    year: s.year,
    heightCm,
    widthCm,
    depthCm: depthCm ?? null,
    technique: T(`${s.technique}`, `${s.technique} (demonstration)`),
    medium: n % 3 === 0 ? T('Pigment, Öl', 'Pigment, oil') : null,
    materials: n % 4 === 0 ? T('Leinwand, Keilrahmen aus Kiefer', 'Canvas, pine stretcher') : null,
    style: n % 5 === 0 ? T('Abstrakt', 'Abstract') : null,
    framing: n % 6 === 0 ? T('Schattenfugenrahmen, Eiche natur', 'Floating frame, natural oak') : null,
    shortDescription: s.text === 'none' ? null : T(`Demonstrationswerk ${n}.${DEMO_NOTE}`, `Demonstration work ${n}. Not a real work.`),
    description: s.text === 'none' ? null : s.text === 'short' ? SHORT : LONG,
    process: s.text === 'long' ? SHORT : null,
    context: s.text === 'long' && n % 2 === 1 ? LONG : null,
    interpretation: s.text === 'long' ? SHORT : null,
    quote: n === 7 ? { text: T('Ein Demonstrationszitat — von niemandem gesagt.', 'A demonstration quotation — said by no one.'), source: 'Demonstration' } : null,
    provenance: null,
    editorial: null,
    artistStatement: null,
    priceCents: s.priceEur === null ? null : s.priceEur * 100,
    currency: 'EUR',
    availability: s.availability,
    priceDisplay: s.display,
    priceNote: s.display === 'shown' ? T('inkl. MwSt. — Demonstration, steuerliche Angabe ungeprüft', 'incl. VAT — demonstration, tax statement unverified') : null,
    image: demoImage(id, s.px, n),
    details: [],
    seoTitle: null,
    seoDescription: null,
  };
});

export function findDemoArtwork(id: string): Artwork | null {
  return DEMO_ARTWORKS.find((a) => a.id === id) ?? null;
}

/* ── Generated images (served only through the gated preview route) ───── */

const PALETTES: Array<[string, string, string, string]> = [
  ['#e9e1d3', '#b0482f', '#26221f', '#d8b36a'],
  ['#1c2430', '#3f5d7d', '#c9c1b2', '#8c3b2e'],
  ['#d9d4c7', '#6b7d5c', '#2b2b26', '#c79a4e'],
  ['#efe9df', '#1f3a5f', '#d4cdbf', '#a1442b'],
  ['#2a1f1a', '#7c2d1f', '#d9a441', '#e8dcc6'],
  ['#c8cfd1', '#3d4a52', '#eae6dd', '#9a6b3f'],
  ['#e4dccb', '#8a8f6a', '#3a2f28', '#c46a3c'],
  ['#14161a', '#e2dccf', '#5b6b7a', '#b5893f'],
];

/** A deterministic abstract composition, marked DEMONSTRATION, at the requested width. */
export function demoSvg(id: string, requestedWidth: number): string | null {
  const a = findDemoArtwork(id);
  if (!a?.image) return null;
  const seed = a.displayOrder;
  const width = Math.max(64, Math.min(requestedWidth, a.image.width));
  const height = Math.round((width * a.image.height) / a.image.width);
  let s = seed * 9301 + 49297;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const [ground, c1, c2, c3] = PALETTES[seed % PALETTES.length];
  const marks: string[] = [];
  const mode = seed % 3;
  const n = 3 + Math.floor(rnd() * 4);
  for (let i = 0; i < n; i += 1) {
    const color = [c1, c2, c3][i % 3];
    const op = (0.55 + rnd() * 0.4).toFixed(2);
    if (mode === 1) {
      const y = Math.round(rnd() * height);
      marks.push(`<rect x="0" y="${y}" width="${width}" height="${Math.round(height * (0.05 + rnd() * 0.22))}" fill="${color}" opacity="${op}"/>`);
    } else if (mode === 2) {
      marks.push(`<circle cx="${Math.round(rnd() * width)}" cy="${Math.round(rnd() * height)}" r="${Math.round(Math.min(width, height) * (0.12 + rnd() * 0.3))}" fill="${color}" opacity="${op}" filter="url(#b)"/>`);
    } else {
      marks.push(`<rect x="${Math.round(rnd() * width * 0.5)}" y="${Math.round(rnd() * height * 0.6)}" width="${Math.round(width * (0.3 + rnd() * 0.6))}" height="${Math.round(height * (0.12 + rnd() * 0.45))}" fill="${color}" opacity="${op}" filter="url(#b)"/>`);
    }
  }
  const fs = Math.max(10, Math.round(width / 70));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<defs><filter id="b" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${Math.round(Math.min(width, height) / 60)}"/></filter>
<filter id="g"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="${seed}"/><feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.09 0"/></filter></defs>
<rect width="100%" height="100%" fill="${ground}"/>${marks.join('')}<rect width="100%" height="100%" filter="url(#g)"/>
<text x="${width - fs}" y="${height - fs}" text-anchor="end" font-family="Arial, sans-serif" font-size="${fs}" letter-spacing="${fs / 5}" fill="#ffffff" fill-opacity="0.55" stroke="#000" stroke-opacity="0.25" stroke-width="${fs / 20}">DEMONSTRATION · ${id.toUpperCase()}</text></svg>`;
}
