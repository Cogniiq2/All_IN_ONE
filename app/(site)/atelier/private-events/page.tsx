import { PrivateEventsView } from '@/components/atelier/atelier-pages';
import { loadAtelierPublic } from '@/lib/atelier/public';
import { atelierMetadata } from '@/lib/atelier/seo';

export const dynamic = 'force-dynamic';

export const metadata = atelierMetadata(
  '/atelier/private-events',
  'Private & Firmenabende — BoLaGio Atelier, Bayreuth',
  'Das Atelier in der Galerie 26 exklusiv für Ihre Gruppe: Geburtstag, Teamabend oder Firmenevent in Bayreuth. Unverbindlich anfragen.',
);

export default async function AtelierPrivateEventsPage() {
  return <PrivateEventsView data={await loadAtelierPublic()} />;
}
