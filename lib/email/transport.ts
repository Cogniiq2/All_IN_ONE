/**
 * ══════════════════════════════════════════════════════════════════════════
 * RESEND TRANSPORT — generic, credential-free.
 *
 * Posts one message to Resend's HTTP API with plain fetch (no SDK) and
 * returns what the provider said. The CALLER supplies the configuration:
 * the Atelier passes its own key and sender (lib/atelier/config.ts), the
 * core passes its own (lib/email/config.ts). This module holds no secret
 * and reads no environment, so the two never share a credential.
 *
 *   - Idempotency-Key: the delivery row id → a retry after a lost response
 *     returns the original message id instead of sending twice (24 h window).
 *   - Tags: division / kind / env (Resend tag charset: [A-Za-z0-9_-]).
 *   - Header X-BoLaGio-Correlation: joins the mail to its order / booking.
 *   - Reply-To: per message, else the configured default.
 *   - Inline attachments: `content_id` → referenced as `cid:` in the HTML.
 *
 * A 2xx means ACCEPTED, nothing more. Delivery is learned from webhooks.
 * ══════════════════════════════════════════════════════════════════════════
 */

export interface MailAttachment {
  filename: string;
  /** base64 */
  content: string;
  contentId: string;
  contentType: string;
}

export interface OutgoingMail {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  attachments?: MailAttachment[];
  /** The delivery row id. */
  idempotencyKey: string;
  tags?: { division?: string; kind?: string };
  correlationId?: string;
}

export interface ResendTransportConfig {
  /** 'disabled' sends nothing and says so; the row waits. */
  transport: 'resend' | 'disabled';
  resendApiKey?: string;
  from?: string;
  replyTo?: string;
  /** Local test stack only (a Resend-shaped simulator). */
  simulatorUrl?: string;
  /** Outside production: the only reachable recipients. null = unrestricted. */
  allowedRecipients: string[] | null;
  /** Environment tag (local | preview | staging | production). */
  environment?: string;
}

export type SendResult =
  | { accepted: true; providerMessageId: string | null }
  | { accepted: false; reason: string; retry: boolean };

/** Exact addresses or "@domain" entries; case-insensitive; no subdomain wildcarding. */
export function recipientAllowed(allowed: string[] | null, to: string): boolean {
  if (allowed === null) return true;
  const addr = to.trim().toLowerCase();
  const at = addr.lastIndexOf('@');
  if (at < 1) return false;
  return allowed.some((entry) => (entry.startsWith('@') ? addr.slice(at) === entry : addr === entry));
}

function tagValue(v: string): string {
  return v.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 256);
}

/** Header values must not carry CR/LF (header injection). */
function headerValue(v: string): string {
  return v.replace(/[\r\n]+/g, ' ').slice(0, 200);
}

export const RESEND_API = 'https://api.resend.com';

/** Statuses worth retrying: rate limit, server errors, and configuration faults an operator can fix (401/403). */
function retryable(status: number): boolean {
  return status === 429 || status >= 500 || status === 401 || status === 403 || status === 408;
}

export async function sendViaResend(config: ResendTransportConfig, mail: OutgoingMail, fetchImpl: typeof fetch = fetch): Promise<SendResult> {
  if (config.transport !== 'resend') return { accepted: false, reason: 'transport_disabled', retry: true };
  if (!config.resendApiKey || !config.from) return { accepted: false, reason: 'transport_not_configured', retry: true };
  if (!recipientAllowed(config.allowedRecipients, mail.to)) return { accepted: false, reason: 'recipient_not_allowed', retry: false };

  const tags = [
    mail.tags?.division ? { name: 'division', value: tagValue(mail.tags.division) } : null,
    mail.tags?.kind ? { name: 'kind', value: tagValue(mail.tags.kind) } : null,
    config.environment ? { name: 'env', value: tagValue(config.environment) } : null,
  ].filter((t): t is { name: string; value: string } => t !== null);

  const replyTo = mail.replyTo ?? config.replyTo;
  let res: Response;
  try {
    res = await fetchImpl(`${config.simulatorUrl ?? RESEND_API}/emails`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${config.resendApiKey}`,
        'content-type': 'application/json',
        'idempotency-key': headerValue(mail.idempotencyKey),
      },
      body: JSON.stringify({
        from: config.from,
        to: [mail.to],
        subject: headerValue(mail.subject),
        html: mail.html,
        text: mail.text,
        ...(replyTo ? { reply_to: replyTo } : {}),
        ...(tags.length ? { tags } : {}),
        ...(mail.correlationId ? { headers: { 'X-BoLaGio-Correlation': headerValue(mail.correlationId) } } : {}),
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
    // Timeout or network: the provider may have accepted it. The retry sends
    // the SAME idempotency key, so Resend answers with the original id.
    return { accepted: false, reason: 'network', retry: true };
  }
  if (res.ok) {
    const body = (await res.json().catch(() => ({}))) as { id?: unknown };
    return { accepted: true, providerMessageId: typeof body.id === 'string' && body.id ? body.id : null };
  }
  return { accepted: false, reason: `http_${res.status}`, retry: retryable(res.status) };
}
