import { describe, expect, it } from 'vitest';
import { galleryShare, shareImageOf } from '@/lib/gallery/seo';
import type { ArtworkImage } from '@/lib/gallery/schema';

const image: ArtworkImage = {
  original: 'g26-001-original.jpg',
  width: 4000,
  height: 3000,
  variants: [480, 800, 1280, 1920, 2560].map((w) => ({ width: w, src: `/images/gallery/g26-001/g26-001-${w}.jpg`, avif: `/images/gallery/g26-001/g26-001-${w}.avif` })),
  hiRes: '/images/gallery/g26-001/g26-001-hires.jpg',
  alt: { de: 'Ölgemälde', en: 'Oil painting' },
  caption: null,
} as unknown as ArtworkImage;

// Share metadata (lib/gallery/seo.ts) and the sitemap index (lib/gallery/sitemap-index.ts).
describe('gallery share metadata', () => {
  it('shares the smallest JPEG at least 1200 px wide, at the original proportions', () => {
    expect(shareImageOf(image)).toEqual({ url: '/images/gallery/g26-001/g26-001-1280.jpg', width: 1280, height: 960, alt: 'Ölgemälde' });
  });

  it('falls back to the largest variant of a small photograph, and to nothing without one', () => {
    const small = { ...image, variants: image.variants.slice(0, 2) } as ArtworkImage;
    expect(shareImageOf(small)?.url).toBe('/images/gallery/g26-001/g26-001-800.jpg');
    expect(shareImageOf(null)).toBeNull();
  });

  it('gives Open Graph and Twitter the gallery title — never the accommodation site card', () => {
    const m = galleryShare({ title: 'Werk — Galerie 26, Bayreuth', description: 'Original.', image: shareImageOf(image) });
    expect(m.openGraph).toMatchObject({ siteName: 'Galerie 26 — Bayreuth', title: 'Werk — Galerie 26, Bayreuth', type: 'website' });
    expect(m.twitter).toMatchObject({ card: 'summary_large_image', title: 'Werk — Galerie 26, Bayreuth' });
    expect(JSON.stringify(m)).not.toMatch(/Apartments|BoLaGio/);
    expect(galleryShare({ title: 't', description: 'd', image: null }).twitter).toMatchObject({ card: 'summary' });
  });
});

describe('sitemap index', () => {
  it('matches the catalogue exactly (re-run the import if this fails — never edit either file by hand)', async () => {
    const { CATALOGUE } = await import('@/lib/gallery/catalogue');
    const { deriveSitemapIndex } = await import('@/lib/gallery/sitemap-index');
    const index = (await import('@/lib/gallery/data/sitemap-index.json')).default;
    expect(index).toEqual(deriveSitemapIndex(CATALOGUE));
  });

  it('lists published works only, in display order', async () => {
    const { deriveSitemapIndex } = await import('@/lib/gallery/sitemap-index');
    const w = (id: string, order: number, publication: string) => ({ id, displayOrder: order, publication, publishedAt: publication === 'published' ? '2026-12-12T14:00:00+01:00' : null });
    const cat = { schema: 'galerie-26.catalogue.v1', artworks: [w('g26-002', 2, 'published'), w('g26-001', 1, 'published'), w('g26-003', 3, 'draft'), w('g26-004', 4, 'archived')] };
    expect(deriveSitemapIndex(cat as never).works.map((x) => x.id)).toEqual(['g26-001', 'g26-002']);
  });
});
