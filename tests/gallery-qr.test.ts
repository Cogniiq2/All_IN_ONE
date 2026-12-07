import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import raw from '@/lib/gallery/data/artworks.json';
import { SITE_URL } from '@/lib/content/brand';

/**
 * The committed QR package — the files that will be printed beside the paintings.
 * Decoded here with jsQR (independent of the encoder) and compared module by
 * module with a fresh encoding, so a stale or hand-edited code cannot pass.
 * (The full verification, with ZBar and Chromium rasterisation, is
 * `node scripts/gallery/qr.mjs --check`.)
 */
const PKG = path.resolve(__dirname, '../deliverables/Galerie-26-QR-Assets-v2');
const ids = raw.artworks.map((a) => a.id);
const url = (id: string) => `${SITE_URL}/gallery/werke/${id}`;

function pngMatrix(file: string) {
  const img = PNG.sync.read(fs.readFileSync(file));
  return img;
}

function svgModules(svg: string): Set<string> {
  const d = svg.match(/ d="([^"]+)"/)![1];
  const dark = new Set<string>();
  for (const m of Array.from(d.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g))) for (let i = 0; i < Number(m[3]); i++) dark.add(`${Number(m[1]) + i},${m[2]}`);
  return dark;
}

describe('QR package', () => {
  it('has exactly twenty SVG and twenty PNG files, named by permanent id', () => {
    const svg = fs.readdirSync(path.join(PKG, 'svg')).sort();
    const png = fs.readdirSync(path.join(PKG, 'png')).sort();
    expect(svg).toEqual(ids.map((id) => `${id}.svg`));
    expect(png).toEqual(ids.map((id) => `${id}.png`));
  });

  it.each(ids)('%s decodes to its own permanent URL, and the SVG equals a fresh encoding', (id) => {
    const img = pngMatrix(path.join(PKG, 'png', `${id}.png`));
    expect(img.width).toBeGreaterThanOrEqual(1200);
    const decoded = jsQR(new Uint8ClampedArray(img.data), img.width, img.height);
    expect(decoded?.data).toBe(url(id));
    const u = new URL(decoded!.data);
    expect([u.protocol, u.host, u.search, u.hash]).toEqual(['https:', 'bolagio-residences.de', '', '']);

    const fresh = QRCode.create(url(id), { errorCorrectionLevel: 'Q' });
    const expected = new Set<string>();
    for (let y = 0; y < fresh.modules.size; y++) for (let x = 0; x < fresh.modules.size; x++) if (fresh.modules.get(y, x)) expected.add(`${x + 4},${y + 4}`);
    const svg = fs.readFileSync(path.join(PKG, 'svg', `${id}.svg`), 'utf8');
    expect(svgModules(svg)).toEqual(expected);
    expect(svg).toContain(`viewBox="0 0 ${fresh.modules.size + 8} ${fresh.modules.size + 8}"`);
    expect(svg).toContain('fill="#FFFFFF"');
    expect(svg).not.toMatch(/<image|Gradient|opacity|rx=/);
  });

  it('has a manifest that matches the catalogue and claims nothing unverified', () => {
    const m = JSON.parse(fs.readFileSync(path.join(PKG, 'manifest.json'), 'utf8'));
    expect(m.artworks.map((a: { artwork_id: string }) => a.artwork_id)).toEqual(ids);
    for (const a of m.artworks) {
      expect(a.canonical_artwork_url).toBe(url(a.artwork_id));
      expect(a.qr_svg_filename).toBe(`${a.artwork_id}.svg`);
      expect(a.production_route_verified).toBe(false);
      expect(a.approved_for_final_printing).toBe(false);
    }
    expect(new Set(m.artworks.map((a: { canonical_artwork_url: string }) => a.canonical_artwork_url)).size).toBe(20);
    const csv = fs.readFileSync(path.join(PKG, 'manifest.csv'), 'utf8');
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.split('\r\n').filter(Boolean)).toHaveLength(21);
  });

  it('has a passing verification report that keeps every state separate', () => {
    const r = JSON.parse(fs.readFileSync(path.join(PKG, 'verification-report.json'), 'utf8'));
    expect(r.result).toBe('PASS');
    expect(r.statusSummary).toMatchObject({ generated: 20, decode_verified: 20, physical_print_scan_verified: 0, approved_for_final_printing: 0 });
    expect(r.global.svgAndPngSameDestination).toBe(true);
    expect(r.global.fortyAssetsDecodedByTwoDecoders).toBe(true);
    expect(r.global.noForbiddenHostInAnyFile).toBe(true);
    // A destination is only "verified" from a live answer — never assumed.
    for (const a of r.artworks) if (a.status.production_destination_verified) expect(a.live).toMatchObject({ status: 200, location: null, bodyNamesUrl: true });
  });

  it('exports the label data with exactly the agreed fields, from the catalogue', () => {
    const l = JSON.parse(fs.readFileSync(path.join(PKG, 'label-data.json'), 'utf8'));
    expect(Object.keys(l.labels[0])).toEqual(['artworkId', 'title', 'artist', 'year', 'technique', 'style', 'heightCm', 'widthCm', 'depthCm', 'permanentUrl', 'qrSvgFilename', 'qrPngFilename']);
    expect(l.labels.map((x: { artworkId: string }) => x.artworkId)).toEqual(ids);
    for (const x of l.labels) expect(x.permanentUrl).toBe(url(x.artworkId));
    const csv = fs.readFileSync(path.join(PKG, 'label-data.csv'), 'utf8');
    expect(csv.split('\r\n')[0]).toBe('\uFEFFartworkId;title;artist;year;technique;style;heightCm;widthCm;depthCm;permanentUrl;qrSvgFilename;qrPngFilename');
    expect(fs.existsSync(path.join(PKG, 'print-specifications.md'))).toBe(true);
  });

  it('names neither the withdrawn domain, a www host nor a staging host in any active file', () => {
    const active = [
      ...ids.map((id) => `svg/${id}.svg`),
      'manifest.csv', 'manifest.json', 'label-data.csv', 'label-data.json',
    ];
    for (const f of active) {
      const text = fs.readFileSync(path.join(PKG, f), 'utf8').replaceAll('xmlns="http://www.w3.org/2000/svg"', '');
      expect(text, f).not.toMatch(/(?<![\w-])bolagio\.de\b|\bwww\.|workers\.dev|staging|localhost/i);
      for (const m of Array.from(text.matchAll(/https?:\/\/[^\s"';<>]+/g))) expect(new URL(m[0]).origin, f).toBe(SITE_URL);
    }
    // The withdrawn version-1 package is gone; only its obsolete notice remains.
    expect(fs.existsSync(path.resolve(__dirname, '../deliverables/galerie-26-qr-package'))).toBe(false);
    expect(fs.existsSync(path.resolve(__dirname, '../deliverables/galerie-26-qr-package.zip'))).toBe(false);
    expect(fs.readFileSync(path.resolve(__dirname, '../deliverables/Galerie-26-QR-Assets-v1-OBSOLETE.md'), 'utf8')).toMatch(/DO NOT PRINT/);
  });

  it('is never served from the public folder', () => {
    expect(fs.existsSync(path.resolve(__dirname, '../public/Galerie-26-QR-Assets-v2'))).toBe(false);
    expect(JSON.stringify(fs.readdirSync(path.resolve(__dirname, '../public')))).not.toMatch(/qr/i);
  });
});
