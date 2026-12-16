/**
 * What each Atelier email may and may not say (05 §5.5, A-08, A-10).
 */

import { describe, expect, it } from 'vitest';
import * as T from '@/lib/atelier/email/templates';
import { ATELIER_VAT_CONFIRMED } from '@/lib/atelier/email/content';

const order = (l: 'de' | 'en' = 'de', over: Partial<T.EmailOrder> = {}): T.EmailOrder => ({
  orderNumber: 'ATL-1', firstName: 'Clara', lastName: 'B', email: 'c@example.invalid', quantity: 2, totalCents: 9800, vatRateBp: 1900, locale: l, amountReceivedCents: 9800, ...over,
});
const edition: T.EmailEdition = { title: 'Atelier Abend', slug: 'atelier-abend', doorsAt: '2027-03-12T17:30:00Z', startsAt: '2027-03-12T18:00:00Z', endsAt: '2027-03-12T21:00:00Z', minimumAge: 18 };
const SITE = 'https://bolagio-residences.de';
const both = (r: T.RenderedEmail) => `${r.subject}\n${r.text}`;

describe('B — payment received, under review', () => {
  it.each(['de', 'en'] as const)('never says booked and carries no ticket (%s)', (l) => {
    const r = T.paymentReceivedPending(order(l), edition, SITE);
    expect(both(r)).not.toMatch(/gebucht|Ihre Tickets\b(?! senden)|booked|confirmed booking/i);
    expect(r.text).not.toMatch(/Code:/);
    expect(r.html).not.toContain('cid:');
    expect(r.text).toMatch(/noch keine Buchungsbestätigung|not yet a booking confirmation|not a booking confirmation/);
  });
});

describe('A — confirmation', () => {
  it('states VAT without a rate while the rate is unconfirmed', () => {
    expect(ATELIER_VAT_CONFIRMED).toBe(false);
    const r = T.orderConfirmation(order(), edition, [{ seq: 1, code: 'X', cid: 'c' }], SITE);
    expect(r.text).toContain('inkl. MwSt.');
    expect(r.text).not.toMatch(/19\s?%/);
  });

  it('includes only owner-recorded inclusions', () => {
    const none = T.orderConfirmation(order(), edition, [], SITE);
    const some = T.orderConfirmation(order(), { ...edition, includes: ['Leinwand und Farben'] }, [], SITE);
    expect(none.text).not.toContain('Leinwand');
    expect(some.text).toContain('Leinwand und Farben');
  });
});

describe('D — enquiry receipt', () => {
  const q: T.EmailEnquiry = { kind: 'private_atelier', groupSize: 8, preferredDate: '2027-04-17', name: 'Clara', email: 'c@example.invalid', phone: null, company: null, message: 'Hallo <b>', locale: 'de' };

  it('is not a reservation and makes no response-time promise unless one is configured', () => {
    const r = T.enquiryReceipt(q, SITE);
    expect(r.text).toContain('noch keine Reservierung');
    expect(r.text).not.toMatch(/innerhalb|Werktag/);
    const promised = T.enquiryReceipt(q, SITE, { de: 'Wir antworten innerhalb von zwei Werktagen.', en: 'We reply within two working days.' });
    expect(promised.text).toContain('innerhalb von zwei Werktagen');
  });

  it('does not echo the message', () => {
    expect(T.enquiryReceipt(q, SITE).text).not.toContain('Hallo <b>');
  });
});

describe('F — seats free', () => {
  it('says first come, first served and books nothing', () => {
    const r = T.waitlistOpening('Clara', 'de', edition, 2, SITE);
    expect(r.text).toContain('Wer zuerst bucht, erhält ihn.');
    expect(r.text).toContain('/atelier/events/atelier-abend');
    expect(r.text).not.toMatch(/reserviert für Sie|für Sie zurückgelegt/);
  });
});

