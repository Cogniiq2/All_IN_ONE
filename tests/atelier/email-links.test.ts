/**
 * Signed ticket links (lib/atelier/ticket-link.ts) and the calendar file
 * (lib/atelier/ics.ts). The secret is assembled at runtime.
 */

import { describe, expect, it } from 'vitest';
import { calendarUrl, createTicketToken, MIN_TICKET_SECRET_LENGTH, ticketPageUrl, verifyTicketToken } from '@/lib/atelier/ticket-link';
import { buildEventIcs, escapeIcsText, foldIcsLine } from '@/lib/atelier/ics';

const SECRET = ['ticket', 'link', 'secret', 'for', 'tests', 'only', '0123456789'].join('_');
const OTHER = ['another', 'ticket', 'link', 'secret', 'xxxxxxxxxxxxxxxx'].join('_');
const ORDER = '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b';

describe('ticket link tokens', () => {
  it('round-trips an order id', async () => {
    const token = await createTicketToken(ORDER, SECRET);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await verifyTicketToken(token, SECRET)).toBe(ORDER);
  });

  it('is deterministic per order and secret, and case-insensitive on the uuid', async () => {
    expect(await createTicketToken(ORDER.toUpperCase(), SECRET)).toBe(await createTicketToken(ORDER, SECRET));
  });

  it('rejects a token under another secret, a tampered token and junk', async () => {
    const token = await createTicketToken(ORDER, SECRET);
    expect(await verifyTicketToken(token, OTHER)).toBeNull();
    const flipped = token.slice(0, 20) + (token[20] === 'A' ? 'B' : 'A') + token.slice(21);
    expect(await verifyTicketToken(flipped, SECRET)).toBeNull();
    for (const junk of ['', 'x', token + 'A', token.slice(0, -1), `${token.slice(0, 42)}=`, '../../etc/passwd', 'a'.repeat(43)]) {
      expect(await verifyTicketToken(junk, SECRET), junk).toBeNull();
    }
  });

  it('a token cannot be re-pointed at another order', async () => {
    const a = await createTicketToken(ORDER, SECRET);
    const other = '00000000-0000-4000-8000-000000000001';
    const b = await createTicketToken(other, SECRET);
    // Splice b's id bytes with a's MAC.
    const spliced = b.slice(0, 21) + a.slice(21);
    expect(await verifyTicketToken(spliced, SECRET)).toBeNull();
  });

  it('fails closed without a usable secret', async () => {
    const token = await createTicketToken(ORDER, SECRET);
    expect(await verifyTicketToken(token, undefined)).toBeNull();
    expect(await verifyTicketToken(token, null)).toBeNull();
    expect(await verifyTicketToken(token, 'short')).toBeNull();
    await expect(createTicketToken(ORDER, 'x'.repeat(MIN_TICKET_SECRET_LENGTH - 1))).rejects.toThrow();
    await expect(createTicketToken('not-a-uuid', SECRET)).rejects.toThrow();
  });

  it('builds the page and calendar URLs', () => {
    expect(ticketPageUrl('https://bolagio-residences.de/', 'TOKEN')).toBe('https://bolagio-residences.de/atelier/tickets/TOKEN');
    expect(calendarUrl('https://bolagio-residences.de', 'TOKEN')).toBe('https://bolagio-residences.de/atelier/tickets/TOKEN/calendar.ics');
  });
});

describe('calendar file (RFC 5545)', () => {
  const base = {
    orderId: ORDER,
    title: 'Atelier Abend; Ölfarben, frei',
    description: 'Thema: Stillleben\nZweite Zeile',
    startsAt: '2027-03-12T18:00:00Z',
    endsAt: '2027-03-12T21:00:00Z',
    location: 'Galerie 26, Schulstraße 1, 95444 Bayreuth',
    url: 'https://bolagio-residences.de/atelier/tickets/TOKEN',
    stamp: new Date('2027-03-01T10:00:00Z'),
    sequence: 3,
  };

  it('writes a VCALENDAR with one VEVENT, UTC times and CRLF line endings', () => {
    const ics = buildEventIcs(base);
    expect(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics).not.toMatch(/[^\r]\n/);
    expect(ics).toContain(`UID:atelier-${ORDER}@bolagio-residences.de`);
    expect(ics).toContain('DTSTART:20270312T180000Z');
    expect(ics).toContain('DTEND:20270312T210000Z');
    expect(ics).toContain('DTSTAMP:20270301T100000Z');
    expect(ics).toContain('SEQUENCE:3');
    expect(ics).toContain('STATUS:CONFIRMED');
    expect(ics).toContain('METHOD:PUBLISH');
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  });

  it('escapes text values', () => {
    expect(escapeIcsText('a;b,c\\d\ne')).toBe('a\\;b\\,c\\\\d\\ne');
    const ics = buildEventIcs(base);
    expect(ics).toContain('SUMMARY:Atelier Abend\\; Ölfarben\\, frei');
    expect(ics).toContain('DESCRIPTION:Thema: Stillleben\\nZweite Zeile');
  });

  it('folds lines at 75 octets without splitting a multibyte character', () => {
    const long = `SUMMARY:${'Ölgemälde '.repeat(20)}`;
    const folded = foldIcsLine(long);
    const enc = new TextEncoder();
    for (const line of folded.split('\r\n')) expect(enc.encode(line).length).toBeLessThanOrEqual(75);
    expect(folded.split('\r\n').map((l, i) => (i === 0 ? l : l.slice(1))).join('')).toBe(long);
    expect(folded).not.toContain('\uFFFD');
  });

  it('marks a cancelled evening and keeps the same UID', () => {
    const a = buildEventIcs(base);
    const b = buildEventIcs({ ...base, cancelled: true, sequence: 4 });
    expect(b).toContain('STATUS:CANCELLED');
    expect(a.match(/UID:.*/)![0]).toBe(b.match(/UID:.*/)![0]);
  });

  it('drops a non-https URL and refuses an invalid date', () => {
    expect(buildEventIcs({ ...base, url: 'javascript:alert(1)' })).not.toContain('URL:');
    expect(() => buildEventIcs({ ...base, startsAt: 'nope' })).toThrow();
  });
});
