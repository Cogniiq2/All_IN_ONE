/**
 * Residences guest mail as real HTML + full plain text. The booking
 * confirmation keeps its five contract-term fields in BOTH parts (§ 312f
 * Abs. 2 BGB, durable medium); lifecycle templates refuse to render with a
 * hole and say only what the provider has confirmed.
 */

import { describe, expect, it } from 'vitest';
import { renderMessageEmail } from '@/lib/messaging/email';
import { renderMessage, TemplateRenderError } from '@/lib/messaging/render';
import { isLifecycleKind, LIFECYCLE_KINDS, renderLifecycleEmail, type LifecycleInput } from '@/lib/messaging/lifecycle';
import { MESSAGE_KINDS } from '@/lib/messaging/templates';

const VARS = {
  firstName: 'Clara', reference: 'BLG-TEST01', unitName: 'Beispiel-Residenz', checkInDate: '10.03.2027', checkOutDate: '12.03.2027',
  checkInTime: '15:00', checkOutTime: '11:00', nights: 2, adults: 2, children: 0, totalAmount: '320,00 €', paidVia: 'per PayPal', balanceDue: '0,00 €', brandName: 'BoLaGio',
  contactEmail: 'kontakt@example.invalid', contactPhone: '+49 000 0000000', siteUrl: 'https://bolagio-residences.de',
  contractingParty: 'BoLaGio GmbH, Harburgerstraße 5, 95444 Bayreuth',
  cancellationPolicy: 'Kostenfreie Stornierung bis 14 Tage vor Anreise.\n\nDanach 50 %.',
  withdrawalNotice: 'Ein Widerrufsrecht besteht nicht (§ 312g Abs. 2 Nr. 9 BGB).',
  termsUrl: 'https://bolagio-residences.de/agb',
  privacyUrl: 'https://bolagio-residences.de/datenschutz',
};

