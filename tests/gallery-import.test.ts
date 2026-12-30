import { describe, expect, it } from 'vitest';
import raw from '@/lib/gallery/data/artworks.json';
import { CatalogueSchema, type Catalogue } from '@/lib/gallery/schema';
import { CLEAR, eurosToCents, parseCm, parseCsv, parseJson, runImport, unknownColumns, type ImageFacts, type Row } from '@/lib/gallery/import';

// A pristine catalogue — the twenty ids as they stood before any photograph was imported — so each
// test states its own premise instead of depending on what the live catalogue holds today.
const catalogue = (): Catalogue => {
  const c = CatalogueSchema.parse(structuredClone(raw));
  const blank = c.artworks.find((a) => a.id === 'g26-016')!; // an unused record: no facts, no image
  return { ...c, artworks: c.artworks.map((a) => ({ ...structuredClone(blank), id: a.id, displayOrder: a.displayOrder })) };
};
const FILES = new Set(['g26-001-original.jpg', 'g26-001-detail-01.jpg', 'g26-002-original.png']);
const image = (id: string, file: string): ImageFacts =>
  FILES.has(file)
    ? { exists: true, width: 3000, height: 4000, record: { original: file, width: 3000, height: 4000, variants: [{ width: 800, src: `/images/gallery/${id}/${file}-800.jpg` }], hiRes: `/images/gallery/${id}/${file}-hires.jpg` } }
    : { exists: false };
const run = (rows: Row[], cat = catalogue()) => runImport({ catalogue: cat, rows, knownArtists: ['milan-marin'], image, now: new Date('2026-12-12T13:00:00Z') });
const errors = (r: ReturnType<typeof run>) => r.issues.filter((i) => i.level === 'error').map((i) => `${i.id}:${i.field}:${i.message}`);

const COMPLETE: Row = {
  artwork_id: 'g26-001',
  title: 'Ohne Titel (Rot)',
  technique_de: 'Öl auf Leinwand',
  height_cm: '100',
  width_cm: '80,5',
  content_review: 'approved',
  publication: 'published',
  image_original: 'g26-001-original.jpg',
  image_alt_de: 'Rotes Feld auf Leinwand',
};

describe('parsing', () => {
  it('reads semicolon CSV with BOM, quotes, embedded separators, newlines and umlauts', () => {
    const rows = parseCsv('﻿artwork_id;title;description_de\r\ng26-001;"Größe; ""Ä""";"Zeile 1\nZeile 2"\r\n\r\n');
    expect(rows).toEqual([{ artwork_id: 'g26-001', title: 'Größe; "Ä"', description_de: 'Zeile 1\nZeile 2' }]);
  });

  it('detects comma CSV and ignores unknown columns (with a warning)', () => {
    const text = 'artwork_id,title,titel\ng26-002,Blau,x\n';
    expect(parseCsv(text)).toEqual([{ artwork_id: 'g26-002', title: 'Blau' }]);
    expect(unknownColumns(text, 'csv')).toEqual(['titel']);
  });

  it('requires the JSON import envelope', () => {
    expect(() => parseJson('[{"artwork_id":"g26-001"}]')).toThrow(/galerie-26.import.v1/);
    expect(parseJson('{"schema":"galerie-26.import.v1","artworks":[{"artwork_id":"g26-001","year":2020,"title":null}]}')).toEqual([{ artwork_id: 'g26-001', year: '2020', title: '' }]);
  });

  it('converts prices exactly and refuses ambiguous ones', () => {
    expect(eurosToCents('12500')).toBe(1_250_000);
    expect(eurosToCents('12500,50')).toBe(1_250_050);
    expect(eurosToCents('12500.50 €')).toBe(1_250_050);
    for (const bad of ['12.500', '12,5', '0', '-100', 'auf Anfrage', '1e5']) expect(eurosToCents(bad)).toBeNull();
  });

  it('parses centimetres with one decimal', () => {
    expect(parseCm('80,5')).toBe(80.5);
    expect(parseCm('120')).toBe(120);
    for (const bad of ['0', '-5', '1,25', 'abc', '']) expect(parseCm(bad)).toBeNull();
  });
});

