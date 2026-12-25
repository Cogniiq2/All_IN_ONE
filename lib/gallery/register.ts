/**
 * ══════════════════════════════════════════════════════════════════════════
 * Galerie 26 — an artist's exhibition record ("Ausstellungsverzeichnis").
 *
 * Types and pure logic only — no data. Safe for client components: the
 * archive's filters import this file, never the records module
 * (lib/gallery/artists/<id>/register.ts, server-only).
 *
 * Three things are kept apart deliberately:
 *   CareerRecord  one row of the artist's supplied lists, with its source
 *                 reference and private editorial flags (server only);
 *   RegisterEntry what a visitor may see — no source ids, no notes;
 *   Filters       the visitor's selection, language-neutral so a shared or
 *                 bookmarked URL means the same thing in German and English.
 * ══════════════════════════════════════════════════════════════════════════
 */

export interface L {
  de: string;
  en: string;
}

/**
 * How a distinction is classified. Wins and distinctions are kept apart from
 * shortlists and nominations, which are not wins (the brief, § 04 D).
 */
export type AwardKind =
  | 'first' // erster Preis / First Prize (incl. "first jury prize", "first painting prize")
  | 'second'
  | 'third'
  | 'acquisition' // Ankaufspreis — the work is acquired for a collection
  | 'prize' // a named or special prize (city prize, sponsor prize, grand prize of a sponsor)
  | 'mention' // jury recognition, commendation, honourable recognition
  | 'shortlist' // engere Auswahl — not a win
  | 'nomination'; // nomination — not a win

export const WINNING_KINDS: ReadonlySet<AwardKind> = new Set<AwardKind>(['first', 'second', 'third', 'acquisition', 'prize', 'mention']);

export interface Award {
  kind: AwardKind;
  label: L;
}

/** Where a row is shown. `other`: listed by the source as a solo show, but not demonstrably one (see S038). */
export type Section = 'solo' | 'group' | 'curatorial' | 'other';

export interface CareerRecord {
  /** The source reference in the supplied list ("S010", "G013", "C001"). Never shown. */
  id: string;
  /** The supplied list the row comes from: S solo, G group & awards (selection), C curatorial projects. */
  source: 'S' | 'G' | 'C';
  year: number;
  section: Section;
  /** Locality as supplied, with the country where the source names one. */
  place: L;
  /** The official title of the exhibition or project, untranslated, and a translation shown as a gloss. */
  title?: { original: string; gloss?: L };
  /** What the occasion was: an ex-tempore, a thematic project, an invitational exhibition … */
  event?: L;
  venue?: L;
  awards?: Award[];
  /** Editorial state — never leaves the server. */
  private?: {
    /** This row repeats another one exactly; only the other is listed. */
    duplicateOf?: string;
    /** Source rows folded into this listing. */
    alsoSourceRefs?: string[];
    /** Open questions for the owners, by id (docs: content/gallery/artists/<id>/README.md). */
    flags?: string[];
  };
}

/** One visible listing. */
export interface RegisterEntry {
  /** Stable public anchor, derived from year, place and title — not the source id. */
  key: string;
  year: number;
  section: Section;
  place: L;
  title: { original: string; gloss: L | null } | null;
  event: L | null;
  venue: L | null;
  awards: Award[];
}

export const SECTIONS: readonly Section[] = ['solo', 'group', 'curatorial', 'other'];

/* ── Filters ─────────────────────────────────────────────────────────────── */

/** `awards`: every listing that carries a prize or a jury distinction — the same row as its exhibition. */
export type CategoryFilter = 'all' | Section | 'awards';
export const CATEGORY_FILTERS: readonly CategoryFilter[] = ['all', 'solo', 'group', 'awards', 'curatorial', 'other'];

export interface Filters {
  category: CategoryFilter;
  /** First year of a decade (1990, 2000 …) or null for all. */
  decade: number | null;
  query: string;
}

export const EMPTY_FILTERS: Filters = { category: 'all', decade: null, query: '' };

/** URL parameters — short, language-neutral. */
export const PARAM = { category: 'kategorie', decade: 'jahrzehnt', query: 'suche' } as const;

const QUERY_MAX = 80;

type ParamSource = URLSearchParams | Record<string, string | string[] | undefined>;

function read(src: ParamSource, key: string): string | undefined {
  if (src instanceof URLSearchParams) return src.get(key) ?? undefined;
  const v = src[key];
  return Array.isArray(v) ? v[0] : v;
}

