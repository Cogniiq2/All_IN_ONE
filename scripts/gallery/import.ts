/**
 * ══════════════════════════════════════════════════════════════════════════
 * GALERIE 26 — import the real artworks. Dry run by default.
 *
 *   npx vite-node scripts/gallery/import.ts                       dry run of content/gallery/import/artworks.csv
 *   npx vite-node scripts/gallery/import.ts --file <csv|json>     dry run of another file
 *   npx vite-node scripts/gallery/import.ts --apply               validate, build images, write
 *   npx vite-node scripts/gallery/import.ts --write-templates     (re)create the empty templates and the example
 *
 * --apply, and only when there is not a single error:
 *   1. builds web derivatives from content/gallery/originals/ into
 *      content/gallery/derivatives/<id>/ (never into the originals folder);
 *   2. backs up the current catalogue to content/gallery/backups/ and writes
 *      lib/gallery/data/artworks.json and its small sitemap index
 *      (lib/gallery/data/sitemap-index.json);
 *   3. copies the derivatives of PUBLIC works (published/archived) into
 *      public/images/gallery/<id>/ and removes those of drafts, so an
 *      unpublished painting's photograph is never reachable by URL;
 *   4. regenerates the QR package and its manifest (the codes themselves stay
 *      byte-identical: they depend only on the domain and the permanent id).
 *
 * Images: orientation from the camera is applied, colour is converted from
 * the photograph's embedded profile to sRGB (and tagged sRGB), every other
 * metadata field — camera, GPS, owner, software — is stripped. Never cropped,
 * never upscaled, never retouched, no filter, no AI. Every size as JPEG 4:4:4
 * (no chroma subsampling), high quality, progressive — and as AVIF 4:4:4 of
 * the same pixels, which browsers that support it load instead (smaller,
 * same colour). WebP is deliberately not used: lossy WebP is always 4:2:0,
 * which halves the colour resolution of fine painted detail.
 *
 * File checks (each an error with the reason): the content must really be
 * JPEG, PNG or TIFF (an iPhone HEIC renamed .jpg is refused), readable, and
 * at least 1000 px on the long edge. Warnings: no embedded colour profile
 * (treated as sRGB), CMYK, under 2560 px on the long edge.
 * ══════════════════════════════════════════════════════════════════════════
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { GALLERY } from '../../lib/gallery/content';
import { CatalogueSchema, isPublic, type ArtworkImage, type Catalogue } from '../../lib/gallery/schema';
import { deriveSitemapIndex } from '../../lib/gallery/sitemap-index';
import {
  COLUMNS,
  IMAGE_EXT,
  IMPORT_SCHEMA,
  detailName,
  formatIssues,
  originalName,
  parseCsv,
  parseJson,
  runImport,
  unknownColumns,
  type ImageFacts,
  type Row,
} from '../../lib/gallery/import';

const ROOT = path.resolve(__dirname, '../..');
const CATALOGUE_FILE = path.join(ROOT, 'lib/gallery/data/artworks.json');
const SITEMAP_INDEX_FILE = path.join(ROOT, 'lib/gallery/data/sitemap-index.json');
const CONTENT = path.join(ROOT, 'content/gallery');
const ORIGINALS = path.join(CONTENT, 'originals');
const DERIVATIVES = path.join(CONTENT, 'derivatives');
const PUBLIC = path.join(ROOT, 'public/images/gallery');
const PUBLIC_PREFIX = '/images/gallery';

const LADDER = [480, 800, 1280, 1920, 2560];
const HIRES_LONG_EDGE = 3600;
const JPEG = { quality: 88, mozjpeg: true, chromaSubsampling: '4:4:4', progressive: true } as const;
// effort 3: ~13× faster than 5 for a file ~5 % larger — twenty works import in minutes, not an hour.
const AVIF = { quality: 70, chromaSubsampling: '4:4:4', effort: 3 } as const;
const PIPELINE_VERSION = 2;
const FORMATS: Record<string, RegExp> = { jpeg: /\.jpe?g$/i, png: /\.png$/i, tiff: /\.tiff?$/i };
const MIN_LONG_EDGE = 1000;
const GOOD_LONG_EDGE = 2560;
const BACKUPS = path.join(CONTENT, 'backups');

const argv = process.argv.slice(2);
const flag = (f: string) => argv.includes(f);
const opt = (f: string) => (argv.indexOf(f) >= 0 ? argv[argv.indexOf(f) + 1] : undefined);
const APPLY = flag('--apply');

const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

function loadCatalogue(): Catalogue {
  return CatalogueSchema.parse(JSON.parse(fs.readFileSync(CATALOGUE_FILE, 'utf8')));
}

// ── Templates ───────────────────────────────────────────────────────────────
function writeTemplates(cat: Catalogue) {
  fs.mkdirSync(path.join(CONTENT, 'import'), { recursive: true });
  const rows = cat.artworks.map((a) => {
    const r: Record<string, string> = Object.fromEntries(COLUMNS.map((c) => [c, '']));
    r.artwork_id = a.id;
    r.display_order = String(a.displayOrder);
    r.artist_id = a.artistId;
    r.image_original = '';
    return r;
  });
  const cell = (v: string) => (/[;"\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const csv = '﻿' + [COLUMNS.join(';'), ...rows.map((r) => COLUMNS.map((c) => cell(r[c])).join(';'))].join('\r\n') + '\r\n';
  fs.writeFileSync(path.join(CONTENT, 'import/artworks.template.csv'), csv);
  fs.writeFileSync(path.join(CONTENT, 'import/artworks.template.json'), JSON.stringify({ schema: IMPORT_SCHEMA, artworks: rows }, null, 2) + '\n');
  // One fictional, clearly marked record that shows how every column is filled. Its id does not exist and
  // its texts carry the example marker, so importing it by mistake fails twice over.
  const example: Record<string, string> = Object.fromEntries(COLUMNS.map((c) => [c, '']));
  Object.assign(example, EXAMPLE);
  const exCsv = '\uFEFF' + [COLUMNS.join(';'), COLUMNS.map((c) => cell(example[c])).join(';')].join('\r\n') + '\r\n';
  fs.writeFileSync(path.join(CONTENT, 'import/artworks.example.csv'), exCsv);
  fs.writeFileSync(path.join(CONTENT, 'import/artworks.example.json'), JSON.stringify({ schema: IMPORT_SCHEMA, artworks: [example] }, null, 2) + '\n');
  console.log('✓ wrote content/gallery/import/artworks.template.csv and .json (20 rows, ids and order pre-filled, everything else empty)');
  console.log('✓ wrote content/gallery/import/artworks.example.csv and .json (one FICTIONAL record — a guide, never imported)');
}

/** The fictional example — every field filled the way a real row would be. Never a real work. */
const EXAMPLE: Record<string, string> = {
  artwork_id: 'BEISPIEL-001',
  display_order: '1',
  title: 'FIKTIVES BEISPIEL — NICHT IMPORTIEREN (Titel wie vom Künstler vergeben)',
  title_translation_de: '',
  title_translation_en: 'FICTIONAL EXAMPLE — DO NOT IMPORT (optional English title)',
  artist_id: 'milan-marin',
  year: '2024',
  height_cm: '120',
  width_cm: '90,5',
  depth_cm: '4',
  technique_de: 'Öl auf Leinwand',
  technique_en: 'Oil on canvas',
  medium_de: 'Öl',
  medium_en: 'Oil',
  materials_de: 'Leinwand, Keilrahmen aus Holz',
  materials_en: 'Canvas, wooden stretcher',
  style_de: 'Abstrakt',
  style_en: 'Abstract',
  framing_de: 'Ungerahmt',
  framing_en: 'Unframed',
  short_description_de: 'FIKTIVES BEISPIEL: Ein oder zwei Sätze, die das Werk vorstellen.',
  short_description_en: 'FICTIONAL EXAMPLE: one or two sentences introducing the work.',
  description_de: 'FIKTIVES BEISPIEL: Ausführliche Beschreibung.\n\nLeerzeile = neuer Absatz.',
  description_en: '',
  process_de: 'FIKTIVES BEISPIEL: Wie das Werk entstanden ist.',
  context_de: 'FIKTIVES BEISPIEL: Historischer oder biografischer Zusammenhang.',
  interpretation_de: 'FIKTIVES BEISPIEL: Deutung — nur, wenn vom Künstler oder der Galerie freigegeben.',
  quote_de: 'FIKTIVES BEISPIEL: Ein Zitat des Künstlers.',
  quote_source: 'Milan Marin, 2024',
  price: '4800',
  currency: 'EUR',
  price_display: 'shown',
  price_note_de: 'FIKTIVES BEISPIEL: Preisangabe laut Steuerberater, z. B. Umsatzsteuer-Hinweis',
  price_note_en: '',
  availability: 'available',
  publication: 'draft',
  published_at: '',
  content_review: 'pending',
  image_original: 'BEISPIEL-001-original.jpg',
  image_alt_de: 'FIKTIVES BEISPIEL: Was auf dem Foto zu sehen ist, z. B. „Großformatiges Gemälde in Ocker- und Grautönen, horizontale Bänder“',
  image_alt_en: '',
  image_caption_de: '',
  image_caption_en: '',
  detail_images: 'BEISPIEL-001-detail-01.jpg|BEISPIEL-001-detail-02.jpg',
  detail_alts_de: 'FIKTIVES BEISPIEL: Detail oben links|FIKTIVES BEISPIEL: Detail der Pinselstruktur',
  detail_alts_en: '',
  seo_title: '',
  seo_description: '',
  notes: 'Fiktives Beispiel. Leere Zellen sind erlaubt: das Feld erscheint dann nicht auf der Seite.',
};

