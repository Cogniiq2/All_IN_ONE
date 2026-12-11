import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import raw from '@/lib/gallery/data/artworks.json';
import {
  ARTWORK_ID,
  ArtworkSchema,
  CatalogueSchema,
  isExhibited,
  isPublic,
  priceLine,
  publicationProblems,
  type Artwork,
} from '@/lib/gallery/schema';
import { CATALOGUE, artworkUrl, exhibitedArtworks, findPublicArtwork, publicArtworks } from '@/lib/gallery/catalogue';
import { GALLERY } from '@/lib/gallery/content';
import { DEMO_ARTIST, DEMO_ARTWORKS, DEMO_BASE, demoSvg, findDemoArtwork } from '@/lib/gallery/demo';
import { SITE_URL } from '@/lib/content/brand';

const artists = GALLERY.artists.map((a) => a.id);
// An empty draft: g26-001 as it stood before its photograph was imported.
const base: Artwork = { ...CATALOGUE.artworks[0], image: null };

function complete(over: Partial<Artwork> = {}): Artwork {
  return ArtworkSchema.parse({
    ...base,
    publication: 'published',
    publishedAt: '2026-12-12T14:00:00+01:00',
    contentReview: 'approved',
    title: 'Titel',
    technique: { de: 'Öl auf Leinwand' },
    heightCm: 100,
    widthCm: 80,
    image: { original: 'g26-001-original.jpg', width: 3000, height: 4000, variants: [{ width: 800, src: '/x-800.jpg' }], hiRes: '/x-hires.jpg', alt: { de: 'Bild' }, caption: null },
    ...over,
  });
}

