/** Integer cents → display. Never floating-point arithmetic for decisions. */
export function formatEuro(cents: number, locale: 'de' | 'en' = 'de'): string {
  if (!Number.isInteger(cents)) throw new Error('formatEuro: cents must be an integer');
  const euros = Math.trunc(cents / 100);
  const rest = Math.abs(cents % 100);
  const whole = new Intl.NumberFormat(locale === 'de' ? 'de-DE' : 'en-IE', { maximumFractionDigits: 0 }).format(euros);
  const sep = locale === 'de' ? ',' : '.';
  return locale === 'de' ? `${whole}${sep}${String(rest).padStart(2, '0')} €` : `€${whole}${sep}${String(rest).padStart(2, '0')}`;
}

/** The VAT contained in a gross amount, rounded half-up to the cent (display only). */
export function vatContained(grossCents: number, rateBasisPoints: number): number {
  if (!Number.isInteger(grossCents) || !Number.isInteger(rateBasisPoints)) throw new Error('vatContained: integers only');
  // gross * r / (10000 + r), half-up, in integer arithmetic.
  const num = grossCents * rateBasisPoints;
  const den = 10000 + rateBasisPoints;
  return Math.floor((2 * num + den) / (2 * den));
}
