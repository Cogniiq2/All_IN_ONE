import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GALLERY } from '@/lib/gallery/content';
import { MILAN_MARIN_REGISTER } from '@/lib/gallery/artists/milan-marin/register';
import { MILAN_MARIN_STORY } from '@/lib/gallery/artists/milan-marin/story';
import { CATALOGUE, exhibitedArtworks, findArtist } from '@/lib/gallery/catalogue';
import { milanMarinPage } from '@/lib/gallery/artists/milan-marin/page-data';
import { workVM } from '@/lib/gallery/view';
import { gallerySitemapEntries } from '@/lib/gallery/sitemap';
import { G } from '@/lib/gallery/copy';
import { formatOpened, formatOpening, hasOpened, paragraphs } from '@/lib/gallery/format';
import {
  EMPTY_FILTERS,
  WINNING_KINDS,
  filtersToSearch,
  fold,
  isAwarded,
  matches,
  parseFilters,
  publicRegister,
  type AwardKind,
} from '@/lib/gallery/register';

/**
 * Milan Marin — source fidelity. The supplied texts in content/gallery/artists/milan-marin/ are
 * the reference; nothing shown on the site may drift from them unnoticed.
 */

const DIR = join(__dirname, '..', 'content', 'gallery', 'artists', 'milan-marin');
const src = (f: string) => readFileSync(join(DIR, f), 'utf8');
const ws = (s: string) => s.replace(/\s+/g, ' ').trim();
const artist = GALLERY.artists.find((a) => a.id === 'milan-marin')!;

/* The source register, parsed exactly as supplied. */
const SOURCE = (() => {
  const rows: Array<{ id: string; hr: string; en: string | null }> = [];
  for (const line of src('career-register.source.txt').split('\n')) {
    if (/^[SGC]\d{3}$/.test(line)) rows.push({ id: line, hr: '', en: null });
    else if (line.startsWith('HR | ')) rows[rows.length - 1].hr = line.slice(5);
    else if (line.startsWith('EN | ')) rows[rows.length - 1].en = line.startsWith('EN | [') ? null : line.slice(5);
  }
  return new Map(rows.map((r) => [r.id, r]));
})();

describe('biography', () => {
  it('shows the German text exactly as supplied, every sentence in order', () => {
    expect(ws(paragraphs(artist.biography!.de).join(' '))).toBe(ws(src('biography.de.txt')));
  });

  it('shows the artist’s English text unchanged except for the closing parenthesis', () => {
    const source = ws(src('biography.en.source.txt'));
    const fixed = source.replace('Bosanska Gradiška (Bosnia and Herzegovina). Two', 'Bosanska Gradiška (Bosnia and Herzegovina)). Two');
    expect(fixed).not.toBe(source); // the one repair applies to the supplied text
    expect(ws(paragraphs(artist.biography!.en!).join(' '))).toBe(fixed);
  });

  it('keeps the source transcription unrepaired for comparison', () => {
    expect(src('biography.en.source.txt')).toContain('Bosanska Gradiška (Bosnia and Herzegovina). Two');
    expect(src('biography.en.source.txt')).toContain('The artist’s artworks');
  });

  it('is set as three passages in both languages', () => {
    expect(paragraphs(artist.biography!.de)).toHaveLength(3);
    expect(paragraphs(artist.biography!.en!)).toHaveLength(3);
  });

  it('quotes recognition and the role verbatim from the biography', () => {
    expect(artist.biography!.de).toContain(artist.recognition!.de);
    expect(artist.biography!.en).toContain(artist.recognition!.en);
    expect(artist.recognition!.de).toContain('mehr als fünfzig internationale Preise und Auszeichnungen');
    expect(artist.recognition!.en).toContain('more than fifty international accolades and distinctions');
    // The time-sensitive office: the caption and the biography must say the same.
    expect(artist.biography!.de).toContain(`ist ${artist.role!.text.de}.`);
    expect(artist.biography!.en!.toLowerCase()).toContain(artist.role!.text.en!.replace(/^President of/, 'president at').toLowerCase());
  });

  it('states only supplied facts — birth date, no birthplace', () => {
    expect(artist.birthDate).toBe('1955-06-18');
    expect(artist.born).toEqual({ year: 1955 });
    expect(artist.livesAndWorks).toBe('Umag');
    for (const text of [artist.biography!.de, artist.biography!.en!]) {
      expect(text).not.toMatch(/50 (erste|first)|fünfzig erste|fifty first/i);
    }
  });

  it('serves the portrait from derivatives, never the original', () => {
    const p = artist.portrait!;
    expect(p.src.startsWith('/images/gallery/artists/milan-marin/')).toBe(true);
    for (const set of [p.src, ...Object.values(p.sources!).flatMap((s) => s.split(', ').map((x) => x.split(' ')[0]))]) {
      expect(existsSync(join(__dirname, '..', 'public', set))).toBe(true);
    }
    expect(p.width / p.height).toBeCloseTo(1733 / 2000, 5);
    expect(existsSync(join(__dirname, '..', 'public', 'images', 'gallery', 'artists', 'milan-marin', 'portrait-original.jpg'))).toBe(false);
    expect(p.alt.de).toMatch(/Milan Marin/);
    expect(p.alt.en).toMatch(/Milan Marin/);
  });
});

