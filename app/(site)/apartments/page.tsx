import type { Metadata } from 'next';
import { ApartmentsClient } from './apartments-client';
import { pageMetadata } from '@/lib/content/page-metadata';
import { apartments, bookableApartments } from '@/lib/content/apartments';

/**
 * The description counts the inventory rather than stating a number, so adding
 * an apartment cannot leave a stale figure in the search result. It names what
 * is bookable today and what is still in preparation separately — claiming all
 * of them are bookable would be untrue while the Opernstraße flats are being
 * renovated.
 */
const bookable = bookableApartments().length;
const inPreparation = apartments.length - bookable;

export const metadata: Metadata = pageMetadata({
  title: 'Apartments in Bayreuth',
  description:
    `${bookable} familiengeführte Apartments in der Bayreuther Innenstadt` +
    (inPreparation > 0 ? `, ${inPreparation} weitere in Vorbereitung` : '') +
    '. Direkt anfragen, persönlich bestätigt.',
  path: '/apartments',
});

export default function ApartmentsPage() {
  return <ApartmentsClient />;
}
