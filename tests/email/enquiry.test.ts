/**
 * Website enquiry emails: the guest acknowledgement never promises what has
 * not happened; the team notification carries initials only and a Control link.
 */

import { describe, expect, it } from 'vitest';
import {
  enquiryAcknowledgement,
  enquiryNotification,
  GALLERY_ENQUIRY_KINDS,
  RESIDENCE_ENQUIRY_KINDS,
  type EnquiryEmailInput,
} from '@/lib/email/templates/enquiry';

const base = (kind: EnquiryEmailInput['kind'], locale: 'de' | 'en' = 'de'): EnquiryEmailInput => ({
  reference: 'ENQ-TEST-0001',
  division: kind.startsWith('gallery') ? 'galerie' : 'residences',
  kind,
  locale,
  name: 'Clara Beispiel',
  email: 'clara.beispiel@example.invalid',
  receivedAt: '2027-02-01T09:15:00Z',
  hasMessage: true,
  residence: kind === 'booking-request' ? { name: 'Beispiel-Residenz' } : null,
  stay: kind === 'booking-request' ? { arrival: '2027-03-10', departure: '2027-03-12', nights: 2, guests: 2 } : null,
  artwork: kind === 'gallery-artwork-enquiry' ? { title: 'Beispielwerk', artist: null } : null,
});

const ALL = [...RESIDENCE_ENQUIRY_KINDS, ...GALLERY_ENQUIRY_KINDS];

describe('guest acknowledgement', () => {
  it.each(ALL)('%s: never claims a booking, a price, availability or a payment', (kind) => {
    for (const l of ['de', 'en'] as const) {
      const r = enquiryAcknowledgement(base(kind, l));
      const all = `${r.subject}\n${r.text}`;
      expect(all).not.toMatch(/ist gebucht|ist bestätigt|reserviert für Sie|is booked|is confirmed|reserved for you/i);
      expect(all).not.toMatch(/€|EUR\b/);
      expect(all).not.toMatch(/\bverfügbar\b|\bis available\b/i);
      expect(all).toContain('ENQ-TEST-0001');
      expect(r.subject).not.toContain('!');
    }
  });

  it('a booking request says plainly that it is not a reservation and nothing was paid', () => {
    const r = enquiryAcknowledgement({ ...base('booking-request'), preferredPayment: 'paypal' });
    expect(r.text).toContain('Ihre Anfrage ist noch keine Reservierung.');
    expect(r.text).toContain('Es wurde keine Zahlung ausgelöst.');
    expect(r.text).toMatch(/PayPal – nur Wunsch – keine Zahlung erfolgt/);
  });

  it('Galerie: availability and acquisition are left to a personal reply', () => {
    const r = enquiryAcknowledgement(base('gallery-artwork-enquiry'));
    expect(r.text).toContain('Wir melden uns persönlich zu Verfügbarkeit und Erwerb.');
    expect(r.text).toContain('BoLaGio Galerie 26');
    expect(r.html).toContain('Galerie 26');
  });

  it('does not echo the free-text message back (no relay of arbitrary content)', () => {
    const r = enquiryAcknowledgement(base('message'));
    expect(r.text).not.toContain('vorhanden');
  });

  it('makes no response-time promise while none is confirmed', () => {
    for (const kind of ALL) expect(enquiryAcknowledgement(base(kind)).text).not.toMatch(/innerhalb von|within \d|binnen/i);
  });

  it('English renders English', () => {
    const r = enquiryAcknowledgement(base('stay-enquiry', 'en'));
    expect(r.html).toContain('<html lang="en"');
    expect(r.subject).toMatch(/^Your enquiry/);
  });
});

describe('team notification', () => {
  it.each(ALL)('%s: initials only, Control deep link, Reply-To the guest', (kind) => {
    const r = enquiryNotification(base(kind), { environment: 'production', test: false });
    for (const part of [r.subject, r.html, r.text]) {
      expect(part).not.toContain('Clara Beispiel');
      expect(part).not.toContain('clara.beispiel@example.invalid');
    }
    expect(r.subject).toContain('C. B.');
    expect(r.text).toContain('/admin/enquiries/ENQ-TEST-0001');
    expect(r.replyTo).toBe('clara.beispiel@example.invalid');
    expect(r.html).toContain('<html lang="de"');
  });

  it('marks a test enquiry in subject and banner', () => {
    const r = enquiryNotification(base('message'), { environment: 'staging', test: true });
    expect(r.subject).toMatch(/^\[TEST\] /);
    expect(r.text).toContain('Test · staging');
  });

  it('flags an English-speaking guest for the reply', () => {
    const r = enquiryNotification(base('message', 'en'), { environment: 'production', test: false });
    expect(r.text).toContain('Englisch – bitte auf Englisch antworten');
    expect(r.subject).toContain('EN');
  });

  it('omits Reply-To for an invalid address', () => {
    expect(enquiryNotification({ ...base('message'), email: 'not an address' }, { environment: 'production', test: false }).replyTo).toBeUndefined();
    expect(enquiryNotification({ ...base('message'), email: undefined }, { environment: 'production', test: false }).replyTo).toBeUndefined();
  });
});
