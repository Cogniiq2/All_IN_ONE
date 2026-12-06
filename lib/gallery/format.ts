import type { Dimensions, GalleryLocale } from '@/lib/gallery/types';

/** "01" — the exhibition number as printed on the wall label. */
export function catalogueNumber(n: number): string {
  return String(n).padStart(2, '0');
}

/** "100 × 80 cm" (height × width, the museum convention), with depth when known. */
export function formatDimensions(d: Dimensions, locale: GalleryLocale): string {
  const n = (v: number) => v.toLocaleString(locale === 'de' ? 'de-DE' : 'en-GB', { maximumFractionDigits: 1 });
  const parts = [n(d.heightCm), n(d.widthCm), ...(d.depthCm ? [n(d.depthCm)] : [])];
  return `${parts.join(' × ')} cm`;
}

/** "4.800 €" / "€4,800" — whole euros, no cents: an original is not a retail article. */
export function formatPrice(eur: number, locale: GalleryLocale): string {
  return new Intl.NumberFormat(locale === 'de' ? 'de-DE' : 'en-GB', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(eur);
}

export function paragraphs(text: string): string[] {
  return text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
}
