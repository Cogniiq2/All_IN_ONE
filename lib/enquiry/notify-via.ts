/**
 * ══════════════════════════════════════════════════════════════════════════
 * Who notifies the team about a website enquiry — and acknowledges the guest.
 *
 *   BOLAGIO_ENQUIRY_NOTIFY_VIA = n8n (default) | app
 *
 *   n8n  today's behaviour, unchanged: the enquiry is posted to the n8n
 *        workflow, which mails the team. The two ledger deliveries are
 *        recorded `skipped` (bolagio_enquiry_record reads `details.notify_via`),
 *        so the application sender never mails the team a second time.
 *   app  the application sender (lib/email/enquiry-sender.ts, scheduler job
 *        `mail.outbox`) sends the guest acknowledgement and the team
 *        notification from the ledger, and n8n is NOT called — unless the
 *        ledger could not record the enquiry, when n8n is the fallback so no
 *        lead is lost.
 *
 * Never both by default: exactly one path mails the team for one enquiry.
 * Anything other than the exact value `app` means n8n.
 * ══════════════════════════════════════════════════════════════════════════
 */

export type EnquiryNotifyVia = 'app' | 'n8n';

export function enquiryNotifyVia(source: Readonly<Record<string, string | undefined>> = process.env): EnquiryNotifyVia {
  return source.BOLAGIO_ENQUIRY_NOTIFY_VIA?.trim() === 'app' ? 'app' : 'n8n';
}
