import 'server-only';
import QRCode from 'qrcode';

/** A ticket code as a PNG (base64), for an inline `cid:` attachment. The QR carries the code only. */
export async function qrPngBase64(code: string): Promise<string> {
  const buffer = await QRCode.toBuffer(code, { type: 'png', errorCorrectionLevel: 'M', margin: 2, width: 280, color: { dark: '#1f1c18', light: '#ffffff' } });
  return buffer.toString('base64');
}

/** An SVG for on-screen display (admin, success page). */
export async function qrSvg(code: string): Promise<string> {
  return QRCode.toString(code, { type: 'svg', errorCorrectionLevel: 'M', margin: 1, color: { dark: '#1f1c18', light: '#ffffff' } });
}
