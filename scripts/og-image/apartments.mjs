/**
 * Share images of the apartments: a 1200 × 630 crop of each unit's verified cover
 * photograph (lib/content/property-media.ts), written to public/share/. The photographs
 * are portrait; `top` is where the crop starts, as a fraction of the height.
 *
 *   node scripts/og-image/apartments.mjs
 */
import { mkdir } from 'node:fs/promises';
import sharp from 'sharp';

const COVERS = {
  'schulstrasse-i': { file: '01-wohnzimmer/IMG_4698-2560.webp', top: 0.28 },
  'schulstrasse-ii': { file: '01-wohnzimmer/IMG_4678-2560.webp', top: 0.31 },
};

await mkdir('public/share', { recursive: true });
for (const [slug, { file, top }] of Object.entries(COVERS)) {
  const source = sharp(`public/media/properties/${slug}/${file}`);
  const { width, height } = await source.metadata();
  const cropped = Math.round((width * 630) / 1200);
  await source
    .extract({ left: 0, top: Math.min(Math.round(height * top), height - cropped), width, height: cropped })
    .resize(1200, 630)
    .jpeg({ quality: 82, mozjpeg: true })
    .toFile(`public/share/${slug}.jpg`);
}
