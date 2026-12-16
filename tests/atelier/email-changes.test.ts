/**
 * Schedule changes (05 §5.5 G, A-19): the guest sees old → new for every
 * changed field; the fingerprint makes "the same change" dedupe and "a new
 * change" send again.
 */

import { describe, expect, it } from 'vitest';
import { changeFingerprint, encodeScheduleChangeNote, parseScheduleChangeNote, scheduleChanges, type EditionSnapshot } from '@/lib/atelier/email/changes';
import { scheduleChange, type EmailEdition, type EmailOrder } from '@/lib/atelier/email/templates';

const BEFORE: EditionSnapshot = {
  doors_at: '2027-03-12T17:30:00Z',
  starts_at: '2027-03-12T18:00:00Z',
  ends_at: '2027-03-12T21:00:00Z',
  title_de: 'Atelier Abend',
  title_en: 'Atelier Evening',
  theme_de: 'Stillleben',
  theme_en: 'Still life',
};

describe('scheduleChanges', () => {
  it('finds nothing when nothing changed, even if a timestamp is written differently', () => {
    expect(scheduleChanges(BEFORE, { ...BEFORE, starts_at: '2027-03-12T19:00:00+01:00' })).toEqual([]);
  });

  it('detects a doors-only change (the case the old dedupe key missed)', () => {
    const after = { ...BEFORE, doors_at: '2027-03-12T17:45:00Z' };
    expect(scheduleChanges(BEFORE, after)).toEqual([{ field: 'doors_at', before: '2027-03-12T17:30:00.000Z', after: '2027-03-12T17:45:00.000Z' }]);
  });

  it('detects title and theme changes, and a removed theme', () => {
    const after = { ...BEFORE, title_de: 'Atelier Nacht', theme_de: null };
    expect(scheduleChanges(BEFORE, after)).toEqual([
      { field: 'title_de', before: 'Atelier Abend', after: 'Atelier Nacht' },
      { field: 'theme_de', before: 'Stillleben', after: null },
    ]);
  });
});

describe('changeFingerprint', () => {
  it('is stable for the same change and differs for any other', () => {
    const a = { ...BEFORE, starts_at: '2027-03-12T18:30:00Z' };
    expect(changeFingerprint(BEFORE, a)).toBe(changeFingerprint({ ...BEFORE }, { ...a }));
    expect(changeFingerprint(BEFORE, a)).toMatch(/^[0-9a-f]{16}$/);
    const b = { ...BEFORE, doors_at: '2027-03-12T17:45:00Z' };
    const c = { ...BEFORE, starts_at: '2027-03-12T18:30:00Z', doors_at: '2027-03-12T17:45:00Z' };
    const prints = new Set([changeFingerprint(BEFORE, a), changeFingerprint(BEFORE, b), changeFingerprint(BEFORE, c), changeFingerprint(a, BEFORE)]);
    expect(prints.size).toBe(4);
  });

  it('reverting a change is a different change; repeating the same change is not', () => {
    const b = { ...BEFORE, starts_at: '2027-03-12T18:30:00Z' };
    // Same before/after pair = same fingerprint: the second A→B within the
    // dedupe window is the SAME change and is not mailed twice.
    expect(changeFingerprint(BEFORE, b)).toBe(changeFingerprint(BEFORE, b));
    expect(changeFingerprint(b, BEFORE)).not.toBe(changeFingerprint(BEFORE, b));
  });
});

describe('the outbox note', () => {
  it('round-trips and tolerates a legacy plain-text note', () => {
    const note = { message: 'Wir beginnen später.', changes: scheduleChanges(BEFORE, { ...BEFORE, starts_at: '2027-03-12T18:30:00Z' }) };
    expect(parseScheduleChangeNote(encodeScheduleChangeNote(note))).toEqual(note);
    expect(parseScheduleChangeNote('Neue Uhrzeit: 19:30')).toEqual({ message: 'Neue Uhrzeit: 19:30', changes: [] });
    expect(parseScheduleChangeNote(null)).toEqual({ message: '', changes: [] });
    expect(parseScheduleChangeNote('{not json')).toEqual({ message: '{not json', changes: [] });
  });

  it('drops unknown fields from a note', () => {
    const raw = JSON.stringify({ v: 1, message: '', changes: [{ field: 'price_cents', before: '1', after: '2' }, { field: 'starts_at', before: 'a', after: 'b' }] });
    expect(parseScheduleChangeNote(raw).changes.map((c) => c.field)).toEqual(['starts_at']);
  });
});

describe('the change email', () => {
  const order: EmailOrder = { orderNumber: 'ATL-1', firstName: 'Clara', lastName: 'B', email: 'c@example.invalid', quantity: 2, totalCents: 9800, vatRateBp: 1900, locale: 'de' };
  const edition: EmailEdition = { title: 'Atelier Abend', slug: 's', doorsAt: '2027-03-12T17:45:00Z', startsAt: '2027-03-12T18:30:00Z', endsAt: '2027-03-12T21:00:00Z', minimumAge: null };
  const after = { ...BEFORE, doors_at: '2027-03-12T17:45:00Z', starts_at: '2027-03-12T18:30:00Z', title_en: 'Atelier Night' };
  const note = encodeScheduleChangeNote({ message: '', changes: scheduleChanges(BEFORE, after) });

  it('shows old → new for every changed field in the guest language', () => {
    const de = scheduleChange(order, edition, note, 'https://bolagio-residences.de');
    expect(de.text).toContain('Einlass: 18:45 Uhr (bisher: 18:30 Uhr)');
    expect(de.text).toContain('Beginn: 19:30 Uhr (bisher: 19:00 Uhr)');
    expect(de.text).not.toContain('Atelier Night'); // English title change is not shown to a German guest
    const en = scheduleChange({ ...order, locale: 'en' }, edition, note, 'https://bolagio-residences.de');
    expect(en.text).toContain('(previously: Atelier Evening)');
    expect(en.text).toContain('Atelier Night');
  });

  it('never claims a refund; offers a solution under the ticket conditions', () => {
    const de = scheduleChange(order, edition, note, 'https://bolagio-residences.de');
    expect(de.text).not.toMatch(/erstatten wir|Erstattung ist (veranlasst|erfolgt)/);
    expect(de.text).toContain('Ihre Tickets bleiben gültig');
  });
});
