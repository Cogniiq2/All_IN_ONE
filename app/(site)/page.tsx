import type { Metadata } from 'next';
import { HomePageClient } from './home-client';
import { pageMetadata } from '@/lib/content/page-metadata';

/**
 * No LocalBusiness rating schema and no FAQ schema here any more: both
 * previously carried invented figures (9.4/10 from 48 reviews, five
 * apartments, guaranteed free garage parking, a 15-minute drive to the
 * Festspielhaus). The organisation schema in app/layout.tsx now carries only
 * verified facts.
 */
export const metadata: Metadata = pageMetadata({
  absoluteTitle: true,
  title: 'BoLaGio — Familiengeführte Apartments in Bayreuth',
  description:
    'Apartments in der Bayreuther Innenstadt, geführt von der Familie, der sie gehören. Direkt anfragen — persönlich bestätigt, ohne Plattform dazwischen. Ausgewählte Objekte auch zur regulären Vermietung.',
  path: '',
});

export default function HomePage() {
  return <HomePageClient />;
}
