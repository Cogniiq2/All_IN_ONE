/** POST /api/atelier/enquiry — private / corporate Atelier enquiry. Not a booking. */
import { atelierErrorResponse, atelierJson, atelierRateLimit, readJsonBody } from '@/lib/atelier/http';
import { enquiryInput } from '@/lib/atelier/forms';
import { recordPrivateEnquiry } from '@/lib/atelier/repository';
import { isAtelierDbConfigured } from '@/lib/atelier/db';
import { deliverPendingEmails } from '@/lib/atelier/email/outbox';
import { AtelierError } from '@/lib/atelier/types';
import { TURNSTILE_ACTIONS, turnstileGate } from '@/lib/security/turnstile';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    atelierRateLimit(request, 'atelier-enquiry', 4, 60_000);
    if (!isAtelierDbConfigured()) throw new AtelierError('unavailable');
    const parsed = enquiryInput.safeParse(await readJsonBody(request, 12_000));
    if (!parsed.success) throw new AtelierError('invalid_input');
    const d = parsed.data;
    // Turnstile only where TURNSTILE_SECRET_KEY is set; then fail closed (lib/security/turnstile.ts).
    if (!(await turnstileGate(d.turnstile, { action: TURNSTILE_ACTIONS.atelierEnquiry, request })).ok) throw new AtelierError('challenge_failed');
    // The enquiry and both emails are ONE transaction, idempotent per
    // submission (A-16): a retried POST neither duplicates the enquiry nor
    // queues its emails twice.
    await recordPrivateEnquiry({
      kind: d.kind,
      groupSize: d.groupSize,
      preferredDate: d.preferredDate || null,
      name: d.name,
      email: d.email,
      phone: d.phone || null,
      company: d.company || null,
      message: d.message ?? '',
      locale: d.locale,
    });
    await deliverPendingEmails({ limit: 4 }).catch(() => undefined);
    return atelierJson({ ok: true });
  } catch (cause) {
    return atelierErrorResponse(cause, 'enquiry');
  }
}
