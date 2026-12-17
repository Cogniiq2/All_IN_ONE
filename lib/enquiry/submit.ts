import type { EnquiryKind } from '@/lib/enquiry/website';
import { ENQUIRY_REFERENCE } from '@/lib/enquiry/ledger';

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
/**
 * The reference a guest can quote: the ledger's `ENQ-XXXX-XXXX`. Without the ledger the server
 * answers with an internal id, which is not shown (it is nothing a person can read back to us).
 */
export function guestReference(reference: string | undefined): string | undefined {
  return reference && ENQUIRY_REFERENCE.test(reference) ? reference : undefined;
}

/** sessionStorage key set when the preview Worker answered `preview` (nothing was sent). */
export const PREVIEW_SUBMISSION_KEY = 'bolagio:preview-submission';
const PREVIEW_SUBMISSION_TTL_MS = 30 * 60_000;

function markPreviewSubmission(preview: boolean): void {
  try {
    if (preview) window.sessionStorage.setItem(PREVIEW_SUBMISSION_KEY, String(Date.now()));
    else window.sessionStorage.removeItem(PREVIEW_SUBMISSION_KEY);
  } catch {
    /* storage refused: the thank-you page simply shows no preview note */
  }
}

/** True on a thank-you page reached from a preview submission in this tab within 30 minutes. */
export function wasPreviewSubmission(now: number = Date.now()): boolean {
  try {
    const at = Number(window.sessionStorage.getItem(PREVIEW_SUBMISSION_KEY));
    return Number.isFinite(at) && at > 0 && now >= at && now - at <= PREVIEW_SUBMISSION_TTL_MS;
  } catch {
    return false;
  }
}

/**
 * `preview` comes only from the preview Worker (APP_ENV=preview): the form was valid, nothing
 * was sent or stored. Forms treat it like an accepted submission so the journey can be
 * reviewed; the thank-you page then says it was a preview (wasPreviewSubmission).
 */
export async function submitEnquiry(kind: EnquiryKind, body: Record<string, unknown>): Promise<{ status: 'delivered' | 'duplicate' | 'preview'; reference: string }> {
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
  if (response.ok && a && (a.status === 'delivered' || a.status === 'duplicate' || a.status === 'preview') && typeof a.reference === 'string' && a.reference) {
    markPreviewSubmission(a.status === 'preview');
    return { status: a.status, reference: a.reference };
  }
  throw new EnquiryNotSent(typeof a?.status === 'string' ? a.status : `http_${response.status}`);
}
