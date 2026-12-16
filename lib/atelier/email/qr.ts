import 'server-only';
import QRCode from 'qrcode';

const INK = '#12161c';

/** A ticket code as a PNG (base64), for an inline `cid:` attachment. The QR carries the code only. */
export async function qrPngBase64(code: string): Promise<string> {
  const buffer = await QRCode.toBuffer(code, { type: 'png', errorCorrectionLevel: 'M', margin: 2, width: 296, color: { dark: INK, light: '#ffffff' } });
  return buffer.toString('base64');
}

/** An SVG for on-screen display (admin, success page). */
export async function qrSvg(code: string): Promise<string> {
  return QRCode.toString(code, { type: 'svg', errorCorrectionLevel: 'M', margin: 1, color: { dark: INK, light: '#ffffff' } });
}

/**
 * PREVIEWS ONLY (BoLaGio Control's email gallery): a real, scannable QR of a
 * demo code as an SVG data URI, synchronously, so a preview renders without
 * awaiting. Real email never uses this — Gmail and Outlook strip data: images;
 * real mail attaches the PNG and references it by `cid:`.
 */
export function qrSvgDataUri(code: string, margin = 2): string {
  const { modules } = QRCode.create(code, { errorCorrectionLevel: 'M' });
  const size = modules.size + margin * 2;
  let path = '';
  for (let y = 0; y < modules.size; y += 1) {
    for (let x = 0; x < modules.size; x += 1) {
      if (modules.get(y, x)) path += `M${x + margin} ${y + margin}h1v1h-1z`;
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#ffffff"/><path d="${path}" fill="${INK}"/></svg>`;
  const b64 = typeof btoa === 'function' ? btoa(svg) : Buffer.from(svg, 'utf8').toString('base64');
  return `data:image/svg+xml;base64,${b64}`;
}
