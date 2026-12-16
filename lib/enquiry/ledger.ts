/**
 * ══════════════════════════════════════════════════════════════════════════
 * The enquiry ledger, from the public enquiry routes' side.
 *
 * Residences (/api/enquiry) and Galerie 26 (/api/gallery/enquiry) record every
 * valid enquiry in `bolagio_enquiries` through `bolagio_enquiry_record(p)`
 * BEFORE n8n is called, so a lead survives an n8n outage. The function is
 * idempotent on `dedupe_key` and queues the `enquiry_ack` / `enquiry_notify`
 * deliveries itself (supabase/migrations/20261217120000_operations_platform.sql).
 *
 *   recorded     → the ENQ- reference goes to the visitor, the ledger id is the
 *                  n8n payload id (n8n requires a uuid there)
 *   unavailable  → Supabase not configured, or the schema is not deployed yet
 *                  (PGRST202 / PGRST205 / 42883 / 42P01): today's n8n-only path,
 *                  unchanged, plus one sanitised `enquiry.ledger_unavailable` log
 *   failed       → any other error: n8n is still attempted, responses keep their
 *                  shape, one sanitised `enquiry.ledger_failed` log
 *
 * Logs carry no personal data: division, kind, reason and a Postgres/PostgREST
 * code only — never the message, the payload or an address.
 * ══════════════════════════════════════════════════════════════════════════
 */
import type { EnquiryDivision, EnquiryRecordInput } from '@/lib/platform/schema';

export type LedgerOutcome =
  | { state: 'recorded'; enquiryId: string; reference: string; created: boolean }
  | { state: 'unavailable'; reason: 'not_configured' | 'missing_schema' }
  | { state: 'failed'; code: string };

export type LedgerRecorder = (input: EnquiryRecordInput) => Promise<LedgerOutcome>;

/** The one method used: `supabase.rpc(name, args)`. */
export interface RpcClient {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
}

export const ENQUIRY_REFERENCE = /^ENQ-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Function or table not deployed: PostgREST schema cache (PGRST202/205) or Postgres (42883/42P01). */
const MISSING_SCHEMA_CODES = new Set(['PGRST202', 'PGRST205', '42883', '42P01']);

function errorCode(error: unknown): string {
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
  // Only a code-shaped value is ever logged.
  return typeof code === 'string' && /^[A-Z0-9]{2,10}$/.test(code) ? code : 'other';
}

export function isMissingSchema(error: unknown): boolean {
  return MISSING_SCHEMA_CODES.has(errorCode(error));
}

/** One line, no line breaks, ≤ 300 chars — the column's CHECK. */
export function summaryLine(parts: Array<string | null | undefined>): string {
  return parts
    .filter((p): p is string => typeof p === 'string' && p.trim() !== '')
    .join(' · ')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

/** Plain text only: anything tag-shaped is removed before it reaches the ledger. */
export function plain(v: string | null | undefined): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/<[^>]*>/g, '').trim();
  return s || null;
}

export function logLedger(event: 'enquiry.ledger_unavailable' | 'enquiry.ledger_failed', fields: { division: EnquiryDivision; kind: string; reason: string }) {
  console.warn(JSON.stringify({ scope: 'enquiry', event, division: fields.division, kind: fields.kind.slice(0, 40), reason: fields.reason }));
}

/**
 * The recorder the routes inject. `client` is null when Supabase is not configured.
 * Never throws: every failure is an outcome, so n8n is always still attempted.
 */
export function enquiryLedger(client: RpcClient | null): LedgerRecorder {
  return async (input) => {
    const kind = input.kind;
    if (!client) {
      logLedger('enquiry.ledger_unavailable', { division: input.division, kind, reason: 'not_configured' });
      return { state: 'unavailable', reason: 'not_configured' };
    }
    let data: unknown;
    let error: unknown;
    try {
      ({ data, error } = await client.rpc('bolagio_enquiry_record', { p: input }));
    } catch (e) {
      error = e;
    }
    if (error) {
      if (isMissingSchema(error)) {
        logLedger('enquiry.ledger_unavailable', { division: input.division, kind, reason: errorCode(error) });
        return { state: 'unavailable', reason: 'missing_schema' };
      }
      const code = errorCode(error);
      logLedger('enquiry.ledger_failed', { division: input.division, kind, reason: code });
      return { state: 'failed', code };
    }
    const row = (Array.isArray(data) ? data[0] : data) as { enquiry_id?: unknown; reference?: unknown; created?: unknown } | null | undefined;
    if (!row || typeof row.enquiry_id !== 'string' || !UUID.test(row.enquiry_id) || typeof row.reference !== 'string' || !ENQUIRY_REFERENCE.test(row.reference)) {
      logLedger('enquiry.ledger_failed', { division: input.division, kind, reason: 'bad_response' });
      return { state: 'failed', code: 'bad_response' };
    }
    return { state: 'recorded', enquiryId: row.enquiry_id, reference: row.reference, created: row.created !== false };
  };
}