describe('renderMessageEmail', () => {
  it.each(['de', 'en'] as const)('booking confirmation (%s) carries all five contract terms in HTML and text', (l) => {
    const m = renderMessageEmail('booking_confirmation', l, VARS);
    for (const part of [m.html, m.text]) {
      expect(part).toContain('BoLaGio GmbH, Harburgerstraße 5, 95444 Bayreuth');
      expect(part).toContain('Kostenfreie Stornierung bis 14 Tage vor Anreise.');
      expect(part).toContain('Danach 50 %.');
      expect(part).toContain('Ein Widerrufsrecht besteht nicht');
      expect(part).toContain('https://bolagio-residences.de/agb');
      expect(part).toContain('https://bolagio-residences.de/datenschutz');
    }
    expect(m.html).toContain(`<html lang="${l}"`);
  });

  it('keeps the subject, template id and version of the text renderer', () => {
    const text = renderMessage('booking_confirmation', 'de', VARS);
    const email = renderMessageEmail('booking_confirmation', 'de', VARS);
    expect(email.subject).toBe(text.subject);
    expect(email.templateId).toBe(text.templateId);
    expect(email.templateVersion).toBe(text.templateVersion);
  });

  it('refuses a confirmation without its terms — no HTML with a hole', () => {
    expect(() => renderMessageEmail('booking_confirmation', 'de', { ...VARS, withdrawalNotice: undefined })).toThrow(TemplateRenderError);
    expect(() => renderMessageEmail('booking_confirmation', 'en', { ...VARS, cancellationPolicy: '' })).toThrow(TemplateRenderError);
  });

  it.each(MESSAGE_KINDS)('%s renders both locales with the stay facts', (kind) => {
    for (const l of ['de', 'en'] as const) {
      const m = renderMessageEmail(kind, l, VARS);
      expect(m.html.match(/<h1[\s>]/g)).toHaveLength(1);
      expect(m.text).toContain('BLG-TEST01');
      expect(m.text).toContain('Beispiel-Residenz');
      expect(m.html + m.text).not.toMatch(/\bundefined\b|\bnull\b|NaN|\{\{/);
    }
  });

  it('names the provider that took the money and what is still owed', () => {
    const m = renderMessageEmail('booking_confirmation', 'de', { ...VARS, paidVia: 'online per Karte oder Wallet', balanceDue: '40,00 €' });
    for (const part of [m.html, m.text]) {
      expect(part).toContain('online per Karte oder Wallet');
      expect(part).toContain('40,00 €');
      expect(part).not.toContain('PayPal');
    }
    expect(() => renderMessageEmail('booking_confirmation', 'de', { ...VARS, paidVia: undefined })).toThrow(TemplateRenderError);
  });

  it('escapes guest-supplied values in the HTML', () => {
    const m = renderMessageEmail('checkin', 'de', { ...VARS, firstName: '<b>x</b>' });
    expect(m.html).not.toContain('<b>x</b>');
    expect(m.html).toContain('&lt;b&gt;x&lt;/b&gt;');
  });
});

const LC: LifecycleInput = {
  firstName: 'Clara', reference: 'BLG-TEST01', unitName: 'Beispiel-Residenz', checkInDate: '10.03.2027', checkOutDate: '12.03.2027',
  amount: '320,00 €', refundAmount: '320,00 €', holdUntil: '01.03.2027, 14:30 Uhr', refundDecision: 'refund',
};

describe('renderLifecycleEmail', () => {
  it('knows its kinds', () => {
    for (const k of LIFECYCLE_KINDS) expect(isLifecycleKind(k)).toBe(true);
    expect(isLifecycleKind('booking_confirmation')).toBe(false);
  });

  it.each(LIFECYCLE_KINDS)('%s renders both locales', (kind) => {
    for (const l of ['de', 'en'] as const) {
      const r = renderLifecycleEmail(kind, l, LC);
      expect(r.kind).toBe(kind);
      expect(r.text).toContain('BLG-TEST01');
      expect(r.html.match(/<h1[\s>]/g)).toHaveLength(1);
      expect(r.subject).not.toContain('!');
    }
  });

  it('refuses to render without the variables a kind needs', () => {
    expect(() => renderLifecycleEmail('payment_pending', 'de', { ...LC, holdUntil: undefined })).toThrow(TemplateRenderError);
    expect(() => renderLifecycleEmail('refund_completed', 'de', { ...LC, refundAmount: ' ' })).toThrow(TemplateRenderError);
    expect(() => renderLifecycleEmail('cancellation_confirmed', 'de', { ...LC, refundAmount: undefined })).toThrow(TemplateRenderError);
    expect(() => renderLifecycleEmail('hold_expired', 'de', { ...LC, reference: '' })).toThrow(TemplateRenderError);
  });

  it('payment pending never calls the booking confirmed', () => {
    const r = renderLifecycleEmail('payment_pending', 'de', LC);
    expect(r.text).toContain('noch nicht bestätigt');
    expect(r.text).not.toMatch(/Ihre Buchung ist bestätigt/);
  });

  it('hold expired says "nothing charged" only when the provider confirmed it', () => {
    expect(renderLifecycleEmail('hold_expired', 'de', { ...LC, noChargeConfirmed: true }).text).toContain('Es wurde nichts berechnet.');
    expect(renderLifecycleEmail('hold_expired', 'de', { ...LC, noChargeConfirmed: undefined }).text).not.toContain('nichts berechnet');
  });

  it('initiated is not completed; only refund_completed says the money went back', () => {
    const initiated = renderLifecycleEmail('refund_initiated', 'de', LC).text;
    expect(initiated).toContain('veranlasst');
    expect(initiated).not.toMatch(/erstattet\./);
    expect(renderLifecycleEmail('refund_completed', 'de', LC).text).toMatch(/erstattet\./);
    const cancelled = renderLifecycleEmail('cancellation_confirmed', 'de', LC).text;
    expect(cancelled).toContain('veranlassen wir');
    expect(renderLifecycleEmail('cancellation_confirmed', 'de', { ...LC, refundDecision: 'none' }).text).toContain('keine Erstattung vorgesehen');
  });
});
