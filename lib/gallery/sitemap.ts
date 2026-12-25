import 'server-only';
import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/content/brand';
import { GALLERY } from '@/lib/gallery/content';
import raw from '@/lib/gallery/data/sitemap-index.json';
import type { SitemapIndex } from '@/lib/gallery/sitemap-index';
import { artworkUrl } from '@/lib/gallery/urls';

/**
 * Galerie 26 sitemap entries — prepared, inactive.
 *
 * Empty while GALLERY.indexable is false (the owners switch it on with the
 * publication of the real works). Then: /gallery, the pages of artists that
 * have one (profilePath — the portrait and its exhibition record), and every
 * PUBLISHED work. Filtered archive views are never listed (canonical: the register).
 * Never drafts, never archived works (their URLs keep answering for printed
 * QR codes but are not promoted), never the preview or its demonstration
 * works — those live under /gallery/vorschau, which this never lists.
 *
 * Reads the small sitemap index, not the catalogue: see lib/gallery/sitemap-index.ts.
 */
const index = raw as SitemapIndex;
export function gallerySitemapEntries(): MetadataRoute.Sitemap {
  if (!GALLERY.indexable) return [];
  const works = index.works;
  if (works.length === 0) return [];
  return [
    { url: `${SITE_URL}/gallery`, changeFrequency: 'weekly', priority: 0.7 },
    ...GALLERY.artists.flatMap((artist) =>
      artist.profilePath
        ? [
            { url: `${SITE_URL}${artist.profilePath}`, changeFrequency: 'monthly' as const, priority: 0.6 },
            { url: `${SITE_URL}${artist.profilePath}/archiv`, changeFrequency: 'yearly' as const, priority: 0.4 },
          ]
        : [],
    ),
    ...works.map((a) => ({
      url: artworkUrl(a.id),
      lastModified: a.publishedAt ? new Date(a.publishedAt) : undefined,
      changeFrequency: 'monthly' as const,
      priority: 0.6,
    })),
  ];
}