/** Anything the URL holds is validated; an unknown value is ignored, never echoed. */
export function parseFilters(src: ParamSource, decades: readonly number[]): Filters {
  const c = read(src, PARAM.category);
  const d = Number(read(src, PARAM.decade));
  const q = (read(src, PARAM.query) ?? '').replace(/\s+/g, ' ').trim().slice(0, QUERY_MAX);
  return {
    category: (CATEGORY_FILTERS as readonly string[]).includes(c ?? '') ? (c as CategoryFilter) : 'all',
    decade: decades.includes(d) ? d : null,
    query: q,
  };
}

export function filtersToSearch(f: Filters): string {
  const p = new URLSearchParams();
  if (f.category !== 'all') p.set(PARAM.category, f.category);
  if (f.decade !== null) p.set(PARAM.decade, String(f.decade));
  if (f.query) p.set(PARAM.query, f.query);
  const s = p.toString();
  return s ? `?${s}` : '';
}

export function isFiltered(f: Filters): boolean {
  return f.category !== 'all' || f.decade !== null || f.query !== '';
}

/* ── Search ─────────────────────────────────────────────────────────────── */

/**
 * Forgiving comparison form: case, accents and the letters that do not
 * decompose are folded, so "groznjan", "Grožnjan" and "GROZNJAN" match, as do
 * "Muenchen"-style spellings of ä/ö/ü and "ss" for ß.
 */
export function fold(s: string): string {
  return s
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/ä/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u')
    .replace(/đ/g, 'd')
    .replace(/ł/g, 'l')
    .replace(/[„“”‚‘’"']/g, '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ae/g, 'a')
    .replace(/oe/g, 'o')
    .replace(/ue/g, 'u');
}

/** Everything a visitor might type, in both languages and the original titles. */
export function searchText(e: RegisterEntry): string {
  const parts = [
    String(e.year),
    e.place.de,
    e.place.en,
    e.title?.original,
    e.title?.gloss?.de,
    e.title?.gloss?.en,
    e.event?.de,
    e.event?.en,
    e.venue?.de,
    e.venue?.en,
    ...e.awards.flatMap((a) => [a.label.de, a.label.en]),
  ];
  return fold(parts.filter(Boolean).join(' · '));
}

export function isAwarded(e: RegisterEntry): boolean {
  return e.awards.some((a) => WINNING_KINDS.has(a.kind));
}

export function decadeOf(year: number): number {
  return Math.floor(year / 10) * 10;
}

export function matches(e: RegisterEntry, f: Filters, text: string = searchText(e)): boolean {
  if (f.category === 'awards' ? !isAwarded(e) : f.category !== 'all' && e.section !== f.category) return false;
  if (f.decade !== null && decadeOf(e.year) !== f.decade) return false;
  if (f.query) {
    const terms = fold(f.query).split(/\s+/).filter(Boolean);
    if (!terms.every((t) => text.includes(t))) return false;
  }
  return true;
}

/* ── Public projection ───────────────────────────────────────────────────── */

function slug(s: string): string {
  return fold(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
}

/**
 * The visible register: duplicates folded, private fields and source ids
 * dropped, every listing given a stable anchor. Source order is kept within
 * a year; years run from the most recent.
 */
export function publicRegister(records: readonly CareerRecord[]): { entries: RegisterEntry[]; keyOf: Map<string, string> } {
  const keyOf = new Map<string, string>();
  const used = new Set<string>();
  const entries: RegisterEntry[] = [];
  for (const r of records) {
    if (r.private?.duplicateOf) continue;
    const label = r.title?.original ?? r.venue?.de ?? r.event?.de ?? r.id.slice(0, 1);
    let key = `${r.year}-${slug(r.place.de.replace(/\s*\(.*\)$/, ''))}-${slug(label)}`;
    for (let n = 2; used.has(key); n++) key = `${key.replace(/-\d+$/, '')}-${n}`;
    used.add(key);
    keyOf.set(r.id, key);
    for (const ref of r.private?.alsoSourceRefs ?? []) keyOf.set(ref, key);
    entries.push({
      key,
      year: r.year,
      section: r.section,
      place: r.place,
      title: r.title ? { original: r.title.original, gloss: r.title.gloss ?? null } : null,
      event: r.event ?? null,
      venue: r.venue ?? null,
      awards: r.awards ?? [],
    });
  }
  entries.sort((a, b) => b.year - a.year);
  return { entries, keyOf };
}
