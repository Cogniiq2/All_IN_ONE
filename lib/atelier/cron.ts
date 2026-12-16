import 'server-only';
import { timingSafeEqual } from 'node:crypto';
import { atelierConfig } from './config';
import { atelierDb } from './db';

export function authorisedCron(request: Request): boolean {
  const secret = atelierConfig().cronSecret;
  const header = request.headers.get('authorization') ?? '';
  if (!secret || secret.length < 32 || !header.startsWith('Bearer ')) return false;
  const a = Buffer.from(header.slice(7));
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Paid orders whose evening starts in 20–28 h and have no reminder yet →
 * outbox. One statement in the database (atelier.queue_reminders): the
 * order is stamped and its email queued together, so a crash between the
 * two can no longer stamp an order whose reminder was never queued, and an
 * order with no valid ticket (partially refunded included) is reminded only
 * while it still holds a seat (A-15).
 */
export async function queueReminders(now = new Date()): Promise<number> {
  const from = new Date(now.getTime() + 20 * 3_600_000).toISOString();
  const to = new Date(now.getTime() + 28 * 3_600_000).toISOString();
  const { data, error } = await atelierDb().rpc('queue_reminders', { p_from: from, p_to: to });
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

export async function expireStaleHolds(): Promise<number> {
  const { data, error } = await atelierDb().rpc('expire_stale_holds');
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}
