/**
 * ══════════════════════════════════════════════════════════════════════════
 * GALERIE 26 — content import, the pure part.
 *
 * Turns a filled-in template (CSV or JSON, one row per artwork) into an
 * updated catalogue, or into a precise list of what is wrong. No file system,
 * no images: the CLI (scripts/gallery/import.ts) supplies image facts and
 * writes the result. Everything here is unit-tested.
 *
 * Rules:
 *   • A row addresses an EXISTING permanent id. Ids are never created,
 *     renamed or reused by an import.
 *   • An empty cell keeps what the catalogue already has. To erase a value,
 *     write  __CLEAR__ .
 *   • A row may set publication to published/archived only if the merged
 *     record passes publicationProblems(). Otherwise the whole import fails.
 *   • Prices are written in whole units ("12500" or "12500,00") with a
 *     `currency` (empty = the configured default, EUR); stored as integer
 *     cents. Thousands separators are refused rather than guessed. The old
 *     column name `price_eur` is still read.
 *   • A record the owners already approved is not changed by accident: a row
 *     that alters its facts must restate content_review = approved (or send
 *     it back with pending).
 *   • Demonstration or example content is refused wherever it appears.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { CURATORIAL_FIELDS } from './editorial';
import {
  AVAILABILITY,
  CONTENT_REVIEW,
  CURRENCIES,
  CatalogueSchema,
  PRICE_DISPLAY,
  PUBLICATION,
  publicationProblems,
  type Artwork,
  type ArtworkImage,
  type Catalogue,
  type Text,
} from './schema';

export const CLEAR = '__CLEAR__';
export const IMPORT_SCHEMA = 'galerie-26.import.v1';

/** Template columns, in template order. `_de`/`_en` pairs become one bilingual text. */
export const COLUMNS = [
  'artwork_id', 'display_order', 'title', 'title_translation_de', 'title_translation_en', 'artist_id', 'year',
  'height_cm', 'width_cm', 'depth_cm',
  'technique_de', 'technique_en', 'medium_de', 'medium_en', 'materials_de', 'materials_en',
  'style_de', 'style_en', 'framing_de', 'framing_en',
  'short_description_de', 'short_description_en', 'description_de', 'description_en',
  'process_de', 'process_en', 'context_de', 'context_en', 'interpretation_de', 'interpretation_en',
  'quote_de', 'quote_en', 'quote_source', 'provenance_de', 'provenance_en',
  'price', 'currency', 'price_display', 'price_note_de', 'price_note_en', 'availability',
  'publication', 'published_at', 'content_review',
  'image_original', 'image_alt_de', 'image_alt_en', 'image_caption_de', 'image_caption_en',
  'detail_images', 'detail_alts_de', 'detail_alts_en',
  'seo_title', 'seo_description', 'notes',
] as const;
export type Column = (typeof COLUMNS)[number];
/** Former column names, still read: a sheet started from the first template keeps working. */
export const COLUMN_ALIASES: Record<string, Column> = { price_eur: 'price' };
const columnOf = (h: string): Column | null => ((COLUMNS as readonly string[]).includes(h) ? (h as Column) : COLUMN_ALIASES[h] ?? null);

/**
 * Text that only the demonstration catalogue or the fictional example contains. A real record carrying
 * any of it is refused — demonstration content must never reach the real exhibition.
 */
export const DEMO_MARKERS = /demonstrationstext|demonstration text|kein reales werk|no real work|demonstration — kein|\bdemo-\d{2}\b|\/gallery\/vorschau|lorem ipsum|fiktives beispiel|fictional example|nicht importieren|do not import/i;
export type Row = Partial<Record<Column, string>>;

const TEXT_FIELDS = [
  ['technique', 'technique'], ['medium', 'medium'], ['materials', 'materials'], ['style', 'style'], ['framing', 'framing'],
  ['short_description', 'shortDescription'], ['description', 'description'], ['process', 'process'], ['context', 'context'],
  ['interpretation', 'interpretation'], ['provenance', 'provenance'], ['price_note', 'priceNote'],
] as const;

