/**
 * ══════════════════════════════════════════════════════════════════════════
 * Calendar file for an Atelier evening (RFC 5545, one VEVENT).
 *
 * Served by /atelier/tickets/[token]/calendar.ics (WP-D). Times are UTC
 * ("…Z"), so no VTIMEZONE block is needed; calendar apps show local time.
 * The UID is stable per order, so a second download after a schedule change
 * UPDATES the entry (with a higher SEQUENCE) instead of adding a duplicate.
 *
 * Privacy: the file describes the EVENT only — title, times, venue, the
 * ticket page link. No guest name, email or ticket code.
 *
 * Pure; import-safe anywhere.
 * ══════════════════════════════════════════════════════════════════════════
 */

export interface IcsEvent {
  orderId: string;
  title: string;
  /** Optional second line (theme). */
  description?: string;
  startsAt: string;
  endsAt: string;
  /** Full address on one line: "Galerie 26, Schulstraße 1, 95444 Bayreuth". */
  location: string;
  url?: string;
  /** DTSTAMP — when the file is generated. */
  stamp: Date;
  /** Monotonic revision, e.g. seconds of the edition's updated_at. */
  sequence?: number;
  /** Host for the UID; default bolagio-residences.de. */
  uidHost?: string;
  cancelled?: boolean;
}

function utc(value: string | Date): string {
  const d = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) throw new Error('ics: invalid date');
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/** RFC 5545 §3.3.11: backslash, semicolon, comma escaped; newlines as \n; no CR. */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

/** RFC 5545 §3.1: lines longer than 75 octets are folded with CRLF + space. */
export function foldIcsLine(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let current = '';
  let size = 0;
  for (const ch of Array.from(line)) {
    const n = enc.encode(ch).length;
    const limit = out.length === 0 ? 75 : 74; // continuation lines start with a space
    if (size + n > limit) {
      out.push(current);
      current = '';
      size = 0;
    }
    current += ch;
    size += n;
  }
  out.push(current);
  return out.join('\r\n ');
}

export function buildEventIcs(e: IcsEvent): string {
  const host = (e.uidHost ?? 'bolagio-residences.de').replace(/[^A-Za-z0-9.-]/g, '');
  const uid = `atelier-${e.orderId.toLowerCase().replace(/[^0-9a-f-]/g, '')}@${host}`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//BoLaGio GmbH//BoLaGio Atelier//DE',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${utc(e.stamp)}`,
    `DTSTART:${utc(e.startsAt)}`,
    `DTEND:${utc(e.endsAt)}`,
    `SEQUENCE:${Math.max(0, Math.floor(e.sequence ?? 0))}`,
    `SUMMARY:${escapeIcsText(e.title)}`,
    ...(e.description ? [`DESCRIPTION:${escapeIcsText(e.description)}`] : []),
    `LOCATION:${escapeIcsText(e.location)}`,
    ...(e.url && /^https:\/\//.test(e.url) ? [`URL:${e.url.replace(/[\r\n]/g, '')}`] : []),
    `STATUS:${e.cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
    'TRANSP:OPAQUE',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}
