import type { Text } from '@/lib/gallery/schema';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * GALERIE 26 — gallery-level facts (verified only). The works themselves are
 * in lib/gallery/data/artworks.json, maintained through the import
 * (docs/gallery-import.md), never by hand-editing components.
 *
 * Stated by the owners: the name, Bayreuth, the operator, the first artist
 * (Milan Marin, painting), the opening on Saturday 12 December 2026 at 14:00.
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
}

export interface Exhibition {
  id: string;
  title?: Text;
  artistIds: string[];
  /** ISO date-time of the opening, as stated by the owners. */
  opens?: string;
}

export interface GallerySettings {
  name: string;
  city: string;
  operator: string;
  exhibition: Exhibition;
  artists: Artist[];
  /** Search engines may index the gallery. Off until the owners approve publication. */
  indexable: boolean;
}

export const GALLERY: GallerySettings = {
  name: 'Galerie 26',
  city: 'Bayreuth',
  operator: 'BoLaGio GmbH',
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
      // NEEDS CONFIRMATION — biography, portrait, birth year and place.
    },
  ],
  indexable: false,
};
