import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CheckoutView } from '@/components/atelier/atelier-pages';
import { loadAtelierPublic } from '@/lib/atelier/public';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Plätze buchen — BoLaGio Atelier', robots: { index: false, follow: false } };

export default async function AtelierCheckoutPage({ params }: { params: { slug: string } }) {
  const data = await loadAtelierPublic();
  const edition = data.editions.find((e) => e.slug === params.slug);
  if (!edition) notFound();
  return <CheckoutView edition={edition} salesOpen={data.salesOpen} termsHref={data.termsHref} preview={data.preview} />;
}
