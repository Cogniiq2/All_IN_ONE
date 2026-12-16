/** POST /api/atelier/enquiry — private / corporate Atelier enquiry. Not a booking. */
import { atelierErrorResponse, atelierJson, atelierRateLimit, readJsonBody } from '@/lib/atelier/http';
import { enquiryInput } from '@/lib/atelier/forms';
import { createPrivateEnquiry, enqueueEmail } from '@/lib/atelier/repository';
import { isAtelierDbConfigured } from '@/lib/atelier/db';
import { deliverPendingEmails } from '@/lib/atelier/email/outbox';
import { AtelierError } from '@/lib/atelier/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    atelierRateLimit(request, 'atelier-enquiry', 4, 60_000);
    if (!isAtelierDbConfigured()) throw new AtelierError('unavailable');
    const parsed = enquiryInput.safeParse(await readJsonBody(request, 12_000));
    if (!parsed.success) throw new AtelierError('invalid_input');
    const d = parsed.data;
    const id = await createPrivateEnquiry({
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
    await enqueueEmail(`enquiry_receipt:${id}`, 'enquiry_receipt', { refId: id });
    await enqueueEmail(`enquiry_notification:${id}`, 'enquiry_notification', { refId: id });
    await deliverPendingEmails({ limit: 4 }).catch(() => undefined);
    return atelierJson({ ok: true });
  } catch (cause) {
    return atelierErrorResponse(cause, 'enquiry');
  }
}