describe('career register — source', () => {
  it('has 163 Croatian and 162 English rows: S 38, G 111, C 14 (G009 Croatian only)', () => {
    expect(SOURCE.size).toBe(163);
    expect(Array.from(SOURCE.values()).filter((r) => r.hr).length).toBe(163);
    expect(Array.from(SOURCE.values()).filter((r) => r.en).length).toBe(162);
    expect(SOURCE.get('G009')!.en).toBeNull();
    const count = (c: string) => Array.from(SOURCE.keys()).filter((k) => k.startsWith(c)).length;
    expect([count('S'), count('G'), count('C')]).toEqual([38, 111, 14]);
  });

  it('types every source row exactly once, with its year', () => {
    expect(MILAN_MARIN_REGISTER.map((r) => r.id).sort()).toEqual(Array.from(SOURCE.keys()).sort());
    for (const r of MILAN_MARIN_REGISTER) {
      const s = SOURCE.get(r.id)!;
      expect(s.hr.startsWith(`${r.year}.`), r.id).toBe(true);
      if (s.en) expect(s.en.startsWith(String(r.year)), r.id).toBe(true);
      expect(r.source).toBe(r.id[0]);
      expect(r.year).toBeGreaterThanOrEqual(1996);
      expect(r.year).toBeLessThanOrEqual(2026);
    }
  });

  it('keeps every official title as supplied in the Croatian source', () => {
    for (const r of MILAN_MARIN_REGISTER) {
      if (r.title) expect(fold(SOURCE.get(r.id)!.hr).replace(/\s+/g, ' '), r.id).toContain(fold(r.title.original));
    }
  });

  it('classifies awards from the source wording — shortlists and nominations are not wins', () => {
    const expected = (hr: string): AwardKind[] => {
      const k: AwardKind[] = [];
      if (/prva nagrada/i.test(hr)) k.push('first');
      if (/druga nagrada/i.test(hr)) k.push('second');
      if (/treća nagrada/i.test(hr)) k.push('third');
      if (/otkupna nagrada/i.test(hr)) k.push('acquisition');
      if (/u užem izboru/i.test(hr)) k.push('shortlist');
      if (/nominacija/i.test(hr)) k.push('nomination');
      if (/priznanje|pohvala/i.test(hr)) k.push('mention');
      if (/(velika|posebna) nagrada|nagrada grada|nagrada galerije|velika hotelska|nagrada –/i.test(hr)) k.push('prize');
      return k.sort();
    };
    for (const r of MILAN_MARIN_REGISTER) {
      const got = Array.from(new Set((r.awards ?? []).map((a) => a.kind))).sort();
      expect(got, `${r.id}: ${SOURCE.get(r.id)!.hr}`).toEqual(expected(SOURCE.get(r.id)!.hr));
    }
    expect(WINNING_KINDS.has('shortlist')).toBe(false);
    expect(WINNING_KINDS.has('nomination')).toBe(false);
  });

  it('calls Piran 2003 a First Prize and keeps one record per group event', () => {
    const piran = MILAN_MARIN_REGISTER.find((r) => r.id === 'G013')!;
    expect(piran.year).toBe(2003);
    expect(piran.awards).toEqual([{ kind: 'first', label: { de: 'Erster Preis', en: 'First Prize' } }]);
    // Piran 2008 — an acquisition prize and a shortlist on the same exhibition, one record.
    expect(MILAN_MARIN_REGISTER.find((r) => r.id === 'G035')!.awards!.map((a) => a.kind)).toEqual(['acquisition', 'shortlist']);
  });

  it('translates G009, the row the English source omits', () => {
    const g9 = MILAN_MARIN_REGISTER.find((r) => r.id === 'G009')!;
    expect(g9.awards![0].label.en).toMatch(/solo exhibition at Atelier Duka/);
    expect(g9.event!.en).toMatch(/XXXVI International Painting Extempore/);
  });

  it('places the Opatija 2026 exhibition under other exhibitions, title as supplied', () => {
    const s38 = MILAN_MARIN_REGISTER.find((r) => r.id === 'S038')!;
    expect(s38.source).toBe('S');
    expect(s38.section).toBe('other');
    expect(s38.title!.original).toBe('Enterijeri');
  });

  it('has German and English for every visible field', () => {
    for (const r of MILAN_MARIN_REGISTER) {
      for (const l of [r.place, r.venue, r.event, r.title?.gloss, ...(r.awards ?? []).map((a) => a.label)]) {
        if (!l) continue;
        expect(l.de.trim(), r.id).not.toBe('');
        expect(l.en.trim(), r.id).not.toBe('');
        expect(l.en, r.id).not.toMatch(/\bund\b/);
      }
    }
  });
});

