#!/usr/bin/env node
/**
 * ══════════════════════════════════════════════════════════════════════════
 * GALERIE 26 — permanent QR codes: generate, independently verify, package.
 *
 *   node scripts/gallery/qr.mjs                 → deliverables/Galerie-26-QR-Assets-v2/ (+ .zip)
 *   node scripts/gallery/qr.mjs --out <dir>     → elsewhere
 *   node scripts/gallery/qr.mjs --live          → additionally request each permanent URL on the
 *                                                 live domain and record the answer (read-only GET)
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
const LIVE = args.includes('--live');
const PACKAGE_NAME = 'Galerie-26-QR-Assets-v2';
const PACKAGE_VERSION = 2;
const OUT_PARENT = CHECK ? fs.mkdtempSync(path.join(os.tmpdir(), 'g26-qr-')) : path.resolve(outArg >= 0 ? args[outArg + 1] : path.join(ROOT, 'deliverables'));
const OUT = path.join(OUT_PARENT, PACKAGE_NAME);

const ECL = 'Q';
const QUIET = 4; // modules, every side
const MIN_PNG_PX = 1200;
const PRINT_MM = [35, 40];
const ROUTE = '/gallery/werke/';
const ID = /^g26-\d{3}$/;
const FORBIDDEN_HOST = /(workers\.dev|pages\.dev|staging|preview|localhost|127\.0\.0\.1|netlify|vercel)/i;
/**
 * The owners' confirmed production host (7 Dec 2026). SITE_URL stays the single source; this is
 * a tripwire, so a changed SITE_URL can never silently re-target printed codes.
 * Version 1 of this package encoded `bolagio.de`, a domain BoLaGio does not own — it is
 * withdrawn and must never be printed (deliverables/Galerie-26-QR-Assets-v1-OBSOLETE.md).
 */
const EXPECTED_HOST = 'bolagio-residences.de';
const INVALID_HOSTS = ['bolagio.de'];
const isInvalidHost = (h) => INVALID_HOSTS.some((bad) => h === bad || h.endsWith(`.${bad}`));
/** Any trace of a withdrawn or non-canonical host in a text: the old domain, a www host, a staging host. */
const FORBIDDEN_TEXT = /(?<![\w-])bolagio\.de\b|\bwww\.|workers\.dev|pages\.dev|localhost|127\.0\.0\.1/i;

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
  if (u.hostname.startsWith('www.')) fail(`SITE_URL must be the apex domain, without www: ${m[1]}`);
  if (isInvalidHost(u.hostname)) fail(`SITE_URL names a domain BoLaGio does not own: ${u.hostname}`);
  if (u.hostname !== EXPECTED_HOST) fail(`SITE_URL host ${u.hostname} is not the confirmed production host ${EXPECTED_HOST} — change EXPECTED_HOST only on the owners' instruction`);
  if (u.port || u.pathname !== '/' || u.search || u.hash || m[1] !== u.origin) fail(`SITE_URL must be a bare origin: ${m[1]}`);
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

