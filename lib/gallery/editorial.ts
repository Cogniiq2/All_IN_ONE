/**
 * ══════════════════════════════════════════════════════════════════════════
 * GALERIE 26 — the curatorial texts: when they may be shown, and the house
 * rules they are checked against.
 *
 * A work's subtitle, introduction, narrative, material-and-process text and
 * closing reflection are the gallery's readings of the painting. They carry
 * an `editorial` block (lib/gallery/schema.ts). Until the owners approve the
 * wording (`status: "approved"`), production withholds them and every other
 * environment shows them for review — fail-closed: an unknown APP_ENV reads
 * as production. Records without an `editorial` block are governed by
 * `contentReview` alone, as before.
 *
 * Dependency-free apart from the schema types, so tests and scripts can use it.
 * ══════════════════════════════════════════════════════════════════════════
 */

import type { Artwork, Text } from '@/lib/gallery/schema';

type Environment = 'local' | 'preview' | 'staging' | 'production';

/** The fields that make up a work's curatorial texts. */
export const CURATORIAL_FIELDS = ['subtitle', 'shortDescription', 'description', 'process', 'context', 'interpretation'] as const;
export type CuratorialField = (typeof CURATORIAL_FIELDS)[number];

/** May this environment show the work's curatorial texts? */
export function curatorialTextsVisible(a: Pick<Artwork, 'editorial'>, environment: Environment): boolean {
  if (!a.editorial) return true;
  if (a.editorial.status === 'approved') return true;
  return environment !== 'production';
}

/** May this environment show the artist's own statement? Only once he has approved the wording. */
export function artistStatementVisible(a: Pick<Artwork, 'artistStatement'>): boolean {
  return a.artistStatement?.approvedByArtist === true;
}

// ── House rules ─────────────────────────────────────────────────────────────

/** Word ranges per text, as set in the editorial brief (13 Dec 2026). */
export const WORD_RANGES: Record<'subtitle' | 'shortDescription' | 'description' | 'process', readonly [number, number]> = {
  subtitle: [3, 8],
  shortDescription: [25, 45],
  description: [150, 230],
  process: [60, 100],
};

/**
 * Phrases the gallery does not use, in either language: stock phrases of art
 * marketing, and claims no text about these paintings can support.
 */
export const BANNED_PHRASES: readonly RegExp[] = [
  /more than just a painting/i,
  /a powerful testament/i,
  /captivating exploration/i,
  /in a world (that|where)/i,
  /invites? (us|you|the viewer) (on|to) a journey/i,
  /symphony of colou?rs?/i,
  /dance (between|of) light and (dark|shadow)/i,
  /masterpiece/i,
  /where art meets/i,
  /transcends?/i,
  /mehr als nur ein (gemälde|bild)/i,
  /eindrucksvolles zeugnis/i,
  /in einer welt, (die|in der)/i,
  /(lädt|nimmt) (uns|sie|den betrachter) (ein )?(auf|mit auf) eine reise/i,
  /symphonie (der|aus) farben/i,
  /tanz (zwischen|von) licht und (schatten|dunkel)/i,
  /meisterwerk/i,
  /wo kunst auf .* trifft/i,
  /Letter 3t/,
  // Research limits belong in the internal documents (docs/galerie-26/narratives), not in the
  // public prose: no catalogue bookkeeping, no announcing what is undocumented.
  /\b(der|im|dem) katalog\b/i,
  /\b(the )?catalogue\b|\bcatalogued\b/i,
  /nicht (dokumentiert|überliefert|festgehalten|verzeichnet|bekannt)/i,
  /\bnot (yet )?(documented|recorded|known)\b|\bno record\b/i,
  /dem bericht des künstlers|the artist's own account|kann nur der künstler sagen|for the artist to say/i,
  // Interpretations stay open: no flat denials of what a painting might show, no claims that a
  // sign was abandoned or that layers were made in a particular order.
  /\bnichts (hier|davon|darin) (stellt|beschreibt|zeigt)\b/i,
  /\bnothing (here|in it) (depicts|describes|shows)\b/i,
  /\b(aufgegeben|abandoned)\b/i,
  /\b(zuerst|zuletzt) (aufgetragen|gesetzt)|\b(first|last) (applied|laid down)\b/i,
];

export const wordCount = (s: string): number => s.trim().split(/\s+/).filter(Boolean).length;

function both(t: Text | null): Array<[lang: 'de' | 'en', text: string]> {
  if (!t) return [];
  return t.en ? [['de', t.de], ['en', t.en]] : [['de', t.de]];
}

/**
 * Everything wrong with a work's curatorial texts against the house rules, as readable lines.
 * An empty list means the texts conform. Used by the regression tests over the real catalogue.
 */
export function editorialProblems(a: Artwork): string[] {
  const p: string[] = [];
  const has = CURATORIAL_FIELDS.some((f) => a[f] !== null);
  if (!has) return p;
  if (!a.editorial) p.push('curatorial texts without an editorial block');

  for (const f of CURATORIAL_FIELDS) {
    const t = a[f];
    if (t && !t.en) p.push(`${f}: English text missing`);
  }
  for (const [field, [min, max]] of Object.entries(WORD_RANGES) as Array<[keyof typeof WORD_RANGES, readonly [number, number]]>) {
    for (const [lang, text] of both(a[field])) {
      const n = wordCount(text);
      if (n < min || n > max) p.push(`${field}.${lang}: ${n} words, expected ${min}–${max}`);
    }
  }
  if (a.description && !a.shortDescription) p.push('a narrative without its introduction');

  for (const lang of ['de', 'en'] as const) {
    const all = CURATORIAL_FIELDS.map((f) => a[f]?.[lang] ?? '').join('\n');
    for (const re of BANNED_PHRASES) if (re.test(all)) p.push(`${lang}: banned phrase ${re}`);
    const perhaps = (all.match(lang === 'de' ? /\bvielleicht\b/gi : /\bperhaps\b/gi) ?? []).length;
    if (perhaps > 1) p.push(`${lang}: "${lang === 'de' ? 'vielleicht' : 'perhaps'}" ${perhaps} times`);
    const questions = (all.match(/\?/g) ?? []).length;
    if (questions > 1) p.push(`${lang}: ${questions} questions`);
    const dashes = (all.match(/—/g) ?? []).length;
    if (dashes > 2) p.push(`${lang}: ${dashes} em dashes`);
    // Quotation marks would read as the artist's words; his words belong in artistStatement.
    if (/[„“”"]/.test(all)) p.push(`${lang}: quotation marks in a curatorial text`);
  }
  return p;
}