describe('career register — public listing', () => {
  const { entries, keyOf } = publicRegister(MILAN_MARIN_REGISTER);

  it('folds the exact Gallery Marin 1999 duplicate into one listing — 162 visible', () => {
    expect(entries).toHaveLength(162);
    expect(keyOf.get('S005')).toBe(keyOf.get('S007'));
    expect(entries.filter((e) => e.year === 1999 && e.venue?.de === 'Galerie Marin')).toHaveLength(1);
  });

  it('never exposes a source id or an editorial note', () => {
    const json = JSON.stringify(entries);
    expect(json).not.toMatch(/"[SGC]\d{3}"|[SGC]\d{3}[:/]/);
    expect(json).not.toMatch(/flags|duplicateOf|alsoSourceRefs|private|Enteriors|Kopar|Michelle/);
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
    for (const e of entries) expect(e.key).toMatch(/^[a-z0-9-]+$/);
  });

  it('runs from the most recent year and keeps every section', () => {
    expect(entries[0].year).toBe(2026);
    expect(entries.at(-1)!.year).toBe(1996);
    expect(new Set(entries.map((e) => e.section))).toEqual(new Set(['solo', 'group', 'curatorial', 'other']));
    expect(entries.filter((e) => e.section === 'solo')).toHaveLength(36);
    expect(entries.filter((e) => e.section === 'other')).toHaveLength(1);
    expect(entries.filter((e) => e.section === 'curatorial')).toHaveLength(14);
  });

  it('awards filter points at the same records; shortlist-only rows are excluded', () => {
    const awarded = entries.filter(isAwarded);
    expect(awarded.every((e) => e.section === 'group')).toBe(true);
    const portoroz = entries.find((e) => e.year === 2007 && e.place.de.startsWith('Portorož'))!;
    expect(isAwarded(portoroz)).toBe(false);
    expect(matches(portoroz, { ...EMPTY_FILTERS, category: 'awards' })).toBe(false);
  });

  it('searches without regard to diacritics, case or language', () => {
    const q = (query: string) => entries.filter((e) => matches(e, { ...EMPTY_FILTERS, query })).length;
    expect(q('groznjan')).toBe(q('Grožnjan'));
    expect(q('GROŽNJAN')).toBeGreaterThan(20);
    expect(q('tragovi')).toBe(3);
    expect(q('spuren')).toBe(q('traces'));
    expect(q('secovlje')).toBe(q('Sečovlje'));
    expect(q('Osterreich')).toBe(q('Österreich'));
    expect(q('Oesterreich')).toBe(q('Österreich'));
    expect(q('Wien')).toBe(1);
    expect(q('Vienna')).toBe(1);
    expect(q('piran first')).toBe(1);
    expect(q('zzzz')).toBe(0);
  });

  it('reads and writes filters from the URL, rejecting anything unknown', () => {
    const decades = [1990, 2000, 2010, 2020];
    const f = parseFilters(new URLSearchParams('kategorie=awards&jahrzehnt=2000&suche=  Piran  '), decades);
    expect(f).toEqual({ category: 'awards', decade: 2000, query: 'Piran' });
    expect(filtersToSearch(f)).toBe('?kategorie=awards&jahrzehnt=2000&suche=Piran');
    expect(parseFilters({ kategorie: '<script>', jahrzehnt: '1850', suche: 'x'.repeat(500) }, decades)).toEqual({ category: 'all', decade: null, query: 'x'.repeat(80) });
    expect(filtersToSearch(EMPTY_FILTERS)).toBe('');
  });
});