// ── Images ──────────────────────────────────────────────────────────────────
interface Meta { width: number; height: number; hash: string }
type Inspected = { meta: Meta; warnings: string[] } | { error: string };

/** What the file really is — never trusted from its extension. */
async function inspect(file: string): Promise<Inspected> {
  const buf = fs.readFileSync(path.join(ORIGINALS, file));
  let m: Awaited<ReturnType<ReturnType<typeof sharp>['metadata']>>;
  try {
    m = await sharp(buf).metadata();
  } catch {
    return { error: 'the file cannot be read as an image (damaged, or not an image) — export it again as JPEG, PNG or TIFF' };
  }
  const format = String(m.format) === 'jpg' ? 'jpeg' : String(m.format);
  if (!FORMATS[format]) return { error: `the file is ${format.toUpperCase()}, not JPEG, PNG or TIFF — export it as JPEG (highest quality) or TIFF` };
  if (!FORMATS[format].test(file)) return { error: `the file is ${format.toUpperCase()} but is named ${path.extname(file)} — rename it to match its format` };
  if (!m.width || !m.height) return { error: 'the image has no readable size' };
  const swap = (m.orientation ?? 1) >= 5; // EXIF orientations 5–8 are rotated by 90°
  const meta = { width: swap ? m.height : m.width, height: swap ? m.width : m.height, hash: sha256(buf) };
  const long = Math.max(meta.width, meta.height);
  if (long < MIN_LONG_EDGE) return { error: `only ${meta.width} × ${meta.height} px — at least ${MIN_LONG_EDGE} px on the long edge are needed (ideally the camera original)` };
  const warnings: string[] = [];
  if (long < GOOD_LONG_EDGE) warnings.push(`${meta.width} × ${meta.height} px — under ${GOOD_LONG_EDGE} px on the long edge, the enlarged view will be soft; use the camera original if there is one`);
  if (!m.icc) warnings.push('no embedded colour profile — treated as sRGB; ask the photographer for a file with its profile (sRGB or Adobe RGB)');
  if (m.space === 'cmyk') warnings.push('CMYK file (print preparation) — converted to sRGB; compare the colours with the painting before publishing');
  if (m.orientation && m.orientation !== 1) warnings.push(`camera orientation ${m.orientation} applied — check the work is upright`);
  return { meta, warnings };
}

