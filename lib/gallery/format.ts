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

/** "Samstag, 12. Dezember 2026, ab 14 Uhr" / "Saturday, 12 December 2026, from 2 pm" — Bayreuth time. */
export function formatOpening(iso: string, locale: Locale): string {
  const d = new Date(iso);
  const tz = 'Europe/Berlin';
  if (locale === 'de') {
    const day = new Intl.DateTimeFormat('de-DE', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(d);
    const hm = new Intl.DateTimeFormat('de-DE', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).formatToParts(d);
    const h = hm.find((p) => p.type === 'hour')?.value ?? '';
    const m = hm.find((p) => p.type === 'minute')?.value ?? '00';
    return `${day}, ab ${Number(h)}${m === '00' ? '' : `:${m}`} Uhr`;
  }
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(d).replace(/^(\w+) /, '$1, ');
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).format(d).replace(':00', '').replace(/\s/g, ' ');
  return `${day}, from ${time}`;
}

/** Before the opening it is announced; from the moment it has begun, it is history. */
export function hasOpened(iso: string, now: Date = new Date()): boolean {
  return now.getTime() >= new Date(iso).getTime();
}

/** "Eröffnet am 12. Dezember 2026" / "Opened on 12 December 2026" — Bayreuth time, no hour. */
export function formatOpened(iso: string, locale: Locale): string {
  const day = new Intl.DateTimeFormat(locale === 'de' ? 'de-DE' : 'en-GB', { timeZone: 'Europe/Berlin', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
  return locale === 'de' ? `Eröffnet am ${day}` : `Opened on ${day}`;
}