describe('artist page story', () => {
  const ids = new Set(MILAN_MARIN_REGISTER.map((r) => r.id));
  it('cites only real register rows', () => {
    const s = MILAN_MARIN_STORY;
    for (const id of [s.early.lead, ...s.early.then, ...s.tragovi.rows, ...s.bodies.rows, ...s.curatorial]) expect(ids.has(id), id).toBe(true);
    for (const id of s.tragovi.rows) expect(MILAN_MARIN_REGISTER.find((r) => r.id === id)!.title!.original).toBe('Tragovi');
    expect(s.tragovi.rows.map((id) => MILAN_MARIN_REGISTER.find((r) => r.id === id)!.year)).toEqual([2002, 2003, 2010]);
    expect(s.curatorial.every((id) => id.startsWith('C'))).toBe(true);
  });

  it('shows only published works, never a detail past the photograph’s pixels', () => {
    const published = new Set(exhibitedArtworks().map((a) => a.id));
    const used = [MILAN_MARIN_STORY.tragovi.juxtaposition, ...MILAN_MARIN_STORY.bodies.encounters];
    for (const u of used) {
      const art = CATALOGUE.artworks.find((a) => a.id === u.artworkId)!;
      expect(published.has(u.artworkId), u.artworkId).toBe(true);
      expect(art.year, u.artworkId).not.toBeNull();
      const d = 'detail' in u ? u.detail : undefined;
      if (d) {
        expect(d.x + d.size).toBeLessThanOrEqual(1);
        expect(d.y + d.size).toBeLessThanOrEqual(1);
        // A detail frame is at most 560 CSS px wide: at 2× that asks ≤ 1.15× the photograph's pixels.
        expect((560 * 2) / (art.image!.width * d.size)).toBeLessThanOrEqual(1.2);
      }
    }
    const titles = Object.fromEntries(MILAN_MARIN_STORY.bodies.encounters.map((e) => [e.artworkId, CATALOGUE.artworks.find((a) => a.id === e.artworkId)!.title]));
    expect(titles).toEqual({ 'g26-001': 'The Port 13', 'g26-003': 'Imaginary Landscape 89', 'g26-015': 'Letter 18', 'g26-013': 'The Birds 054' });
  });
});