/** The derivative set an original will get — pure arithmetic, so a dry run predicts --apply exactly. */
function plan(id: string, file: string, meta: Meta) {
  const stem = file.replace(IMAGE_EXT, '').replace(/-original$/, '');
  const widths = LADDER.filter((w) => w < meta.width);
  if (widths.length === 0 || meta.width <= LADDER[LADDER.length - 1]) widths.push(Math.min(meta.width, LADDER[LADDER.length - 1]));
  const unique = Array.from(new Set(widths)).sort((a, b) => a - b);
  const hiW = Math.round(meta.width * Math.min(1, HIRES_LONG_EDGE / Math.max(meta.width, meta.height)));
  const record = {
    original: file,
    width: meta.width,
    height: meta.height,
    variants: unique.map((w) => ({ width: w, src: `${PUBLIC_PREFIX}/${id}/${stem}-${w}.jpg`, avif: `${PUBLIC_PREFIX}/${id}/${stem}-${w}.avif` })),
    hiRes: `${PUBLIC_PREFIX}/${id}/${stem}-hires.jpg`,
  };
  return { stem, unique, hiW, record };
}

async function derive(id: string, file: string, meta: Meta): Promise<Omit<ArtworkImage, 'alt' | 'caption'>> {
  const { stem, unique, hiW, record } = plan(id, file, meta);
  const dir = path.join(DERIVATIVES, id);
  fs.mkdirSync(dir, { recursive: true });
  const sidecar = path.join(dir, `${stem}.json`);
  const key = { pipeline: PIPELINE_VERSION, source: meta.hash, widths: unique, hiW };
  if (fs.existsSync(sidecar)) {
    const prev = JSON.parse(fs.readFileSync(sidecar, 'utf8'));
    if (JSON.stringify(prev.key) === JSON.stringify(key) && [...unique.flatMap((w) => [`${stem}-${w}.jpg`, `${stem}-${w}.avif`]), `${stem}-hires.jpg`].every((f) => fs.existsSync(path.join(dir, f)))) return record;
  }
  const src = fs.readFileSync(path.join(ORIGINALS, file));
  const outputs: { file: string; width: number }[] = [...unique.map((w) => ({ file: `${stem}-${w}.jpg`, width: w })), { file: `${stem}-hires.jpg`, width: hiW }];
  for (const o of outputs) {
    const out = path.join(dir, o.file);
    // rotate(): apply camera orientation. resize(fit inside, no enlargement): never crop, never upscale.
    // withIccProfile('srgb'): colour-managed conversion to sRGB, tagged; all other metadata dropped.
    await sharp(src).rotate().resize({ width: o.width, fit: 'inside', withoutEnlargement: true, kernel: 'lanczos3' }).withIccProfile('srgb').jpeg(JPEG).toFile(out);
    const m = await sharp(out).metadata();
    const expectedH = (meta.height * (m.width ?? 0)) / meta.width;
    if (!m.width || Math.abs((m.height ?? 0) - expectedH) > 1) throw new Error(`${o.file}: proportion changed (${m.width}×${m.height}) — refusing`);
    if (m.exif || m.xmp || m.iptc) throw new Error(`${o.file}: metadata survived — refusing`);
    if (o.file.endsWith('-hires.jpg')) continue; // the viewing room always loads the JPEG
    const avifOut = out.replace(/\.jpg$/, '.avif');
    await sharp(src).rotate().resize({ width: o.width, fit: 'inside', withoutEnlargement: true, kernel: 'lanczos3' }).withIccProfile('srgb').avif(AVIF).toFile(avifOut);
    const a = await sharp(avifOut).metadata();
    if (a.width !== m.width || a.height !== m.height) throw new Error(`${path.basename(avifOut)}: size differs from the JPEG — refusing`);
    if (a.exif || a.xmp) throw new Error(`${path.basename(avifOut)}: metadata survived — refusing`);
  }
  fs.writeFileSync(sidecar, JSON.stringify({ key, record, source: { file, sha256: meta.hash, width: meta.width, height: meta.height } }, null, 2) + '\n');
  return record;
}

