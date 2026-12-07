import 'server-only';
import raw from '@/lib/gallery/data/artworks.json';
import { SITE_URL } from '@/lib/content/brand';
import { GALLERY, type Artist } from '@/lib/gallery/content';
import { CatalogueSchema, isExhibited, isPublic, publicationProblems, type Artwork } from '@/lib/gallery/schema';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * The REAL catalogue — the only one production ever serves.
 *
 * Parsed and checked when the server module loads: a malformed file, a
 * duplicate id, or a published record that is not publishable fails the
 * build and the tests instead of reaching a visitor. Drafts exist here but
 * are never returned by the public functions below.
 * ══════════════════════════════════════════════════════════════════════════
 */
export const CATALOGUE = CatalogueSchema.parse(raw);

const artistIds = GALLERY.artists.map((a) => a.id);
for (const a of CATALOGUE.artworks) {
  if (a.publication === 'draft') continue;
  const problems = publicationProblems(a, artistIds);
  if (problems.length > 0) throw new Error(`Galerie 26: ${a.id} is ${a.publication} but not publishable: ${problems.join('; ')}`);
}

/** The permanent URL of a work — what its QR code encodes. Never derived from the title. */
export function artworkUrl(id: string): string {
  return `${SITE_URL}/gallery/werke/${id}`;
}

export function exhibitedArtworks(): Artwork[] {
  return CATALOGUE.artworks.filter(isExhibited).sort((a, b) => a.displayOrder - b.displayOrder);
}

/** Published or archived works — every id whose permanent URL answers. */
export function publicArtworks(): Artwork[] {
  return CATALOGUE.artworks.filter(isPublic).sort((a, b) => a.displayOrder - b.displayOrder);
}

export function findPublicArtwork(id: string): Artwork | null {
  return CATALOGUE.artworks.find((a) => a.id === id && isPublic(a)) ?? null;
}

export function findArtist(id: string): Artist | undefined {
  return GALLERY.artists.find((a) => a.id === id);
}