export const IMAGE_EXT = /\.(jpe?g|png|tiff?)$/i;
export const originalName = (id: string) => new RegExp(`^${id}-original\\.(jpe?g|png|tiff?)$`, 'i');
export const detailName = (id: string) => new RegExp(`^${id}-detail-\\d{2}\\.(jpe?g|png|tiff?)$`, 'i');

/**
 * Characters the gallery's web fonts contain (scripts/gallery/fonts.py). Text
 * outside this set still shows, but in a fallback font — worth a warning so
 * the fonts can be rebuilt with Latin Extended-A before publication.
 */
export const FONT_COVERAGE = /^[\u0020-\u007E\u00A0-\u00FF\u0106\u0107\u010C\u010D\u0110\u0111\u0131\u0152\u0153\u0160\u0161\u017D\u017E\u0192\u02BB\u02BC\u02C6\u02DA\u02DC\u2010-\u2027\u2030-\u203A\u2044\u20AC\u2116\u2122\u2190-\u2193\u2212\u2215\n\r\t]*$/;

export function uncoveredCharacters(text: string): string[] {
  return Array.from(new Set(Array.from(text).filter((c) => !FONT_COVERAGE.test(c))));
}

export interface Issue {
  level: 'error' | 'warning';
  id: string | null;
  row: number | null;
  field: string | null;
  message: string;
}

/** What the CLI knows about an image file (or that it is missing). */
export interface ImageFacts {
  exists: boolean;
  width?: number;
  height?: number;
  /** The file cannot be used (wrong format, unreadable, too small) — an error. */
  error?: string;
  /** Worth checking before publication (no colour profile, low resolution, CMYK) — warnings. */
  warnings?: string[];
  /** The record the CLI built (variants, hi-res) — absent in a dry run, where the existing record is kept. */
  record?: Omit<ArtworkImage, 'alt' | 'caption'>;
}

// ── Parsing ─────────────────────────────────────────────────────────────────

/** RFC-4180-style CSV with `;` or `,` (detected from the header), BOM and CRLF tolerated. */
export function parseCsv(text: string): Row[] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.slice(0, src.search(/\r?\n|$/));
  const sep = (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const records: string[][] = [];
  let field = '';
  let rec: string[] = [];
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === sep) { rec.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      rec.push(field); field = '';
      if (rec.some((v) => v !== '')) records.push(rec);
      rec = [];
    } else field += c;
  }
  rec.push(field);
  if (rec.some((v) => v !== '')) records.push(rec);
  if (records.length === 0) return [];
  const header = records[0].map((h) => h.trim().toLowerCase());
  return records.slice(1).map((r) => {
    const row: Row = {};
    header.forEach((h, i) => {
      const col = columnOf(h);
      if (col && !(col !== h && row[col])) row[col] = r[i] ?? '';
    });
    return row;
  });
}

export function parseJson(text: string): Row[] {
  const raw = JSON.parse(text) as { schema?: string; artworks?: unknown };
  if (raw.schema !== IMPORT_SCHEMA || !Array.isArray(raw.artworks)) throw new Error(`expected {"schema":"${IMPORT_SCHEMA}","artworks":[…]}`);
  return raw.artworks.map((o) => {
    const row: Row = {};
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      const col = columnOf(k);
      if (col && !(col !== k && row[col])) row[col] = v === null || v === undefined ? '' : String(v);
    }
    return row;
  });
}

/** Unknown columns are worth a warning: a typo in a header would otherwise silently drop a whole column. */
export function unknownColumns(text: string, kind: 'csv' | 'json'): string[] {
  if (kind === 'csv') {
    const src = text.replace(/^﻿/, '');
    const header = src.slice(0, src.search(/\r?\n|$/));
    const sep = (header.match(/;/g)?.length ?? 0) >= (header.match(/,/g)?.length ?? 0) ? ';' : ',';
    return header.split(sep).map((h) => h.replace(/^"|"$/g, '').trim().toLowerCase()).filter((h) => h && !columnOf(h));
  }
  const raw = JSON.parse(text) as { artworks?: Record<string, unknown>[] };
  const keys = new Set<string>();
  for (const a of raw.artworks ?? []) for (const k of Object.keys(a)) keys.add(k);
  return Array.from(keys).filter((k) => !columnOf(k));
}

