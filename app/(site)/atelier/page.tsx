import { JsonLd } from '@/components/shared/json-ld';
import { AtelierLanding } from '@/components/atelier/atelier-landing';
import { atelierCopy as C } from '@/lib/atelier/content';
import { loadAtelierPublic } from '@/lib/atelier/public';
import { atelierMetadata, eventJsonLd } from '@/lib/atelier/seo';

// Real availability on every request — never a cached seat count.
export const dynamic = 'force-dynamic';

export const metadata = atelierMetadata('/atelier', C.meta.title.de, C.meta.description.de);

export default async function AtelierPage() {
  const data = await loadAtelierPublic();
  return (
    <>
      {data.editions.slice(0, 6).map((e) => <JsonLd key={e.id} data={eventJsonLd(e, { salesOpen: data.salesOpen })} />)}
      <AtelierLanding data={data} />
    </>
  );
}
