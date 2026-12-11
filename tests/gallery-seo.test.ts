import { describe, expect, it, vi } from 'vitest';

// next/font is a build-time transform; outside Next it is only a function returning class names.
vi.mock('next/font/local', () => ({ default: () => ({ variable: 'v', className: 'c', style: {} }) }));
import sitemap from '@/app/sitemap';
import robots from '@/app/robots';
import { metadata as galleryLayout } from '@/app/(gallery)/gallery/layout';
import { metadata as galleryHome } from '@/app/(gallery)/gallery/page';
import ArtworkPage, * as artworkRoute from '@/app/(gallery)/gallery/werke/[id]/page';
import { generateStaticParams } from '@/app/(gallery)/gallery/werke/[id]/page';
import { GALLERY } from '@/lib/gallery/content';
import { gallerySitemapEntries } from '@/lib/gallery/sitemap';
import { SITE_URL } from '@/lib/content/brand';

describe('gallery SEO — prepared, not activated', () => {
  it('is not indexable until the owners switch it on', () => {
    expect(GALLERY.indexable).toBe(false);
    expect(galleryLayout.robots).toMatchObject({ index: false });
  });

  it('adds nothing to the sitemap yet, and never a preview, demo or draft URL', () => {
    expect(gallerySitemapEntries()).toEqual([]);
    const urls = sitemap().map((e) => e.url);
    expect(urls.some((u) => u.includes('/gallery'))).toBe(false);
    expect(urls.some((u) => /vorschau|demo-|g26-/.test(u))).toBe(false);
  });

  it('keeps the accommodation sitemap and robots as they were', () => {
    const urls = sitemap().map((e) => e.url);
    for (const p of ['', '/apartments', '/mieten', '/book-direct', '/bayreuth-2026', '/about', '/contact', '/faq', '/journal']) expect(urls).toContain(`${SITE_URL}${p}`);
    const r = robots();
    expect(r.rules).toEqual([{ userAgent: '*', allow: '/', disallow: ['/api/', '/booking/return'] }]);
  });

  it('builds artwork pages only for public works — drafts and unknown ids are 404', async () => {
    // No `dynamicParams = false` (it 404s every page on the OpenNext Worker); the page guards itself.
    expect('dynamicParams' in artworkRoute).toBe(false);
    for (const id of ['g26-002', 'g26-016', 'g26-999', 'demo-01', '../etc']) expect(() => ArtworkPage({ params: { id } })).toThrow(/NEXT_NOT_FOUND/);
    expect(() => ArtworkPage({ params: { id: 'g26-001' } })).not.toThrow();
    const ids = (await generateStaticParams()).map((p) => p.id);
    expect(ids).toHaveLength(11);
    for (const draft of ['g26-002', 'g26-006', 'g26-008', 'g26-012', 'g26-016', 'g26-020']) expect(ids).not.toContain(draft);
  });

  it('has a canonical gallery URL and factual German metadata', () => {
    expect(galleryHome.alternates?.canonical).toBe('/gallery');
    expect(JSON.stringify(galleryHome.title)).toMatch(/Galerie 26/);
  });
});

describe('gallery share cards', () => {
  it('never carry the accommodation site card on gallery pages', () => {
    for (const m of [galleryLayout, galleryHome]) {
      expect(m.twitter).toMatchObject({ title: expect.stringMatching(/Galerie 26/) });
      expect(m.openGraph).toMatchObject({ siteName: 'Galerie 26 — Bayreuth' });
      expect(JSON.stringify([m.twitter, m.openGraph])).not.toMatch(/Apartments/);
    }
  });
});
