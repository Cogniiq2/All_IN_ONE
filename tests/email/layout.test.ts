/**
 * The shared layout: escaping, link and image safety, structure, plain text.
 */

import { describe, expect, it } from 'vitest';
import { esc, renderEmail, safeHref, type EmailSpec } from '@/lib/email/layout';
import { orderConfirmation, waitlistJoined } from '@/lib/atelier/email/templates';
import { enquiryAcknowledgement, enquiryNotification } from '@/lib/email/templates/enquiry';

const EVIL = `<script>alert(1)</script>"><img src=x onerror=alert(2)> & 'Bobby'`;

const BASE: EmailSpec = {
  locale: 'de',
  division: 'atelier',
  preheader: 'Vorschautext',
  headline: 'Überschrift',
  greeting: 'Guten Tag Clara,',
  blocks: [{ type: 'section', body: ['Hallo.'] }],
  footerReason: 'Grund.',
};

describe('escaping', () => {
  it('escapes the five HTML metacharacters', () => {
    expect(esc(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  });

  it('renders a malicious value everywhere as inert text', () => {
    const { html, text } = renderEmail({
      ...BASE,
      preheader: EVIL,
      headline: EVIL,
      greeting: EVIL,
      title: EVIL,
      blocks: [
        { type: 'facts', label: EVIL, rows: [{ label: EVIL, value: EVIL, detail: EVIL, previous: EVIL }], footnote: EVIL },
        { type: 'section', label: EVIL, body: [EVIL, [{ strong: EVIL }, { muted: EVIL }, { text: EVIL, href: 'https://example.invalid/?q=<x>' }]], list: [EVIL] },
        { type: 'note', body: EVIL },
        { type: 'actions', primary: { label: EVIL, href: 'https://example.invalid' } },
      ],
      footerReason: EVIL,
      banner: EVIL,
    });
    expect(html).not.toContain('<script>');
    expect(html).not.toMatch(/<img src=x/);
    expect(html).not.toMatch(/<[^>]*\sonerror=/);
    expect(html).toContain('&lt;script&gt;');
    // Plain text carries the raw characters (it is not HTML).
    expect(text).toContain(EVIL);
  });

  it('escapes a guest name in real templates', () => {
    const r = waitlistJoined(EVIL, 'de', 'Abend', 'https://bolagio-residences.de');
    expect(r.html).not.toContain('<script>');
    const ack = enquiryAcknowledgement({ reference: 'ENQ-1', division: 'residences', kind: 'message', locale: 'de', name: EVIL, receivedAt: '2027-01-01T00:00:00Z' });
    expect(ack.html).not.toContain('<script>');
    const note = enquiryNotification({ reference: 'ENQ-1', division: 'residences', kind: 'message', locale: 'de', name: EVIL, email: 'x@example.invalid\r\nBcc: y@example.invalid', receivedAt: 'x' }, { environment: 'production', test: false });
    expect(note.html).not.toContain('<script>');
    expect(note.subject).not.toMatch(/[\r\n]/);
    // An address with a header-injection attempt is not used as Reply-To.
    expect(note.replyTo).toBeUndefined();
  });

  it('keeps the subject on one line', () => {
    const r = orderConfirmation(
      { orderNumber: 'ATL-1', firstName: 'A', lastName: 'B', email: 'a@example.invalid', quantity: 1, totalCents: 4900, vatRateBp: 1900, locale: 'de' },
      { title: 'Abend\r\nBcc: x', slug: 's', doorsAt: '2027-03-12T17:30:00Z', startsAt: '2027-03-12T18:00:00Z', endsAt: '2027-03-12T21:00:00Z', minimumAge: null },
      [],
      'https://bolagio-residences.de',
    );
    expect(r.subject).not.toMatch(/[\r\n]/);
  });
});

describe('links and images', () => {
  it('allows only https, mailto and tel', () => {
    expect(safeHref('https://example.invalid/a')).toBe('https://example.invalid/a');
    expect(safeHref('mailto:a@example.invalid')).toBe('mailto:a@example.invalid');
    expect(safeHref('tel:+49123')).toBe('tel:+49123');
    for (const bad of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', ' javascript:x', 'http://example.invalid', 'data:text/html,x', '/relative', '//proto.example']) {
      expect(safeHref(bad), bad).toBeNull();
    }
  });

  it('renders an unsafe link as plain text and drops an unsafe button', () => {
    const { html } = renderEmail({
      ...BASE,
      blocks: [
        { type: 'section', body: [[{ text: 'Klick', href: 'javascript:alert(1)' }]] },
        { type: 'actions', primary: { label: 'Los', href: 'javascript:alert(1)' } },
      ],
    });
    expect(html).not.toContain('javascript:');
    expect(html).toContain('Klick');
  });

  it('refuses unsafe ticket image sources', () => {
    const { html } = renderEmail({
      ...BASE,
      blocks: [
        {
          type: 'tickets',
          tickets: [
            { label: 'T1', code: 'AAAA', src: 'javascript:alert(1)', alt: 'qr' },
            { label: 'T2', code: 'BBBB', src: 'data:text/html;base64,PHNjcmlwdD4=', alt: 'qr' },
            { label: 'T3', code: 'CCCC', src: 'cid:ticket-3', alt: 'qr' },
          ],
        },
      ],
    });
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('data:text/html');
    expect(html).toContain('src="cid:ticket-3"');
    // The code is always shown, image or not.
    expect(html).toContain('AAAA');
    expect(html).toContain('BBBB');
  });
});

describe('structure', () => {
  it('pads the preheader so the body does not leak into the inbox preview', () => {
    const { html } = renderEmail({ ...BASE, preheader: 'Kurz' });
    expect(html).toMatch(/Kurz(&#847;&zwnj;&nbsp;){20,}/);
  });

  it('uses the division label and the Galerie accent', () => {
    expect(renderEmail({ ...BASE, division: 'galerie' }).html).toContain('Galerie 26');
    expect(renderEmail({ ...BASE, division: 'residences' }).text).toContain('BoLaGio Residences');
  });

  it('writes the plain text with a headline rule and the footer', () => {
    const { text } = renderEmail(BASE);
    expect(text).toContain('Überschrift\n===========');
    expect(text).toContain('Grund.');
    expect(text).toMatch(/Datenschutz: https:\/\/.+\/datenschutz/);
  });

  it('accepts several footer reasons', () => {
    const { html, text } = renderEmail({ ...BASE, footerReason: ['Erstens.', 'Zweitens.'] });
    for (const part of [html, text]) {
      expect(part).toContain('Erstens.');
      expect(part).toContain('Zweitens.');
    }
  });

  it('loads no remote resources besides the wordmark, and no tracking', () => {
    const { html } = renderEmail(BASE);
    const srcs = Array.from(html.matchAll(/src="([^"]+)"/g)).map((m) => m[1]);
    expect(srcs).toHaveLength(1);
    expect(srcs[0]).toMatch(/^https:\/\/.+\.(png|svg)$/);
    expect(html).not.toMatch(/utm_|tracking|beacon|width="1" height="1"/i);
  });
});
