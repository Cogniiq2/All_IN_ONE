import { describe, expect, it } from 'vitest';
import * as T from '@/lib/atelier/email/templates';

const order: T.EmailOrder = { orderNumber: 'ATL-7K2M-9QXR', firstName: '<b>Ada</b>', lastName: 'L', email: 'a@b.de', quantity: 2, totalCents: 11800, vatRateBp: 1900, locale: 'de' };
const edition: T.EmailEdition = { title: 'Atelier Session — "März"', slug: 'session-maerz', doorsAt: '2027-03-10T17:30:00Z', startsAt: '2027-03-10T18:00:00Z', endsAt: '2027-03-10T21:00:00Z', minimumAge: 18 };

describe('Atelier emails', () => {
  it('confirmation: escaped, cid QR codes (no data: URLs), every ticket, gross price', () => {
    const m = T.orderConfirmation(order, edition, [{ seq: 1, code: 'AAAAA-BBBBB-CCCCC-DDDDD', cid: 'ticket-1@atelier' }, { seq: 2, code: 'EEEEE-FFFFF-GGGGG-HHHHH', cid: 'ticket-2@atelier' }], 'https://bolagio-residences.de');
    expect(m.html).not.toContain('<b>Ada</b>');
    expect(m.html).toContain('&lt;b&gt;Ada&lt;/b&gt;');
    expect(m.html).toContain('src="cid:ticket-1@atelier"');
    expect(m.html).not.toMatch(/src="data:/);
    expect(m.html).toContain('118,00 €');
    expect(m.html).toContain('inkl. MwSt.');
    expect(m.text).toContain('Ticket 2: EEEEE-FFFFF-GGGGG-HHHHH');
    expect(m.html).toContain('Schulstraße 1, 95444 Bayreuth');
    expect(m.html).toContain('18:30 Uhr'); // Europe/Berlin, winter time
  });

  it('English when the guest booked in English', () => {
    const m = T.orderConfirmation({ ...order, locale: 'en' }, edition, [], 'https://x');
    expect(m.subject).toMatch(/^Your tickets/);
    expect(m.html).toContain('incl. VAT');
  });

  it('is transactional: no marketing, states it is sent regardless of newsletter preference', () => {
    const m = T.reminder(order, edition);
    expect(m.html).toContain('unabhängig von Newsletter-Einstellungen');
    expect(m.html).not.toMatch(/newsletter abonnieren|rabatt|gutschein/i);
  });

  it('the operator review email carries no guest data', () => {
    const m = T.orderReview('ATL-7K2M-9QXR', 'amount_mismatch');
    expect(m.html).not.toContain('a@b.de');
    expect(m.html).toContain('amount_mismatch');
  });
});
