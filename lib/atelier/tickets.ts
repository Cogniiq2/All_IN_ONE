import 'server-only';
import { atelierConfig } from './config';
import { PREVIEW_TICKET_STATES, previewTicketRecord, type PreviewTicketState } from './preview';
import { ticketRecordForOrder } from './repository';
import { verifyTicketToken } from './ticket-link';

export { TICKET_PAGE_HEADERS } from './ticket-link';
import { toTicketPageView, type TicketPageView } from './ticket-view';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * Resolving /atelier/tickets/[token] — one function for the page and the
 * calendar file, so both answer identically.
 *
 *   "demo"        → the labelled demonstration order, ONLY while the
 *                   Atelier staging preview is on (APP_ENV ≠ production and
 *                   no Atelier database). Everywhere else: not found.
 *   a real token  → verified in constant time with ATELIER_TICKET_LINK_SECRET
 *                   (lib/atelier/ticket-link.ts), then the LIVE order read
 *                   with the service role.
 *
 * Every failure is the same `null` — no secret configured (fail closed, never
 * an unsigned fallback), a malformed or forged token, no database, an unknown
 * order, an order without tickets, a database error — so the response never
 * tells a guesser which step refused. A forged token costs one HMAC and no
 * database read; there is nothing to learn from the timing of that.
 * ══════════════════════════════════════════════════════════════════════════
 */

export const DEMO_TICKET_TOKEN = 'demo';

export function demoTicketState(raw: unknown): PreviewTicketState {
  return (PREVIEW_TICKET_STATES as readonly string[]).includes(String(raw)) ? (raw as PreviewTicketState) : 'valid';
}

export async function resolveTicketPage(token: string, options: { demoState?: unknown; now?: Date } = {}): Promise<TicketPageView | null> {
  const config = atelierConfig();
  if (token === DEMO_TICKET_TOKEN) {
    if (!config.preview) return null;
    return toTicketPageView(previewTicketRecord(demoTicketState(options.demoState), options.now), true);
  }
  const secret = config.ticketLinkSecret;
  if (!secret) return null;
  const orderId = await verifyTicketToken(token, secret);
  if (!orderId) return null;
  if (!config.database.configured) return null;
  try {
    const record = await ticketRecordForOrder(orderId);
    return record ? toTicketPageView(record) : null;
  } catch (cause) {
    // Logged without the token or the order id; the guest sees not-found.
    console.error(JSON.stringify({ scope: 'atelier', event: 'ticket_page.read_failed', cause: cause instanceof Error ? cause.name : 'unknown' }));
    return null;
  }
}
