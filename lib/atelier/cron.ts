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

/** Paid orders whose evening starts in 20–28 h and have no reminder yet → outbox. */
export async function queueReminders(now = new Date()): Promise<number> {
  const db = atelierDb();
  const from = new Date(now.getTime() + 20 * 3_600_000).toISOString();
  const to = new Date(now.getTime() + 28 * 3_600_000).toISOString();
  const { data: editions, error } = await db.from('editions').select('id').eq('status', 'published').gte('starts_at', from).lte('starts_at', to);
  if (error) throw new Error(error.message);
  const ids = (editions ?? []).map((e: { id: string }) => e.id);
  if (ids.length === 0) return 0;
  const { data: orders, error: e2 } = await db.from('orders').select('id').in('edition_id', ids).eq('status', 'paid').is('reminder_sent_at', null);
  if (e2) throw new Error(e2.message);
  let n = 0;
  for (const o of (orders ?? []) as { id: string }[]) {
    const { error: e3 } = await db.from('email_outbox').upsert(
      { dedupe_key: `reminder:${o.id}`, kind: 'reminder', order_id: o.id },
      { onConflict: 'dedupe_key', ignoreDuplicates: true },
    );
    if (e3) throw new Error(e3.message);
    await db.from('orders').update({ reminder_sent_at: new Date().toISOString() }).eq('id', o.id);
    n += 1;
  }
  return n;
}

export async function expireStaleHolds(): Promise<number> {
  const { data, error } = await atelierDb().rpc('expire_stale_holds');
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}
