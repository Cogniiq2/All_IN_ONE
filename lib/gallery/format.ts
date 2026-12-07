type Locale = 'de' | 'en';

/** "01" — the exhibition position as printed in the exhibition. */
export function catalogueNumber(n: number): string {
  return String(n).padStart(2, '0');
}

/** "G26-001" — the permanent reference as printed on the wall label. */
export function referenceLabel(id: string): string {
  return id.toUpperCase();
}

/** "100 × 80 cm" (height × width, the museum convention), with depth when known. */
export function formatDimensions(d: { heightCm: number; widthCm: number; depthCm?: number | null }, locale: Locale): string {
  const n = (v: number) => v.toLocaleString(locale === 'de' ? 'de-DE' : 'en-GB', { maximumFractionDigits: 1 });
  const parts = [n(d.heightCm), n(d.widthCm), ...(d.depthCm ? [n(d.depthCm)] : [])];
  return `${parts.join(' × ')} cm`;
}

/** "4.800 €" / "€4,800" from integer cents — whole units unless cents are set. */
export function formatPrice(cents: number, locale: Locale, currency = 'EUR'): string {
  const whole = cents % 100 === 0;
  return new Intl.NumberFormat(locale === 'de' ? 'de-DE' : 'en-GB', { style: 'currency', currency, minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }).format(cents / 100);
}

export function paragraphs(text: string): string[] {
  return text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
}
