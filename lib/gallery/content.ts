import type { GalleryContent } from '@/lib/gallery/types';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * GALERIE 26 — verified content only.
 *
 * Stated by the owners: the gallery's name, that it is in Bayreuth, that it is
 * operated by BoLaGio GmbH, and that its first artist is Milan Marin (painting).
 * Everything else — exhibition title and dates, biography, portrait, the
 * works themselves, the price note — is added here when it is supplied.
 * NEEDS CONFIRMATION marks what is outstanding.
 *
 * To publish a work: add its photograph under public/images/gallery/, then an
 * entry in `artworks`. The homepage switches from its pre-exhibition state to
 * the exhibition automatically, and /gallery/werke/<slug> exists from then on.
 * ══════════════════════════════════════════════════════════════════════════
 */
export const GALLERY: GalleryContent = {
  name: 'Galerie 26',
  city: 'Bayreuth',
  operator: 'BoLaGio GmbH',
  exhibition: {
    // NEEDS CONFIRMATION — exhibition title, opening and closing dates.
    artistSlugs: ['milan-marin'],
  },
  artists: [
    {
      slug: 'milan-marin',
      name: 'Milan Marin',
      discipline: { de: 'Malerei', en: 'Painting' },
      // NEEDS CONFIRMATION — biography, portrait, birth year and place.
    },
  ],
  // NEEDS CONFIRMATION — the works (≈ 20), with photographs and specifications.
  artworks: [],
  // NEEDS CONFIRMATION — see GalleryContent.priceNote.
  priceNote: undefined,
  indexable: false,
};
