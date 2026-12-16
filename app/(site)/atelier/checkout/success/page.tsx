import type { Metadata } from 'next';
import { SuccessView, type SuccessState } from '@/components/atelier/atelier-pages';
import { isAtelierDbConfigured } from '@/lib/atelier/db';
import { orderBySession } from '@/lib/atelier/repository';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Buchung — BoLaGio Atelier', robots: { index: false, follow: false } };

/** "a…@example.de": enough to recognise, not enough to leak if the URL is shared. */
function mask(email: string): string {
  const [user, domain] = email.split('@');
  return `${user.slice(0, 1)}…@${domain}`;
}

/**
 * The page Stripe returns to. It shows what the DATABASE says — tickets only
 * once the verified webhook has issued them. Returning here proves nothing.
 */
export default async function AtelierSuccessPage({ searchParams }: { searchParams: { session_id?: string } }) {
  let state: SuccessState = { kind: 'unknown' };
  const sessionId = typeof searchParams.session_id === 'string' ? searchParams.session_id : '';
  if (sessionId && isAtelierDbConfigured()) {
    try {
      const o = await orderBySession(sessionId);
      if (o) {
        if (o.status === 'paid' || o.status === 'partially_refunded') state = { kind: 'paid', orderNumber: o.order_number, email: mask(o.email), quantity: o.quantity, editionSlug: null };
        else if (o.status === 'requires_review') state = { kind: 'review', orderNumber: o.order_number };
        else if (o.status === 'pending' || o.status === 'expired') state = { kind: 'pending', orderNumber: o.order_number };
      }
    } catch {
      state = { kind: 'unknown' };
    }
  }
  return <SuccessView state={state} />;
}
