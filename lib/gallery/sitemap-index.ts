import { isExhibited, type Catalogue } from './schema'; // relative: also loaded by scripts/gallery/import.ts (vite-node, no @ alias)

/**
 * The few facts the sitemap needs about the works, kept in their own small file
 * (lib/gallery/data/sitemap-index.json, written by the import next to the catalogue).
 *
 * Why: the sitemap route is bundled separately from the gallery pages, so importing the
 * catalogue there put a second full copy of every text into the Worker — which has a hard
 * size limit (3 MiB gzip on the Workers Free plan). tests/gallery-seo.test.ts fails if this
 * file and the catalogue ever disagree.
 */
export const SITEMAP_INDEX_SCHEMA = 'galerie-26.sitemap-index.v1';

export interface SitemapIndex {
  schema: typeof SITEMAP_INDEX_SCHEMA;
  /** Published works only, in display order. */
  works: { id: string; publishedAt: string | null }[];
}

export function deriveSitemapIndex(cat: Catalogue): SitemapIndex {
  return {
    schema: SITEMAP_INDEX_SCHEMA,
    works: cat.artworks
      .filter(isExhibited)
      .sort((a, b) => a.displayOrder - b.displayOrder)
      .map((a) => ({ id: a.id, publishedAt: a.publishedAt ?? null })),
  };
}