// ── Value conversion ────────────────────────────────────────────────────────

/** Euros → integer cents, exactly (string arithmetic, no floating point). */
export function eurosToCents(input: string): number | null {
  const s = input.trim().replace(/\s*€$/, '').replace(/^€\s*/, '');
  const m = s.match(/^(\d{1,9})(?:[.,](\d{2}))?$/);
  if (!m) return null;
  const cents = Number(m[1]) * 100 + (m[2] ? Number(m[2]) : 0);
  return cents > 0 ? cents : null;
}

/** "120" or "120,5" or "120.5" → 120.5; at most one decimal; positive. */
export function parseCm(input: string): number | null {
  const m = input.trim().match(/^(\d{1,4})(?:[.,](\d))?$/);
  if (!m) return null;
  const v = Number(`${m[1]}.${m[2] ?? '0'}`);
  return v > 0 ? v : null;
}

const has = (v: string | undefined): v is string => v !== undefined && v.trim() !== '';
const isClear = (v: string | undefined) => v?.trim() === CLEAR;

function mergeText(current: Text | null, de: string | undefined, en: string | undefined): Text | null {
  if (isClear(de)) return null;
  const nextDe = has(de) ? de.trim() : current?.de;
  if (!nextDe) return null;
  const nextEn = isClear(en) ? undefined : has(en) ? en.trim() : current?.en;
  return nextEn ? { de: nextDe, en: nextEn } : { de: nextDe };
}

// ── The import ──────────────────────────────────────────────────────────────

export interface ImportInput {
  catalogue: Catalogue;
  rows: Row[];
  knownArtists: readonly string[];
  /** Facts about an image file by name; the CLI looks on disk. */
  image: (id: string, file: string) => ImageFacts;
  now: Date;
}

export interface ImportResult {
  ok: boolean;
  issues: Issue[];
  catalogue: Catalogue | null;
  changes: { id: string; fields: string[] }[];
}

