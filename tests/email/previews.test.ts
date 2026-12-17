/**
 * Every email the platform sends, rendered from EMAIL_PREVIEWS in every
 * locale it is sent in, checked against the email contract (05 §7.4):
 * one h1, a hidden preheader, color-scheme metas, a lang attribute, a table
 * no wider than 600px, no script, no holes (undefined/null/NaN), every fact
 * value present in the plain-text part, the legal footer in both parts.
 */

import { describe, expect, it } from 'vitest';
import { EMAIL_PREVIEWS } from '@/lib/email/previews';
import { MESSAGE_KINDS } from '@/lib/messaging/templates';
import { LIFECYCLE_KINDS } from '@/lib/messaging/lifecycle';
import { GALLERY_ENQUIRY_KINDS, RESIDENCE_ENQUIRY_KINDS } from '@/lib/email/templates/enquiry';

const decode = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

/** The values of the fact rows, read from the HTML value cells (class="fv"). */
function factValues(html: string): string[] {
  const out: string[] = [];
  const re = /<td class="fv"[^>]*>([\s\S]*?)<\/td>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const parts = m[1].split(/<br>/);
    for (const part of parts) {
      const text = decode(part.replace(/<[^>]+>/g, '')).replace(/^(bisher|previously) /, '').trim();
      if (text) out.push(text);
    }
  }
  return out;
}

const cases = EMAIL_PREVIEWS.flatMap((p) => p.locales.map((l) => [p.id, l, p] as const));

describe('EMAIL_PREVIEWS coverage', () => {
  const ids = new Set(EMAIL_PREVIEWS.map((p) => p.id));

  it('has unique ids', () => {
    expect(ids.size).toBe(EMAIL_PREVIEWS.length);
  });

  it('covers every Atelier email kind A–J and every refund variant', () => {
    for (const id of [
      'atelier.order_confirmation',
      'atelier.payment_received_pending',
      'atelier.reminder',
      'atelier.enquiry_receipt',
      'atelier.waitlist_joined',
      'atelier.waitlist_opening',
      'atelier.waitlist_next_evening',
      'atelier.schedule_change',
      'atelier.event_cancelled',
      'atelier.cancellation_accepted.refund',
      'atelier.cancellation_accepted.no_refund',
      'atelier.refund_pending',
      'atelier.refund_confirmation.full',
      'atelier.refund_confirmation.partial',
      'atelier.refund_failed',
      'atelier.thank_you',
      'atelier.internal.enquiry',
      'atelier.internal.corporate_enquiry',
      'atelier.internal.order_review',
      'atelier.internal.alert',
    ]) {
      expect(ids.has(id), id).toBe(true);
    }
  });

  it('covers every Residences message and lifecycle kind', () => {
    for (const k of MESSAGE_KINDS) expect(ids.has(`residences.${k}`), k).toBe(true);
    for (const k of LIFECYCLE_KINDS) expect(ids.has(`residences.lifecycle.${k}`), k).toBe(true);
  });

  it('covers every enquiry kind, guest and team', () => {
    for (const k of [...RESIDENCE_ENQUIRY_KINDS, ...GALLERY_ENQUIRY_KINDS]) {
      expect(ids.has(`enquiry.acknowledgement.${k}`), k).toBe(true);
      expect(ids.has(`enquiry.notification.${k}`), k).toBe(true);
    }
  });

  it('guest mail is bilingual, internal mail German', () => {
    for (const p of EMAIL_PREVIEWS) {
      if (p.audience === 'guest') expect(p.locales).toEqual(['de', 'en']);
      else expect(p.locales).toEqual(['de']);
    }
  });
});

describe.each(cases)('%s (%s)', (_id, locale, preview) => {
  const r = preview.render(locale);
  const lang = preview.audience === 'internal' ? 'de' : locale;

  it('has a subject without line breaks, exclamation marks or emoji', () => {
    expect(r.subject.length).toBeGreaterThan(5);
    expect(r.subject).not.toMatch(/[\r\n!]/);
    expect(r.subject).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it('is a complete HTML document with lang, color-scheme and a hidden preheader', () => {
    expect(r.html).toMatch(/^<!DOCTYPE html>/i);
    expect(r.html).toContain(`<html lang="${lang}"`);
    expect(r.html).toContain('<meta name="color-scheme" content="light dark"');
    expect(r.html).toContain('<meta name="supported-color-schemes" content="light dark"');
    expect(r.html).toMatch(/<div[^>]*style="display:none[^"]*"[^>]*>[^<]{3,}/);
  });

  it('has exactly one h1', () => {
    expect(r.html.match(/<h1[\s>]/g)?.length).toBe(1);
  });

  it('has no script, no tracking pixel, no hole', () => {
    expect(r.html).not.toMatch(/<script/i);
    expect(r.html).not.toMatch(/width="1"\s+height="1"/);
    for (const part of [r.html, r.text, r.subject]) {
      expect(part).not.toMatch(/\bundefined\b|\bnull\b|\bNaN\b|\[object Object\]|\{\{/);
    }
  });

  it('never lays out wider than 600px', () => {
    // The <style> block holds the mobile breakpoint (max-width:620px), a viewport query, not a layout width.
    const body = r.html.replace(/<style>[\s\S]*?<\/style>/, '');
    const widths = Array.from(body.matchAll(/width="(\d+)"/g)).map((m) => Number(m[1]));
    const cssWidths = Array.from(body.matchAll(/(?:max-)?width:\s*(\d+)px/g)).map((m) => Number(m[1]));
    for (const w of [...widths, ...cssWidths]) expect(w).toBeLessThanOrEqual(600);
    expect(r.html).toContain('role="presentation"');
  });

  it('carries every fact value in the plain-text part', () => {
    const facts = factValues(r.html);
    if (!preview.id.startsWith('atelier.thank_you')) expect(facts.length).toBeGreaterThan(0);
    for (const v of facts) expect(r.text, v).toContain(v);
  });

  it('has the legal footer in both parts and links only over https/mailto/tel', () => {
    for (const part of [r.html, decode(r.text)]) {
      expect(part).toContain('BoLaGio GmbH');
      expect(part).toContain('95444 Bayreuth');
      expect(part).toContain('HRB 8783');
    }
    expect(r.text).toMatch(/\/datenschutz/);
    expect(r.text).toMatch(/\/impressum/);
    for (const m of Array.from(r.html.matchAll(/href="([^"]+)"/g))) expect(m[1]).toMatch(/^(https:|mailto:|tel:)/);
  });

  it('is marked as a preview with demo data only', () => {
    expect(r.html).toMatch(/Vorschau|Preview/);
    expect(r.text).toMatch(/Vorschau|Preview/);
  });

  if (preview.audience === 'internal') {
    it('internal mail names the guest by initials only — no address, no message', () => {
      for (const part of [r.html, r.text]) {
        expect(part).not.toContain('clara.beispiel@example.invalid');
        expect(part).not.toContain('Clara Beispiel');
        expect(part).not.toContain('Beispielnachricht');
      }
    });
  }
});