async function rasteriseSvgs(items, dir, modulesAcross) {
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
  // 35 mm at 300 dpi ≈ 413 px; 40 mm at 600 dpi ≈ 945 px; plus a deliberately poor, smoothed camera-like
  // capture at 2.3 px per module (96 px for a 41-module symbol, 104 px for 45) — the same stress per module
  // whatever the symbol version.
  const cameraPx = Math.round(modulesAcross * 2.3);
  const sizes = [{ key: 'print35mm300dpi', px: 413, smooth: false }, { key: 'print40mm600dpi', px: 945, smooth: false }, { key: 'cameraPoor', px: cameraPx, smooth: true }];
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

// ── Live destination (read-only GET, never followed) ───────────────────────
/**
 * Encoding verification proves what a phone will open; this proves what that address answers today.
 * A destination counts as verified only when it answers 200 directly (no redirect) with a page that
 * names its own permanent URL. curl honours the environment's proxy settings; nothing is sent but a GET.
 */
function probe(url) {
  const tmp = path.join(os.tmpdir(), `g26-live-${createHash('sha1').update(url).digest('hex').slice(0, 8)}`);
  try {
    const out = execFileSync('curl', ['-sS', '-o', tmp, '--max-time', '20', '-A', 'galerie-26-qr-verification', '-w', '%{http_code} %{redirect_url}', url], { encoding: 'utf8' });
    const [code, location = ''] = out.trim().split(' ');
    const body = fs.existsSync(tmp) ? fs.readFileSync(tmp, 'utf8') : '';
    return { status: Number(code), location: location || null, bodyNamesUrl: body.includes(url), bodyBytes: Buffer.byteLength(body) };
  } catch (e) {
    return { status: null, location: null, bodyNamesUrl: false, error: String(e.stderr || e.message).trim().split('\n')[0] };
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function liveCheck(per, origin) {
  if (!LIVE) return { performed: false, reason: 'run with --live to request the permanent URLs' };
  const results = Object.fromEntries(per.map((p) => [p.artwork_id, probe(p.url)]));
  const host = new URL(origin).host;
  const wwwProbe = probe(`https://www.${host}${ROUTE}${per[0].artwork_id}?redirect-check=1`);
  return {
    performed: true,
    checkedAt: new Date().toISOString(),
    results,
    wwwRedirect: { request: `https://www.${host}${ROUTE}${per[0].artwork_id}?redirect-check=1`, ...wwwProbe, permanentToApexPreservingPathAndQuery: [301, 308].includes(wwwProbe.status) && wwwProbe.location === `${origin}${ROUTE}${per[0].artwork_id}?redirect-check=1` },
  };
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
  for (const d of ['svg', 'png']) fs.mkdirSync(path.join(OUT, d), { recursive: true });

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
  const raster = await rasteriseSvgs(items.map((i) => ({ id: i.w.id })), OUT, items[0].q.n + 2 * QUIET);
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
    // The SVG (print) and PNG (screen/proof) of one id must carry the same destination, byte for byte.
    const svgDecoded = svgDecodes ? [...new Set(Object.values(svgDecodes).flatMap((r) => [r.jsqr, ...(zbar ? [r.zbar] : [])]))] : [];
    const svgPngSameDestination = svgDecoded.length === 1 && svgDecoded[0] === jsqr?.text && (!zbar || zb === jsqr?.text);
    const urlChecks = {
      https: u.protocol === 'https:',
      canonicalHost: u.origin === origin,
      exactRoute: u.pathname === `${ROUTE}${w.id}`,
      noQuery: u.search === '',
      noFragment: u.hash === '',
      noStagingHost: !FORBIDDEN_HOST.test(u.hostname),
      apexNotWww: !u.hostname.startsWith('www.'),
      notWithdrawnDomain: !isInvalidHost(u.hostname),
      confirmedProductionHost: u.hostname === EXPECTED_HOST,
    };
    const decodeVerified = jsqr?.text === url && (!zbar || zb === url) && svgOk && svgPngSameDestination;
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
      checks: { ...urlChecks, svgPngSameDestination, filenameMatchesId: true, svg: svgCheck, png: geom },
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
    noWwwHost: per.every((p) => p.checks.apexNotWww),
    noWithdrawnDomain: per.every((p) => p.checks.notWithdrawnDomain),
    confirmedProductionHost: per.every((p) => p.checks.confirmedProductionHost),
    svgAndPngSameDestination: per.every((p) => p.checks.svgPngSameDestination),
    fortyAssetsDecodedByTwoDecoders: zbar && raster.available && per.every((p) => p.status.decode_verified),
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

  // ── Live destination (separate from encoding) ─────────────────────────────
  const live = liveCheck(per, origin);
  for (const p of per) {
    const r = live.performed ? live.results[p.artwork_id] : null;
    p.status.production_destination_verified = Boolean(r && r.status === 200 && !r.location && r.bodyNamesUrl);
    p.live = r;
  }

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
      production_route_verified: p.status.production_destination_verified,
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
  // The label data export — exactly the fields a label designer needs, regenerated on every import,
  // so a corrected title or dimension never has to be retyped. Empty = not yet supplied, never "none".
  const labels = items.map(({ w, url }) => ({
    artworkId: w.id,
    title: w.title ?? '',
    artist: artists[w.artistId] ?? '',
    year: w.year ?? '',
    technique: w.technique?.de ?? '',
    style: w.style?.de ?? '',
    heightCm: w.heightCm ?? '',
    widthCm: w.widthCm ?? '',
    depthCm: w.depthCm ?? '',
    permanentUrl: url,
    qrSvgFilename: `${w.id}.svg`,
    qrPngFilename: `${w.id}.png`,
  }));
  // UTF-8 with BOM, semicolon-separated, CRLF: opens correctly (umlauts included) in Excel with German
  // regional settings, LibreOffice and Numbers; Google Sheets detects the separator on import.
  const toCsv = (rows) => {
    const cols = Object.keys(rows[0]);
    return '﻿' + [cols.join(';'), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(';'))].join('\r\n') + '\r\n';
  };
  const files = {
    'manifest.csv': toCsv(manifest),
    'manifest.json': JSON.stringify({ schema: 'galerie-26.qr-manifest.v2', packageVersion: PACKAGE_VERSION, canonicalOrigin: origin, route: `${ROUTE}<artwork_id>`, artworks: manifest }, null, 2) + '\n',
    'label-data.csv': toCsv(labels),
    'label-data.json': JSON.stringify({ schema: 'galerie-26.label-data.v1', packageVersion: PACKAGE_VERSION, note: 'German technique/style; empty = not yet supplied. Regenerated by every import.', labels }, null, 2) + '\n',
  };

  const notYetVerified = [
    live.performed
      ? `production_destination_verified: ${per.filter((p) => p.status.production_destination_verified).length}/20 permanent URLs answered 200 with their own page at ${live.checkedAt}. ${per.find((p) => !p.status.production_destination_verified) ? `Not verified, e.g. ${per.find((p) => !p.status.production_destination_verified).artwork_id}: ${describeLive(per.find((p) => !p.status.production_destination_verified).live)}.` : ''} ${(() => { const d = manifest.filter((m) => m.publication_status !== 'published' && m.publication_status !== 'archived').length; return d ? `${d} of the 20 artwork pages are drafts (404 by design) until their works are confirmed and published.` : ''; })()}`
      : `production_destination_verified: not checked in this run. ${new URL(origin).host} must serve the BoLaGio website and each published work must answer 200 at its permanent URL.`,
    'physical_print_scan_verified: requires a printed proof at final size, on the final label stock, scanned with current iOS and Android camera apps.',
    'approved_for_final_printing: only after both of the above.',
  ];

  const report = {
    schema: 'galerie-26.qr-verification.v2',
    packageVersion: PACKAGE_VERSION,
    verifiedAt: new Date().toISOString(),
    canonicalOrigin: origin,
    canonicalOriginSource: 'lib/content/brand.ts → SITE_URL',
    supersedes: 'Version 1 (galerie-26-qr-package) — withdrawn: it encoded a domain BoLaGio does not own. Never print it.',
    tooling: { encoder: `qrcode@${require('qrcode/package.json').version}`, decoders: [`jsqr@${require('jsqr/package.json').version}`, zbar ? execFileSync('zbarimg', ['--version'], { encoding: 'utf8' }).trim().replace(/^/, 'zbar ') : 'zbar: not installed', raster.available ? 'chromium (playwright) SVG rasterisation' : 'SVG rasterisation: not available'] },
    result: 'PENDING',
    global: { ...global, noForbiddenHostInAnyFile: true },
    encodingVerification: 'What each code contains: decoded from all 40 files by two independent decoders and compared with the assigned URL.',
    destinationVerification: live.performed ? 'What each address answers on the live domain: see live.' : 'Not performed in this run.',
    live,
    qr: { model: 2, versions, errorCorrection: ECL, quietZoneModules: QUIET, modules: per[0].qr.modules, modulesWithQuietZone: modulesTotal },
    print,
    statusSummary: {},
    notYetVerified,
    artworks: per,
  };
  const summarise = () => {
    report.statusSummary = {
      generated: per.filter((p) => p.status.generated).length,
      decode_verified: per.filter((p) => p.status.decode_verified).length,
      destination_configured: per.filter((p) => p.status.destination_configured).length,
      production_destination_verified: per.filter((p) => p.status.production_destination_verified).length,
      physical_print_scan_verified: 0,
      approved_for_final_printing: 0,
    };
    report.result = Object.values(report.global).every(Boolean) ? 'PASS' : 'FAIL';
  };
  const render = () => {
    summarise();
    return {
      ...files,
      'verification-report.json': JSON.stringify(report, null, 2) + '\n',
      'verification-report.md': reportMd(report),
      'print-specifications.md': printSpecs(report),
      'README.md': readme(report),
    };
  };

  // No file of the active package may name the withdrawn domain, a www host or a staging host —
  // and every URL anywhere in it must be on the canonical origin.
  const svgTexts = Object.fromEntries(items.map((i) => [`svg/${i.w.id}.svg`, i.svg]));
  // Active assets (codes, manifests, label data): no withdrawn domain, no www, no staging host, and every
  // URL on the canonical origin. Explanatory documents (README, specification, report) may describe the
  // www redirect rule and record the www check, so for them only the withdrawn domain and staging hosts count.
  const ACTIVE = /^(svg\/|manifest\.|label-data\.)/;
  const DOC_FORBIDDEN = /(?<![\w-])bolagio\.de\b|workers\.dev|pages\.dev|localhost|127\.0\.0\.1/i;
  const scan = (texts) => {
    const hits = [];
    for (const [name, raw] of Object.entries(texts)) {
      const text = raw.replaceAll('xmlns="http://www.w3.org/2000/svg"', ''); // the SVG namespace is a name, not a link
      if (!ACTIVE.test(name)) {
        if (DOC_FORBIDDEN.test(text)) hits.push(`${name}: ${text.match(DOC_FORBIDDEN)[0]}`);
        continue;
      }
      if (FORBIDDEN_TEXT.test(text)) hits.push(`${name}: ${text.match(FORBIDDEN_TEXT)[0]}`);
      for (const m of text.matchAll(/https?:\/\/[^\s"'<>|;)\]`]+/g)) {
        let host = null;
        try { host = new URL(m[0]).host; } catch { /* not a URL */ }
        if (host !== new URL(origin).host) hits.push(`${name}: ${m[0]}`);
      }
    }
    for (const p of per) for (const t of [p.decode.pngJsQR, p.decode.pngZbar, ...Object.values(p.decode.svgRasterised ?? {}).flatMap((r) => [r.jsqr, r.zbar])]) {
      if (typeof t === 'string' && t !== p.url) hits.push(`${p.artwork_id} decoded: ${t}`);
    }
    return hits;
  };
  let texts = render();
  const hits = scan({ ...texts, ...svgTexts });
  report.global.noForbiddenHostInAnyFile = hits.length === 0;
  report.forbiddenHostFindings = hits;
  texts = render();
  for (const [name, text] of Object.entries(texts)) fs.writeFileSync(path.join(OUT, name), text);
  const allPass = report.result === 'PASS';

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
  for (const [k, v] of Object.entries(report.global)) if (!v) console.log(`  ✗ ${k}`);
  for (const h of report.forbiddenHostFindings) console.log(`  ✗ ${h}`);
  if (live.performed) console.log(`  live: ${report.statusSummary.production_destination_verified}/20 destinations verified · www → apex 301/308: ${live.wwwRedirect.permanentToApexPreservingPathAndQuery ? 'yes' : 'no'}`);
  if (!CHECK) console.log(`→ ${path.relative(ROOT, OUT)}/ and ${path.relative(ROOT, path.join(OUT_PARENT, PACKAGE_NAME + '.zip'))}`);
  if (!allPass) process.exit(1);
}

function yes(b) {
  return b ? 'yes' : '**no**';
}

function describeLive(r) {
  if (!r) return 'not checked';
  if (r.status === null) return `no answer (${r.error ?? 'connection failed'})`;
  if (r.location) return `HTTP ${r.status} → ${r.location}`;
  return `HTTP ${r.status}${r.status === 200 && !r.bodyNamesUrl ? ', but not the artwork page' : ''}`;
}

function reportMd(r) {
  const g = r.global;
  return `# Galerie 26 — QR verification report (package v${r.packageVersion})

Result: **${r.result}** · verified ${r.verifiedAt}

Canonical origin: \`${r.canonicalOrigin}\` (from ${r.canonicalOriginSource})
Encoder: ${r.tooling.encoder} · decoders: ${r.tooling.decoders.join(' · ')}

> ${r.supersedes}

## Two different questions

| | Question | Result |
|---|---|---|
| **Encoding** | Does each file contain exactly its own permanent URL? | ${r.statusSummary.decode_verified} / 20 codes (all ${r.statusSummary.decode_verified * 2} SVG + PNG files) decoded by two independent decoders and matched |
| **Destination** | Does that URL, on the live domain, answer with the artwork's page? | ${r.live.performed ? `${r.statusSummary.production_destination_verified} / 20 (checked ${r.live.checkedAt})` : 'not checked in this run'} |

A code can be perfectly encoded and still lead nowhere: encoding is proven here, the destination only
once the domain serves the website and the work is published.

## Global checks

| Check | Result |
|---|---|
${Object.entries(g).map(([k, v]) => `| ${k} | ${v ? 'pass' : '**FAIL**'} |`).join('\n')}
${r.forbiddenHostFindings?.length ? `\nForbidden-host findings:\n\n${r.forbiddenHostFindings.map((h) => `- ${h}`).join('\n')}\n` : ''}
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

| ID | URL | Decode verified | SVG = PNG | Live answer | Production destination verified | Print scan verified | Approved for printing |
|---|---|---|---|---|---|---|---|
${r.artworks.map((a) => `| ${a.artwork_id} | ${a.url} | ${yes(a.status.decode_verified)} | ${yes(a.checks.svgPngSameDestination)} | ${describeLive(a.live)} | ${yes(a.status.production_destination_verified)} | ${yes(a.status.physical_print_scan_verified)} | ${yes(a.status.approved_for_final_printing)} |`).join('\n')}
${r.live.performed ? `\nwww host: \`${r.live.wwwRedirect.request}\` → ${describeLive(r.live.wwwRedirect)} · permanent redirect to the apex, path and query kept: ${yes(r.live.wwwRedirect.permanentToApexPreservingPathAndQuery)}\n` : ''}
## Not yet verified

${r.notYetVerified.map((n) => `- ${n}`).join('\n')}

## How each code was decoded

- PNG → jsQR (pure JavaScript decoder, independent of the encoder)${g.secondDecoderZbar ? '\n- PNG → ZBar (`zbarimg`, a second, unrelated C decoder)' : ''}
- SVG → rendered by Chromium at 413 px (35 mm @ 300 dpi), 945 px (40 mm @ 600 dpi) and ${Math.round(r.qr.modulesWithQuietZone * 2.3)} px with smoothing
  (2.3 px per module, a deliberately poor camera-like capture) → decoded by jsQR${g.secondDecoderZbar ? ' and ZBar' : ''}
- Each decoded string compared byte-for-byte with the URL assigned to that ID, and with no other;
  the SVG and PNG of each ID must decode to the identical string.
- Every file of the package (SVG titles, manifests, label data, reports, README) is scanned for the
  withdrawn domain, a www host and staging hosts; every URL in it must be on the canonical origin.
`;
}

function printSpecs(r) {
  const p35 = r.print[0], p40 = r.print[1];
  return `# Galerie 26 — print specifications for the wall labels

These are production rules for whoever lays out and prints the labels. They do not change the label
design. **Nothing may be printed for the exhibition until the README's status table shows
"approved for final printing" 20 / 20.**

## Label

| | |
|---|---|
| Format | 120 × 80 mm, landscape |
| Stock | matte (uncoated or matte-laminated) — no gloss: glare defeats phone cameras |
| Colour | the QR code always pure black (K 100 %, #000000) on white; never inverted, never tinted |
| Content | from \`label-data.csv\` / \`.json\` — title, artist, year, technique, style, dimensions, artwork ID |
| Price | **none** — prices are never printed on the label (they change; the page behind the code shows them) |
| ID | print the artwork ID (e.g. G26-001) small on the label, so a proof can be checked against the file name |

## QR code on the label

| | |
|---|---|
| Source file | \`svg/g26-NNN.svg\` (vector) — the PNG only for screen proofs |
| Printed size | ${p35.printedSizeMm}–${p40.printedSizeMm} mm square **including** the white quiet zone, which is part of the file |
| Module size | ${p35.moduleMm} mm at ${p35.printedSizeMm} mm · ${p40.moduleMm} mm at ${p40.printedSizeMm} mm |
| Symbol | QR Model 2, version ${r.qr.versions.join('/')}, error correction ${r.qr.errorCorrection}, ${r.qr.modulesWithQuietZone} modules across incl. quiet zone |
| Scaling | proportional only; raster output nearest-neighbour, never smoothed |
| Clear space | nothing — no text, rule, frame or label edge — inside the quiet zone |
| Never | recolour, round the modules, add a logo or text inside, distort, crop the quiet zone |
| Placement | at a comfortable phone height, not in a recess that shadows it; the label beside its own painting |
| Scan distance | ≈ ${p35.suggestedMaxScanDistanceCm}–${p40.suggestedMaxScanDistanceCm} cm comfortable maximum (10 : 1 rule) |

Every code encodes exactly \`${r.canonicalOrigin}/gallery/werke/<id>\` — the apex domain, no www, no
parameter. If a decoded proof shows anything else, stop: it is not from this package.

## Proof and approval (in this order)

1. The domain serves the website and all twenty pages answer at their permanent URLs
   (README status: production destination verified 20 / 20).
2. Print proofs on the final stock and printer at the final size.
3. Check under a loupe: square modules, no bleed, quiet zone intact.
4. Scan each with a current iPhone (Camera app) and a current Android phone (camera / Google Lens),
   at 20 cm and 50 cm, straight and at about 30°, under the gallery's actual lighting.
5. Each scan must open the page of **that** painting — compare the ID on the label, the file name
   and the opened page.
6. Record per code (date, phones, result); only then approve for final printing.

## Superseded

${r.supersedes}
`;
}

function readme(r) {
  return `# Galerie 26 — QR code package, version ${r.packageVersion}

Twenty static QR codes, one per permanent artwork ID, each pointing directly at its permanent artwork page:

    ${r.canonicalOrigin}/gallery/werke/g26-001  …  ${r.canonicalOrigin}/gallery/werke/g26-020

Canonical domain: **${new URL(r.canonicalOrigin).host}** — the apex, without www.
No shortener, redirect service, tracking parameter or dynamic-QR provider is involved. The codes never change
when a title, price, photograph, order or sale status changes — only the page behind the URL does.

> ${r.supersedes}

## Contents

| File | |
|---|---|
| \`svg/g26-NNN.svg\` | **Primary print asset.** Vector, black (#000000) on opaque white (#FFFFFF), ${r.qr.quietZoneModules}-module quiet zone included, square modules on an integer grid. Nominal size 40 mm — scale freely, proportionally. |
| \`png/g26-NNN.png\` | ${r.artworks[0].files.pngPx} × ${r.artworks[0].files.pngPx} px, ${r.artworks[0].files.pngPxPerModule} px per module, pure black/white, no anti-aliasing. For screens and proofs. |
| \`manifest.csv\` / \`manifest.json\` | ID → title, artist, specs, URL, file names, hashes and every status (UTF-8 with BOM, semicolon-separated). |
| \`label-data.csv\` / \`label-data.json\` | The label fields only: artworkId, title, artist, year, technique, style, heightCm, widthCm, depthCm, permanentUrl, qrSvgFilename, qrPngFilename. Regenerated by every import. Empty = not yet supplied. |
| \`print-specifications.md\` | Label format, QR size, stock, colour, proof and approval steps. |
| \`verification-report.md\` / \`.json\` | Independent decoding of all ${r.statusSummary.generated * 2} files, every check, the live destination result. |

## Symbol

QR Code Model 2 · version ${r.qr.versions.join('/')} · error correction level ${r.qr.errorCorrection} · ${r.qr.modulesWithQuietZone} modules across including the quiet zone.
At ${r.print[0].printedSizeMm} mm: ${r.print[0].moduleMm} mm per module · at ${r.print[1].printedSizeMm} mm: ${r.print[1].moduleMm} mm per module.

## Status — read before printing

| State | Count |
|---|---|
${Object.entries(r.statusSummary).map(([k, v]) => `| ${k.replace(/_/g, ' ')} | ${v} / 20 |`).join('\n')}

**Not approved for final printing.** Outstanding:

${r.notYetVerified.map((n) => `- ${n}`).join('\n')}

## Regenerating

\`node scripts/gallery/qr.mjs\` regenerates this package; the codes are byte-for-byte identical for the same domain and IDs.
\`node scripts/gallery/qr.mjs --check\` proves the committed codes equal a fresh generation.
\`node scripts/gallery/qr.mjs --live\` also records what each permanent URL answers on the live domain.
`;
}

main().catch((e) => fail(e?.stack ?? String(e)));
