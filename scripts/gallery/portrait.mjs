#!/usr/bin/env node
/**
 * Galerie 26 — web derivatives of an artist portrait (reproducible).
 *
 *     node scripts/gallery/portrait.mjs [artist-id]       default: milan-marin
 *
 * Source: content/gallery/artists/<id>/portrait-original.jpg (committed, never modified,
 * never served). Output: public/images/gallery/artists/<id>/portrait-<w>.{avif,webp,jpg}.
 *
 * Same treatment as the artwork importer (scripts/gallery/import.ts): EXIF orientation
 * applied, sRGB, Lanczos resize, never enlarged. No crop, no retouching, no tonal change:
 * the photograph is shown exactly as supplied. All metadata (EXIF, XMP, IPTC — and so any
 * location) is dropped; only an sRGB colour profile is written. The script refuses to
 * finish if metadata survives or a derivative's proportions differ from the original's.
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const id = process.argv[2] ?? 'milan-marin';
const SRC = path.join(ROOT, 'content/gallery/artists', id, 'portrait-original.jpg');
const OUT = path.join(ROOT, 'public/images/gallery/artists', id);

const LADDER = [480, 800, 1280, 1920];
const JPEG = { quality: 86, mozjpeg: true, chromaSubsampling: '4:4:4', progressive: true };
const WEBP = { quality: 84, effort: 5 };
const AVIF = { quality: 66, chromaSubsampling: '4:4:4', effort: 5 };

const meta = await sharp(SRC).metadata();
const oriented = (meta.orientation ?? 1) >= 5 ? { width: meta.height, height: meta.width } : { width: meta.width, height: meta.height };
const widths = [...new Set([...LADDER.filter((w) => w < oriented.width), oriented.width])];

fs.mkdirSync(OUT, { recursive: true });
const variants = [];
for (const w of widths) {
  const base = sharp(SRC).rotate().resize({ width: w, withoutEnlargement: true, kernel: 'lanczos3' }).withIccProfile('srgb');
  const files = {
    jpg: await base.clone().jpeg(JPEG).toFile(path.join(OUT, `portrait-${w}.jpg`)),
    webp: await base.clone().webp(WEBP).toFile(path.join(OUT, `portrait-${w}.webp`)),
    avif: await base.clone().avif(AVIF).toFile(path.join(OUT, `portrait-${w}.avif`)),
  };
  for (const [ext] of Object.entries(files)) {
    const file = path.join(OUT, `portrait-${w}.${ext}`);
    const m = await sharp(file).metadata();
    if (m.exif || m.xmp || m.iptc) throw new Error(`${file}: metadata survived — refusing`);
    const ratio = m.width / m.height - oriented.width / oriented.height;
    if (Math.abs(ratio) > 0.002) throw new Error(`${file}: proportions differ from the original — refusing`);
  }
  variants.push({ width: w, height: files.jpg.height, kb: { jpg: files.jpg.size >> 10, webp: files.webp.size >> 10, avif: files.avif.size >> 10 } });
}
console.log(JSON.stringify({ source: path.relative(ROOT, SRC), width: oriented.width, height: oriented.height, variants }, null, 1));
