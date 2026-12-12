// jsQR (pure JavaScript, independent of the C/C++ decoders) — decodes the PNG paths given as
// arguments and prints one JSON line: { "<path>": "<decoded text>" | null }.
const sharp = require('sharp');
const jsQR = require('jsqr');

(async () => {
  const out = {};
  for (const p of process.argv.slice(2)) {
    const { data, info } = await sharp(p).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const r = jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), info.width, info.height, { inversionAttempts: 'dontInvert' });
    out[p] = r ? r.data : null;
  }
  process.stdout.write(JSON.stringify(out));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
