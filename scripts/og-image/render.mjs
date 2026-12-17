#!/usr/bin/env node
/**
 * Renders the share image (scripts/og-image/design.tsx) to
 * public/opengraph-image.png with the same renderer Next uses (next/og), and
 * checks the alt text file matches. Run after changing the design:
 *
 *   npm run og:image
 */
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// Inside the project so the bundle resolves react from node_modules.
const cache = path.join(root, 'node_modules/.cache');
mkdirSync(cache, { recursive: true });
const dir = mkdtempSync(path.join(cache, 'og-image-'));
try {
  const out = path.join(dir, 'design.mjs');
  await build({
    entryPoints: [path.join(root, 'scripts/og-image/design.tsx')],
    outfile: out,
    bundle: true,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    alias: { '@': root },
    external: ['react', 'react/jsx-runtime'],
    logLevel: 'error',
  });
  const design = await import(pathToFileURL(out).href);
  const og = await import(pathToFileURL(path.join(root, 'node_modules/next/dist/compiled/@vercel/og/index.node.js')).href);
  const response = design.render(og.ImageResponse);
  const png = Buffer.from(await response.arrayBuffer());
  writeFileSync(path.join(root, 'public/opengraph-image.png'), png);
  // Exact match, no trailing newline: SHARE_IMAGE.alt in lib/content/media.ts must equal it too
  // (tests/share-image.test.ts).
  // (Next does not track this file as a build input: after editing it, delete .next/cache.)
  const altFile = readFileSync(path.join(root, 'scripts/og-image/alt.txt'), 'utf8');
  if (altFile !== design.alt) throw new Error(`scripts/og-image/alt.txt (${JSON.stringify(altFile)}) must equal design.alt (${JSON.stringify(design.alt)})`);
  console.log(`public/opengraph-image.png: ${design.size.width}x${design.size.height}, ${png.length} bytes`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
