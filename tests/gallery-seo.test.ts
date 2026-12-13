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
    for (const id of ['g26-016', 'g26-020', 'g26-999', 'demo-01', '../etc']) expect(() => ArtworkPage({ params: { id } })).toThrow(/NEXT_NOT_FOUND/);
    expect(() => ArtworkPage({ params: { id: 'g26-001' } })).not.toThrow();
    const ids = (await generateStaticParams()).map((p) => p.id);
    expect(ids).toHaveLength(15);
    for (const id of ['g26-002', 'g26-006', 'g26-008', 'g26-012']) expect(ids).toContain(id);
    for (const draft of ['g26-016', 'g26-017', 'g26-018', 'g26-019', 'g26-020']) expect(ids).not.toContain(draft);
  });

  it('omits unconfirmed facts from metadata and structured data instead of printing placeholders', () => {
    // g26-002 is published with title, artist and photograph only (owners, 12 Dec 2026).
    // Production, where the draft curatorial texts (and their description) are withheld:
    vi.stubEnv('APP_ENV', 'production');
    const meta = artworkRoute.generateMetadata({ params: { id: 'g26-002' } });
    expect(meta.description).toBe('Milan Marin, „Imaginary Landscape 21“. Original in der Galerie 26, Bayreuth.');
    expect(JSON.stringify(meta)).not.toMatch(/null|undefined|\(\)|, \)/);
    // A confirmed work keeps its facts.
    expect(artworkRoute.generateMetadata({ params: { id: 'g26-001' } }).description).toMatch(/\(2026, Fresko auf Leinwand\)/);
    // Staging shows the work's own description, which names no year, size or technique either.
    vi.stubEnv('APP_ENV', 'staging');
    const draft = artworkRoute.generateMetadata({ params: { id: 'g26-002' } }).description ?? '';
    expect(draft).toMatch(/^Imaginary Landscape 21 von Milan Marin/);
    expect(draft).not.toMatch(/\b(19|20)\d{2}\b|\bcm\b|Fresko|null|undefined/);
    vi.unstubAllEnvs();
    const page = ArtworkPage({ params: { id: 'g26-002' } }) as unknown as { props: { children: { props: Record<string, any> }[] } }; // eslint-disable-line @typescript-eslint/no-explicit-any
    const [view, jsonLd] = page.props.children;
    expect(Object.keys(jsonLd.props.data).sort()).toEqual(['@context', '@id', '@type', 'artform', 'creator', 'identifier', 'image', 'name', 'url']);
    expect(jsonLd.props.data.creator).toEqual({ '@type': 'Person', name: 'Milan Marin' });
    expect([view.props.nav.index + 1, view.props.nav.total]).toEqual([2, 15]);
    expect([view.props.work.year, view.props.work.technique, view.props.work.dimensions, view.props.work.price]).toEqual([null, null, null, { kind: 'on_request' }]);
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
