import type { Text } from '@/lib/gallery/schema';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * GALERIE 26 — gallery-level facts (verified only). The works themselves are
 * in lib/gallery/data/artworks.json, maintained through the import
 * (docs/gallery-import.md), never by hand-editing components.
 *
 * Stated by the owners: the name, Bayreuth, the operator, the first artist
 * (Milan Marin, painting; academic artist (akademischer Künstler) and art historian), the opening on
 * Saturday 12 December 2026 at 14:00, the address Schulstraße 1, 95444 Bayreuth.
 * NEEDS CONFIRMATION marks what is outstanding.
 * ══════════════════════════════════════════════════════════════════════════
 */

export interface Artist {
  id: string;
  name: string;
  discipline?: Text;
  /**
   * Paragraphs separated by blank lines — the artist's own text, complete and in its
   * original order. Never shortened or rewritten here (tests/gallery-artist.test.ts compares
   * it with the supplied source in content/gallery/artists/<id>/).
   */
  biography?: Text;
  /**
   * The photograph as supplied, never cropped. `sources` are srcsets of the same sizes
   * (scripts/gallery/portrait.mjs); `src` is the JPEG fallback.
   */
  portrait?: {
    src: string;
    width: number;
    height: number;
    alt: Text;
    sources?: { avif: string; webp: string; jpeg: string };
    /** Only when the owners supply one. */
    credit?: string;
  };
  born?: { year?: number; place?: string };
  /** ISO date, only when the artist's own text states it. */
  birthDate?: string;
  livesAndWorks?: string;
  /** The artist's profession as the owners state it, e.g. "academic artist (akademischer Künstler) and art historian". */
  profession?: Text;
  /**
   * TIME-SENSITIVE — an office the artist holds, as his biography states it. Review before
   * every publication; when it changes, change the sentence in `biography` with it (the
   * tests fail while the two disagree).
   */
  role?: { text: Text; asOf: string };
  /** One sentence of the biography about recognition, quoted verbatim on the exhibition page. */
  recognition?: Text;
  /** The artist's own page, when there is one. */
  profilePath?: string;
}

/** Where the gallery is. Stated by the owners; shown in the visit section. */
export interface Venue {
  street: string;
  postalCode: string;
  city: string;
}

export interface Exhibition {
  id: string;
  title?: Text;
  artistIds: string[];
  /** ISO date-time of the opening, as stated by the owners. */
  opens?: string;
}

/**
 * The official Galerie 26 logo, once the owners supply it (docs: GALERIE-26-WEDNESDAY-CONTENT-IMPORT.md § 5).
 * Put the file under /public/images/gallery-brand/ — SVG preferred, otherwise a transparent PNG at
 * least 3× the displayed height (≥ 200 px tall). Dark artwork on transparent: the gallery is light.
 * Used, at a modest height, in the header and the footer only — never over or next to an artwork in
 * the viewer, never stamped onto a photograph. Until set, the typographic wordmark is shown.
 */
export interface GalleryLogo {
  /** Public path, e.g. '/images/gallery-brand/galerie-26.svg'. */
  src: string;
  /** Intrinsic size (for an SVG: its viewBox) — fixes the aspect ratio, so nothing shifts on load. */
  width: number;
  height: number;
}

export interface GallerySettings {
  name: string;
  city: string;
  operator: string;
  venue?: Venue;
  exhibition: Exhibition;
  artists: Artist[];
  /** Search engines may index the gallery. Off until the owners approve publication. */
  indexable: boolean;
  /** The official logo; null shows the typographic wordmark. */
  logo: GalleryLogo | null;
  /**
   * The image shown when the exhibition page is shared (1200×630 or larger, JPEG, under /public).
   * Unset: the main photograph of the first exhibited work — the art itself, never altered.
   */
  shareImage?: { src: string; width: number; height: number; alt: string };
}

/**
 * A discreet "Galerie 26" link in the accommodation site's footer. Off until the owners approve
 * the gallery's publication — the public site does not link to it before then.
 */
export const GALLERY_SITE_LINK = false;

