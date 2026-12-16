import 'server-only';
import { atelierConfig } from './config';
import { getSetting, notifyWaitlistBatch, orderByPaymentIntent, orderBySession } from './repository';
import { termsHref } from './terms';
import { AtelierError } from './types';
import type { FreedSeats } from './webhook';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * The waitlist when seats become free (A-12, policy D-7).
 *
 * Two moments call this: an evening is PUBLISHED, and seats are given back
 * (a hold released by an expired or failed checkout, an order fully
 * refunded). `atelier.notify_waitlist_batch` then does the fair part in ONE
 * statement: published, on-sale, upcoming evenings only; oldest entry first;
 * WAITLIST_PER_SEAT people per free seat; each person marked notified and
 * their `waitlist_opening` email queued together. No seat is held for anyone
 * — the first to book gets it (D-7).
 *
 * Never while sales are closed: an email saying "a seat is free" must lead
 * to a checkout that works, so the deployment's gate (ATELIER_SALES_ENABLED,
 * consistent configuration, published ticket conditions) is checked first.
 *
 * Best effort by design: the publish, the refund or the release has already
 * happened and is never undone or failed because of the waitlist. Every
 * outcome is returned (and logged without personal data) for the caller.
 * ══════════════════════════════════════════════════════════════════════════
 */

/** D-7: three people per free seat. */
export const WAITLIST_PER_SEAT = 3;

export type WaitlistTrigger = 'published' | 'seats_freed';
export type WaitlistOutcome =
  | { outcome: 'notified'; notified: number; remaining: number }
  | { outcome: 'nobody' }
  | { outcome: 'not_on_sale' }
  | { outcome: 'sales_closed' }
  | { outcome: 'no_database' }
  | { outcome: 'awaiting_schema' }
  | { outcome: 'failed' };

/** PostgREST PGRST202 / Postgres 42883: the function is not deployed yet (migration 20261217120000). */
function missingFunction(cause: unknown): boolean {
  const m = cause instanceof Error ? cause.message : String(cause);
  return /PGRST202|42883|could not find the function|function .*notify_waitlist_batch.* does not exist/i.test(m);
}

function log(trigger: WaitlistTrigger, outcome: WaitlistOutcome): void {
  console.info(JSON.stringify({ scope: 'atelier', event: 'waitlist.batch', trigger, ...outcome }));
}

export async function notifyWaitlistOnChange(editionId: string, trigger: WaitlistTrigger): Promise<WaitlistOutcome> {
  const config = atelierConfig();
  let result: WaitlistOutcome;
  if (!config.database.configured || config.preview) {
    result = { outcome: 'no_database' };
  } else if (!config.salesPermitted || termsHref(await getSetting<string>('sales.terms_url').catch(() => null)) === null) {
    result = { outcome: 'sales_closed' };
  } else {
    try {
      const batch = await notifyWaitlistBatch(editionId, WAITLIST_PER_SEAT);
      result = batch.length > 0 ? { outcome: 'notified', notified: batch.length, remaining: batch[0].remaining } : { outcome: 'nobody' };
    } catch (cause) {
      if (cause instanceof AtelierError && cause.code === 'not_on_sale') result = { outcome: 'not_on_sale' };
      else if (missingFunction(cause)) result = { outcome: 'awaiting_schema' };
      else {
        console.error(JSON.stringify({ scope: 'atelier', event: 'waitlist.batch_failed', trigger, cause: cause instanceof Error ? cause.name : 'unknown' }));
        result = { outcome: 'failed' };
      }
    }
  }
  log(trigger, result);
  return result;
}

/** After a Stripe event that gave seats back: find the evening, then notify. */
export async function notifyWaitlistForFreedSeats(freed: FreedSeats): Promise<WaitlistOutcome> {
  try {
    const order = 'sessionId' in freed ? await orderBySession(freed.sessionId) : await orderByPaymentIntent(freed.paymentIntent);
    if (!order) return { outcome: 'nobody' };
    return await notifyWaitlistOnChange(order.edition_id, 'seats_freed');
  } catch (cause) {
    console.error(JSON.stringify({ scope: 'atelier', event: 'waitlist.batch_failed', trigger: 'seats_freed', cause: cause instanceof Error ? cause.name : 'unknown' }));
    return { outcome: 'failed' };
  }
}
