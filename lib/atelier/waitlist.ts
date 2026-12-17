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
 * Three moments call this: an evening is PUBLISHED, seats are given back by
 * Stripe (a checkout expired or failed, an order fully refunded), and the
 * cron expires holds nobody completed (`expire_stale_holds_by_edition`).
 * `atelier.notify_waitlist_batch` then does the fair part in ONE call:
 * published, on-sale, upcoming evenings only; k people per free seat (the
 * `waitlist.per_seat` setting, 3 by default); the evening's OWN list first,
 * oldest first, then — with what is left of the batch — the GENERAL ("next
 * evening") list, oldest first. Each person is marked notified and their
 * email queued together (`waitlist_opening`, or `waitlist_next_evening`
 * pointing at this evening). A general entry is told ONCE in all: it asked
 * about "the next evening", and repeated announcements would be advertising
 * nobody consented to; joining again re-arms it. No seat is held for anyone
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

/** D-7: three people per free seat, unless the operator set `waitlist.per_seat` (1–20). */
export const WAITLIST_PER_SEAT = 3;

/** The setting's value when it is a whole number in 1–20; the default otherwise (never fails). */
export function perSeatFrom(value: unknown): number {
  const n = typeof value === 'string' && /^\d{1,2}$/.test(value) ? Number(value) : value;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 20 ? n : WAITLIST_PER_SEAT;
}

export async function waitlistPerSeat(): Promise<number> {
  return perSeatFrom(await getSetting<unknown>('waitlist.per_seat').catch(() => null));
}

export type WaitlistTrigger = 'published' | 'seats_freed' | 'holds_expired';
export type WaitlistOutcome =
  | { outcome: 'notified'; notified: number; general: number; remaining: number }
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
      const batch = await notifyWaitlistBatch(editionId, await waitlistPerSeat());
      result =
        batch.length > 0
          ? { outcome: 'notified', notified: batch.length, general: batch.filter((b) => b.scope === 'general').length, remaining: batch[0].remaining }
          : { outcome: 'nobody' };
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

/**
 * After the cron expired stale holds: each evening that got seats back runs
 * its batch (same gates — never in preview, never while sales are closed,
 * on-sale evenings only). Sequential and best effort; never throws.
 */
export async function notifyWaitlistAfterExpiry(editionIds: readonly string[]): Promise<WaitlistOutcome[]> {
  const out: WaitlistOutcome[] = [];
  for (const id of Array.from(new Set(editionIds)).slice(0, 50)) {
    out.push(await notifyWaitlistOnChange(id, 'holds_expired'));
  }
  return out;
}
