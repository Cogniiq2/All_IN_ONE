import 'server-only';
import QRCode from 'qrcode';

/**
 * A QR code as one SVG path, computed on the server from the `qrcode`
 * dependency the site already ships (no new library, no image request, no
 * data: URI, no innerHTML). The caller renders
 *
 *   <svg viewBox={`0 0 ${size} ${size}`}><path d={d} /></svg>
 *
 * Used by Control's authenticator enrolment (the otpauth:// link). Shared on
 * purpose and outside lib/atelier, which keeps its own copy for tickets.
 * Returns null when the text cannot be encoded (too long), so the caller
 * falls back to the typed key.
 */
export function qrSvgPath(text: string, margin = 2): { size: number; d: string } | null {
  try {
    const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
    const size = modules.size + margin * 2;
    let d = '';
    for (let y = 0; y < modules.size; y += 1) {
      for (let x = 0; x < modules.size; x += 1) {
        if (modules.get(y, x)) d += `M${x + margin} ${y + margin}h1v1h-1z`;
      }
    }
    return { size, d };
  } catch {
    return null;
  }
}
