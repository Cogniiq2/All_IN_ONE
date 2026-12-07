#!/usr/bin/env node
/**
 * ══════════════════════════════════════════════════════════════════════════
 * GALERIE 26 — permanent QR codes: generate, independently verify, package.
 *
 *   node scripts/gallery/qr.mjs                 → deliverables/galerie-26-qr-package/ (+ .zip)
 *   node scripts/gallery/qr.mjs --out <dir>     → elsewhere
 *   node scripts/gallery/qr.mjs --check         → regenerate in a temp dir and fail if any
 *                                                 SVG/PNG differs from the committed package
 *
 * Inputs (never typed by hand here):
 *   • the canonical domain: SITE_URL in lib/content/brand.ts
 *   • the permanent ids:    lib/gallery/data/artworks.json
 *
 * One static QR code per id, pointing straight at
 *   <SITE_URL>/gallery/werke/<id>
 * — no shortener, no redirect service, no tracking parameter, no dynamic QR.
 * QR Model 2, error correction Q, black on opaque white, four-module quiet
 * zone, square modules, no logo. Output is byte-for-byte deterministic.
 *
 * Verification never trusts the encoder: every PNG is decoded by two
 * independent decoders (jsQR and ZBar), every SVG is rasterised by Chromium
 * and decoded again — at print resolution and at a deliberately poor,
 * camera-like resolution.
 * ══════════════════════════════════════════════════════════════════════════
 */
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { deflateRawSync, crc32 } from 'node:zlib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const QRCode = require('qrcode');
const jsQR = require('jsqr');
const { PNG } = require('pngjs');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const CHECK = args.includes('--check');
const outArg = args.indexOf('--out');
const PACKAGE_NAME = 'galerie-26-qr-package';
const OUT_PARENT = CHECK ? fs.mkdtempSync(path.join(os.tmpdir(), 'g26-qr-')) : path.resolve(outArg >= 0 ? args[outArg + 1] : path.join(ROOT, 'deliverables'));
const OUT = path.join(OUT_PARENT, PACKAGE_NAME);

const ECL = 'Q';
const QUIET = 4; // modules, every side
const MIN_PNG_PX = 1200;
const PRINT_MM = [35, 40];
const ROUTE = '/gallery/werke/';
const ID = /^g26-\d{3}$/;
const FORBIDDEN_HOST = /(workers\.dev|pages\.dev|staging|preview|localhost|127\.0\.0\.1|netlify|vercel)/i;

function fail(msg) {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

// ── Inputs ──────────────────────────────────────────────────────────────────
function canonicalOrigin() {
  const src = fs.readFileSync(path.join(ROOT, 'lib/content/brand.ts'), 'utf8');
  const m = src.match(/export const SITE_URL\s*=\s*'([^']+)'/);
  if (!m) fail('SITE_URL not found in lib/content/brand.ts');
  const u = new URL(m[1]);
  if (u.protocol !== 'https:') fail(`SITE_URL is not https: ${m[1]}`);
  if (FORBIDDEN_HOST.test(u.hostname)) fail(`SITE_URL is not a production domain: ${u.hostname}`);
  if (u.pathname !== '/' || u.search || u.hash) fail(`SITE_URL must be a bare origin: ${m[1]}`);
  return u.origin;
}

function catalogue() {
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'lib/gallery/data/artworks.json'), 'utf8'));
  if (raw.schema !== 'galerie-26.catalogue.v1') fail('unexpected catalogue schema');
  const works = [...raw.artworks].sort((a, b) => a.displayOrder - b.displayOrder);
  for (const w of works) if (!ID.test(w.id)) fail(`invalid permanent id: ${w.id}`);
  return works;
}

function artistNames() {
  // The registry lives in TypeScript; read only the id → name pairs.
  const src = fs.readFileSync(path.join(ROOT, 'lib/gallery/content.ts'), 'utf8');
  const names = {};
  for (const m of src.matchAll(/id:\s*'([a-z0-9-]+)',\s*name:\s*'([^']+)'/g)) names[m[1]] = m[2];
  return names;
}

// ── Encoding ────────────────────────────────────────────────────────────────
function encode(url) {
  const qr = QRCode.create(url, { errorCorrectionLevel: ECL });
  const n = qr.modules.size;
  const dark = (x, y) => qr.modules.get(y, x) === 1 || qr.modules.get(y, x) === true;
  return { version: qr.version, mask: qr.maskPattern, n, dark, segments: qr.segments.map((s) => s.mode.id) };
}

