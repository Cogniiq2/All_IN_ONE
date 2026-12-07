/**
 * Minimal types for the QR tooling used by tests/gallery-qr.test.ts and
 * scripts/gallery/qr.mjs (devDependencies qrcode, pngjs — neither ships types).
 * Only what the tests call; declared here rather than adding @types packages.
 */
declare module 'qrcode' {
  interface BitMatrix { size: number; get(row: number, col: number): number | boolean }
  interface QRCodeSymbol { modules: BitMatrix; version: number; maskPattern: number }
  const QRCode: { create(text: string, options?: { errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H' }): QRCodeSymbol };
  export default QRCode;
}
declare module 'pngjs' {
  export class PNG {
    width: number;
    height: number;
    data: Buffer;
    static sync: { read(buffer: Buffer): PNG; write(png: PNG, options?: Record<string, unknown>): Buffer };
  }
}
