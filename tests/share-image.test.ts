/**
 * The share image and favicons are static assets (public/), not Next.js metadata routes:
 * an `opengraph-image.png` route embeds the PNG in the Worker bundle (~60 KiB gzip of a
 * 3 MiB free-plan budget). Because Next.js REPLACES a parent's `openGraph` when a page sets
 * its own, every metadata object that sets `openGraph` must carry an image.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SHARE_IMAGE, SITE_ICONS } from '@/lib/content/media';

const ROOT = join(__dirname, '..');

function pngSize(file: string): { width: number; height: number } {
  const b = readFileSync(file);
  expect(b.subarray(1, 4).toString('ascii')).toBe('PNG');
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === 'node_modules' || name.startsWith('.') || name === '_archive') continue;
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|mjs)$/.test(name)) out.push(p);
  }
  return out;
}

describe('share image and icons', () => {
  it('are static files of the declared size', () => {
    expect(pngSize(join(ROOT, 'public', SHARE_IMAGE.url))).toEqual({ width: SHARE_IMAGE.width, height: SHARE_IMAGE.height });
    expect(pngSize(join(ROOT, 'public', SITE_ICONS.icon[0].url))).toEqual({ width: 64, height: 64 });
    expect(pngSize(join(ROOT, 'public', SITE_ICONS.apple[0].url))).toEqual({ width: 180, height: 180 });
  });

  it('are not Next.js metadata routes (they would be bundled into the Worker)', () => {
    for (const f of ['opengraph-image.png', 'opengraph-image.tsx', 'twitter-image.png', 'icon.png', 'apple-icon.png']) {
      expect(existsSync(join(ROOT, 'app', f)), `app/${f}`).toBe(false);
    }
  });

  it('the alt text matches the render script', () => {
    expect(readFileSync(join(ROOT, 'scripts/og-image/alt.txt'), 'utf8')).toBe(SHARE_IMAGE.alt);
  });

  it('every metadata object that sets openGraph also sets images', () => {
    const offenders: string[] = [];
    for (const file of [...walk(join(ROOT, 'app')), ...walk(join(ROOT, 'lib'))]) {
      const src = readFileSync(file, 'utf8');
      for (const m of Array.from(src.matchAll(/openGraph:\s*\{/g))) {
        // The object literal that follows (balanced braces).
        let depth = 0;
        let end = m.index! + m[0].length - 1;
        for (; end < src.length; end++) {
          if (src[end] === '{') depth++;
          else if (src[end] === '}' && --depth === 0) break;
        }
        if (!/\bimages\b/.test(src.slice(m.index!, end))) offenders.push(file.replace(ROOT + '/', ''));
      }
    }
    expect(offenders).toEqual([]);
  });
});