describe('the real catalogue', () => {
  it('holds exactly twenty permanent ids g26-001 … g26-020, in order', () => {
    expect(CATALOGUE.artworks.map((a) => a.id)).toEqual(Array.from({ length: 20 }, (_, i) => `g26-${String(i + 1).padStart(3, '0')}`));
    expect(CATALOGUE.artworks.map((a) => a.displayOrder)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it('starts as drafts with no invented facts', () => {
    for (const a of CATALOGUE.artworks) {
      expect(a.publication).toBe('draft');
      expect(a.contentReview).toBe('pending');
      // A draft may already carry its imported photograph (11 Dec 2026: fifteen photographs,
      // original filenames lost on upload) — but never an unverified identity or fact.
      expect([a.title, a.year, a.heightCm, a.widthCm, a.technique, a.priceCents, a.priceNote, a.description]).toEqual([null, null, null, null, null, null, null, null]);
      expect(artists).toContain(a.artistId);
    }
  });

  it('carries imported photographs only for g26-001 … g26-015, built by the importer', () => {
    const withImage = CATALOGUE.artworks.filter((a) => a.image).map((a) => a.id);
    expect(withImage).toEqual(Array.from({ length: 15 }, (_, i) => `g26-${String(i + 1).padStart(3, '0')}`));
    for (const a of CATALOGUE.artworks) {
      if (!a.image) continue;
      expect(a.image.original).toBe(`${a.id}-original.png`);
      for (const v of a.image.variants) expect(v.src.startsWith(`/images/gallery/${a.id}/`)).toBe(true);
      expect(a.image.alt.de).toBeTruthy();
      expect(a.image.alt.en).toBeTruthy();
    }
  });

  it('ships no public image file for a work that is not public', () => {
    for (const a of CATALOGUE.artworks) {
      if (isPublic(a)) continue;
      expect(existsSync(join(process.cwd(), 'public', 'images', 'gallery', a.id))).toBe(false);
    }
  });

  it('contains no demonstration content', () => {
    expect(JSON.stringify(raw)).not.toMatch(/demo-|Demonstration/i);
  });

  it('exposes nothing publicly while every record is a draft', () => {
    expect(publicArtworks()).toEqual([]);
    expect(exhibitedArtworks()).toEqual([]);
    expect(findPublicArtwork('g26-001')).toBeNull();
    expect(findPublicArtwork('g26-999')).toBeNull();
  });

  it('builds permanent URLs from the canonical domain and the id only', () => {
    expect(artworkUrl('g26-001')).toBe(`${SITE_URL}/gallery/werke/g26-001`);
    // The owners' confirmed canonical origin: no www, never the former placeholder bolagio.de.
    expect(SITE_URL).toBe('https://bolagio-residences.de');
  });
});

describe('schema', () => {
  it('rejects malformed ids, duplicate ids and duplicate order', () => {
    expect(ArtworkSchema.safeParse({ ...base, id: 'g26-1' }).success).toBe(false);
    expect(ArtworkSchema.safeParse({ ...base, id: 'G26-001' }).success).toBe(false);
    expect(CatalogueSchema.safeParse({ schema: 'galerie-26.catalogue.v1', artworks: [base, { ...base, displayOrder: 2 }] }).success).toBe(false);
    expect(CatalogueSchema.safeParse({ schema: 'galerie-26.catalogue.v1', artworks: [base, { ...base, id: 'g26-002' }] }).success).toBe(false);
  });

  it('rejects unknown fields and non-integer prices', () => {
    expect(ArtworkSchema.safeParse({ ...base, slug: 'x' }).success).toBe(false);
    expect(ArtworkSchema.safeParse({ ...base, priceCents: 12.5 }).success).toBe(false);
  });
});

describe('publication guard', () => {
  it('lists everything an empty draft lacks', () => {
    const p = publicationProblems({ ...base, publication: 'published' }, artists);
    expect(p.join(' | ')).toMatch(/approved.*title.*technique.*dimensions.*image.*publishedAt/);
  });

  it('accepts a complete record', () => {
    expect(publicationProblems(complete(), artists)).toEqual([]);
  });

  it('refuses a shown price without amount or verified price note, and a shown price on a sold work', () => {
    expect(publicationProblems(complete({ priceDisplay: 'shown' }), artists).join()).toMatch(/priceCents.*priceNote/);
    expect(publicationProblems(complete({ priceDisplay: 'shown', priceCents: 100, priceNote: { de: 'x' }, availability: 'sold' }), artists).join()).toMatch(/sold/);
  });

  it('refuses an unknown artist', () => {
    expect(publicationProblems(complete({ artistId: 'someone' }), artists).join()).toMatch(/unknown artist/);
  });
});

describe('price presentation', () => {
  it('never shows a price without a verified note, and none for sold or not-for-sale works', () => {
    expect(priceLine(complete({ priceDisplay: 'shown', priceCents: 1_250_000, priceNote: { de: 'inkl. MwSt.' } }))).toEqual({ kind: 'price', cents: 1_250_000, currency: 'EUR', note: { de: 'inkl. MwSt.' } });
    expect(priceLine(complete({ priceDisplay: 'shown', priceCents: 1_250_000 }))).toEqual({ kind: 'on_request' });
    expect(priceLine(complete({ priceDisplay: 'on_request' }))).toEqual({ kind: 'on_request' });
    expect(priceLine(complete({ priceDisplay: 'hidden' }))).toEqual({ kind: 'none' });
    expect(priceLine(complete({ availability: 'sold', priceDisplay: 'hidden' }))).toEqual({ kind: 'none' });
    expect(priceLine(complete({ availability: 'not_for_sale', priceDisplay: 'on_request' }))).toEqual({ kind: 'none' });
  });

  it('keeps archived works public but out of the exhibition', () => {
    const a = complete({ publication: 'archived' });
    expect(isPublic(a)).toBe(true);
    expect(isExhibited(a)).toBe(false);
    expect(isPublic(complete({ publication: 'draft' }))).toBe(false);
  });
});

describe('demonstration works', () => {
  it('are twenty, separate from the real catalogue and never attributed to the real artist', () => {
    expect(DEMO_ARTWORKS).toHaveLength(20);
    for (const d of DEMO_ARTWORKS) {
      expect(d.id).toMatch(/^demo-\d{2}$/);
      expect(ARTWORK_ID.test(d.id)).toBe(false);
      expect(d.artistId).toBe(DEMO_ARTIST.id);
      expect(d.artistId).not.toBe('milan-marin');
      for (const v of d.image!.variants) expect(v.src.startsWith(`${DEMO_BASE}/bild/`)).toBe(true);
    }
    expect(DEMO_ARTIST.name).not.toMatch(/Marin/);
    expect(findDemoArtwork('g26-001')).toBeNull();
  });

  it('cover the formats and states the real exhibition will need', () => {
    const ratio = DEMO_ARTWORKS.map((d) => d.image!.width / d.image!.height);
    expect(ratio.some((r) => r >= 2)).toBe(true); // panorama
    expect(ratio.some((r) => r > 1.05 && r < 2)).toBe(true); // landscape
    expect(ratio.some((r) => r < 0.95)).toBe(true); // portrait
    expect(ratio.some((r) => Math.abs(r - 1) < 0.05)).toBe(true); // square
    const states = new Set(DEMO_ARTWORKS.map((d) => d.availability));
    for (const s of ['available', 'reserved', 'sold', 'not_for_sale']) expect(states.has(s as Artwork['availability'])).toBe(true);
    expect(DEMO_ARTWORKS.some((d) => d.priceDisplay === 'on_request')).toBe(true);
  });

  it('carry the demonstration watermark in every generated image', () => {
    const svg = demoSvg('demo-01', 640)!;
    expect(svg).toMatch(/DEMONSTRATION/);
    expect(svg).toMatch(/DEMO-01/);
    expect(demoSvg('demo-99', 640)).toBeNull();
  });
});
