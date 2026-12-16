/**
 * ══════════════════════════════════════════════════════════════════════════
 * LOAD STATES for the operations-platform screens (enquiries, incidents,
 * inbound events, communications, Atelier orders, automation center).
 *
 * The screens read tables that the 20261217 migrations add. On a database
 * those migrations have not reached, PostgREST answers "relation does not
 * exist" — and that is not an outage and not an empty inbox. It is an honest
 * fourth state: **awaiting infrastructure**. A screen renders it as such,
 * never as an error page and never as "nothing here".
 *
 *   ok                       the data, with `demo: true` when it is synthetic
 *   awaiting_infrastructure  the table or function is not there yet
 *   unknown                  nothing to read on this deployment (unconfigured)
 *   error                    a real read failure; a sentence, never a DB body
 *
 * Pure and import-free, so tests and client components can use the types.
 * ══════════════════════════════════════════════════════════════════════════
 */

export type LoadState<T> =
  | { state: 'ok'; data: T; demo: boolean; loadedAt: string }
  | { state: 'awaiting_infrastructure'; what: string; loadedAt: string }
  | { state: 'unknown'; reason: string; loadedAt: string }
  | { state: 'error'; error: string; loadedAt: string };

/** PostgREST / Postgres codes for "the relation or function is not there". */
export const MISSING_RELATION_CODES: readonly string[] = ['PGRST205', 'PGRST202', '42P01', '42883'];
/** …and for "the column is not there" (a table the migration extends). */
export const MISSING_COLUMN_CODES: readonly string[] = ['PGRST204', '42703'];

export function errorCodeOf(cause: unknown): string | null {
  if (cause && typeof cause === 'object' && 'code' in cause) {
    const code = (cause as { code: unknown }).code;
    return typeof code === 'string' && code.length > 0 ? code : null;
  }
  return null;
}

export function isMissingRelation(cause: unknown): boolean {
  const code = errorCodeOf(cause);
  return code !== null && MISSING_RELATION_CODES.includes(code);
}

export function isMissingColumn(cause: unknown): boolean {
  const code = errorCodeOf(cause);
  return code !== null && MISSING_COLUMN_CODES.includes(code);
}

/** True when the cause means "this part of the schema has not been applied". */
export function isMissingInfrastructure(cause: unknown): boolean {
  return isMissingRelation(cause) || isMissingColumn(cause);
}

export function loaded<T>(data: T, demo: boolean, now: Date = new Date()): LoadState<T> {
  return { state: 'ok', data, demo, loadedAt: now.toISOString() };
}

export function awaiting<T>(what: string, now: Date = new Date()): LoadState<T> {
  return { state: 'awaiting_infrastructure', what, loadedAt: now.toISOString() };
}

export function unknownState<T>(reason: string, now: Date = new Date()): LoadState<T> {
  return { state: 'unknown', reason, loadedAt: now.toISOString() };
}

/**
 * A caught read failure → a state. Missing schema is `awaiting_infrastructure`
 * (naming `what` is missing); anything else is an `error` with a sentence that
 * carries at most a code — never the database's message, which can quote data.
 */
export function fromFailure<T>(cause: unknown, what: string, now: Date = new Date()): LoadState<T> {
  if (isMissingInfrastructure(cause)) return awaiting(what, now);
  const code = errorCodeOf(cause);
  const error = code === '42501' ? 'The database refused the read (permissions).' : code ? `The data could not be loaded (code ${code}).` : 'The data could not be loaded.';
  return { state: 'error', error, loadedAt: now.toISOString() };
}

/** Throw a Supabase-style `{ error }` so `fromFailure` can classify it. */
export function orThrow<T>(result: { data: T | null; error: unknown }): T {
  if (result.error) throw result.error;
  return result.data as T;
}
