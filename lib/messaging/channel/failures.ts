import { ProviderError } from '@/lib/integrations/provider';
import type { SendFailure } from '@/lib/messaging/channel/runner';

/**
 * How a failed POST /bookings/messages is read. Only answers that prove
 * Beds24 did not process the request may lead to an automatic retry:
 *
 *   refused    a 4xx (or success:false): read and refused; not retried
 *   not_sent   429 rate limit, or 401/403 after a fresh token: never processed; retried
 *   uncertain  timeout, dropped connection, 5xx, 408/409, unreadable body —
 *              the message may have reached the guest. Reconciled, never resent.
 */
export function classifyChannelSendFailure(cause: unknown): SendFailure {
  if (!(cause instanceof ProviderError)) return 'uncertain';
  if (cause.code === 'rejected') return 'refused';
  const status = cause.meta?.status;
  if (status === 429 || status === 401 || status === 403) return 'not_sent';
  return 'uncertain';
}
