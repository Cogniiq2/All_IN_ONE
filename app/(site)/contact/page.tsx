import type { Metadata } from 'next';
import { SITE_URL, brand, contact } from '@/lib/content/brand';
import { pageMetadata } from '@/lib/content/page-metadata';
import { JsonLd, getBreadcrumbSchema } from '@/components/shared/json-ld';
import ContactClient from './contact-client';

export const metadata: Metadata = pageMetadata({
  title: 'Kontakt',
  description:
    'Direkt Kontakt zur Familie hinter BoLaGio in Bayreuth — per Anfrageformular, WhatsApp oder Telefon. Keine Verwaltung, kein Callcenter dazwischen.',
  path: '/contact',
});

/**
 * ContactPage schema.
 *
 * Carries only what is verified in lib/content/brand.ts: the phone number and
 * the street-level address, and the official company email when set. The
 * street is published without a house number, matching the rest of the site.
 */
const contactSchema = {
  '@context': 'https://schema.org',
  '@type': 'ContactPage',
  '@id': `${SITE_URL}/contact`,
  url: `${SITE_URL}/contact`,
  inLanguage: 'de-DE',
  about: {
    '@type': 'LodgingBusiness',
    name: brand.name,
    url: SITE_URL,
    telephone: contact.phone.replace(/\s/g, ''),
    ...(contact.email ? { email: contact.email } : {}),
    address: {
      '@type': 'PostalAddress',
      streetAddress: contact.street,
      addressLocality: brand.city,
      addressRegion: 'Bayern',
      postalCode: contact.postalCode,
      addressCountry: 'DE',
    },
    availableLanguage: ['German', 'English'],
  },
};

export default function ContactPage() {
  return (
    <>
      <JsonLd data={contactSchema} />
      <JsonLd
        data={getBreadcrumbSchema([
          { name: 'Start', url: SITE_URL },
          { name: 'Kontakt', url: `${SITE_URL}/contact` },
        ])}
      />
      <ContactClient />
    </>
  );
}