describe('runImport', () => {
  it('imports a complete record and publishes it', () => {
    const r = run([COMPLETE]);
    expect(errors(r)).toEqual([]);
    const a = r.catalogue!.artworks[0];
    expect(a).toMatchObject({ id: 'g26-001', title: 'Ohne Titel (Rot)', heightCm: 100, widthCm: 80.5, publication: 'published', publishedAt: '2026-12-12T13:00:00.000Z' });
    expect(a.image?.alt).toEqual({ de: 'Rotes Feld auf Leinwand' });
  });

  it('refuses to publish an incomplete record — and then writes nothing at all', () => {
    const r = run([{ artwork_id: 'g26-001', title: 'Nur Titel', publication: 'published' }, { artwork_id: 'g26-002', title: 'Gültig' }]);
    expect(r.ok).toBe(false);
    expect(r.catalogue).toBeNull();
    expect(errors(r).join('\n')).toMatch(/cannot be published: content not yet approved[\s\S]*primary image missing/);
    // Technique and dimensions are shown when confirmed, never required (owners, 12 Dec 2026).
    expect(errors(r).join('\n')).not.toMatch(/technique missing|dimensions missing/);
  });

  it('never creates, renames or duplicates ids', () => {
    const r = run([{ artwork_id: 'g26-021', title: 'x' }, { artwork_id: '' }, { artwork_id: 'g26-002' }, { artwork_id: 'g26-002' }]);
    expect(errors(r)).toEqual([
      expect.stringMatching(/g26-021:artwork_id:unknown id/),
      expect.stringMatching(/null:artwork_id:artwork_id is empty/),
      expect.stringMatching(/g26-002:artwork_id:duplicate record/),
    ]);
  });

  it('detects invalid dimensions, prices, states and years', () => {
    const r = run([{ artwork_id: 'g26-001', height_cm: '-1', width_cm: '5000', price: '12.500', publication: 'live', availability: 'gone', price_display: 'yes', year: '3000' }]);
    const e = errors(r).join('\n');
    for (const f of ['height_cm', 'width_cm', 'price', 'publication', 'availability', 'price_display', 'year']) expect(e).toContain(`:${f}:`);
  });

  it('detects missing images and images that belong to another work', () => {
    const r = run([
      { artwork_id: 'g26-001', image_original: 'g26-001-original.tif', image_alt_de: 'x' },
      { artwork_id: 'g26-003', image_original: 'g26-002-original.png', image_alt_de: 'x' },
      { artwork_id: 'g26-002', detail_images: 'g26-001-detail-01.jpg', detail_alts_de: 'x' },
      { artwork_id: 'g26-004', image_original: 'painting.jpg', image_alt_de: 'x' },
    ]);
    const e = errors(r).join('\n');
    expect(e).toMatch(/g26-001:image_original:image file not found/);
    expect(e).toMatch(/g26-003:image_original:image "g26-002-original.png" belongs to g26-002/);
    expect(e).toMatch(/g26-002:detail_images:detail "g26-001-detail-01.jpg" belongs to g26-001/);
    expect(e).toMatch(/g26-004:image_original:image name must be g26-004-original/);
  });

  it('requires alt text for every image', () => {
    const r = run([{ artwork_id: 'g26-001', image_original: 'g26-001-original.jpg', detail_images: 'g26-001-detail-01.jpg' }]);
    expect(errors(r).join('\n')).toMatch(/image_alt_de[\s\S]*detail_alts_de/);
  });

  it('keeps existing values for empty cells and clears only with __CLEAR__', () => {
    const first = run([{ ...COMPLETE, year: '2021', description_de: 'Text', description_en: 'Text EN' }]).catalogue!;
    const kept = run([{ artwork_id: 'g26-001', title: '', year: '' }], first).catalogue!.artworks[0];
    expect(kept.year).toBe(2021);
    expect(kept.title).toBe('Ohne Titel (Rot)');
    expect(kept.description).toEqual({ de: 'Text', en: 'Text EN' });
    // Clearing facts of an approved record is a change to it: the row restates the approval.
    const cleared = run([{ artwork_id: 'g26-001', year: CLEAR, description_en: CLEAR, content_review: 'approved' }], first).catalogue!.artworks[0];
    expect(cleared.year).toBeNull();
    expect(cleared.description).toEqual({ de: 'Text' });
  });

  it('refuses an English text without its German original', () => {
    expect(errors(run([{ artwork_id: 'g26-001', description_en: 'Only English' }])).join()).toMatch(/needs its German original/);
  });

  it('refuses a shown price without a verified price note', () => {
    const e = errors(run([{ ...COMPLETE, price: '9800', price_display: 'shown' }])).join();
    expect(e).toMatch(/without a verified priceNote/);
  });

  it('refuses duplicate display order across the catalogue', () => {
    expect(errors(run([{ artwork_id: 'g26-001', display_order: '2' }])).join()).toMatch(/duplicate displayOrder 2/);
  });

  it('allows reordering by swapping', () => {
    const r = run([{ artwork_id: 'g26-001', display_order: '2' }, { artwork_id: 'g26-002', display_order: '1' }]);
    expect(r.ok).toBe(true);
    expect(r.catalogue!.artworks.find((a) => a.id === 'g26-001')!.displayOrder).toBe(2);
  });

  it('warns when a visible text needs characters the gallery fonts lack', () => {
    // Croatian letters (Č Ć Đ Š Ž) are in the subset since Milan Marin's register; Polish ł and Hungarian ő are not.
    const r = run([{ artwork_id: 'g26-001', title: 'Žuta kuća — Łódź', description_de: 'Größe „Ä“ — 100 × 80 cm, 4.800 €, Győr' }]);
    const w = r.issues.filter((i) => i.level === 'warning').map((i) => i.message).join();
    expect(w.match(/outside the gallery fonts: (.*?) — they/)?.[1]).toBe('Ł ź ő');
  });

  it('reads the currency, defaults to EUR, and refuses one that is not configured', () => {
    const ok = run([{ artwork_id: 'g26-002', price: '4800', currency: 'eur' }]);
    expect(errors(ok)).toEqual([]);
    expect(ok.catalogue!.artworks.find((a) => a.id === 'g26-002')).toMatchObject({ priceCents: 480_000, currency: 'EUR' });
    const noCurrency = run([{ artwork_id: 'g26-002', price: '4800' }]);
    expect(noCurrency.catalogue!.artworks.find((a) => a.id === 'g26-002')!.currency).toBe('EUR');
    expect(errors(run([{ artwork_id: 'g26-002', price: '4800', currency: 'USD' }])).join()).toMatch(/currency "USD" is not configured — allowed: EUR/);
  });

  it('still reads a sheet that uses the former column name price_eur', () => {
    const rows = parseCsv('artwork_id;price_eur\ng26-002;2900\n');
    expect(rows).toEqual([{ artwork_id: 'g26-002', price: '2900' }]);
    expect(unknownColumns('artwork_id;price_eur\ng26-002;2900\n', 'csv')).toEqual([]);
  });

  it('refuses demonstration or example content in any field', () => {
    for (const [col, value] of [
      ['description_de', 'Kurzer Demonstrationstext. Er beschreibt kein reales Werk.'],
      ['title', 'FIKTIVES BEISPIEL — NICHT IMPORTIEREN'],
      ['image_alt_de', 'siehe /gallery/vorschau/werke/demo-03'],
      ['short_description_en', 'Lorem ipsum dolor sit amet'],
    ] as const) {
      const r = run([{ artwork_id: 'g26-003', [col]: value }]);
      expect(r.ok).toBe(false);
      expect(errors(r).join()).toMatch(/demonstration or example content/);
    }
    // Ordinary German wording is not mistaken for it.
    expect(errors(run([{ artwork_id: 'g26-003', description_de: 'Zum Beispiel zeigt das Bild eine Demonstration von Licht.' }]))).toEqual([]);
  });

  it('refuses an unusable image file with the reason, and passes image warnings through', () => {
    const facts = (id: string, file: string): ImageFacts =>
      file === 'g26-001-original.jpg' ? { exists: true, error: 'the file is HEIF, not JPEG — export it as JPEG, PNG or TIFF' } : image(id, file);
    const r = runImport({ catalogue: catalogue(), rows: [COMPLETE], knownArtists: ['milan-marin'], image: facts, now: new Date('2026-12-12T13:00:00Z') });
    expect(errors(r).join()).toMatch(/HEIF, not JPEG/);
    const warned = (id: string, file: string): ImageFacts => ({ ...image(id, file), warnings: ['no embedded colour profile — treated as sRGB'] });
    const w = runImport({ catalogue: catalogue(), rows: [COMPLETE], knownArtists: ['milan-marin'], image: warned, now: new Date('2026-12-12T13:00:00Z') });
    expect(w.ok).toBe(true);
    expect(w.issues.some((i) => i.level === 'warning' && /colour profile/.test(i.message))).toBe(true);
  });

  it('does not change an approved record by accident', () => {
    const first = run([COMPLETE]);
    const approved = first.catalogue!;
    // A later sheet changes the title without restating the approval → refused.
    const sloppy = run([{ artwork_id: 'g26-001', title: 'Neuer Titel' }], approved);
    expect(sloppy.ok).toBe(false);
    expect(errors(sloppy).join()).toMatch(/already approved; this row changes title — write "approved"/);
    // Restating the approval confirms it; routine changes (sold, hidden price) need no restatement.
    expect(run([{ artwork_id: 'g26-001', title: 'Neuer Titel', content_review: 'approved' }], approved).ok).toBe(true);
    expect(run([{ artwork_id: 'g26-001', availability: 'sold', price_display: 'hidden' }], approved).ok).toBe(true);
  });

  it('accepts an empty import without changing anything', () => {
    const r = run([]);
    expect(r.ok).toBe(true);
    expect(r.catalogue).toEqual(catalogue());
    expect(r.changes).toEqual([]);
  });
});