function syncPublic(cat: Catalogue) {
  fs.mkdirSync(PUBLIC, { recursive: true });
  for (const a of cat.artworks) {
    const dir = path.join(PUBLIC, a.id);
    if (!isPublic(a)) {
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
        console.log(`  − ${a.id}: draft — public images removed`);
      }
      continue;
    }
    const wanted = new Set<string>();
    for (const img of [a.image, ...a.details].filter(Boolean) as ArtworkImage[]) {
      for (const v of img.variants) {
        wanted.add(path.basename(v.src));
        if (v.avif) wanted.add(path.basename(v.avif));
      }
      wanted.add(path.basename(img.hiRes));
    }
    fs.mkdirSync(dir, { recursive: true });
    for (const f of Array.from(wanted)) fs.copyFileSync(path.join(DERIVATIVES, a.id, f), path.join(dir, f));
    for (const f of fs.readdirSync(dir)) if (!wanted.has(f)) fs.rmSync(path.join(dir, f));
    console.log(`  + ${a.id}: ${wanted.size} public image files`);
  }
}

// ── Main ────────────────────────────────────────────────────────────────────
async function main() {
  const cat = loadCatalogue();
  if (flag('--write-templates')) return writeTemplates(cat);

  const file = path.resolve(ROOT, opt('--file') ?? 'content/gallery/import/artworks.csv');
  if (!fs.existsSync(file)) {
    console.error(`✗ ${path.relative(ROOT, file)} not found. Copy content/gallery/import/artworks.template.csv to artworks.csv and fill it in.`);
    process.exit(1);
  }
  const text = fs.readFileSync(file, 'utf8');
  const kind = file.endsWith('.json') ? 'json' : 'csv';
  const rows: Row[] = kind === 'json' ? parseJson(text) : parseCsv(text);
  const unknown = unknownColumns(text, kind);

  // Image facts, gathered before validation (it is synchronous).
  const facts = new Map<string, ImageFacts>();
  const referenced = new Set<string>();
  for (const r of rows) {
    const id = r.artwork_id?.trim() ?? '';
    const files = [r.image_original ?? '', ...(r.detail_images ?? '').split('|')].map((f) => f.trim()).filter((f) => f && f !== '__CLEAR__');
    for (const f of files) {
      referenced.add(f);
      const key = `${id}/${f}`;
      if (!fs.existsSync(path.join(ORIGINALS, f))) { facts.set(key, { exists: false }); continue; }
      const belongs = originalName(id).test(f) || detailName(id).test(f);
      if (!belongs) { facts.set(key, { exists: true }); continue; } // the import reports the wrong association
      const checked = await inspect(f);
      if ('error' in checked) { facts.set(key, { exists: true, error: checked.error }); continue; }
      const { meta, warnings } = checked;
      facts.set(key, { exists: true, width: meta.width, height: meta.height, warnings, record: plan(id, f, meta).record });
    }
  }

  // Derivatives are built only for an import that validates — never for a sheet that will be refused.
  const dry = runImport({
    catalogue: cat,
    rows,
    knownArtists: GALLERY.artists.map((a) => a.id),
    image: (id, f) => facts.get(`${id}/${f}`) ?? { exists: fs.existsSync(path.join(ORIGINALS, f)) },
    now: new Date(),
  });
  if (APPLY && dry.ok) {
    for (const [key, fact] of Array.from(facts.entries())) {
      if (!fact.record || fact.error) continue;
      const [id, f] = key.split('/');
      const checked = await inspect(f);
      if ('meta' in checked) fact.record = await derive(id, f, checked.meta);
    }
  }

  const result = runImport({
    catalogue: cat,
    rows,
    knownArtists: GALLERY.artists.map((a) => a.id),
    image: (id, f) => facts.get(`${id}/${f}`) ?? { exists: fs.existsSync(path.join(ORIGINALS, f)) },
    now: new Date(),
  });

  // Files in the originals folder that no row mentions.
  const orphans = fs.existsSync(ORIGINALS) ? fs.readdirSync(ORIGINALS).filter((f) => IMAGE_EXT.test(f) && !referenced.has(f)) : [];
  for (const o of orphans) result.issues.push({ level: 'warning', id: o.match(/^(g26-\d{3})-/)?.[1] ?? null, row: null, field: 'image', message: `${o} is in originals/ but no row references it` });
  for (const u of unknown) result.issues.push({ level: 'warning', id: null, row: null, field: u, message: `unknown column "${u}" is ignored — check the spelling` });

  console.log(`${APPLY ? 'IMPORT' : 'DRY RUN'} · ${path.relative(ROOT, file)} · ${rows.length} rows`);
  console.log(formatIssues(result.issues));
  for (const c of result.changes) console.log(`  ~ ${c.id}: ${c.fields.join(', ') || '(no field change)'}`);
  const errors = result.issues.filter((i) => i.level === 'error').length;
  console.log(`${errors === 0 ? '✓' : '✗'} ${errors} error(s), ${result.issues.length - errors} warning(s), ${result.changes.length} record(s) would change`);

  if (!result.ok || !result.catalogue) process.exit(1);
  if (!APPLY) {
    console.log('Nothing written (dry run). Re-run with --apply to import.');
    return;
  }
  fs.mkdirSync(BACKUPS, { recursive: true });
  const backup = path.join(BACKUPS, `artworks-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.copyFileSync(CATALOGUE_FILE, backup);
  console.log(`✓ backed up the previous catalogue to ${path.relative(ROOT, backup)}`);
  fs.writeFileSync(CATALOGUE_FILE, JSON.stringify(result.catalogue, null, 2) + '\n');
  console.log(`✓ wrote ${path.relative(ROOT, CATALOGUE_FILE)}`);
  fs.writeFileSync(SITEMAP_INDEX_FILE, JSON.stringify(deriveSitemapIndex(result.catalogue), null, 2) + '\n');
  console.log(`✓ wrote ${path.relative(ROOT, SITEMAP_INDEX_FILE)}`);
  // The catalogue is compiled into the Worker, which has a hard size limit (3 MiB gzip on the Free plan).
  const gz = gzipSync(fs.readFileSync(CATALOGUE_FILE)).length / 1024;
  console.log(`  catalogue: ${gz.toFixed(1)} KiB gzip in the Worker${gz > 90 ? ' — LARGE: confirm the Worker size with `npm run cf:build && npx wrangler deploy --dry-run` before deploying' : ''}`);
  syncPublic(result.catalogue);
  execFileSync(process.execPath, [path.join(ROOT, 'scripts/gallery/qr.mjs')], { stdio: 'inherit' });
  execFileSync(process.execPath, [path.join(ROOT, 'scripts/gallery/qr.mjs'), '--check'], { stdio: 'inherit' });
}

main().catch((e) => {
  console.error(`✗ ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
