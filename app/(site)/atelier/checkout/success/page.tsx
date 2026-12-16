import type { Metadata } from 'next';
import { SuccessView } from '@/components/atelier/atelier-pages';
import { atelierConfig } from '@/lib/atelier/config';
import { atelierCopy as C } from '@/lib/atelier/content';
import { isAtelierDbConfigured } from '@/lib/atelier/db';
import { orderBySession } from '@/lib/atelier/repository';
import { successStateFor, type SuccessState } from '@/lib/atelier/success';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Buchung — BoLaGio Atelier', robots: { index: false, follow: false } };

/**
 * The page Stripe returns to. It shows what the DATABASE says — tickets only
 * once the verified webhook has issued them. Returning here proves nothing.
 */
export default async function AtelierSuccessPage({ searchParams }: { searchParams: { session_id?: string; preview?: string; edition?: string; quantity?: string } }) {
  // Staging preview: every state of this page, with demonstration values. No lookup, no order.
  if (atelierConfig().preview && typeof searchParams.preview === 'string') {
    const edition = typeof searchParams.edition === 'string' && /^[a-z0-9][a-z0-9-]{2,80}$/.test(searchParams.edition) ? searchParams.edition : null;
    const quantity = Math.min(6, Math.max(1, Number.parseInt(searchParams.quantity ?? '1', 10) || 1));
    const ref = 'ATL-DEMO-0000';
    const preview: SuccessState =
      searchParams.preview === 'pending' ? { kind: 'pending', orderNumber: ref }
      : searchParams.preview === 'review' ? { kind: 'review', orderNumber: ref }
      : searchParams.preview === 'unknown' ? { kind: 'unknown' }
      : { kind: 'paid', orderNumber: ref, email: C.preview.demoEmail, quantity, editionSlug: edition };
    return <SuccessView state={preview} preview={{ edition }} />;
  }
  let state: SuccessState = { kind: 'unknown' };
  const sessionId = typeof searchParams.session_id === 'string' ? searchParams.session_id : '';
  if (sessionId && isAtelierDbConfigured()) {
    try {
      state = successStateFor(await orderBySession(sessionId));
    } catch {
      state = { kind: 'unknown' };
    }
  }
  return <SuccessView state={state} />;
}
