import 'server-only';
import { timingSafeEqual } from 'node:crypto';
import { atelierConfig } from './config';
import type { AtelierExpiredHolds } from '@/lib/platform/schema';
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

export interface ExpiredHolds {
  /** Orders expired by this run. */
  expired: number;
  /** Evenings that got seats back — their waitlists are told next (D-7). */
  editionIds: string[];
}

/** PostgREST PGRST202 / Postgres 42883: the function of migration 20261217120000 is not deployed yet. */
function missingFunction(message: string): boolean {
  return /PGRST202|42883|could not find the function|does not exist/i.test(message);
}

/**
 * Expire holds nobody completed, and say which evenings got seats back
 * (`atelier.expire_stale_holds_by_edition`). On a database that does not
 * have that function yet, the older count-only function still expires the
 * holds — nobody is notified then, exactly as before.
 */
export async function expireStaleHolds(): Promise<ExpiredHolds> {
  const db = atelierDb();
  const { data, error } = await db.rpc('expire_stale_holds_by_edition');
  if (!error) {
    const rows = (data ?? []) as AtelierExpiredHolds[];
    return { expired: rows.reduce((n, r) => n + Number(r.orders ?? 0), 0), editionIds: rows.map((r) => r.edition_id) };
  }
  if (!missingFunction(`${error.code ?? ''} ${error.message}`)) throw new Error(error.message);
  const legacy = await db.rpc('expire_stale_holds');
  if (legacy.error) throw new Error(legacy.error.message);
  return { expired: Number(legacy.data ?? 0), editionIds: [] };
}
