import type { EnquiryKind } from '@/lib/enquiry/website';

/** Same-origin endpoint; the n8n address and its credential stay on the server. */
export const WEBSITE_ENQUIRY_ENDPOINT = '/api/enquiry';

export class EnquiryNotSent extends Error {
  constructor(readonly status: string) {
    super(`Enquiry not sent: ${status}`);
    this.name = 'EnquiryNotSent';
  }
}

/**
 * Sends one enquiry and resolves only when the server reports it delivered (or already
 * delivered). Anything else — HTTP error, network failure, an unreadable or unexpected
 * answer — throws, so a form can never show its confirmation for an enquiry that did not
 * arrive. Resolves with the server's answer, which carries the reference.
 */
export async function submitEnquiry(kind: EnquiryKind, body: Record<string, unknown>): Promise<{ status: 'delivered' | 'duplicate'; reference: string }> {
  const response = await fetch(WEBSITE_ENQUIRY_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ ...body, kind }),
  });
  let answer: unknown;
  try {
    answer = await response.json();
  } catch {
    throw new EnquiryNotSent(`unreadable_${response.status}`);
  }
  const a = answer as { status?: unknown; reference?: unknown } | null;
  if (response.ok && a && (a.status === 'delivered' || a.status === 'duplicate') && typeof a.reference === 'string' && a.reference) {
    return { status: a.status, reference: a.reference };
  }
  throw new EnquiryNotSent(typeof a?.status === 'string' ? a.status : `http_${response.status}`);
}
