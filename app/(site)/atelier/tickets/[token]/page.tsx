import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { TicketView } from '@/components/atelier/ticket-view';
import { atelierCopy as C } from '@/lib/atelier/content';
import { qrSvg } from '@/lib/atelier/email/qr';
import { demoTicketState, resolveTicketPage } from '@/lib/atelier/tickets';

/**
 * /atelier/tickets/[token] — the guest's signed ticket page (07 §7.3, D-6).
 *
 * Live on every request: the order, its tickets and the evening are read now,
 * so a refund or a cancellation shows from an old email. Only a usable ticket
 * carries a QR code. Not indexed, not in the sitemap, disallowed in robots.txt,
 * never cached, no Referer (middleware.ts sets the headers for the whole path,
 * including the not-found answer). Every failure is the site's ordinary 404.
 */
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export const metadata: Metadata = {
  title: C.ticket.metaTitle,
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: 'no-referrer',
};

export default async function AtelierTicketPage({ params, searchParams }: { params: { token: string }; searchParams: { state?: string } }) {
  const view = await resolveTicketPage(params.token, { demoState: searchParams.state });
  if (!view) notFound();
  const qr: Record<number, string> = {};
  for (const t of view.tickets) {
    if (t.scannable) qr[t.seq] = await qrSvg(t.code);
  }
  return <TicketView view={view} qr={qr} token={params.token} demoState={view.demo ? demoTicketState(searchParams.state) : null} />;
}
