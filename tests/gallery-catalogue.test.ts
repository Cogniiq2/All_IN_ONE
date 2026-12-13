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
import { neighbours } from '@/lib/gallery/view';
import { DEMO_ARTIST, DEMO_ARTWORKS, DEMO_BASE, demoSvg, findDemoArtwork } from '@/lib/gallery/demo';
import { SITE_URL } from '@/lib/content/brand';

const artists = GALLERY.artists.map((a) => a.id);
// An empty draft with id g26-001: the shape of an unused record (g26-016), so the fixture does not
// depend on what the live catalogue currently holds for g26-001.
const base: Artwork = { ...CATALOGUE.artworks.find((a) => a.id === 'g26-016')!, id: 'g26-001', displayOrder: 1 };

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

  // The owners' confirmed list (11 Dec 2026), mapped to the permanent ids by matching the named source
  // photographs against the imported ones (docs/galerie-26-handover.md § −2). Titles exactly as given.
  const CONFIRMED: Record<string, [title: string, heightCm: number, widthCm: number, year: number, euros: number]> = {
    'g26-001': ['The Port 13', 140, 140, 2026, 4900],
    'g26-003': ['Imaginary Landscape 89', 100, 100, 2023, 3200],
    'g26-004': ['Imaginary Landscape 90', 100, 100, 2023, 3200],
    'g26-005': ['Letter 2b', 50, 50, 2026, 800],
    'g26-007': ['Letter 86', 50, 50, 2023, 800],
    'g26-009': ['Port 15', 150, 200, 2026, 7200],
    'g26-010': ['Port 16', 150, 200, 2026, 7200],
    'g26-011': ['The Birds 16b', 100, 100, 2026, 3200],
    'g26-013': ['The Birds 054', 50, 50, 2022, 800],
    'g26-014': ['The Birds 71', 100, 100, 2024, 3200],
    'g26-015': ['Letter 18', 50, 50, 2021, 800],
  };
  // Published on the owners' instruction (12 Dec 2026: all 15 photographed works available) under the
  // title derived from the source file name until the catalogue title is confirmed. Year, dimensions,
  // technique and price are not confirmed: they stay empty and the pages omit them.
  const PROVISIONAL: Record<string, string> = {
    'g26-002': 'Imaginary Landscape 21',
    'g26-006': 'Letter 37', // title confirmed by the owners on 12 Dec 2026 (was the file-name title "Letter 3t")
    'g26-008': 'Letter 88',
    'g26-012': 'The Birds 31',
  };
  const UNUSED = ['g26-016', 'g26-017', 'g26-018', 'g26-019', 'g26-020'];

  it('exhibits all fifteen photographed works, in catalogue order', () => {
    expect(exhibitedArtworks().map((a) => a.id)).toEqual(Array.from({ length: 15 }, (_, i) => `g26-${String(i + 1).padStart(3, '0')}`));
  });

  it('publishes the eleven confirmed works with the owners\' facts and the price on request', () => {
    let total = 0;
    for (const [id, [title, h, w, year, euros]] of Object.entries(CONFIRMED)) {
      const a = CATALOGUE.artworks.find((x) => x.id === id)!;
      expect([a.publication, a.contentReview, a.title, a.heightCm, a.widthCm, a.year]).toEqual(['published', 'approved', title, h, w, year]);
      expect(a.technique).toEqual({ de: 'Fresko auf Leinwand', en: 'Fresco on canvas' });
      expect([a.priceCents, a.currency, a.priceDisplay, a.priceNote]).toEqual([euros * 100, 'EUR', 'on_request', null]);
      expect(priceLine(a)).toEqual({ kind: 'on_request' });
      expect(publicationProblems(a, artists)).toEqual([]);
      total += euros;
    }
    expect(total).toBe(35_300);
  });

  it('publishes the four provisionally titled works with nothing but title, artist, photograph and price on request', () => {
    for (const [id, title] of Object.entries(PROVISIONAL)) {
      const a = CATALOGUE.artworks.find((x) => x.id === id)!;
      expect([a.publication, a.contentReview, a.title, a.artistId, a.availability]).toEqual(['published', 'approved', title, 'milan-marin', 'available']);
      // No fact is filled in. The curatorial texts these works now carry (13 Dec 2026) are readings,
      // not facts; tests/gallery-editorial.test.ts checks they state no year, size or technique.
      expect([a.year, a.heightCm, a.widthCm, a.depthCm, a.technique, a.priceCents, a.priceNote]).toEqual([null, null, null, null, null, null, null]);
      expect(priceLine(a)).toEqual({ kind: 'on_request' });
      expect(a.image).not.toBeNull();
      expect(publicationProblems(a, artists)).toEqual([]);
    }
  });

  it('keeps the five unused ids as empty drafts', () => {
    for (const a of CATALOGUE.artworks) {
      if (CONFIRMED[a.id] || PROVISIONAL[a.id]) continue;
      expect(UNUSED).toContain(a.id);
      expect([a.publication, a.contentReview]).toEqual(['draft', 'pending']);
      expect([a.title, a.year, a.heightCm, a.widthCm, a.technique, a.priceCents, a.priceNote, a.description, a.image]).toEqual([null, null, null, null, null, null, null, null, null]);
    }
    for (const a of CATALOGUE.artworks) expect(artists).toContain(a.artistId);
  });

  it('hangs the Ports landscape, 150 × 200 cm, as the owners turned them (12 Dec 2026)', () => {
    for (const id of ['g26-009', 'g26-010']) {
      const a = CATALOGUE.artworks.find((x) => x.id === id)!;
      expect(a.image!.height / a.image!.width).toBeCloseTo(a.heightCm! / a.widthCm!, 2);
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

  it('exposes only published works; drafts and unknown ids stay 404', () => {
    expect(publicArtworks().every((a) => a.publication === 'published')).toBe(true);
    for (const id of [...UNUSED, 'g26-999']) expect(findPublicArtwork(id)).toBeNull();
    for (const [id, title] of Object.entries(PROVISIONAL)) expect(findPublicArtwork(id)?.title).toBe(title);
    expect(findPublicArtwork('g26-001')?.title).toBe('The Port 13');
  });

  it('counts a work by its place in the exhibition, not by its catalogue number', () => {
    const nav = neighbours(exhibitedArtworks(), 'g26-015', '/gallery');
    expect([nav.index + 1, nav.total]).toEqual([15, 15]);
    expect(neighbours(exhibitedArtworks(), 'g26-009', '/gallery').index + 1).toBe(9);
    const first = neighbours(exhibitedArtworks(), 'g26-001', '/gallery');
    expect([first.prev, first.next?.href]).toEqual([null, '/gallery/werke/g26-002']);
  });

  it('ships every published work\'s image files in public/', () => {
    for (const a of publicArtworks()) {
      for (const v of a.image!.variants) expect(existsSync(join(process.cwd(), 'public', v.src))).toBe(true);
      expect(existsSync(join(process.cwd(), 'public', a.image!.hiRes))).toBe(true);
    }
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
    expect(p.join(' | ')).toMatch(/approved.*title.*image.*publishedAt/);
    expect(p.join(' | ')).not.toMatch(/technique|dimensions/);
  });

  it('publishes a work with only title, artist and photograph — unconfirmed facts are optional', () => {
    expect(publicationProblems(complete({ technique: null, heightCm: null, widthCm: null, year: null }), artists)).toEqual([]);
    expect(publicationProblems(complete({ title: null, technique: null, heightCm: null, widthCm: null }), artists)).toEqual(['title missing']);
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
