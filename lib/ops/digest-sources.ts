import 'server-only';

/**
 * DIGEST FACTS — counts only, read from the ledgers for one window.
 *
 * Every section is read independently. A section that fails, times out or
 * has no table yet becomes `null`, and `buildDigest` names it under
 * `notMeasured` so a reader never mistakes "could not count" for "zero".
 *
 * Nothing personal is selected: the queries ask for `status` columns, counts
 * and edition titles (public copy). Guest names, emails and references are
 * never part of a select list here.
 *
 * Website enquiries for the residences are delivered to n8n and not stored in
 * the database (docs/website-enquiry.md), so `enquiries` is reported as not
 * measured rather than as zero.
 */

import { supabaseAdmin, isSupabaseConfigured } from '@/lib/supabase/server';
import { atelierConfig } from '@/lib/atelier/config';
import { atelierDb } from '@/lib/atelier/db';
import { PRIORITIES, type Priority } from './incidents';
import { overall } from './health';
import { collectLiveHealth } from './health-sources';
import { buildDigest, digestWindow, type Digest, type DigestInput, type DigestPeriod, type DigestWindow, type EditionSales } from './digest';

const TIMEOUT_MS = 3_000;
const ROW_CAP = 5_000;

async function bounded<T>(work: () => Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), TIMEOUT_MS);
      }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

type CountResult = { count: number | null; error: unknown };

function counted(result: CountResult): number {
  if (result.error || typeof result.count !== 'number') throw new Error('count_failed');
  return result.count;
}

async function bookings(w: DigestWindow): Promise<DigestInput['bookings']> {
  return bounded(async () => {
    const db = supabaseAdmin();
    const [created, confirmed, cancelled] = await Promise.all([
      db.from('bolagio_booking_intents').select('id', { count: 'exact', head: true }).gte('created_at', w.from).lt('created_at', w.to),
      db.from('bolagio_booking_intent_events').select('id', { count: 'exact', head: true }).eq('to_status', 'confirmed').gte('created_at', w.from).lt('created_at', w.to),
      db.from('bolagio_booking_intent_events').select('id', { count: 'exact', head: true }).eq('to_status', 'cancelled').gte('created_at', w.from).lt('created_at', w.to),
    ]);
    return { created: counted(created as CountResult), confirmed: counted(confirmed as CountResult), cancelled: counted(cancelled as CountResult) };
  });
}

async function incidents(w: DigestWindow): Promise<DigestInput['incidents']> {
  return bounded(async () => {
    const db = supabaseAdmin();
    const [opened, resolved, open] = await Promise.all([
      db.from('bolagio_incidents').select('id', { count: 'exact', head: true }).gte('opened_at', w.from).lt('opened_at', w.to),
      db.from('bolagio_incidents').select('id', { count: 'exact', head: true }).gte('resolved_at', w.from).lt('resolved_at', w.to),
      db.from('bolagio_incidents').select('priority').is('resolved_at', null).limit(ROW_CAP),
    ]);
    if (open.error) throw open.error;
    const byPriority: Partial<Record<Priority, number>> = {};
    for (const row of (open.data ?? []) as Array<{ priority?: string }>) {
      const p = row.priority as Priority;
      if ((PRIORITIES as readonly string[]).includes(p)) byPriority[p] = (byPriority[p] ?? 0) + 1;
    }
    return { opened: counted(opened as CountResult), resolved: counted(resolved as CountResult), open: byPriority };
  });
}

async function deliveries(w: DigestWindow): Promise<DigestInput['deliveries']> {
  return bounded(async () => {
    const { data, error } = await supabaseAdmin()
      .from('bolagio_message_deliveries')
      .select('status')
      .gte('created_at', w.from)
      .lt('created_at', w.to)
      .limit(ROW_CAP);
    if (error) throw error;
    const out: Record<string, number> = {};
    for (const row of (data ?? []) as Array<{ status?: string }>) {
      if (typeof row.status === 'string') out[row.status] = (out[row.status] ?? 0) + 1;
    }
    return out;
  });
}

/** Published editions starting in the next 30 days, with tickets sold and paid gross. */
async function editions(now: Date): Promise<EditionSales[] | null> {
  if (!atelierConfig().database.configured) return null;
  return bounded(async () => {
    const db = atelierDb();
    const until = new Date(now.getTime() + 30 * 86_400_000).toISOString();
    const { data: rows, error } = await db
      .from('editions')
      .select('id, title_de, starts_at, capacity')
      .eq('status', 'published')
      .gte('starts_at', now.toISOString())
      .lt('starts_at', until)
      .order('starts_at', { ascending: true })
      .limit(20);
    if (error) throw error;
    const list = (rows ?? []) as Array<{ id: string; title_de: string; starts_at: string; capacity: number }>;
    if (list.length === 0) return [];
    const ids = list.map((e) => e.id);
    const [tickets, orders] = await Promise.all([
      db.from('tickets').select('edition_id').in('edition_id', ids).neq('status', 'void').limit(ROW_CAP),
      db.from('orders').select('edition_id, total_cents, refunded_cents').in('edition_id', ids).in('status', ['paid', 'partially_refunded']).limit(ROW_CAP),
    ]);
    if (tickets.error) throw tickets.error;
    if (orders.error) throw orders.error;
    const sold = new Map<string, number>();
    for (const t of (tickets.data ?? []) as Array<{ edition_id: string }>) sold.set(t.edition_id, (sold.get(t.edition_id) ?? 0) + 1);
    const gross = new Map<string, number>();
    for (const o of (orders.data ?? []) as Array<{ edition_id: string; total_cents: number; refunded_cents: number }>) {
      gross.set(o.edition_id, (gross.get(o.edition_id) ?? 0) + Math.max(0, (o.total_cents ?? 0) - (o.refunded_cents ?? 0)));
    }
    return list.map((e) => ({ title: e.title_de, startsAt: e.starts_at, capacity: e.capacity, sold: sold.get(e.id) ?? 0, grossCents: gross.get(e.id) ?? 0 }));
  });
}

export async function gatherDigest(period: DigestPeriod, now: Date = new Date()): Promise<Digest> {
  const window = digestWindow(period, now);
  const core = isSupabaseConfigured();
  const [b, i, d, e, h] = await Promise.all([
    core ? bookings(window) : Promise.resolve(null),
    core ? incidents(window) : Promise.resolve(null),
    core ? deliveries(window) : Promise.resolve(null),
    editions(now),
    bounded(async () => overall(await collectLiveHealth(now))),
  ]);
  return buildDigest({ window, generatedAt: now, bookings: b, enquiries: null, editions: e, incidents: i, deliveries: d, health: h });
}
