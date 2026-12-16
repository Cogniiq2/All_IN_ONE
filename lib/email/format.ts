/**
 * Formatting for email copy: Europe/Berlin dates and times, integer-cent money,
 * initials. Pure; import-safe anywhere.
 */
import type { EmailLocale } from './content';

export const EMAIL_TIME_ZONE = 'Europe/Berlin';

function intlLocale(l: EmailLocale): string {
  return l === 'de' ? 'de-DE' : 'en-GB';
}

/** "Freitag, 12. März 2027" / "Friday 12 March 2027". */
export function longDate(iso: string, l: EmailLocale): string {
  return new Intl.DateTimeFormat(intlLocale(l), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: EMAIL_TIME_ZONE }).format(new Date(iso));
}

/** "Fr., 12. März" / "Fri 12 March" — for subjects. */
export function shortDate(iso: string, l: EmailLocale): string {
  return new Intl.DateTimeFormat(intlLocale(l), { weekday: 'short', day: 'numeric', month: 'long', timeZone: EMAIL_TIME_ZONE }).format(new Date(iso));
}

/** "18:30" — no suffix. */
export function clock(iso: string, l: EmailLocale): string {
  return new Intl.DateTimeFormat(intlLocale(l), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: EMAIL_TIME_ZONE }).format(new Date(iso));
}

/** "18:30 Uhr" / "18:30". */
export function time(iso: string, l: EmailLocale): string {
  return l === 'de' ? `${clock(iso, l)} Uhr` : clock(iso, l);
}

/** A calendar date (YYYY-MM-DD, no time zone) as "12.03.2027" / "12 March 2027". */
export function calendarDate(ymd: string, l: EmailLocale): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
  return l === 'de'
    ? `${m[3]}.${m[2]}.${m[1]}`
    : new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
}

/** Integer cents → "98,00 €" / "€98.00". Refuses non-integers (money is never floating point). */
export function money(cents: number, l: EmailLocale): string {
  if (!Number.isInteger(cents)) throw new Error('money: cents must be an integer');
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const whole = new Intl.NumberFormat(l === 'de' ? 'de-DE' : 'en-IE', { maximumFractionDigits: 0 }).format(Math.trunc(abs / 100));
  const rest = String(abs % 100).padStart(2, '0');
  const body = l === 'de' ? `${whole},${rest} €` : `€${whole}.${rest}`;
  return negative ? `−${body}` : body;
}

/** "Anna Beispiel" → "A. B." — internal emails name guests by initials only (05 §5.5 J). */
export function initials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3);
  const letters = parts
    .map((p) => Array.from(p.replace(/[^\p{L}]/gu, ''))[0])
    .filter((c): c is string => Boolean(c))
    .map((c) => `${c.toLocaleUpperCase('de-DE')}.`);
  return letters.length > 0 ? letters.join(' ') : '–';
}

/** The first word of a name, capped — for greetings when only a full name is known. */
export function firstWord(name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? '';
  return first.slice(0, 60);
}
