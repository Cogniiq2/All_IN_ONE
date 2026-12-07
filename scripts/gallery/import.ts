/**
 * ══════════════════════════════════════════════════════════════════════════
 * GALERIE 26 — import the real artworks. Dry run by default.
 *
 *   npx vite-node scripts/gallery/import.ts                       dry run of content/gallery/import/artworks.csv
 *   npx vite-node scripts/gallery/import.ts --file <csv|json>     dry run of another file
 *   npx vite-node scripts/gallery/import.ts --apply               validate, build images, write
 *   npx vite-node scripts/gallery/import.ts --write-templates     (re)create the empty templates
 *
 * --apply, and only when there is not a single error:
 *   1. builds web derivatives from content/gallery/originals/ into
 *      content/gallery/derivatives/<id>/ (never into the originals folder);
 *   2. writes lib/gallery/data/artworks.json;
 *   3. copies the derivatives of PUBLIC works (published/archived) into
 *      public/images/gallery/<id>/ and removes those of drafts, so an
 *      unpublished painting's photograph is never reachable by URL;
 *   4. regenerates the QR package and its manifest (the codes themselves stay
 *      byte-identical: they depend only on the domain and the permanent id).
 *
 * Images: orientation from the camera is applied, colour is converted from
 * the photograph's embedded profile to sRGB (and tagged sRGB), every other
 * metadata field — camera, GPS, owner, software — is stripped. Never cropped,
 * never upscaled, never retouched, no filter, no AI. JPEG 4:4:4 (no chroma
 * subsampling), high quality, progressive.
 * ══════════════════════════════════════════════════════════════════════════
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { GALLERY } from '../../lib/gallery/content';
import { CatalogueSchema, isPublic, type ArtworkImage, type Catalogue } from '../../lib/gallery/schema';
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
const CONTENT = path.join(ROOT, 'content/gallery');
const ORIGINALS = path.join(CONTENT, 'originals');
const DERIVATIVES = path.join(CONTENT, 'derivatives');
const PUBLIC = path.join(ROOT, 'public/images/gallery');
const PUBLIC_PREFIX = '/images/gallery';

const LADDER = [480, 800, 1280, 1920, 2560];
const HIRES_LONG_EDGE = 3600;
const JPEG = { quality: 88, mozjpeg: true, chromaSubsampling: '4:4:4', progressive: true } as const;
const PIPELINE_VERSION = 1;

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
  console.log('✓ wrote content/gallery/import/artworks.template.csv and .json (20 rows, ids and order pre-filled, everything else empty)');
}

// ── Images ──────────────────────────────────────────────────────────────────
interface Meta { width: number; height: number; hash: string }

async function readMeta(file: string): Promise<Meta> {
  const buf = fs.readFileSync(path.join(ORIGINALS, file));
  const m = await sharp(buf).metadata();
  if (!m.width || !m.height) throw new Error(`${file}: unreadable image`);
  const swap = (m.orientation ?? 1) >= 5; // EXIF orientations 5–8 are rotated by 90°
  return { width: swap ? m.height : m.width, height: swap ? m.width : m.height, hash: sha256(buf) };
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
    variants: unique.map((w) => ({ width: w, src: `${PUBLIC_PREFIX}/${id}/${stem}-${w}.jpg` })),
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
    if (JSON.stringify(prev.key) === JSON.stringify(key) && [...unique.map((w) => `${stem}-${w}.jpg`), `${stem}-hires.jpg`].every((f) => fs.existsSync(path.join(dir, f)))) return record;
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
      for (const v of img.variants) wanted.add(path.basename(v.src));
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
      const meta = await readMeta(f);
      const belongs = originalName(id).test(f) || detailName(id).test(f);
      const record = belongs ? (APPLY ? await derive(id, f, meta) : plan(id, f, meta).record) : undefined;
      facts.set(key, { exists: true, width: meta.width, height: meta.height, record });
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
  fs.writeFileSync(CATALOGUE_FILE, JSON.stringify(result.catalogue, null, 2) + '\n');
  console.log(`✓ wrote ${path.relative(ROOT, CATALOGUE_FILE)}`);
  syncPublic(result.catalogue);
  execFileSync(process.execPath, [path.join(ROOT, 'scripts/gallery/qr.mjs')], { stdio: 'inherit' });
  execFileSync(process.execPath, [path.join(ROOT, 'scripts/gallery/qr.mjs'), '--check'], { stdio: 'inherit' });
}

main().catch((e) => {
  console.error(`✗ ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
