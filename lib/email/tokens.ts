/**
 * ══════════════════════════════════════════════════════════════════════════
 * EMAIL TOKENS — the site's palette, resolved to hex for mail clients.
 *
 * Mail clients cannot read CSS custom properties, so the HSL tokens of
 * app/globals.css are written out here once (docs/platform-audit/05 §5.2).
 * No new identity: every value below is a site token or its documented
 * email derivative. Change the site token first, then this table.
 *
 *   canvas           --background        hsl(38 24% 97%)
 *   card             (card surface)      slightly lifted from canvas
 *   ink              --foreground        hsl(218 22% 9%)
 *   muted            --muted-foreground  hsl(218 10% 34%)
 *   hairline         --border            hsl(34 16% 86%)
 *   champagneLight   --champagne-light   hsl(38 44% 92%)
 *   champagneDark    --champagne-dark    hsl(34 44% 38%) — 5.0:1 on card
 *   band             --ink               hsl(218 24% 7%)
 *
 * Pure data: import-safe from anywhere.
 * ══════════════════════════════════════════════════════════════════════════
 */

export const EMAIL_COLORS = {
  canvas: '#f9f8f6',
  card: '#fdfdfc',
  ink: '#12161c',
  muted: '#4e545f',
  hairline: '#e1dcd6',
  champagneLight: '#f4ede2',
  champagneDark: '#8c6736',
  band: '#0e1116',
  onDark: '#f8f6f2',
  onDarkMuted: '#cec9c0',
  onDarkGold: '#dfc89a',
  /** QR cards stay white in every scheme: scanners need the contrast. */
  qrPaper: '#ffffff',
  /** Dark-scheme overrides (prefers-color-scheme: dark). */
  darkCard: '#171a1f',
  darkPanel: '#22262d',
  darkText: '#ece8e1',
  darkMuted: '#b9b3aa',
} as const;

/** Galerie 26 sub-brand (05 §5.2): paper, ink and the red dot replace champagne. */
export const GALERIE_COLORS = {
  paper: '#f1efea',
  ink: '#131416',
  redDot: '#b0261c',
} as const;

export const EMAIL_FONTS = {
  display: "'Playfair Display', Georgia, 'Times New Roman', serif",
  body: "Inter, 'Helvetica Neue', Helvetica, Arial, sans-serif",
  mono: "'SFMono-Regular', Menlo, Consolas, 'Courier New', monospace",
} as const;

export const EMAIL_LAYOUT = {
  /** The content column; every table is at most this wide. */
  width: 600,
  gutter: 40,
  mobileGutter: 22,
  /** --radius-sm: buttons and fact panels; --radius-md for the outer card. */
  radiusSm: 6,
  radiusMd: 10,
  /** Rendered size of the white wordmark (public/images/brand/bolagio-wordmark.png, 851 × 234). */
  wordmarkWidth: 132,
  wordmarkHeight: 36,
  qrSize: 148,
} as const;

/** The accent for labels and links, per division. */
export function accentFor(division: 'residences' | 'atelier' | 'galerie' | 'control'): string {
  return division === 'galerie' ? GALERIE_COLORS.redDot : EMAIL_COLORS.champagneDark;
}

/** The fact panel background, per division. */
export function panelFor(division: 'residences' | 'atelier' | 'galerie' | 'control'): string {
  return division === 'galerie' ? GALERIE_COLORS.paper : EMAIL_COLORS.champagneLight;
}