export const GALLERY: GallerySettings = {
  name: 'Galerie 26',
  city: 'Bayreuth',
  operator: 'BoLaGio GmbH',
  // Stated by the owners (11 Dec 2026). Regular opening hours: NEEDS CONFIRMATION — none are shown.
  venue: { street: 'Schulstraße 1', postalCode: '95444', city: 'Bayreuth' },
  exhibition: {
    id: 'g26-2026-eroeffnung',
    // NEEDS CONFIRMATION — exhibition title.
    artistIds: ['milan-marin'],
    opens: '2026-12-12T14:00:00+01:00',
  },
  artists: [
    {
      id: 'milan-marin',
      name: 'Milan Marin',
      discipline: { de: 'Malerei', en: 'Painting' },
      // Stated by the owners (11 Dec 2026).
      profession: { de: 'Akademischer Künstler und Kunsthistoriker', en: 'Academic artist and art historian' },
      // Supplied by the artist (25 Dec 2026): German text and his English text, sentence for sentence
      // as supplied. English: one paragraph break added between intact sentences, and the closing
      // parenthesis of the collection list added — the only change. Sources and the Croatian and
      // Italian versions: content/gallery/artists/milan-marin/.
      biography: {
        de: [
          'Milan Marin wurde am 18. Juni 1955 geboren. Er schloss sein Studium der Kunstgeschichte an der Philosophischen Fakultät der Universität Ljubljana ab. An der Akademie für Bildende Kunst und Design in Ljubljana erwarb er den Magistergrad in Malerei. Er nahm an zahlreichen Einzel- und Gruppenausstellungen in Kroatien, Slowenien, Österreich, Italien, Schweden, Frankreich, Deutschland, Rumänien, Bosnien und Herzegowina sowie in weiteren Ländern teil.',
          'Für sein Schaffen erhielt er mehr als fünfzig internationale Preise und Auszeichnungen. Seine Werke befinden sich in zahlreichen privaten Räumen und öffentlichen Sammlungen. Dazu zählen die Kunstsammlung von Grožnjan, die Bestände der Küstengalerien Piran und der Galerie Milotić in Pula, die Sammlungen der Städte Umag und Vodnjan sowie die Sammlungen der Italienischen Union in Pula, von Buje, Sečovlje, Kastav (Rijeka), Novigrad (Istrien), Novi Grad (Bosnien und Herzegowina) und Bosanska Gradiška (Bosnien und Herzegowina). Zwei seiner Skulpturen befinden sich im öffentlichen Raum der Stadt Umag.',
          'Milan Marin ist Präsident der Kroatischen Gesellschaft der bildenden Künstler Istriens. Er lebt und arbeitet in Umag auf der Halbinsel Istrien in Kroatien.',
        ].join('\n\n'),
        en: [
          'Milan Marin was born on 18 June 1955. He completed his art history degree at the Philosophical Faculty in Ljubljana and obtained his MA in painting from the Academy of Fine Arts and Design in Ljubljana. Marin participated in numerous solo and group exhibitions across Croatia, Slovenia, Austria, Italy, Sweden, France, Germany, Romania, Bosnia and Herzegovina, and elsewhere.',
          'His work has earned him more than fifty international accolades and distinctions. The artist’s artworks are represented in many private spaces and public collections (Grožnjan Municipal Visual Art Holdings, Piran Coastal Galleries’ Holdings, Holdings of Gallery Milotić in Pula, Municipal Collections of Umag and Vodnjan, Collection of the Italian Union in Pula, Buje, Sečovlje, Kastav (Rijeka), Novigrad (Istria), Novi Grad (Bosnia and Herzegovina), and Bosanska Gradiška (Bosnia and Herzegovina)). Two of his artworks are displayed in public spaces within Umag.',
          'Milan Marin holds the position of president at the Croatian Society of Visual Artists of Istria. He lives and works in the Istrian city of Umag, Croatia.',
        ].join('\n\n'),
      },
      recognition: {
        de: 'Für sein Schaffen erhielt er mehr als fünfzig internationale Preise und Auszeichnungen.',
        en: 'His work has earned him more than fifty international accolades and distinctions.',
      },
      // TIME-SENSITIVE — as stated in the biography supplied on 25 Dec 2026.
      role: {
        text: {
          de: 'Präsident der Kroatischen Gesellschaft der bildenden Künstler Istriens',
          en: 'President of the Croatian Society of Visual Artists of Istria',
        },
        asOf: '2026-12-25',
      },
      born: { year: 1955 },
      birthDate: '1955-06-18',
      livesAndWorks: 'Umag',
      // Supplied by the owners (25 Dec 2026), shown as supplied: no crop, no retouching. No credit supplied.
      portrait: {
        src: '/images/gallery/artists/milan-marin/portrait-1280.jpg',
        width: 1733,
        height: 2000,
        alt: {
          de: 'Milan Marin, Schwarzweißfotografie vor dunklem Hintergrund. Er stützt das Kinn auf die Faust und blickt seitlich nach unten; langes dunkles Haar, grauer Bart, helles Hemd.',
          en: 'Milan Marin, black-and-white photograph against a dark background. He rests his chin on his fist and looks down to the side; long dark hair, grey beard, light shirt.',
        },
        sources: {
          avif: '/images/gallery/artists/milan-marin/portrait-480.avif 480w, /images/gallery/artists/milan-marin/portrait-800.avif 800w, /images/gallery/artists/milan-marin/portrait-1280.avif 1280w, /images/gallery/artists/milan-marin/portrait-1733.avif 1733w',
          webp: '/images/gallery/artists/milan-marin/portrait-480.webp 480w, /images/gallery/artists/milan-marin/portrait-800.webp 800w, /images/gallery/artists/milan-marin/portrait-1280.webp 1280w, /images/gallery/artists/milan-marin/portrait-1733.webp 1733w',
          jpeg: '/images/gallery/artists/milan-marin/portrait-480.jpg 480w, /images/gallery/artists/milan-marin/portrait-800.jpg 800w, /images/gallery/artists/milan-marin/portrait-1280.jpg 1280w, /images/gallery/artists/milan-marin/portrait-1733.jpg 1733w',
        },
      },
      profilePath: '/gallery/milan-marin',
    },
  ],
  indexable: false,
  // NEEDS CONFIRMATION — the official logo file (supplied by the owners).
  logo: null,
};
