import { JsonLd } from '@/components/shared/json-ld';
import { EventsView } from '@/components/atelier/atelier-pages';
import { loadAtelierPublic } from '@/lib/atelier/public';
import { atelierMetadata, eventJsonLd } from '@/lib/atelier/seo';

export const dynamic = 'force-dynamic';

export const metadata = atelierMetadata(
  '/atelier/events',
  'Termine — BoLaGio Atelier, Bayreuth',
  'Alle kommenden Atelier-Abende in der Galerie 26, Bayreuth: Atelier Session und Atelier After Dark, mit Preis und freien Plätzen.',
);

export default async function AtelierEventsPage() {
  const data = await loadAtelierPublic();
  return (
    <>
      {data.editions.map((e) => <JsonLd key={e.id} data={eventJsonLd(e, { salesOpen: data.salesOpen })} />)}
      <EventsView data={data} />
    </>
  );
}