function svgFor(id, url, q) {
  const total = q.n + 2 * QUIET;
  // One path, horizontal runs of dark modules, integer coordinates only.
  let d = '';
  for (let y = 0; y < q.n; y++) {
    let x = 0;
    while (x < q.n) {
      if (!q.dark(x, y)) { x++; continue; }
      let run = 1;
      while (x + run < q.n && q.dark(x + run, y)) run++;
      d += `M${x + QUIET} ${y + QUIET}h${run}v1h-${run}z`;
      x += run;
    }
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="40mm" height="40mm" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges">`,
    `<title>${id.toUpperCase()} — ${url}</title>`,
    `<rect x="0" y="0" width="${total}" height="${total}" fill="#FFFFFF"/>`,
    `<path fill="#000000" d="${d}"/>`,
    '</svg>',
    '',
  ].join('\n');
}

function pngFor(q) {
  const total = q.n + 2 * QUIET;
  const scale = Math.ceil(MIN_PNG_PX / total);
  const size = total * scale;
  const png = new PNG({ width: size, height: size, colorType: 0, inputColorType: 0, inputHasAlpha: false, bitDepth: 8 });
  const buf = Buffer.alloc(size * size, 0xff);
  for (let y = 0; y < q.n; y++) for (let x = 0; x < q.n; x++) {
    if (!q.dark(x, y)) continue;
    for (let dy = 0; dy < scale; dy++) buf.fill(0x00, ((y + QUIET) * scale + dy) * size + (x + QUIET) * scale, ((y + QUIET) * scale + dy) * size + (x + QUIET + 1) * scale);
  }
  png.data = buf;
  return { bytes: PNG.sync.write(png, { colorType: 0, inputColorType: 0, inputHasAlpha: false }), scale, size };
}

// ── Independent decoding ────────────────────────────────────────────────────
function rgbaFromPng(bytes) {
  const img = PNG.sync.read(bytes);
  return { data: new Uint8ClampedArray(img.data), width: img.width, height: img.height, raw: img };
}

function decodeJsQR(bytes) {
  const { data, width, height } = rgbaFromPng(bytes);
  const r = jsQR(data, width, height, { inversionAttempts: 'dontInvert' });
  return r ? { text: r.data, version: r.version } : null;
}

function decodeZbar(file) {
  try {
    const out = execFileSync('zbarimg', ['--quiet', '--raw', '-Sdisable', '-Sqrcode.enable', file], { encoding: 'utf8' });
    return out.replace(/\n$/, '');
  } catch {
    return null;
  }
}

