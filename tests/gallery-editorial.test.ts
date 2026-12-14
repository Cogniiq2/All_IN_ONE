import { describe, expect, it } from 'vitest';
import raw from '@/lib/gallery/data/artworks.json';
import { ArtistStatementSchema, CatalogueSchema, EditorialSchema, type Artwork } from '@/lib/gallery/schema';
import { BANNED_PHRASES, CURATORIAL_FIELDS, curatorialTextsVisible, editorialProblems } from '@/lib/gallery/editorial';
import { runImport, uncoveredCharacters, type Row } from '@/lib/gallery/import';
import { workVM } from '@/lib/gallery/view';

/**
 * The curatorial texts of the fifteen exhibited works (13 Dec 2026): present, bilingual, within the
 * house rules, consistent with the catalogue's facts, withheld in production until the owners approve
 * them, and safe from being overwritten by a spreadsheet import.
 */
const catalogue = () => CatalogueSchema.parse(structuredClone(raw));
const EXHIBITED = Array.from({ length: 15 }, (_, i) => `g26-${String(i + 1).padStart(3, '0')}`);
const byId = (id: string) => catalogue().artworks.find((a) => a.id === id)!;
const textsOf = (a: Artwork, lang: 'de' | 'en') => [...CURATORIAL_FIELDS.map((f) => a[f]?.[lang] ?? ''), lang === 'de' ? a.seoDescription ?? '' : ''].join('\n');
const ARTIST = { id: 'milan-marin', name: 'Milan Marin' };

