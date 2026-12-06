/**
 * ══════════════════════════════════════════════════════════════════════════
 * GALERIE 26 — the content model.
 *
 * One artwork is one record. Every field that is not verified by the gallery
 * is optional and stays `undefined`; the pages omit what is absent instead of
 * rendering a placeholder. Nothing here may be filled in to "complete" a page.
 * ══════════════════════════════════════════════════════════════════════════
 */

export type Localized = { de: string; en: string };
export type GalleryLocale = keyof Localized;

export type Availability = 'available' | 'reserved' | 'sold';

export interface ArtworkImage {
  /** Path under /public (registered in lib/gallery/content.ts) or, for private fixtures only, a data URI. */
  src: string;
  /** Intrinsic pixel size — the page reserves exactly this proportion, so nothing shifts while it loads. */
  width: number;
  height: number;
  /** A larger file for the fullscreen viewer, when one exists. */
  hiRes?: string;
  alt: Localized;
}

export interface Dimensions {
  heightCm: number;
  widthCm: number;
  depthCm?: number;
}

/** Longer texts, each shown only when present. Paragraphs separated by blank lines. */
export interface ArtworkTexts {
  about?: Localized;
  technique?: Localized;
  context?: Localized;
  interpretation?: Localized;
}

export interface Artwork {
  /** URL segment: /gallery/werke/<slug>. Stable — it is printed in the QR code next to the painting. */
  slug: string;
  /** Exhibition number, printed on the wall label (1 → "01"). */
  number: number;
  artistSlug: string;
  /** Titles are not translated unless the artist provides a translation. */
  title: string;
  titleTranslation?: Localized;
  year?: number;
  technique?: Localized;
  materials?: Localized;
  style?: Localized;
  dimensions?: Dimensions;
  availability: Availability;
  /** Whole euros. Shown only together with the gallery's confirmed price note (see content.ts). */
  priceEur?: number;
  image?: ArtworkImage;
  texts?: ArtworkTexts;
}

export interface Artist {
  slug: string;
  name: string;
  discipline?: Localized;
  /** Paragraphs separated by blank lines. */
  biography?: Localized;
  portrait?: ArtworkImage;
  born?: { year?: number; place?: string };
  livesAndWorks?: string;
}

export interface Exhibition {
  title?: Localized;
  artistSlugs: string[];
  /** ISO dates, when confirmed. */
  opens?: string;
  closes?: string;
}

export interface GalleryContent {
  name: string;
  city: string;
  operator: string;
  exhibition?: Exhibition;
  artists: Artist[];
  artworks: Artwork[];
  /**
   * The legally required price statement (PAngV): e.g. "inkl. 19 % MwSt."
   * or the applicable art-trade treatment. NEEDS CONFIRMATION by the owners
   * and their tax adviser — until it is set, prices are not displayed and
   * every work reads "Preis auf Anfrage".
   */
  priceNote?: Localized;
  /** Search engines may index the gallery. Off until the owners approve the launch. */
  indexable: boolean;
}
