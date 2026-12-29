import type { Metadata } from 'next';
import { FlightExperience } from '@/components/flight/flight-experience';
import { pageMetadata } from '@/lib/content/page-metadata';

/**
 * PREVIEW. A page of its own to judge the flight on, reached by its address
 * only: not linked, not in the sitemap, not indexed. When the owners approve
 * it, remove `robots`, add the route to app/sitemap.ts — or mount
 * <FlightExperience /> on the homepage in place of the hero.
 */
export const metadata: Metadata = {
  ...pageMetadata({
    title: 'Schulstraße 1 — zwei Apartments in der Bayreuther Innenstadt',
    description:
      'Vom Gehsteig bis ins Wohnzimmer: die beiden Design-Apartments in der Schulstraße 1 in Bayreuth, im zweiten Obergeschoss und unter dem Dach.',
    path: '/schulstrasse',
  }),
  robots: { index: false, follow: false },
};

export default function SchulstrassePage() {
  return <FlightExperience />;
}
