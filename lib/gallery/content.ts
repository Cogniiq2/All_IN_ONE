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
  /** Paragraphs separated by blank lines. */
  biography?: Text;
  portrait?: { src: string; width: number; height: number; alt: Text };
  born?: { year?: number; place?: string };
  livesAndWorks?: string;
  /** The artist's profession as the owners state it, e.g. "academic artist (akademischer Künstler) and art historian". */
  profession?: Text;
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
      // NEEDS CONFIRMATION — biography, portrait, birth year and place.
    },
  ],
  indexable: false,
  // NEEDS CONFIRMATION — the official logo file (supplied by the owners).
  logo: null,
};