export function runImport({ catalogue, rows, knownArtists, image, now }: ImportInput): ImportResult {
  const issues: Issue[] = [];
  const err = (row: number | null, id: string | null, field: string | null, message: string) => issues.push({ level: 'error', id, row, field, message });
  const warn = (row: number | null, id: string | null, field: string | null, message: string) => issues.push({ level: 'warning', id, row, field, message });

  const byId = new Map(catalogue.artworks.map((a) => [a.id, structuredClone(a)] as const));
  const seen = new Map<string, number>();
  const changes: ImportResult['changes'] = [];

  rows.forEach((row, index) => {
    const n = index + 2; // spreadsheet row number (header is row 1)
    const id = row.artwork_id?.trim() ?? '';
    if (!id) return err(n, null, 'artwork_id', 'artwork_id is empty — every row must name an existing permanent id');
    if (seen.has(id)) return err(n, id, 'artwork_id', `duplicate record: ${id} also appears in row ${seen.get(id)}`);
    seen.set(id, n);
    const current = byId.get(id);
    if (!current) return err(n, id, 'artwork_id', `unknown id ${id} — an import never creates or renames permanent ids`);

    const before = JSON.stringify(current);
    const wasApproved = current.contentReview === 'approved';
    const a: Artwork = current;

    // Demonstration or example content, anywhere in the row.
    for (const [col, value] of Object.entries(row)) {
      if (col === 'notes' || typeof value !== 'string') continue;
      const hit = value.match(DEMO_MARKERS);
      if (hit) err(n, id, col, `looks like demonstration or example content ("${hit[0]}") — only verified facts about the real work may be imported`);
    }
    const touched: string[] = [];
    const set = <K extends keyof Artwork>(k: K, v: Artwork[K]) => {
      if (JSON.stringify(a[k]) !== JSON.stringify(v)) touched.push(String(k));
      a[k] = v;
    };

    // Identity and order
    if (has(row.display_order)) {
      const v = Number(row.display_order);
      if (!Number.isInteger(v) || v < 1) err(n, id, 'display_order', `display_order must be a whole number ≥ 1, got "${row.display_order}"`);
      else set('displayOrder', v);
    }
    if (isClear(row.title)) set('title', null);
    else if (has(row.title)) set('title', row.title.trim());
    set('titleTranslation', mergeText(a.titleTranslation, row.title_translation_de, row.title_translation_en));
    if (has(row.artist_id)) {
      if (!knownArtists.includes(row.artist_id.trim())) err(n, id, 'artist_id', `unknown artist "${row.artist_id}" — known: ${knownArtists.join(', ')}`);
      else set('artistId', row.artist_id.trim());
    }
    if (isClear(row.year)) set('year', null);
    else if (has(row.year)) {
      const y = Number(row.year);
      if (!Number.isInteger(y) || y < 1800 || y > now.getFullYear()) err(n, id, 'year', `implausible year "${row.year}"`);
      else set('year', y);
    }

    // Dimensions
    for (const [col, key, max] of [['height_cm', 'heightCm', 2000], ['width_cm', 'widthCm', 2000], ['depth_cm', 'depthCm', 500]] as const) {
      const v = row[col];
      if (isClear(v)) set(key, null);
      else if (has(v)) {
        const cm = parseCm(v);
        if (cm === null || cm > max) err(n, id, col, `invalid dimension "${v}" — centimetres, positive, at most one decimal, ≤ ${max}`);
        else set(key, cm);
      }
    }

    // Texts
    for (const [col, key] of TEXT_FIELDS) {
      const de = row[`${col}_de` as Column];
      const en = row[`${col}_en` as Column];
      // Curated narratives are edited in the catalogue through the editorial review, never by a
      // spreadsheet: a row may not replace or clear them, even by accident (lib/gallery/editorial.ts).
      if (a.editorial && (CURATORIAL_FIELDS as readonly string[]).includes(key) && (has(de) || has(en))) {
        const before = a[key] as Text | null;
        if (mergeText(before, de, en)?.de !== before?.de || mergeText(before, de, en)?.en !== before?.en) {
          err(n, id, has(de) ? `${col}_de` : `${col}_en`, `${id} carries curated narratives (editorial ${a.editorial.status}); the import does not change ${key} — edit it in the catalogue with the editorial review, or leave the cell empty`);
        }
        continue;
      }
      if (has(en) && !isClear(en) && !has(de) && !(a[key] as Text | null)?.de) err(n, id, `${col}_en`, 'an English text needs its German original');
      set(key, mergeText(a[key] as Text | null, de, en) as never);
    }
    if (isClear(row.quote_de)) set('quote', null);
    else if (has(row.quote_de) || has(row.quote_en) || has(row.quote_source)) {
      const text = mergeText(a.quote?.text ?? null, row.quote_de, row.quote_en);
      if (!text) err(n, id, 'quote_de', 'a quote needs its German text');
      else set('quote', { text, source: isClear(row.quote_source) ? null : has(row.quote_source) ? row.quote_source.trim() : a.quote?.source ?? null });
    }

    // Commercial
    if (isClear(row.price)) set('priceCents', null);
    else if (has(row.price)) {
      const c = eurosToCents(row.price);
      if (c === null) err(n, id, 'price', `invalid price "${row.price}" — a positive amount without thousands separators or currency sign, e.g. 12500 or 12500,00`);
      else set('priceCents', c);
    }
    if (has(row.currency) && !isClear(row.currency)) {
      const cur = row.currency.trim().toUpperCase();
      if (!(CURRENCIES as readonly string[]).includes(cur)) err(n, id, 'currency', `currency "${row.currency.trim()}" is not configured — allowed: ${CURRENCIES.join(', ')} (lib/gallery/schema.ts)`);
      else set('currency', cur as Artwork['currency']);
    }
    const pick = <T extends string>(col: Column, allowed: readonly T[], key: keyof Artwork) => {
      const v = row[col]?.trim();
      if (!has(v)) return;
      if (!(allowed as readonly string[]).includes(v)) err(n, id, col, `invalid value "${v}" — one of ${allowed.join(', ')}`);
      else set(key, v as never);
    };
    pick('price_display', PRICE_DISPLAY, 'priceDisplay');
    pick('availability', AVAILABILITY, 'availability');
    pick('publication', PUBLICATION, 'publication');
    pick('content_review', CONTENT_REVIEW, 'contentReview');
    if (isClear(row.published_at)) set('publishedAt', null);
    else if (has(row.published_at)) {
      const d = new Date(row.published_at.trim());
      if (Number.isNaN(d.getTime()) || !/[zZ]|[+-]\d{2}:\d{2}$/.test(row.published_at.trim())) err(n, id, 'published_at', `published_at must be an ISO date-time with offset, e.g. 2026-12-12T14:00:00+01:00`);
      else set('publishedAt', row.published_at.trim());
    }

    // Images
    if (isClear(row.image_original)) set('image', null);
    else if (has(row.image_original)) {
      const file = row.image_original.trim();
      const facts = image(id, file);
      if (!originalName(id).test(file)) {
        const other = file.match(/^(g26-\d{3})-/)?.[1];
        err(n, id, 'image_original', other && other !== id ? `image "${file}" belongs to ${other}, not ${id}` : `image name must be ${id}-original.jpg (or .png/.tif), got "${file}"`);
      } else if (!facts.exists) err(n, id, 'image_original', `image file not found: ${file}`);
      else if (facts.error) err(n, id, 'image_original', `${file}: ${facts.error}`);
      else {
        for (const w of facts.warnings ?? []) warn(n, id, 'image_original', `${file}: ${w}`);
        const alt = mergeText(a.image?.alt ?? null, row.image_alt_de, row.image_alt_en);
        if (!alt) err(n, id, 'image_alt_de', 'the primary image needs a German alt text (what the photograph shows)');
        else {
          const caption = mergeText(a.image?.caption ?? null, row.image_caption_de, row.image_caption_en);
          const record = facts.record ?? (a.image && a.image.original === file ? a.image : null);
          if (record) set('image', { ...record, original: file, alt, caption });
          else warn(n, id, 'image_original', `dry run: derivatives for ${file} not generated yet (${facts.width}×${facts.height} px)`);
        }
      }
    } else if (a.image && (has(row.image_alt_de) || has(row.image_alt_en) || has(row.image_caption_de) || has(row.image_caption_en))) {
      const alt = mergeText(a.image.alt, row.image_alt_de, row.image_alt_en) ?? a.image.alt;
      set('image', { ...a.image, alt, caption: mergeText(a.image.caption, row.image_caption_de, row.image_caption_en) });
    }

    if (isClear(row.detail_images)) set('details', []);
    else if (has(row.detail_images)) {
      const files = row.detail_images.split('|').map((f) => f.trim()).filter(Boolean);
      const altsDe = (row.detail_alts_de ?? '').split('|').map((s) => s.trim());
      const altsEn = (row.detail_alts_en ?? '').split('|').map((s) => s.trim());
      const details: ArtworkImage[] = [];
      const unique = new Set<string>();
      files.forEach((file, i) => {
        if (unique.has(file)) return err(n, id, 'detail_images', `detail image listed twice: ${file}`);
        unique.add(file);
        if (!detailName(id).test(file)) {
          const other = file.match(/^(g26-\d{3})-/)?.[1];
          return err(n, id, 'detail_images', other && other !== id ? `detail "${file}" belongs to ${other}, not ${id}` : `detail name must be ${id}-detail-01.jpg …, got "${file}"`);
        }
        const facts = image(id, file);
        if (!facts.exists) return err(n, id, 'detail_images', `detail image not found: ${file}`);
        if (facts.error) return err(n, id, 'detail_images', `${file}: ${facts.error}`);
        for (const w of facts.warnings ?? []) warn(n, id, 'detail_images', `${file}: ${w}`);
        if (!altsDe[i]) return err(n, id, 'detail_alts_de', `detail ${file} needs a German alt text (detail_alts_de, same order, separated by |)`);
        const previous = a.details.find((d) => d.original === file);
        const record = facts.record ?? previous ?? null;
        if (!record) return warn(n, id, 'detail_images', `dry run: derivatives for ${file} not generated yet`);
        details.push({ ...record, original: file, alt: altsEn[i] ? { de: altsDe[i], en: altsEn[i] } : { de: altsDe[i] }, caption: null });
      });
      set('details', details);
    }

    // SEO
    for (const [col, key, max] of [['seo_title', 'seoTitle', 70], ['seo_description', 'seoDescription', 170]] as const) {
      const v = row[col];
      if (key === 'seoDescription' && a.editorial && (isClear(v) || (has(v) && v.trim() !== a.seoDescription))) {
        err(n, id, col, `${id} carries curated narratives; its seo_description is written with them — edit it in the catalogue, or leave the cell empty`);
      } else if (isClear(v)) set(key, null);
      else if (has(v)) {
        if (v.trim().length > max) err(n, id, col, `${col} is ${v.trim().length} characters; at most ${max}`);
        else set(key, v.trim());
      }
    }

    // An approved record changes its facts only when the row says so.
    const routine = new Set(['availability', 'priceDisplay', 'publication', 'publishedAt', 'displayOrder', 'contentReview']);
    const factual = touched.filter((f) => !routine.has(f));
    if (wasApproved && factual.length > 0 && row.content_review?.trim() !== 'approved' && row.content_review?.trim() !== 'pending') {
      err(n, id, 'content_review', `${id} is already approved; this row changes ${factual.join(', ')} — write "approved" in content_review to confirm the change (or "pending" to send it back to review)`);
    }

    // Publication guard: a record going public must be complete.
    if (a.publication !== 'draft') {
      if (!a.publishedAt && touched.includes('publication')) {
        a.publishedAt = now.toISOString();
        touched.push('publishedAt');
        warn(n, id, 'published_at', `published_at set to the import time ${a.publishedAt}`);
      }
      for (const p of publicationProblems(a, knownArtists)) err(n, id, 'publication', `cannot be ${a.publication}: ${p}`);
    }
    // Visible text the gallery fonts cannot render.
    const visible = [a.title, a.titleTranslation?.de, a.titleTranslation?.en, ...TEXT_FIELDS.flatMap(([, k]) => [(a[k] as Text | null)?.de, (a[k] as Text | null)?.en]), a.quote?.text.de, a.quote?.text.en, a.quote?.source, a.image?.caption?.de]
      .filter((t): t is string => typeof t === 'string');
    const missing = uncoveredCharacters(visible.join(''));
    if (missing.length) warn(n, id, null, `characters outside the gallery fonts: ${missing.join(' ')} — they would show in a fallback font; rebuild the fonts with Latin Extended-A (scripts/gallery/fonts.py) before publishing`);

    if (JSON.stringify(a) !== before) changes.push({ id, fields: touched });
  });

  // Whole-catalogue consistency: unique order, schema-valid.
  const next = { schema: catalogue.schema, artworks: catalogue.artworks.map((a) => byId.get(a.id)!) } as Catalogue;
  const parsed = CatalogueSchema.safeParse(next);
  if (!parsed.success) for (const i of parsed.error.issues) {
    const idx = typeof i.path[1] === 'number' ? i.path[1] : null;
    err(null, idx !== null ? next.artworks[idx]?.id ?? null : null, i.path.slice(2).join('.') || null, i.message);
  }

  const ok = !issues.some((i) => i.level === 'error');
  return { ok, issues, catalogue: ok && parsed.success ? parsed.data : null, changes };
}

/** One readable line per issue, grouped by artwork. */
export function formatIssues(issues: Issue[]): string {
  if (issues.length === 0) return 'No issues.';
  return issues
    .map((i) => `${i.level === 'error' ? '✗' : '!'} ${i.id ?? '—'}${i.row ? ` (row ${i.row})` : ''}${i.field ? ` · ${i.field}` : ''}: ${i.message}`)
    .join('\n');
}
