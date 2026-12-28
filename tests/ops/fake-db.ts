/**
 * A recording stand-in for the PostgREST client, narrowed to what lib/ops
 * calls. Every write is recorded as { table, op, values, filters }; reads
 * answer from `rows[table]`. `failOn` makes one table's writes return an error.
 */

import type { OpsDb } from '@/lib/ops/db';

export interface Recorded {
  table: string;
  op: 'insert' | 'upsert' | 'update';
  values: unknown;
  filters: Array<[string, string, unknown]>;
}

export function fakeDb(options: { rows?: Record<string, unknown[]>; failOn?: string[]; readError?: string[] } = {}) {
  const writes: Recorded[] = [];
  const fail = (table: string) => (options.failOn?.includes(table) ? { error: { code: 'XX000', message: 'forced' } } : { error: null });

  function chain(result: () => unknown, onFilter?: (f: [string, string, unknown]) => void) {
    const c: Record<string, unknown> = {};
    for (const m of ['eq', 'is', 'in', 'order', 'limit', 'gte', 'lt', 'neq']) {
      c[m] = (col: string, val: unknown) => {
        onFilter?.([m, col, val]);
        return c;
      };
    }
    c.maybeSingle = () => Promise.resolve(result());
    c.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve(result()).then(resolve, reject);
    return c;
  }

  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const db: OpsDb = {
    rpc(name: string, args: Record<string, unknown>) {
      calls.push({ name, args });
      return Promise.resolve(options.failOn?.includes(name) ? { data: null, error: { code: 'XX000', message: 'forced' } } : { data: true, error: null });
    },
    from(table: string) {
      return {
        insert(values: object | object[]) {
          writes.push({ table, op: 'insert', values, filters: [] });
          return Promise.resolve(fail(table));
        },
        upsert(values: object | object[]) {
          writes.push({ table, op: 'upsert', values, filters: [] });
          return Promise.resolve(fail(table));
        },
        select() {
          const filters: Array<[string, string, unknown]> = [];
          return chain(
            () => {
              if (options.readError?.includes(table)) return { data: null, error: { code: 'XX000' } };
              let data = (options.rows?.[table] ?? []) as Array<Record<string, unknown>>;
              for (const [m, col, val] of filters) if (m === 'eq') data = data.filter((r) => r[col] === val);
              return { data: filters.some(([m]) => m === 'eq') ? (data[0] ?? null) : data, error: null };
            },
            (f) => filters.push(f)
          );
        },
        update(values: Record<string, unknown>) {
          const rec: Recorded = { table, op: 'update', values, filters: [] };
          writes.push(rec);
          return chain(() => fail(table), (f) => rec.filters.push(f));
        },
      };
    },
  };
  return { db, writes, calls };
}
