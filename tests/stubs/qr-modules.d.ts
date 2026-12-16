/**
 * Minimal types for the QR tooling used by tests/gallery-qr.test.ts,
 * scripts/gallery/qr.mjs and the Atelier tickets (qrcode, pngjs — neither ships types).
 * Only what the tests call; declared here rather than adding @types packages.
 */
declare module 'qrcode' {
  interface BitMatrix { size: number; get(row: number, col: number): number | boolean }
  interface QRCodeSymbol { modules: BitMatrix; version: number; maskPattern: number }
  interface RenderOptions {
    errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H';
    margin?: number;
    width?: number;
    color?: { dark?: string; light?: string };
  }
  const QRCode: {
    create(text: string, options?: { errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H' }): QRCodeSymbol;
    /** Used at runtime by lib/atelier/email/qr.ts (ticket QR codes). */
    toBuffer(text: string, options?: RenderOptions & { type?: 'png' }): Promise<Buffer>;
    toString(text: string, options?: RenderOptions & { type?: 'svg' | 'utf8' | 'terminal' }): Promise<string>;
  };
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
