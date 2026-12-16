import { JsonLd, getFaqSchema } from '@/components/shared/json-ld';
import { FaqView } from '@/components/atelier/atelier-pages';
import { atelierFaq } from '@/lib/atelier/content';
import { atelierMetadata } from '@/lib/atelier/seo';

export const metadata = atelierMetadata('/atelier/faq', 'Häufige Fragen — BoLaGio Atelier', 'Antworten zu Ablauf, Tickets, Ort und privaten Abenden im BoLaGio Atelier in der Galerie 26, Bayreuth.');

export default function AtelierFaqPage() {
  return (
    <>
      <JsonLd data={getFaqSchema(atelierFaq.map((f) => ({ question: f.q.de, answer: f.a.de })))} />
      <FaqView />
    </>
  );
}
