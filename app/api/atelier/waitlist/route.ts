/** POST /api/atelier/waitlist — join the waiting list for an edition (or for "the next one"). */
import { atelierErrorResponse, atelierJson, atelierRateLimit, readJsonBody } from '@/lib/atelier/http';
import { waitlistInput } from '@/lib/atelier/forms';
import { enqueueEmail, getPublicEdition, joinWaitlist } from '@/lib/atelier/repository';
import { isAtelierDbConfigured } from '@/lib/atelier/db';
import { deliverPendingEmails } from '@/lib/atelier/email/outbox';
import { AtelierError } from '@/lib/atelier/types';
import { TURNSTILE_ACTIONS, turnstileGate } from '@/lib/security/turnstile';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    atelierRateLimit(request, 'atelier-waitlist', 5, 60_000);
    // No database, no list: never accept data we cannot keep.
    if (!isAtelierDbConfigured()) throw new AtelierError('unavailable');
    const parsed = waitlistInput.safeParse(await readJsonBody(request));
    if (!parsed.success) throw new AtelierError('invalid_input');
    const d = parsed.data;
    // Turnstile only where TURNSTILE_SECRET_KEY is set; then fail closed (lib/security/turnstile.ts).
    if (!(await turnstileGate(d.turnstile, { action: TURNSTILE_ACTIONS.atelierWaitlist, request })).ok) throw new AtelierError('challenge_failed');
    let editionId: string | null = null;
    if (d.edition) {
      const edition = await getPublicEdition(d.edition, false);
      if (!edition) throw new AtelierError('edition_not_found');
      editionId = edition.id;
    }
    const r = await joinWaitlist({ editionId, name: d.name, email: d.email, quantity: d.quantity, locale: d.locale });
    if (r.created && r.id) {
      // A general entry joining again after it was told (D-7) is a new joining: its own confirmation.
      const key = r.rearmedAt ? `waitlist_joined:${r.id}:${Date.parse(r.rearmedAt)}` : `waitlist_joined:${r.id}`;
      await enqueueEmail(key, 'waitlist_joined', { refId: r.id });
      await deliverPendingEmails({ limit: 3 }).catch(() => undefined);
    }
    // Same answer either way: whether an address is already listed is not disclosed.
    return atelierJson({ ok: true });
  } catch (cause) {
    return atelierErrorResponse(cause, 'waitlist');
  }
}
