import 'server-only';
import { GALLERY } from '@/lib/gallery/content';
import type { Artist, Artwork, GalleryContent } from '@/lib/gallery/types';

/**
 * The one place pages read gallery content from. Private fixtures replace the
 * (still empty) collection only on a developer machine, and only when asked
 * for: APP_ENV=local AND GALLERY_FIXTURES=true. Any deployed environment
 * serves the verified content in lib/gallery/content.ts, nothing else.
 */
export function usingFixtures(): boolean {
  return process.env.APP_ENV === 'local' && process.env.GALLERY_FIXTURES === 'true';
}

export async function galleryContent(): Promise<GalleryContent> {
  if (!usingFixtures()) return GALLERY;
  const { fixtureGallery } = await import('@/lib/gallery/fixtures');
  return fixtureGallery(GALLERY);
}

export async function findArtwork(slug: string): Promise<{ artwork: Artwork; artist?: Artist; index: number; total: number; prev?: Artwork; next?: Artwork } | null> {
  const content = await galleryContent();
  const works = [...content.artworks].sort((a, b) => a.number - b.number);
  const index = works.findIndex((w) => w.slug === slug);
  if (index < 0) return null;
  const artwork = works[index];
  return {
    artwork,
    artist: content.artists.find((a) => a.slug === artwork.artistSlug),
    index,
    total: works.length,
    prev: works[index - 1],
    next: works[index + 1],
  };
}
