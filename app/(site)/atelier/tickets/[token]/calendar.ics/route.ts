/**
 * GET /atelier/tickets/[token]/calendar.ics — the evening as a calendar file.
 *
 * Same resolution as the ticket page (lib/atelier/tickets.ts): a valid signed
 * token and a live order, or the labelled demo while the staging preview is
 * on. Anything else is a plain 404. The file describes the EVENT only — no
 * name, email or ticket code (lib/atelier/ics.ts); its UID is stable per order,
 * so downloading it again after a change updates the entry, and a cancelled
 * evening (or an order without a usable ticket) is marked STATUS:CANCELLED.
 */
import { SITE_URL } from '@/lib/content/brand';
import { ticketPageUrl } from '@/lib/atelier/ticket-link';
import { TICKET_PAGE_HEADERS, resolveTicketPage } from '@/lib/atelier/tickets';
import { ticketIcs } from '@/lib/atelier/ticket-view';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request, { params }: { params: { token: string } }) {
  const query = new URL(request.url).searchParams;
  const view = await resolveTicketPage(params.token, { demoState: query.get('state') });
  if (!view) {
    return new Response('Not found', { status: 404, headers: { ...TICKET_PAGE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  const locale = query.get('lang') === 'en' ? 'en' : 'de';
  // The demo file links nowhere: there is no real page behind it.
  const pageUrl = view.demo ? undefined : ticketPageUrl(SITE_URL, params.token);
  return new Response(ticketIcs(view, pageUrl, new Date(), locale), {
    status: 200,
    headers: {
      ...TICKET_PAGE_HEADERS,
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="bolagio-atelier-${view.orderNumber.toLowerCase()}.ics"`,
    },
  });
}
