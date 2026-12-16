import { VouchersView } from '@/components/atelier/atelier-pages';
import { atelierMetadata } from '@/lib/atelier/seo';

// Vouchers are DISABLED (spec §9): this page sells nothing and is not indexed.
export const metadata = atelierMetadata('/atelier/gutscheine', 'Gutscheine — BoLaGio Atelier', 'Atelier-Gutscheine sind noch nicht erhältlich.', { index: false });

export default function AtelierVouchersPage() {
  return <VouchersView />;
}
