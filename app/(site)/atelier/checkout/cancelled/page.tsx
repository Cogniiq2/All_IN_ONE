import type { Metadata } from 'next';
import { CancelledView } from '@/components/atelier/atelier-pages';

export const metadata: Metadata = { title: 'Zahlung abgebrochen — BoLaGio Atelier', robots: { index: false, follow: false } };

export default function AtelierCancelledPage({ searchParams }: { searchParams: { edition?: string } }) {
  const edition = typeof searchParams.edition === 'string' && /^[a-z0-9][a-z0-9-]{2,80}$/.test(searchParams.edition) ? searchParams.edition : null;
  return <CancelledView edition={edition} />;
}
