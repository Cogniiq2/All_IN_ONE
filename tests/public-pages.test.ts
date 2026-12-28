/**
 * What a shared link, a search engine and a browser cache are told about the
 * public pages: each page's own words and URL, an apartment's own photograph, the
 * right verb for the open path, and nothing about one guest's booking.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Metadata } from 'next';
import robots from '@/app/robots';
import sitemap from '@/app/sitemap';
import { metadata as home } from '@/app/(site)/page';
import { metadata as list } from '@/app/(site)/apartments/page';
import { metadata as direct } from '@/app/(site)/book-direct/page';
import { metadata as faq } from '@/app/(site)/faq/page';
import { metadata as contact } from '@/app/(site)/contact/page';
import { generateMetadata } from '@/app/(site)/apartments/[slug]/page';
import { metadata as returned } from '@/app/(site)/booking/return/page';
import { getApartmentSchema } from '@/components/shared/json-ld';
import { apartments } from '@/lib/content/apartments';
import { SITE_URL } from '@/lib/content/brand';
import { APARTMENT_SHARE_IMAGES, SHARE_IMAGE } from '@/lib/content/media';
import { ONLINE_BOOKING, soldOnline, stayWords } from '@/lib/content/stay-path';

const ROOT = join(__dirname, '..');
const og = (m: Metadata) => m.openGraph as { title: string; url: string; description: string; images: { url: string }[] };

describe('what a shared link shows', () => {
  it.each([
    ['', home], ['/apartments', list], ['/book-direct', direct], ['/faq', faq], ['/contact', contact],
  ] as const)('%s carries its own title, words and URL everywhere', (path, metadata) => {
    expect(metadata.alternates?.canonical).toBe(`${SITE_URL}${path}`);
    expect(og(metadata).url).toBe(`${SITE_URL}${path}`);
    expect(og(metadata).description).toBe(metadata.description);
    expect((metadata.twitter as { title: string }).title).toBe(og(metadata).title);
  });

  it('shows an apartment by its own photograph, and one without photographs by the brand image', () => {
    for (const apartment of apartments) {
      const metadata = generateMetadata({ params: { slug: apartment.slug } });
      const expected = APARTMENT_SHARE_IMAGES[apartment.slug] ?? SHARE_IMAGE;
      expect(og(metadata).images[0].url, apartment.slug).toBe(expected.url);
      expect(og(metadata).title).toBe(apartment.name.de);
      if (apartment.status !== 'available') expect(metadata.robots).toEqual({ index: false, follow: true });
    }
  });

  it('has a 1200 × 630 file behind every apartment image', () => {
    for (const image of Object.values(APARTMENT_SHARE_IMAGES)) {
      const file = readFileSync(join(ROOT, 'public', image.url));
      let i = 2;
      while (!(file[i] === 0xff && [0xc0, 0xc1, 0xc2].includes(file[i + 1]))) i += 2 + file.readUInt16BE(i + 2);
      expect([file.readUInt16BE(i + 7), file.readUInt16BE(i + 5)]).toEqual([image.width, image.height]);
    }
  });
});

describe('structured data says only what is verified', () => {
  it('describes an apartment without price, offer, rating or availability', () => {
    const json = JSON.stringify(getApartmentSchema({ name: 'A', slug: 'a', description: 'b', image: '/x.webp', maxGuests: 4 }));
    expect(json).toContain(`${SITE_URL}/x.webp`);
    expect(json).toContain('"maxValue":4');
    expect(json).not.toMatch(/price|offers|rating|review|availability/i);
  });
});

describe('the verb of the open path', () => {
  it('asks for an enquiry while nothing is sold online', () => {
    expect(ONLINE_BOOKING).toEqual([]);
    for (const { slug } of apartments) {
      expect(soldOnline(slug)).toBe(false);
      expect(stayWords(slug).cta).toEqual({ de: 'Direkt anfragen', en: 'Enquire directly' });
    }
    for (const m of [home, list, direct, faq, contact]) expect(`${m.description}`).not.toMatch(/direkt buchen|jetzt buchen/i);
  });

  it('has no hard-wired "Jetzt buchen" outside the one place that decides', () => {
    for (const file of ['components/ui-kit/cta.tsx', 'components/units/unit-card.tsx', 'components/units/unit-detail-modal.tsx', 'components/enquiry/enquiry-dialog.tsx', 'components/layout/navbar.tsx', 'components/home/hero.tsx']) {
      const code = readFileSync(join(ROOT, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(code, file).not.toMatch(/Jetzt buchen|Book now|Ansehen & buchen/);
    }
  });
});

describe('one guest’s booking pages', () => {
  const rules = robots().rules as { disallow: string[] }[];

  it('answer noindex and are fetchable, so that the noindex is seen', () => {
    expect(returned.robots).toMatchObject({ index: false, follow: false });
    expect(rules[0].disallow.some((path) => '/booking/return'.startsWith(path))).toBe(false);
    expect(sitemap().some((entry) => /\/(booking|thank-you|guest|admin|api)(\/|$)/.test(entry.url))).toBe(false);
  });

  it('are never stored, never indexed, and never pass their address on', async () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const config = require(join(ROOT, 'next.config.js')) as { headers: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]> };
    const headers = await config.headers();
    for (const source of ['/booking/:path*', '/thank-you/:path*', '/guest/:path*']) {
      const found = Object.fromEntries(headers.find((h) => h.source === source)!.headers.map((h) => [h.key, h.value]));
      expect(found['Cache-Control']).toContain('no-store');
      expect(found['X-Robots-Tag']).toContain('noindex');
      expect(found['Referrer-Policy']).toBe('same-origin');
    }
    expect(headers.some((h) => h.headers.some((x) => x.key === 'Strict-Transport-Security'))).toBe(true);
  });

});
