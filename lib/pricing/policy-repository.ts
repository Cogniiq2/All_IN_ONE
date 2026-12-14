import 'server-only';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * DATA ACCESS for commercial policies (`bolagio_commercial_policies`).
 *
 * The lifecycle itself is enforced in PostgreSQL (20261214120000): a frozen
 * document once approved, legal transitions only, at most one active version
 * per family, history that cannot be deleted. Every write here is ALSO
 * conditional on the status the caller saw, so a stale admin screen gets
 * "nothing changed" instead of overwriting someone else's decision.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { supabaseAdmin } from '@/lib/supabase/server';
import { commercialPolicyEnabled } from '@/lib/booking/config';
import type { BookingLogger } from '@/lib/booking/logger';
import { policyDocumentSchema, type CommercialPolicy, type PolicyDocument } from '@/lib/pricing/commercial-policy';

export const POLICY_KEY = 'direct';

export type PolicyStatus = 'draft' | 'approved' | 'active' | 'suspended' | 'retired';

export interface PolicyRecord {
  id: string;
  policyKey: string;
  version: number;
  status: PolicyStatus;
  /** The stored document, validated. `null` when it no longer parses — never priced. */
  document: PolicyDocument | null;
  documentError: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  note: string | null;
  createdBy: string;
  createdAt: string;
  approvedBy: string | null;
  approvedAt: string | null;
  activatedBy: string | null;
  activatedAt: string | null;
  suspendedBy: string | null;
  suspendedAt: string | null;
  suspensionReason: string | null;
  retiredBy: string | null;
  retiredAt: string | null;
}

interface PolicyRow {
  id: string;
  policy_key: string;
  version: number;
  status: PolicyStatus;
  document: unknown;
  effective_from: string | null;
  effective_to: string | null;
  note: string | null;
  created_by: string;
  created_at: string;
  approved_by: string | null;
  approved_at: string | null;
  activated_by: string | null;
  activated_at: string | null;
  suspended_by: string | null;
  suspended_at: string | null;
  suspension_reason: string | null;
  retired_by: string | null;
  retired_at: string | null;
}

const COLUMNS =
  'id, policy_key, version, status, document, effective_from, effective_to, note, created_by, created_at,' +
  ' approved_by, approved_at, activated_by, activated_at, suspended_by, suspended_at, suspension_reason,' +
  ' retired_by, retired_at';

function toRecord(row: PolicyRow): PolicyRecord {
  const parsed = policyDocumentSchema.safeParse(row.document);
  return {
    id: row.id,
    policyKey: row.policy_key,
    version: row.version,
    status: row.status,
    document: parsed.success ? parsed.data : null,
    documentError: parsed.success ? null : parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
    note: row.note,
    createdBy: row.created_by,
    createdAt: row.created_at,
    approvedBy: row.approved_by,
    approvedAt: row.approved_at,
    activatedBy: row.activated_by,
    activatedAt: row.activated_at,
    suspendedBy: row.suspended_by,
    suspendedAt: row.suspended_at,
    suspensionReason: row.suspension_reason,
    retiredBy: row.retired_by,
    retiredAt: row.retired_at,
  };
}

/** Is an active record inside its effective window at `now`? */
export function inEffectiveWindow(record: Pick<PolicyRecord, 'effectiveFrom' | 'effectiveTo'>, now: Date): boolean {
  const t = now.getTime();
  if (record.effectiveFrom && t < Date.parse(record.effectiveFrom)) return false;
  if (record.effectiveTo && t >= Date.parse(record.effectiveTo)) return false;
  return true;
}

/* ── Pricing read ────────────────────────────────────────────────────── */

/**
 * The version that prices quotes right now, or null.
 *
 * Null when the deployment switch is off, no version is active, the active
 * version is outside its window, or its document does not validate. Every
 * null is the Beds24 offer unchanged — honest, never a guessed reduction.
 * A read failure (including the table not existing yet on a database the
 * migration has not reached) is logged and is also null.
 */
export async function loadPricingPolicy(
  logger?: BookingLogger,
  now: Date = new Date()
): Promise<CommercialPolicy | null> {
  if (!commercialPolicyEnabled()) return null;
  const { data, error } = await supabaseAdmin()
    .from('bolagio_commercial_policies')
    .select(COLUMNS)
    .eq('policy_key', POLICY_KEY)
    .eq('status', 'active')
    .maybeSingle();
  if (error) {
    // A database the migration has not reached yet is a known state, not an
    // incident: say so once per quote at warning level.
    const code = (error as { code?: string }).code;
    if (code === '42P01' || code === 'PGRST205') logger?.warn('pricing.policy', { outcome: 'table_missing' });
    else logger?.error('pricing.policy', error, { outcome: 'read_failed' });
    return null;
  }
  if (!data) return null;
  const record = toRecord(data as unknown as PolicyRow);
  if (!record.document) {
    logger?.error('pricing.policy', undefined, { outcome: 'invalid_document', policyId: record.id, version: record.version });
    return null;
  }
  if (!inEffectiveWindow(record, now)) return null;
  return { id: record.id, version: record.version, document: record.document };
}

