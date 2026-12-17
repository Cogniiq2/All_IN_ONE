import type { Metadata } from 'next';
import { SITE_URL } from '@/lib/content/brand';
import { ATELIER_SITE } from './content';
import { deriveAvailability, schemaAvailability } from './availability';
import { ATELIER_VENUE } from './venue';
import type { PublicEdition } from './types';
import { SHARE_IMAGE } from '@/lib/content/media';

/** Metadata for an Atelier page: canonical, OG, and noindex until announced. */
export function atelierMetadata(path: string, title: string, description: string, opts: { index?: boolean } = {}): Metadata {
  const url = `${SITE_URL}${path}`;
  const index = ATELIER_SITE.announced && opts.index !== false;
  return {
    title,
    description,
    alternates: { canonical: url },
    robots: index ? { index: true, follow: true } : { index: false, follow: true },
    openGraph: { title, description, url, siteName: 'BoLaGio', locale: 'de_DE', type: 'website', images: [SHARE_IMAGE] },
  };
}

export function atelierPlace() {
  return {
    '@type': 'Place',
    name: ATELIER_VENUE.name,
    address: {
      '@type': 'PostalAddress',
      streetAddress: ATELIER_VENUE.street,
      postalCode: ATELIER_VENUE.postalCode,
      addressLocality: ATELIER_VENUE.city,
      addressCountry: ATELIER_VENUE.country,
    },
  };
}

/**
 * schema.org Event from REAL edition data. Images only when real (never
 * placeholders). `salesOpen` is the deployment's sales gate
 * (lib/atelier/public.ts): while it is closed the Event is published
 * without an Offer and without a remaining-seat count (A-30) — no search
 * engine is told a ticket is "InStock" that nobody can buy.
 */
export function eventJsonLd(e: PublicEdition, opts: { salesOpen: boolean }) {
  const url = `${SITE_URL}/atelier/events/${e.slug}`;
  const a = deriveAvailability(e, new Date(), undefined, { salesPermitted: opts.salesOpen });
  const availability = schemaAvailability(a);
  return {
    '@context': 'https://schema.org',
    '@type': 'Event',
    '@id': `${url}#event`,
    name: `${e.title.de} — BoLaGio Atelier`,
    description: e.description.de || undefined,
    startDate: e.startsAt,
    endDate: e.endsAt,
    doorTime: e.doorsAt,
    eventStatus: e.cancelled ? 'https://schema.org/EventCancelled' : 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: atelierPlace(),
    organizer: { '@type': 'Organization', name: ATELIER_VENUE.operator, url: SITE_URL },
    ...(e.hero && !e.hero.isPlaceholder ? { image: [e.hero.url.startsWith('/') ? `${SITE_URL}${e.hero.url}` : e.hero.url] } : {}),
    ...(e.people.length ? { performer: e.people.map((p) => ({ '@type': 'Person', name: p.name })) } : {}),
    maximumAttendeeCapacity: e.capacity,
    ...(availability
      ? {
          remainingAttendeeCapacity: a.remaining,
          offers: {
            '@type': 'Offer',
            url,
            price: (e.priceCents / 100).toFixed(2),
            priceCurrency: 'EUR',
            availability,
            ...(e.salesOpenAt ? { validFrom: e.salesOpenAt } : {}),
          },
        }
      : {}),
  };
}
