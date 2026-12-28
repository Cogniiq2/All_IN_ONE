/**
 * The smallest database surface the operations layer needs.
 *
 * `lib/ops` writes to TWO databases — the core project (`bolagio_*` tables)
 * and the Atelier's own project (schema `atelier`) — and must never choose
 * between them itself. The caller passes the client (and with it, the
 * project); this module only names the table. Both `supabaseAdmin()` and
 * `atelierDb()` satisfy the type structurally, and tests pass a fake.
 *
 * No `server-only`, no import: the scheduler, the preview and the tests use
 * these types without pulling a Supabase client into their bundle.
 */

export interface OpsDbError {
  code?: string;
  message?: string;
}

export interface OpsDbResult<T = unknown> {
  data?: T | null;
  error: OpsDbError | null;
}

/** A PostgREST-style query builder, narrowed to what lib/ops calls. */
export interface OpsQuery {
  insert(values: object | object[]): PromiseLike<OpsDbResult>;
  upsert(values: object | object[], options?: { onConflict?: string; ignoreDuplicates?: boolean }): PromiseLike<OpsDbResult>;
  // `any`: the filter chain (eq/is/order/limit/maybeSingle) is the client's own; lib/ops only awaits it.
  select(columns?: string, options?: Record<string, unknown>): any;
  update(values: Record<string, unknown>): any;
}

export interface OpsDb {
  from(table: string): OpsQuery;
  rpc(name: string, args: Record<string, unknown>): PromiseLike<OpsDbResult>;
}

/** Which project and which table. Built by the helpers below, never by hand at a call site. */
export interface OpsTarget {
  db: OpsDb;
  database: 'core' | 'atelier';
}

export const TABLES = {
  core: { events: 'bolagio_ops_events', heartbeats: 'bolagio_heartbeats', incidents: 'bolagio_incidents' },
  // The Atelier client is created with `db: { schema: 'atelier' }`, so names are unqualified.
  atelier: { events: 'ops_events', heartbeats: 'heartbeats', incidents: null },
} as const;

export function coreTarget(db: OpsDb): OpsTarget {
  return { db, database: 'core' };
}

export function atelierTarget(db: OpsDb): OpsTarget {
  return { db, database: 'atelier' };
}
