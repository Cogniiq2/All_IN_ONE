/**
 * Derivatives for the Schulstraße flight (/schulstrasse).
 *
 *     node scripts/build-flight-media.mjs
 *
 * Writes public/media/flight/ from the untouched originals. Nothing is
 * generated or retouched beyond cropping, rectifying and a light exposure lift:
 *
 *   haus-*      the architectural drawing of Schulstraße 1, on the page ground
 *   laden-*     the three shop windows, cut from the dusk photographs of the
 *               building and squared up, as one strip
 *   wohnen-*    the two living rooms the flight arrives in
 *
 * The crop of the drawing (DRAWING_CROP) is part of the camera calibration:
 * components/flight/scene/calibration.ts carries the same four numbers.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const OUT = 'public/media/flight';
const PAPER = { r: 249, g: 248, b: 246 }; // hsl(var(--background))
const DRAWING_CROP = { left: 4, top: 248, width: 1016, height: 1040 };

const SHOP = 'assets/property-originals/gewerbe-schulstrasse/01-aussenansicht-schaufenster';
/** Corners TL, TR, BR, BL of each pane, in pixels of the image at `width`. */
const PANES = [
  { file: 'IMG_9589.jpeg', width: 1200, corners: [[134, 521], [345, 474], [345, 795], [134, 763]] },
  { file: 'IMG_9589.jpeg', width: 1200, corners: [[362, 492], [866, 388], [868, 904], [357, 813]] },
  { file: 'IMG_9586.jpeg', width: 900, corners: [[22, 340], [896, 340], [893, 932], [10, 860]] },
];
const PANE = { width: 560, height: 508 };

const ROOMS = [
  { source: 'assets/property-originals/schulstrasse-ii/01-wohnzimmer/IMG_4680.jpeg', name: 'wohnen-ii' },
  // The same living room as the penthouse gallery, in the one landscape frame
  // that exists of it. Cropped past the fan at the left and the loudspeaker.
  { source: 'IMG_0007.jpeg', name: 'wohnen-i', crop: { left: 252, top: 40, width: 3500, height: 2560 } },
];
const ROOM_WIDTHS = [1000, 1600, 2400];

/** Homography mapping the unit square to four corners (Heckbert). */
function squareToQuad([[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
  const dx1 = x1 - x2, dx2 = x3 - x2, sx = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, sy = y0 - y1 + y2 - y3;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det;
  const h = (dx1 * sy - sx * dy1) / det;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h];
}

async function rectify({ file, width, corners }) {
  const scale = 2;
  const { data, info } = await sharp(path.join(SHOP, file))
    .rotate().resize({ width: width * scale }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const [a, b, c, d, e, f, g, h] = squareToQuad(corners.map(([x, y]) => [x * scale, y * scale]));
  const out = Buffer.alloc(PANE.width * PANE.height * 3);
  for (let y = 0; y < PANE.height; y += 1) {
    for (let x = 0; x < PANE.width; x += 1) {
      const u = (x + 0.5) / PANE.width, v = (y + 0.5) / PANE.height;
      const w = g * u + h * v + 1;
      const sx = Math.min(info.width - 2, Math.max(0, (a * u + b * v + c) / w));
      const sy = Math.min(info.height - 2, Math.max(0, (d * u + e * v + f) / w));
      const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
      for (let k = 0; k < 3; k += 1) {
        const at = (i, j) => data[((y0 + j) * info.width + x0 + i) * 3 + k];
        out[(y * PANE.width + x) * 3 + k] =
          (at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy;
      }
    }
  }
  return sharp(out, { raw: { width: PANE.width, height: PANE.height, channels: 3 } }).png().toBuffer();
}

async function save(name, pipeline) {
  const buffer = await pipeline.toBuffer();
  await writeFile(path.join(OUT, name), buffer);
  console.log(`${name.padEnd(24)} ${(buffer.length / 1024).toFixed(0)} kB`);
}

await mkdir(OUT, { recursive: true });

await save('haus-1016.webp', sharp('assets/portfolio-originals/F3151280-62D1-4BA7-B175-DC44380D00FC.png')
  .extract(DRAWING_CROP).flatten({ background: PAPER }).webp({ quality: 90, effort: 6 }));

const panes = await Promise.all(PANES.map(rectify));
await save('laden-1680.webp', sharp({
  create: { width: PANE.width * 3, height: PANE.height, channels: 3, background: '#000' },
}).composite(panes.map((input, i) => ({ input, left: i * PANE.width, top: 0 }))).webp({ quality: 82, effort: 6 }));

for (const room of ROOMS) {
  let base = sharp(room.source).rotate();
  if (room.crop) base = sharp(await base.toBuffer()).extract(room.crop);
  const upright = await base.modulate({ brightness: 1.07, saturation: 1.06 }).toBuffer();
  for (const width of ROOM_WIDTHS) {
    await save(`${room.name}-${width}.webp`,
      sharp(upright).resize({ width }).webp({ quality: width > 2000 ? 74 : 80, effort: 5 }));
  }
}
