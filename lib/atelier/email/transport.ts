import 'server-only';
import type { AtelierConfig } from '../config';

/**
 * Email transport for the Atelier. `disabled` (default) sends nothing and
 * says so — the outbox row stays pending, never "sent". `resend` posts to
 * Resend's HTTP API with plain fetch (no SDK) and an Idempotency-Key, so a
 * retry after an unanswered request cannot deliver twice within 24 h.
 *
 * Sender address and domain come only from ATELIER_EMAIL_FROM: no default
 * is invented. The domain must be verified at Resend (SPF/DKIM) by the owners.
 */
export interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  attachments?: { filename: string; content: string /* base64 */; contentId: string; contentType: string }[];
  idempotencyKey: string;
}

export type SendResult = { sent: true; providerId: string } | { sent: false; reason: string; retry: boolean };

/** Outside production only listed recipients may be reached (config.ts). */
export function recipientAllowed(allowed: string[] | null, to: string): boolean {
  if (allowed === null) return true;
  const addr = to.trim().toLowerCase();
  const at = addr.lastIndexOf('@');
  if (at < 1) return false;
  return allowed.some((entry) => (entry.startsWith('@') ? addr.slice(at) === entry : addr === entry));
}

export async function sendEmail(config: AtelierConfig['email'], mail: OutgoingEmail): Promise<SendResult> {
  if (config.transport !== 'resend') return { sent: false, reason: 'transport_disabled', retry: true };
  if (!config.resendApiKey || !config.from) return { sent: false, reason: 'transport_not_configured', retry: true };
  if (!recipientAllowed(config.allowedRecipients, mail.to)) return { sent: false, reason: 'recipient_not_allowed', retry: false };

  let res: Response;
  try {
    // config.ts honours the simulator on APP_ENV=local only.
    res = await fetch(`${config.simulatorUrl ?? 'https://api.resend.com'}/emails`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${config.resendApiKey}`,
        'content-type': 'application/json',
        'idempotency-key': mail.idempotencyKey,
      },
      body: JSON.stringify({
        from: config.from,
        to: [mail.to],
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
        ...(mail.replyTo || config.replyTo ? { reply_to: mail.replyTo ?? config.replyTo } : {}),
        ...(mail.attachments?.length
          ? {
              attachments: mail.attachments.map((a) => ({
                filename: a.filename,
                content: a.content,
                content_id: a.contentId,
                content_type: a.contentType,
              })),
            }
          : {}),
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return { sent: false, reason: 'network', retry: true };
  }
  if (res.ok) {
    const body = (await res.json().catch(() => ({}))) as { id?: string };
    return { sent: true, providerId: body.id ?? 'unknown' };
  }
  // 4xx other than 429 will not get better by retrying the same message.
  return { sent: false, reason: `http_${res.status}`, retry: res.status === 429 || res.status >= 500 };
}