describe('opening date', () => {
  const iso = GALLERY.exhibition.opens!;
  it('announces the opening before it and records it afterwards', () => {
    expect(hasOpened(iso, new Date('2026-12-12T12:59:59Z'))).toBe(false);
    expect(hasOpened(iso, new Date('2026-12-12T13:00:00Z'))).toBe(true);
    expect(hasOpened(iso, new Date('2026-12-25T10:00:00Z'))).toBe(true);
    expect(formatOpening(iso, 'de')).toBe('Samstag, 12. Dezember 2026, ab 14 Uhr');
    expect(formatOpened(iso, 'de')).toBe('Eröffnet am 12. Dezember 2026');
    expect(formatOpened(iso, 'en')).toBe('Opened on 12 December 2026');
  });
});

describe('artist page — what reaches the browser', () => {
  const vm = milanMarinPage()!;
  const json = JSON.stringify(vm);

  it('resolves every story row and keeps sources and notes on the server', () => {
    expect(vm.early.lead.year).toBe(1996);
    expect(vm.early.then.map((e) => e.year)).toEqual([2001, 2003]);
    expect(vm.early.then[1].awards.map((a) => a.kind)).toEqual(['first']);
    expect(vm.tragovi.rows.map((r) => r.title?.original)).toEqual(['Tragovi', 'Tragovi', 'Tragovi']);
    expect(vm.curatorial).toHaveLength(3);
    expect(json).not.toMatch(/\b[SGC]\d{3}\b/);
    expect(json).not.toMatch(/"(duplicateOf|alsoSourceRefs|flags|private|source)":/);
  });

  it('carries only the public listings it shows — not the register', () => {
    const rows = vm.early.then.length + 1 + vm.tragovi.rows.length + vm.bodies.rows.length + vm.curatorial.length;
    expect(rows).toBe(12);
    expect(json.length).toBeLessThan(60_000);
  });

  it('meets four exhibited works, each once, and offers a way back only to exhibited works', () => {
    const ids = vm.bodies.encounters.map((e) => e.work.id);
    expect(ids).toEqual(['g26-001', 'g26-003', 'g26-015', 'g26-013']);
    expect(new Set(vm.bodies.encounters.map((e) => e.form)).size).toBe(4);
    const exhibited = new Set(exhibitedArtworks().map((a) => a.id));
    for (const w of vm.returnable) expect(exhibited.has(w.id)).toBe(true);
    expect(vm.workCount).toBe(vm.returnable.length);
  });

  it('names the time-sensitive role as the biography does', () => {
    const a = vm.artist;
    expect(a.role?.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // The office and the society, in both languages, as his own text states them.
    expect(ws(a.biography!.de)).toContain('ist Präsident der Kroatischen Gesellschaft der bildenden Künstler Istriens');
    expect(a.role!.text.de).toBe('Präsident der Kroatischen Gesellschaft der bildenden Künstler Istriens');
    expect(ws(a.biography!.en!)).toContain('holds the position of president at the Croatian Society of Visual Artists of Istria');
    expect(a.role!.text.en).toBe('President of the Croatian Society of Visual Artists of Istria');
  });
});

describe('artwork page — the artist link', () => {
  const a = CATALOGUE.artworks.find((x) => x.id === 'g26-001')!;
  it('links the artist on the exhibition, never in the preview', () => {
    expect(workVM(a, findArtist('milan-marin'), '/gallery', 'staging').artist?.profilePath).toBe('/gallery/milan-marin');
    expect(workVM(a, findArtist('milan-marin'), '/gallery/vorschau', 'staging').artist?.profilePath).toBeNull();
  });
});

describe('indexing stays as configured', () => {
  it('lists no artist or archive URL while the gallery is not indexable', () => {
    expect(GALLERY.indexable).toBe(false);
    expect(gallerySitemapEntries()).toEqual([]);
  });
});

describe('copy', () => {
  it('has every new string in German and English', () => {
    for (const group of ['artistPage', 'archive'] as const) {
      for (const [k, v] of Object.entries(G[group])) {
        expect(v.de, `${group}.${k}`).toBeTruthy();
        expect((v as { en?: string }).en, `${group}.${k}`).toBeTruthy();
      }
    }
  });
});