/* ── Administration ──────────────────────────────────────────────────── */

export async function listPolicies(): Promise<PolicyRecord[]> {
  const { data, error } = await supabaseAdmin()
    .from('bolagio_commercial_policies')
    .select(COLUMNS)
    .eq('policy_key', POLICY_KEY)
    .order('version', { ascending: false })
    .limit(100);
  if (error) throw error;
  return ((data ?? []) as unknown as PolicyRow[]).map(toRecord);
}

export async function findPolicy(id: string): Promise<PolicyRecord | null> {
  const { data, error } = await supabaseAdmin().from('bolagio_commercial_policies').select(COLUMNS).eq('id', id).maybeSingle();
  if (error) throw error;
  return data ? toRecord(data as unknown as PolicyRow) : null;
}

export interface DraftInput {
  document: PolicyDocument;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  note: string | null;
}

/** A new draft, numbered after the highest existing version. Retries once on a concurrent number. */
export async function createDraft(input: DraftInput, actor: string): Promise<PolicyRecord> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { data: top, error: readError } = await supabaseAdmin()
      .from('bolagio_commercial_policies')
      .select('version')
      .eq('policy_key', POLICY_KEY)
      .order('version', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (readError) throw readError;
    const version = ((top as { version?: number } | null)?.version ?? 0) + 1;
    const { data, error } = await supabaseAdmin()
      .from('bolagio_commercial_policies')
      .insert({
        policy_key: POLICY_KEY,
        version,
        document: input.document,
        effective_from: input.effectiveFrom,
        effective_to: input.effectiveTo,
        note: input.note,
        created_by: actor,
      })
      .select(COLUMNS)
      .single();
    if (!error) return toRecord(data as unknown as PolicyRow);
    if ((error as { code?: string }).code !== '23505' || attempt === 1) throw error;
  }
  throw new Error('unreachable');
}

/** Replace a DRAFT's document and window. Returns null when it is no longer a draft. */
export async function updateDraft(id: string, input: DraftInput): Promise<PolicyRecord | null> {
  const { data, error } = await supabaseAdmin()
    .from('bolagio_commercial_policies')
    .update({
      document: input.document,
      effective_from: input.effectiveFrom,
      effective_to: input.effectiveTo,
      note: input.note,
    })
    .eq('id', id)
    .eq('status', 'draft')
    .select(COLUMNS)
    .maybeSingle();
  if (error) throw error;
  return data ? toRecord(data as unknown as PolicyRow) : null;
}

async function conditionalUpdate(
  id: string,
  expected: PolicyStatus,
  patch: Record<string, unknown>
): Promise<PolicyRecord | null> {
  const { data, error } = await supabaseAdmin()
    .from('bolagio_commercial_policies')
    .update(patch)
    .eq('id', id)
    .eq('status', expected)
    .select(COLUMNS)
    .maybeSingle();
  if (error) throw error;
  return data ? toRecord(data as unknown as PolicyRow) : null;
}

/** The owner's approval of exactly this document. Freezes it. */
export function approvePolicy(id: string, actor: string): Promise<PolicyRecord | null> {
  return conditionalUpdate(id, 'draft', { status: 'approved', approved_by: actor, approved_at: new Date().toISOString() });
}

/** Take the active version out of force at once. Quotes already made keep their price. */
export function suspendPolicy(id: string, actor: string, reason: string): Promise<PolicyRecord | null> {
  return conditionalUpdate(id, 'active', {
    status: 'suspended',
    suspended_by: actor,
    suspended_at: new Date().toISOString(),
    suspension_reason: reason,
  });
}

export function retirePolicy(id: string, expected: PolicyStatus, actor: string): Promise<PolicyRecord | null> {
  return conditionalUpdate(id, expected, { status: 'retired', retired_by: actor, retired_at: new Date().toISOString() });
}

/** Put an approved or suspended version in force; the previous one is retired in the same transaction. */
export async function activatePolicy(id: string, actor: string): Promise<PolicyRecord> {
  const { data, error } = await supabaseAdmin().rpc('bolagio_activate_commercial_policy', { p_id: id, p_actor: actor });
  if (error) throw error;
  return toRecord(data as unknown as PolicyRow);
}

/** Only a draft can be deleted (the database refuses anything else). */
export async function deleteDraft(id: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin()
    .from('bolagio_commercial_policies')
    .delete()
    .eq('id', id)
    .eq('status', 'draft')
    .select('id');
  if (error) throw error;
  return (data ?? []).length > 0;
}
