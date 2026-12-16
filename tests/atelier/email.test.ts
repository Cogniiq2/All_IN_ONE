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
    expect(m.text).toContain('Ticket 2 von 2 – Code: EEEEE-FFFFF-GGGGG-HHHHH'); // WP-B layout: "Ticket n von m – Code"
    expect(m.html).toContain('Schulstraße 1, 95444 Bayreuth');
    expect(m.html).toContain('18:30 · 19:00 · ca. 22:00 Uhr'); // Europe/Berlin, winter time — WP-B: doors · start · end in one row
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

describe('staging recipient allowlist', () => {
  it('matches exact addresses and @domain entries, case-insensitively', async () => {
    const { recipientAllowed } = await import('@/lib/atelier/email/transport');
    const list = ['owner@example.com', '@test.example'];
    expect(recipientAllowed(null, 'anyone@guest.de')).toBe(true);
    expect(recipientAllowed(list, 'OWNER@example.com')).toBe(true);
    expect(recipientAllowed(list, 'qa@test.example')).toBe(true);
    expect(recipientAllowed(list, 'qa@sub.test.example')).toBe(false);
    expect(recipientAllowed(list, 'owner@example.com.evil.de')).toBe(false);
    expect(recipientAllowed(list, 'guest@gmail.com')).toBe(false);
    expect(recipientAllowed(list, '@test.example')).toBe(false);
  });

  it('suppresses a recipient outside the list without calling the provider', async () => {
    const { sendEmail } = await import('@/lib/atelier/email/transport');
    const result = await sendEmail(
      { transport: 'resend', resendApiKey: ['re', 'test', 'x'].join('_'), from: 'Atelier <atelier@test.example>', allowedRecipients: ['@test.example'] },
      { to: 'real.guest@gmail.com', subject: 's', html: 'h', text: 't', idempotencyKey: 'k' },
    );
    expect(result).toEqual({ accepted: false, reason: 'recipient_not_allowed', retry: false }); // WP-B: shared SendResult shape
  });
});
