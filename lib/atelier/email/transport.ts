import 'server-only';
import { recipientAllowed, sendViaResend, type OutgoingMail, type SendResult } from '@/lib/email/transport';
import type { AtelierConfig } from '../config';

/**
 * Email transport for the Atelier — the generic Resend transport
 * (lib/email/transport.ts) called with the Atelier's OWN configuration:
 * ATELIER_RESEND_API_KEY, ATELIER_EMAIL_FROM, ATELIER_EMAIL_REPLY_TO and the
 * staging recipient allowlist. No credential is shared with the core.
 *
 * `disabled` (default) sends nothing and says so — the outbox row waits,
 * never "sent". Sender address and domain come only from ATELIER_EMAIL_FROM:
 * no default is invented. A 2xx is "accepted", never "delivered".
 */
export type { OutgoingMail, SendResult };
export { recipientAllowed };

export function sendEmail(email: AtelierConfig['email'], mail: OutgoingMail, environment?: string, fetchImpl?: typeof fetch): Promise<SendResult> {
  return sendViaResend(
    {
      transport: email.transport,
      resendApiKey: email.resendApiKey,
      from: email.from,
      replyTo: email.replyTo,
      // config.ts honours the simulator on APP_ENV=local only.
      simulatorUrl: email.simulatorUrl,
      allowedRecipients: email.allowedRecipients,
      environment,
    },
    { ...mail, tags: { division: 'atelier', ...mail.tags } },
    fetchImpl,
  );
}
