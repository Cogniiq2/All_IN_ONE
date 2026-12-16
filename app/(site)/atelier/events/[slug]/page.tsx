import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { JsonLd } from '@/components/shared/json-ld';
import { EditionView } from '@/components/atelier/atelier-pages';
import { loadAtelierPublic } from '@/lib/atelier/public';
import { atelierMetadata, eventJsonLd } from '@/lib/atelier/seo';
import { SITE_URL } from '@/lib/content/brand';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: { slug: string } }): Promise<Metadata> {
  const data = await loadAtelierPublic();
  const e = data.editions.find((x) => x.slug === params.slug);
  if (!e) return { title: 'BoLaGio Atelier', robots: { index: false } };
  const day = new Intl.DateTimeFormat('de-DE', { dateStyle: 'full', timeZone: 'Europe/Berlin' }).format(new Date(e.startsAt));
  return atelierMetadata(`/atelier/events/${e.slug}`, `${e.title.de} · ${day} — BoLaGio Atelier`, (e.description.de || `${e.title.de} in der Galerie 26, Bayreuth.`).slice(0, 160), { index: !e.cancelled });
}

export default async function AtelierEditionPage({ params }: { params: { slug: string } }) {
  const data = await loadAtelierPublic();
  const edition = data.editions.find((e) => e.slug === params.slug);
  if (!edition) notFound();
  return (
    <>
      <JsonLd data={eventJsonLd(edition, { salesOpen: data.salesOpen })} />
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'BoLaGio Atelier', item: `${SITE_URL}/atelier` },
            { '@type': 'ListItem', position: 2, name: 'Termine', item: `${SITE_URL}/atelier/events` },
            { '@type': 'ListItem', position: 3, name: edition.title.de, item: `${SITE_URL}/atelier/events/${edition.slug}` },
          ],
        }}
      />
      <EditionView edition={edition} data={data} />
    </>
  );
}