describe('H — cancellations and refunds (A-08, A-10)', () => {
  it('cancelled evening: a refund is arranged, never claimed done', () => {
    const r = T.eventCancelled(order(), edition, '', SITE);
    expect(r.text).toMatch(/veranlassen wir/);
    expect(r.text).not.toMatch(/erstattet\b|ist durchgeführt|bereits zurück/);
    expect(r.text).toMatch(/sobald (die Erstattung|sie) durchgeführt ist/);
    const en = T.eventCancelled(order('en'), edition, '', SITE);
    expect(en.text).not.toMatch(/has been refunded|refund is complete/i);
  });

  it('cancelled evening: mentions only what is still owed', () => {
    const r = T.eventCancelled(order('de', { refundedCents: 9800 }), edition, '', SITE);
    expect(r.text).not.toContain('98,00 €');
  });

  it('cancellation accepted: with and without refund', () => {
    expect(T.cancellationAccepted(order(), edition, { refundCents: 9800 }, SITE).text).toContain('Die Erstattung von 98,00 € veranlassen wir');
    const none = T.cancellationAccepted(order(), edition, { refundCents: 0 }, SITE).text;
    expect(none).not.toMatch(/Erstattung von/);
  });

  it('refund pending is not completed', () => {
    const r = T.refundPending(order(), edition, 4900, SITE);
    expect(both(r)).not.toMatch(/durchgeführt|completed/i);
    expect(r.text).toContain('49,00 €');
  });

  it('refund confirmation says done, distinguishes partial and cumulative', () => {
    const full = T.refundConfirmation(order(), edition, 9800, { context: SITE });
    expect(full.subject).toContain('Erstattung durchgeführt');
    expect(full.text).toContain('gesamte Betrag');
    const partial = T.refundConfirmation(order(), edition, 2000, { totalRefundedCents: 4900, context: SITE });
    expect(partial.text).toContain('Teilerstattung');
    expect(partial.text).toContain('20,00 €');
    expect(partial.text).toContain('49,00 €');
    // A partial refund claims nothing about which tickets remain valid.
    expect(partial.text).not.toMatch(/Tickets bleiben gültig/);
  });

  it('refund failed promises a personal follow-up, nothing more', () => {
    const r = T.refundFailed(order(), edition, SITE);
    expect(r.text).toMatch(/melden uns persönlich/);
    expect(r.text).not.toMatch(/erstattet\b/);
  });
});

describe('I — thank you', () => {
  it('shows a feedback link only when a feedback page exists', () => {
    expect(T.thankYou('Clara', 'de', edition, SITE).text).not.toMatch(/https:\/\/.*feedback/i);
    expect(T.thankYou('Clara', 'de', edition, SITE, 'https://bolagio-residences.de/atelier/feedback').text).toContain('/atelier/feedback');
  });
});

describe('J — internal', () => {
  it('names the guest by initials only and links into Control', () => {
    const q: T.EmailEnquiry = { id: 'abcdef12-0000-4000-8000-000000000000', kind: 'corporate_atelier', groupSize: 20, preferredDate: null, name: 'Clara Beispiel', email: 'clara@example.invalid', phone: '+49 1', company: 'Beispiel GmbH', message: 'Geheim', locale: 'en' };
    const r = T.enquiryNotification(q, SITE);
    for (const part of [r.subject, r.html, r.text]) {
      expect(part).not.toContain('Clara Beispiel');
      expect(part).not.toContain('clara@example.invalid');
      expect(part).not.toContain('+49 1');
      expect(part).not.toContain('Geheim');
    }
    expect(r.subject).toContain('C. B.');
    expect(r.text).toContain('/admin/atelier/enquiries');
    expect(r.text).toContain('Englisch');
  });

  it('order review links to the order in Control and explains the reason', () => {
    const r = T.orderReview('ATL-1', 'capacity_lost_after_hold', SITE);
    expect(r.text).toContain('/admin/atelier/orders/ATL-1');
    expect(r.text).not.toMatch(/: capacity_lost_after_hold$/m);
  });
});
