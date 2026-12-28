/**
 * ══════════════════════════════════════════════════════════════════════════
 * Who writes to a booking guest.
 *
 *   BOLAGIO_GUEST_MAIL = app   the application sends every guest message itself
 *                              (lib/messaging/guest-sender.ts, job `mail.outbox`)
 *                              and the n8n path is refused: `prepare` answers
 *                              409 and an unfiltered outbox claim serves only
 *                              the staff events.
 *   anything else (default)    the application sends nothing. The events wait.
 *
 * One owner per message, decided in one place. Turning it on is an owner
 * decision, taken after the sender domain is verified and the templates are
 * approved (docs/guest-messaging.md).
 * ══════════════════════════════════════════════════════════════════════════
 */

export type GuestMailOwner = 'app' | 'n8n';

export function guestMailOwner(source: Readonly<Record<string, string | undefined>> = process.env): GuestMailOwner {
  return source.BOLAGIO_GUEST_MAIL?.trim() === 'app' ? 'app' : 'n8n';
}