function zbarAvailable() {
  try {
    execFileSync('zbarimg', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** Geometry of the raster: pure black/white, uniform s×s blocks, a clean quiet zone exactly QUIET modules wide. */
function inspectRaster(bytes, q, scale) {
  const { raw } = rgbaFromPng(bytes);
  const size = raw.width;
  const px = (x, y) => raw.data[(y * size + x) * 4];
  let binary = true;
  for (let i = 0; i < raw.data.length; i += 4) {
    const v = raw.data[i];
    if ((v !== 0 && v !== 255) || raw.data[i + 1] !== v || raw.data[i + 2] !== v || raw.data[i + 3] !== 255) { binary = false; break; }
  }
  let blocks = true;
  const total = size / scale;
  outer: for (let my = 0; my < total; my++) for (let mx = 0; mx < total; mx++) {
    const v = px(mx * scale, my * scale);
    for (let dy = 0; dy < scale; dy += scale - 1 || 1) for (let dx = 0; dx < scale; dx += scale - 1 || 1) {
      if (px(mx * scale + dx, my * scale + dy) !== v) { blocks = false; break outer; }
    }
  }
  let quietWhite = true;
  const edge = QUIET * scale;
  for (let y = 0; y < size && quietWhite; y++) for (let x = 0; x < size; x++) {
    const inQuiet = x < edge || y < edge || x >= size - edge || y >= size - edge;
    if (inQuiet && px(x, y) !== 255) { quietWhite = false; break; }
  }
  // The finder pattern's corner starts exactly at the quiet zone's inner edge.
  const finderAtEdge = px(edge, edge) === 0 && px(edge - 1, edge - 1) === 255;
  return { binary, integerBlocks: Number.isInteger(total) && blocks, quietZoneModules: quietWhite && finderAtEdge ? QUIET : 0, opaque: binary };
}

function svgStructure(svg, total) {
  const forbidden = /<(image|linearGradient|radialGradient|filter|mask|clipPath|pattern|use|text|style|script|foreignObject)\b|opacity=|rx=|ry=|transform=/i;
  const elements = [...svg.matchAll(/<([a-zA-Z]+)\b/g)].map((m) => m[1]);
  const allowed = elements.every((e) => ['svg', 'title', 'rect', 'path'].includes(e));
  const coordsInteger = /d="(M\d+ \d+h\d+v1h-\d+z)+"/.test(svg);
  const background = new RegExp(`<rect x="0" y="0" width="${total}" height="${total}" fill="#FFFFFF"/>`).test(svg);
  return { wellFormedRoot: svg.includes('<svg xmlns="http://www.w3.org/2000/svg"') && svg.trim().endsWith('</svg>'), onlyRectAndPath: allowed, noDecoration: !forbidden.test(svg), integerCoordinates: coordsInteger, opaqueWhiteBackground: background, black: svg.includes('fill="#000000"') };
}

async function rasteriseSvgs(items, dir) {
  let chromium;
  try {
    ({ chromium } = require('playwright'));
  } catch {
    return { available: false, reason: 'playwright not installed' };
  }
  let browser;
  try {
    browser = await chromium.launch();
  } catch {
    // A project-pinned Playwright whose own browser build is absent: use the system Chromium.
    const fallback = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
    if (!fallback) return { available: false, reason: 'no Chromium available for SVG rasterisation' };
    browser = await chromium.launch({ executablePath: fallback });
  }
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const results = {};
  // 35 mm at 300 dpi ≈ 413 px; 40 mm at 600 dpi ≈ 945 px; 96 px ≈ a poor camera capture (~2.3 px per module).
  const sizes = [{ key: 'print35mm300dpi', px: 413, smooth: false }, { key: 'print40mm600dpi', px: 945, smooth: false }, { key: 'camera96px', px: 96, smooth: true }];
  for (const it of items) {
    results[it.id] = {};
    const svg = fs.readFileSync(path.join(dir, 'svg', `${it.id}.svg`), 'utf8');
    for (const s of sizes) {
      await page.setViewportSize({ width: s.px + 40, height: s.px + 40 });
      await page.setContent(`<html><body style="margin:20px;background:#fff"><img id="q" style="width:${s.px}px;height:${s.px}px;display:block;${s.smooth ? '' : 'image-rendering:pixelated'}" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}"></body></html>`);
      await page.waitForFunction(() => document.getElementById('q').complete);
      const shot = await page.locator('#q').screenshot({ type: 'png' });
      const tmp = path.join(os.tmpdir(), `g26-${it.id}-${s.key}.png`);
      fs.writeFileSync(tmp, shot);
      const a = decodeJsQR(shot);
      const b = decodeZbar(tmp);
      fs.rmSync(tmp);
      results[it.id][s.key] = { px: s.px, jsqr: a?.text ?? null, zbar: b };
    }
  }
  await browser.close();
  return { available: true, sizes, results };
}

// ── Deterministic ZIP (stored timestamps fixed, sorted entries) ─────────────
function zipDir(dir, base) {
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else files.push(p);
    }
  };
  walk(dir);
  const DOS_TIME = 0, DOS_DATE = (2026 - 1980) << 9 | 12 << 5 | 12; // 2026-12-12 00:00
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(`${base}/${path.relative(dir, f).split(path.sep).join('/')}`, 'utf8');
    const data = fs.readFileSync(f);
    const comp = deflateRawSync(data, { level: 9 });
    const crc = crc32(data) >>> 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(DOS_TIME, 10); lh.writeUInt16LE(DOS_DATE, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    locals.push(lh, name, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(DOS_TIME, 12); ch.writeUInt16LE(DOS_DATE, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
    centrals.push(ch, name);
    offset += lh.length + name.length + comp.length;
  }
  const central = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, end]);
}

// ── Manifest helpers ────────────────────────────────────────────────────────
const sha = (b) => createHash('sha256').update(b).digest('hex');
const csvCell = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// ── Main ────────────────────────────────────────────────────────────────────
async function main() {
  const origin = canonicalOrigin();
  const works = catalogue();
  const artists = artistNames();

  fs.rmSync(OUT, { recursive: true, force: true });
  for (const d of ['svg', 'png', 'manifests', 'verification']) fs.mkdirSync(path.join(OUT, d), { recursive: true });

  const items = works.map((w) => {
    const url = `${origin}${ROUTE}${w.id}`;
    const q = encode(url);
    const svg = svgFor(w.id, url, q);
    const png = pngFor(q);
    fs.writeFileSync(path.join(OUT, 'svg', `${w.id}.svg`), svg);
    fs.writeFileSync(path.join(OUT, 'png', `${w.id}.png`), png.bytes);
    return { w, url, q, svg, png };
  });

  // ── Verification ──────────────────────────────────────────────────────────
  const zbar = zbarAvailable();
  const raster = await rasteriseSvgs(items.map((i) => ({ id: i.w.id })), OUT);
  const routeFile = fs.existsSync(path.join(ROOT, 'app/(gallery)/gallery/werke/[id]/page.tsx'));
  const nextConfig = fs.readFileSync(path.join(ROOT, 'next.config.js'), 'utf8');
  const redirectTouchesGallery = /source:\s*['"`]\/gallery/.test(nextConfig);

  const per = items.map(({ w, url, q, svg, png }) => {
    const u = new URL(url);
    const pngFile = path.join(OUT, 'png', `${w.id}.png`);
    const jsqr = decodeJsQR(png.bytes);
    const zb = zbar ? decodeZbar(pngFile) : null;
    const geom = inspectRaster(png.bytes, q, png.scale);
    const svgCheck = svgStructure(svg, q.n + 2 * QUIET);
    const svgDecodes = raster.available ? raster.results[w.id] : null;
    const svgOk = svgDecodes ? Object.values(svgDecodes).every((r) => r.jsqr === url && (!zbar || r.zbar === url)) : false;
    const urlChecks = {
      https: u.protocol === 'https:',
      canonicalHost: u.origin === origin,
      exactRoute: u.pathname === `${ROUTE}${w.id}`,
      noQuery: u.search === '',
      noFragment: u.hash === '',
      noStagingHost: !FORBIDDEN_HOST.test(u.hostname),
    };
    const decodeVerified = jsqr?.text === url && (!zbar || zb === url) && svgOk;
    return {
      artwork_id: w.id,
      display_order: w.displayOrder,
      url,
      qr: { model: 2, version: q.version, errorCorrection: ECL, mask: q.mask, encoding: q.segments.join('+'), modules: q.n, modulesWithQuietZone: q.n + 2 * QUIET, quietZoneModules: QUIET },
      files: {
        svg: `svg/${w.id}.svg`, svgSha256: sha(svg), svgBytes: Buffer.byteLength(svg),
        png: `png/${w.id}.png`, pngSha256: sha(png.bytes), pngBytes: png.bytes.length, pngPx: png.size, pngPxPerModule: png.scale,
      },
      decode: { pngJsQR: jsqr?.text ?? null, pngZbar: zbar ? zb : 'zbar not installed', svgRasterised: svgDecodes },
      checks: { ...urlChecks, filenameMatchesId: true, svg: svgCheck, png: geom },
      status: {
        generated: true,
        decode_verified: decodeVerified,
        destination_configured: routeFile && urlChecks.exactRoute,
        production_destination_verified: false,
        physical_print_scan_verified: false,
        approved_for_final_printing: false,
      },
    };
  });

  const ids = new Set(per.map((p) => p.artwork_id));
  const urls = new Set(per.map((p) => p.url));
  const svgFiles = fs.readdirSync(path.join(OUT, 'svg')).filter((f) => f.endsWith('.svg'));
  const pngFiles = fs.readdirSync(path.join(OUT, 'png')).filter((f) => f.endsWith('.png'));
  const names = [...svgFiles, ...pngFiles].every((f) => /^g26-\d{3}\.(svg|png)$/.test(f));
  const nameToId = [...svgFiles, ...pngFiles].every((f) => ids.has(f.replace(/\.(svg|png)$/, '')));
  const decodedMatch = per.every((p) => p.decode.pngJsQR === p.url);
  const crossCheck = per.every((p) => per.filter((o) => o.decode.pngJsQR === p.url).length === 1);
  const versions = [...new Set(per.map((p) => p.qr.version))];
  const modulesTotal = per[0].qr.modulesWithQuietZone;

  const global = {
    exactlyTwentyIds: ids.size === 20 && per.length === 20,
    exactlyTwentyUniqueUrls: urls.size === 20,
    exactlyTwentySvg: svgFiles.length === 20,
    exactlyTwentyPng: pngFiles.length === 20,
    allDecode: per.every((p) => p.status.decode_verified),
    decodedUrlMatchesAssignedArtwork: decodedMatch && crossCheck,
    noStagingDomains: per.every((p) => p.checks.noStagingHost && p.checks.canonicalHost),
    noDuplicateDestinations: urls.size === per.length,
    noQueryParameters: per.every((p) => p.checks.noQuery && p.checks.noFragment),
    noRedirectRuleForGalleryRoutes: !redirectTouchesGallery,
    quietZonesAdequate: per.every((p) => p.checks.png.quietZoneModules >= 4),
    fileNamingCorrect: names && nameToId,
    svgStructureValid: per.every((p) => Object.values(p.checks.svg).every(Boolean)),
    rasterCrisp: per.every((p) => p.checks.png.binary && p.checks.png.integerBlocks),
    pngAtLeast1200px: per.every((p) => p.files.pngPx >= MIN_PNG_PX),
    svgRasterisedAndDecoded: raster.available,
    secondDecoderZbar: zbar,
  };

  const print = PRINT_MM.map((mm) => ({ printedSizeMm: mm, includesQuietZone: true, modulesAcross: modulesTotal, moduleMm: +(mm / modulesTotal).toFixed(3), codeAreaWithoutQuietZoneMm: +((mm * per[0].qr.modules) / modulesTotal).toFixed(2), suggestedMaxScanDistanceCm: Math.round(mm) }));

  // ── Manifests ─────────────────────────────────────────────────────────────
  const manifest = items.map(({ w, url }) => {
    const p = per.find((x) => x.artwork_id === w.id);
    return {
      artwork_id: w.id,
      display_order: w.displayOrder,
      artwork_title: w.title ?? '',
      artist: artists[w.artistId] ?? '',
      creation_year: w.year ?? '',
      technique: w.technique?.de ?? '',
      medium: w.medium?.de ?? '',
      artistic_style: w.style?.de ?? '',
      height_cm: w.heightCm ?? '',
      width_cm: w.widthCm ?? '',
      depth_cm: w.depthCm ?? '',
      canonical_artwork_url: url,
      qr_svg_filename: `${w.id}.svg`,
      qr_png_filename: `${w.id}.png`,
      publication_status: w.publication,
      qr_decode_verified: p.status.decode_verified,
      production_route_verified: false,
      // Further explicit states, never collapsed into one flag.
      qr_generated: true,
      destination_configured: p.status.destination_configured,
      physical_print_scan_verified: false,
      approved_for_final_printing: false,
      content_review: w.contentReview,
      qr_version: p.qr.version,
      qr_error_correction: ECL,
      qr_svg_sha256: p.files.svgSha256,
      qr_png_sha256: p.files.pngSha256,
    };
  });
  const cols = Object.keys(manifest[0]);
  // UTF-8 with BOM, semicolon-separated, CRLF: opens correctly (umlauts included) in Excel with German
  // regional settings, LibreOffice and Numbers; Google Sheets detects the separator on import.
  const csv = '﻿' + [cols.join(';'), ...manifest.map((r) => cols.map((c) => csvCell(r[c])).join(';'))].join('\r\n') + '\r\n';
  fs.writeFileSync(path.join(OUT, 'manifests', 'artwork-manifest.csv'), csv);
  fs.writeFileSync(path.join(OUT, 'manifests', 'artwork-manifest.json'), JSON.stringify({ schema: 'galerie-26.qr-manifest.v1', canonicalOrigin: origin, route: `${ROUTE}<artwork_id>`, artworks: manifest }, null, 2) + '\n');

  const allPass = Object.values(global).every(Boolean);
  const report = {
    schema: 'galerie-26.qr-verification.v1',
    verifiedAt: new Date().toISOString(),
    canonicalOrigin: origin,
    canonicalOriginSource: 'lib/content/brand.ts → SITE_URL',
    tooling: { encoder: `qrcode@${require('qrcode/package.json').version}`, decoders: [`jsqr@${require('jsqr/package.json').version}`, zbar ? execFileSync('zbarimg', ['--version'], { encoding: 'utf8' }).trim().replace(/^/, 'zbar ') : 'zbar: not installed', raster.available ? 'chromium (playwright) SVG rasterisation' : 'SVG rasterisation: not available'] },
    result: allPass ? 'PASS' : 'FAIL',
    global,
    qr: { model: 2, versions, errorCorrection: ECL, quietZoneModules: QUIET, modules: per[0].qr.modules, modulesWithQuietZone: modulesTotal },
    print,
    statusSummary: {
      generated: per.filter((p) => p.status.generated).length,
      decode_verified: per.filter((p) => p.status.decode_verified).length,
      destination_configured: per.filter((p) => p.status.destination_configured).length,
      production_destination_verified: 0,
      physical_print_scan_verified: 0,
      approved_for_final_printing: 0,
    },
    notYetVerified: [
      'production_destination_verified: the twenty artwork pages are drafts (404 by design) and bolagio.de routing to the gallery is not verified from this environment.',
      'physical_print_scan_verified: requires a printed proof at final size, scanned with current iOS and Android camera apps.',
      'approved_for_final_printing: only after both of the above, and after the label design is final.',
    ],
    artworks: per,
  };
  fs.writeFileSync(path.join(OUT, 'verification', 'qr-verification-report.json'), JSON.stringify(report, null, 2) + '\n');
  fs.writeFileSync(path.join(OUT, 'verification', 'qr-verification-report.md'), reportMd(report));
  fs.writeFileSync(path.join(OUT, 'README.md'), readme(report));

  const zip = zipDir(OUT, PACKAGE_NAME);
  fs.writeFileSync(path.join(OUT_PARENT, `${PACKAGE_NAME}.zip`), zip);

  if (CHECK) {
    const committed = path.join(ROOT, 'deliverables', PACKAGE_NAME);
    const drift = [];
    for (const sub of ['svg', 'png']) for (const f of fs.readdirSync(path.join(OUT, sub))) {
      const a = path.join(OUT, sub, f), b = path.join(committed, sub, f);
      if (!fs.existsSync(b) || sha(fs.readFileSync(a)) !== sha(fs.readFileSync(b))) drift.push(`${sub}/${f}`);
    }
    fs.rmSync(OUT_PARENT, { recursive: true, force: true });
    if (drift.length) fail(`committed QR assets differ from a fresh generation: ${drift.join(', ')}`);
    console.log('✓ committed QR assets are identical to a fresh, deterministic generation');
  }

  console.log(`${allPass ? '✓' : '✗'} ${per.length} codes · version ${versions.join('/')} · ${modulesTotal} modules incl. quiet zone · ${print.map((p) => `${p.printedSizeMm} mm → ${p.moduleMm} mm/module`).join(' · ')}`);
  for (const [k, v] of Object.entries(global)) if (!v) console.log(`  ✗ ${k}`);
  if (!CHECK) console.log(`→ ${path.relative(ROOT, OUT)}/ and ${path.relative(ROOT, path.join(OUT_PARENT, PACKAGE_NAME + '.zip'))}`);
  if (!allPass) process.exit(1);
}

function yes(b) {
  return b ? 'yes' : '**no**';
}

function reportMd(r) {
  const g = r.global;
  return `# Galerie 26 — QR verification report

Result: **${r.result}** · verified ${r.verifiedAt}

Canonical origin: \`${r.canonicalOrigin}\` (from ${r.canonicalOriginSource})
Encoder: ${r.tooling.encoder} · decoders: ${r.tooling.decoders.join(' · ')}

## Global checks

| Check | Result |
|---|---|
${Object.entries(g).map(([k, v]) => `| ${k} | ${v ? 'pass' : '**FAIL**'} |`).join('\n')}

## Symbol

QR Code Model 2 · version ${r.qr.versions.join('/')} · error correction ${r.qr.errorCorrection} (≈25 % recovery) ·
${r.qr.modules} × ${r.qr.modules} modules + ${r.qr.quietZoneModules}-module quiet zone = ${r.qr.modulesWithQuietZone} modules across.

## Print size

| Printed size (incl. quiet zone) | Module size | Symbol without quiet zone | Rule-of-thumb max. scan distance |
|---|---|---|---|
${r.print.map((p) => `| ${p.printedSizeMm} mm | ${p.moduleMm} mm | ${p.codeAreaWithoutQuietZoneMm} mm | ≈ ${p.suggestedMaxScanDistanceCm} cm |`).join('\n')}

Scan distance follows the common 10 : 1 rule (distance ≈ 10 × code width). Module size stays well above
the ≈ 0.4–0.5 mm commonly treated as the practical minimum for phone cameras. A physical proof is still required.

## Status per code

| ID | URL | Generated | Decode verified | Destination configured | Production destination verified | Print scan verified | Approved for printing |
|---|---|---|---|---|---|---|---|
${r.artworks.map((a) => `| ${a.artwork_id} | ${a.url} | ${yes(a.status.generated)} | ${yes(a.status.decode_verified)} | ${yes(a.status.destination_configured)} | ${yes(a.status.production_destination_verified)} | ${yes(a.status.physical_print_scan_verified)} | ${yes(a.status.approved_for_final_printing)} |`).join('\n')}

## Not yet verified

${r.notYetVerified.map((n) => `- ${n}`).join('\n')}

## How each code was decoded

- PNG → jsQR (pure JavaScript decoder, independent of the encoder)${g.secondDecoderZbar ? '\n- PNG → ZBar (`zbarimg`, a second, unrelated C decoder)' : ''}
- SVG → rendered by Chromium at 413 px (35 mm @ 300 dpi), 945 px (40 mm @ 600 dpi) and 96 px with smoothing
  (≈ 2.3 px per module, a deliberately poor camera-like capture) → decoded by jsQR${g.secondDecoderZbar ? ' and ZBar' : ''}
- Each decoded string compared byte-for-byte with the URL assigned to that ID, and with no other.
`;
}

function readme(r) {
  return `# Galerie 26 — QR code package

Twenty static QR codes, one per permanent artwork ID, each pointing directly at its permanent artwork page:

    ${r.canonicalOrigin}/gallery/werke/g26-001  …  ${r.canonicalOrigin}/gallery/werke/g26-020

No shortener, redirect service, tracking parameter or dynamic-QR provider is involved. The codes never change
when a title, price, photograph, order or sale status changes — only the page behind the URL does.

## Contents

| Folder | |
|---|---|
| \`svg/g26-NNN.svg\` | **Primary print asset.** Vector, black (#000000) on opaque white (#FFFFFF), ${r.qr.quietZoneModules}-module quiet zone included, square modules on an integer grid. Nominal size 40 mm — scale freely, proportionally. |
| \`png/g26-NNN.png\` | ${r.artworks[0].files.pngPx} × ${r.artworks[0].files.pngPx} px, ${r.artworks[0].files.pngPxPerModule} px per module, pure black/white, no anti-aliasing. For screens and proofs. |
| \`manifests/artwork-manifest.csv\` | ID → title, artist, specs, URL and file names (UTF-8 with BOM, semicolon-separated). Empty cells mean "not yet supplied", never "none". |
| \`manifests/artwork-manifest.json\` | The same, machine-readable. |
| \`verification/qr-verification-report.md / .json\` | Independent decoding results and all checks. |

## Symbol

QR Code Model 2 · version ${r.qr.versions.join('/')} · error correction level ${r.qr.errorCorrection} · ${r.qr.modulesWithQuietZone} modules across including the quiet zone.
At 35 mm: ${r.print[0].moduleMm} mm per module · at 40 mm: ${r.print[1].moduleMm} mm per module.

## Rules for the label design

1. Do not recolour, round, distort, add a logo to, or place anything inside the code.
2. Keep the white quiet zone (it is part of the file). Nothing may intrude into it — no frame, text or edge.
3. Print dark on light only. Never invert. Matte stock avoids glare.
4. Scale proportionally; for raster output use nearest-neighbour, never smoothing.
5. Keep each code beside its own painting: the ID is in the file name and printed nowhere inside the code.
   Check the label's printed ID against the file name on every proof.
6. Printed size 35–40 mm including the quiet zone.

## Status — read before printing

| State | Count |
|---|---|
${Object.entries(r.statusSummary).map(([k, v]) => `| ${k.replace(/_/g, ' ')} | ${v} / 20 |`).join('\n')}

**Not approved for final printing.** Outstanding:

${r.notYetVerified.map((n) => `- ${n}`).join('\n')}

## Regenerating

\`node scripts/gallery/qr.mjs\` regenerates this package; output is byte-for-byte identical for the same domain and IDs.
\`node scripts/gallery/qr.mjs --check\` proves the committed codes equal a fresh generation.
`;
}

main().catch((e) => fail(e?.stack ?? String(e)));