describe('the fifteen curatorial texts', () => {
  it.each(EXHIBITED)('%s has a bilingual subtitle, introduction and narrative within the house rules', (id) => {
    const a = byId(id);
    expect(a.publication).toBe('published');
    expect(a.editorial?.voice).toBe('galerie-26');
    for (const f of ['subtitle', 'shortDescription', 'description'] as const) {
      expect(a[f]?.de, `${id} ${f}.de`).toBeTruthy();
      expect(a[f]?.en, `${id} ${f}.en`).toBeTruthy();
    }
    expect(a.seoDescription).toBeTruthy();
    expect(editorialProblems(a)).toEqual([]);
  });

  it('keeps the confirmed title of g26-006 and never the file-name title', () => {
    const a = byId('g26-006');
    expect(a.title).toBe('Letter 37');
    expect(JSON.stringify(raw)).not.toContain('Letter 3t');
  });

  it('gives every work its own subtitle, introduction and narrative in both languages', () => {
    for (const f of ['subtitle', 'shortDescription', 'description'] as const) {
      for (const lang of ['de', 'en'] as const) {
        const values = EXHIBITED.map((id) => byId(id)[f]?.[lang]);
        expect(new Set(values).size, `${f}.${lang}`).toBe(EXHIBITED.length);
      }
    }
  });

  it('states no year, technique or size the catalogue does not hold', () => {
    for (const id of EXHIBITED) {
      const a = byId(id);
      for (const lang of ['de', 'en'] as const) {
        const t = textsOf(a, lang);
        for (const y of t.match(/\b(19|20)\d{2}\b/g) ?? []) expect(Number(y), `${id} ${lang} year`).toBe(a.year);
        if (!a.technique) expect(t, `${id} ${lang} technique`).not.toMatch(/fresk|fresco/i);
        if (!a.heightCm) expect(t, `${id} ${lang} size`).not.toMatch(/\d+\s*(×|x)\s*\d+|zentimeter|centimetre|meter|metre/i);
      }
    }
  });

  it('contains no quotation, no banned phrase and only characters the gallery fonts can render', () => {
    for (const id of EXHIBITED) {
      const a = byId(id);
      for (const lang of ['de', 'en'] as const) {
        const t = textsOf(a, lang);
        expect(t, `${id} ${lang}`).not.toMatch(/[„“”"]/);
        for (const re of BANNED_PHRASES) expect(t, `${id} ${lang}`).not.toMatch(re);
        expect(uncoveredCharacters(t), `${id} ${lang}`).toEqual([]);
      }
    }
  });

  it('keeps research limits and closed readings out of the public prose (revision 2, 14 Dec 2026)', () => {
    const a = byId('g26-006');
    const withNote = (de: string, en: string) => ({ ...a, process: { de, en } });
    // Sentences of the first draft that the house rules now refuse.
    const refused: Array<[string, string]> = [
      ['Technik, Entstehungsjahr und Maße sind im Katalog noch nicht verzeichnet.', 'The catalogue does not yet record a technique.'],
      ['Wie das Werk entstanden ist, ist nicht dokumentiert.', 'How the work was made has not been documented.'],
      ['Einzelheiten bleiben dem Bericht des Künstlers vorbehalten.', 'The details are left for the artist\'s own account.'],
      ['Nichts hier stellt einen Vogel dar.', 'Nothing here depicts a bird.'],
      ['Die meisten Gesten sind auf halbem Weg aufgegeben.', 'Most gestures are abandoned halfway.'],
    ];
    for (const [de, en] of refused) expect(editorialProblems(withNote(de, en)).length, de).toBeGreaterThan(0);
  });

  it('reads as fifteen chapters, not one template', () => {
    for (const lang of ['de', 'en'] as const) {
      const narratives = EXHIBITED.map((id) => byId(id).description?.[lang] ?? '');
      const openings = narratives.map((t) => t.split(/\s+/).slice(0, 3).join(' ').toLowerCase());
      expect(new Set(openings).size, `${lang} openings`).toBe(15);
      const shapes = new Set(narratives.map((t) => t.split('\n\n').length));
      expect(shapes.size, `${lang} paragraph structures`).toBeGreaterThanOrEqual(3);
      const subtitles = EXHIBITED.map((id) => byId(id).subtitle![lang]);
      expect(new Set(subtitles).size).toBe(15);
    }
  });

  it('carries no artist statement until the artist has supplied and approved one', () => {
    for (const a of catalogue().artworks) expect(a.artistStatement).toBeNull();
  });

  it('leaves the unpublished records g26-016 … g26-020 without texts', () => {
    for (const a of catalogue().artworks.filter((x) => !EXHIBITED.includes(x.id))) {
      expect(a.publication).toBe('draft');
      for (const f of CURATORIAL_FIELDS) expect(a[f], `${a.id} ${f}`).toBeNull();
      expect(a.editorial).toBeNull();
    }
  });
});

describe('release gate', () => {
  // The catalogue carries the approved texts; the gate is exercised on a draft copy of the same record.
  const approved = byId('g26-001');
  const draft: Artwork = { ...approved, editorial: { ...approved.editorial!, status: 'draft', approvedAt: null } };

  it('releases all fifteen texts: approved by the owners on 14 Dec 2026', () => {
    for (const id of EXHIBITED) {
      const e = byId(id).editorial!;
      expect(e.status, id).toBe('approved');
      expect(e.approvedAt, id).toBe('2026-12-14T09:29:00.000Z');
      expect(curatorialTextsVisible(byId(id), 'production'), id).toBe(true);
    }
  });

  it('withholds draft texts in production and shows them everywhere else', () => {
    expect(curatorialTextsVisible(draft, 'production')).toBe(false);
    for (const env of ['local', 'preview', 'staging'] as const) expect(curatorialTextsVisible(draft, env)).toBe(true);
    expect(curatorialTextsVisible(approved, 'production')).toBe(true);
    expect(curatorialTextsVisible({ editorial: null }, 'production')).toBe(true);
  });

  it('builds the page model accordingly', () => {
    expect(workVM(draft, ARTIST, '/gallery', 'production').essay).toBeNull();
    const staged = workVM(draft, ARTIST, '/gallery', 'staging').essay!;
    expect(staged.subtitle).toEqual(draft.subtitle);
    expect(staged.intro).toEqual(draft.shortDescription);
    expect(staged.narrative).toEqual(draft.description);
    expect(staged.curatorial).toBe(true);
    expect(workVM(approved, ARTIST, '/gallery', 'production').essay).not.toBeNull();
    // Everything else on the page is unchanged by the gate.
    const prod = workVM(draft, ARTIST, '/gallery', 'production');
    expect(prod.title).toBe('The Port 13');
    expect(prod.image).not.toBeNull();
  });

  it('shows an artist statement only once he has approved it', () => {
    const statement = { text: { de: 'Text', en: 'Text' }, attribution: { de: 'Quelle', en: 'Source' }, recordedAt: '2027-01', approvedByArtist: false };
    expect(workVM({ ...draft, artistStatement: statement }, ARTIST, '/gallery', 'staging').artistStatement).toBeNull();
    expect(workVM({ ...draft, artistStatement: { ...statement, approvedByArtist: true } }, ARTIST, '/gallery', 'production').artistStatement).toEqual({
      text: statement.text,
      attribution: statement.attribution,
    });
  });
});

describe('schema', () => {
  it('requires approvedAt for approved texts and refuses it on drafts', () => {
    expect(EditorialSchema.safeParse({ voice: 'galerie-26', status: 'approved' }).success).toBe(false);
    expect(EditorialSchema.safeParse({ voice: 'galerie-26', status: 'draft', approvedAt: '2026-12-20T10:00:00.000Z' }).success).toBe(false);
    expect(EditorialSchema.safeParse({ voice: 'galerie-26', status: 'draft' }).success).toBe(true);
    expect(EditorialSchema.safeParse({ voice: 'artist', status: 'draft' }).success).toBe(false);
    expect(EditorialSchema.safeParse({ voice: 'galerie-26', status: 'draft', sources: ['catalogue'] }).success).toBe(false);
  });

  it('accepts an artist statement only with its attribution and date', () => {
    expect(ArtistStatementSchema.safeParse({ text: { de: 'x' }, approvedByArtist: true }).success).toBe(false);
    expect(ArtistStatementSchema.safeParse({ text: { de: 'x' }, attribution: { de: 'y' }, recordedAt: '2027-01-15', approvedByArtist: false }).success).toBe(true);
  });
});

describe('import never overwrites curated narratives', () => {
  const run = (rows: Row[]) =>
    runImport({ catalogue: catalogue(), rows, knownArtists: ['milan-marin'], image: () => ({ exists: false }), now: new Date('2026-12-13T12:00:00Z') });

  it('keeps every text when a row leaves the text cells empty', () => {
    const r = run([{ artwork_id: 'g26-001', availability: 'reserved' }]);
    expect(r.ok).toBe(true);
    const after = r.catalogue!.artworks.find((a) => a.id === 'g26-001')!;
    const before = byId('g26-001');
    for (const f of [...CURATORIAL_FIELDS, 'seoDescription', 'editorial'] as const) expect(after[f]).toEqual(before[f]);
    expect(after.availability).toBe('reserved');
  });

  it('refuses a row that would replace or clear a curated text', () => {
    for (const row of [
      { artwork_id: 'g26-002', description_de: 'Ein anderer Text.', content_review: 'approved' },
      { artwork_id: 'g26-002', short_description_en: 'Another intro.', content_review: 'approved' },
      { artwork_id: 'g26-002', description_de: '__CLEAR__', content_review: 'approved' },
      { artwork_id: 'g26-002', seo_description: 'Andere Beschreibung', content_review: 'approved' },
      { artwork_id: 'g26-002', seo_description: '__CLEAR__', content_review: 'approved' },
    ] as Row[]) {
      const r = run([row]);
      expect(r.ok, JSON.stringify(row)).toBe(false);
      expect(r.issues.some((i) => i.level === 'error' && /curated narratives/.test(i.message))).toBe(true);
    }
  });

  it('accepts a row that restates the curated text unchanged', () => {
    const a = byId('g26-003');
    const r = run([{ artwork_id: 'g26-003', description_de: a.description!.de, seo_description: a.seoDescription! }]);
    expect(r.ok).toBe(true);
  });
});
