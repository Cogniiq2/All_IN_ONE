'use server';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * DIRECT RATES — the owner's commands over commercial policy versions.
 *
 * Same shape as every BoLaGio Control command (lib/admin/actions.ts):
 * operator from the signed cookie → capability → validated input → the
 * domain's own write (conditional on the status the screen showed) → audit
 * row → revalidate. The lifecycle is enforced again in PostgreSQL.
 *
 * Nothing here writes to Beds24, touches a booking, or changes a price that
 * was already quoted: a version prices only NEW quotes, and only while the
 * deployment switch COMMERCIAL_POLICY_ENABLED is on.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { audit, operatorFor } from '@/lib/admin/auth';
import { adminMode } from '@/lib/admin/config';
import type { Capability } from '@/lib/admin/permissions';
import { clientKey, rateLimit } from '@/lib/booking/http';
import { createLogger } from '@/lib/booking/logger';
import { findUnitBySlug } from '@/lib/booking/repository';
import { BookingError } from '@/lib/booking/service';
import { BEDROOM_PACKAGE_GUEST_LIMIT } from '@/lib/booking/stay-rules';
import type { BedroomPackage, QuoteComponent } from '@/lib/booking/types';
import { bookingProvider } from '@/lib/integrations/beds24';
import { ProviderError } from '@/lib/integrations/provider';
import { applyCommercialPolicy, providerQuoteOf } from '@/lib/pricing/commercial-policy';
import { documentFromForm, type PolicyFormFields } from '@/lib/pricing/policy-form';
import {
  activatePolicy,
  approvePolicy,
  createDraft,
  deleteDraft,
  findPolicy,
  retirePolicy,
  suspendPolicy,
  updateDraft,
  type PolicyStatus,
} from '@/lib/pricing/policy-repository';

export type CommercialResult =
  | ({ ok: true } & Record<string, unknown>)
  | { ok: false; reason: 'unauthenticated' | 'forbidden' | 'preview' | 'fixture' | 'invalid' | 'failed' | 'refused'; detail?: string };

async function gate(capability: Capability) {
  const g = await operatorFor(capability);
  if (!g.ok) return { ok: false as const, reason: g.reason };
  if (adminMode() !== 'supabase') return { ok: false as const, reason: adminMode() === 'preview' ? ('preview' as const) : ('fixture' as const) };
  return { ok: true as const, operator: g.operator };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fieldsOf(fd: FormData): PolicyFormFields {
  const out: PolicyFormFields = {};
  fd.forEach((value, key) => {
    if (typeof value === 'string') out[key] = value.slice(0, 4000);
  });
  return out;
}

/** `datetime-local` (Europe/Berlin wall time as typed) is sent as an ISO instant by the client. */
function instantOrNull(raw: string | undefined): string | null | undefined {
  const s = (raw ?? '').trim();
  if (s === '') return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : undefined;
}

function draftInput(fd: FormData) {
  const fields = fieldsOf(fd);
  const parsed = documentFromForm(fields);
  if (!parsed.ok) return { ok: false as const, detail: parsed.error };
  const effectiveFrom = instantOrNull(fields.effective_from);
  const effectiveTo = instantOrNull(fields.effective_to);
  if (effectiveFrom === undefined || effectiveTo === undefined) return { ok: false as const, detail: 'The effective window is not a valid date and time.' };
  if (effectiveFrom && effectiveTo && effectiveFrom >= effectiveTo) return { ok: false as const, detail: 'The window must end after it starts.' };
  const note = (fields.note ?? '').trim().slice(0, 500) || null;
  return { ok: true as const, input: { document: parsed.document, effectiveFrom, effectiveTo, note } };
}

function refresh(): void {
  revalidatePath('/admin/commercial');
}

/* ── Drafts ──────────────────────────────────────────────────────────── */

export async function createDraftAction(fd: FormData): Promise<CommercialResult> {
  const g = await gate('commercial.edit');
  if (!g.ok) return g;
  const parsed = draftInput(fd);
  if (!parsed.ok) return { ok: false, reason: 'invalid', detail: parsed.detail };
  try {
    const record = await createDraft(parsed.input, g.operator.email);
    await audit({ operator: g.operator, action: 'commercial.draft_create', targetType: 'commercial_policy', targetRef: `v${record.version}`, outcome: 'ok' });
    refresh();
    return { ok: true, version: record.version };
  } catch {
    await audit({ operator: g.operator, action: 'commercial.draft_create', targetType: 'commercial_policy', outcome: 'error' });
    return { ok: false, reason: 'failed' };
  }
}

export async function updateDraftAction(fd: FormData): Promise<CommercialResult> {
  const g = await gate('commercial.edit');
  if (!g.ok) return g;
  const id = String(fd.get('id') ?? '');
  if (!UUID.test(id)) return { ok: false, reason: 'invalid' };
  const parsed = draftInput(fd);
  if (!parsed.ok) return { ok: false, reason: 'invalid', detail: parsed.detail };
  try {
    const record = await updateDraft(id, parsed.input);
    if (!record) return { ok: false, reason: 'refused', detail: 'This version is no longer a draft. Reload the page.' };
    await audit({ operator: g.operator, action: 'commercial.draft_update', targetType: 'commercial_policy', targetRef: `v${record.version}`, outcome: 'ok' });
    refresh();
    return { ok: true, version: record.version };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

export async function deleteDraftAction(id: string): Promise<CommercialResult> {
  const g = await gate('commercial.edit');
  if (!g.ok) return g;
  if (!UUID.test(id)) return { ok: false, reason: 'invalid' };
  try {
    const before = await findPolicy(id);
    const deleted = await deleteDraft(id);
    if (!deleted) return { ok: false, reason: 'refused', detail: 'Only a draft can be deleted.' };
    await audit({ operator: g.operator, action: 'commercial.draft_delete', targetType: 'commercial_policy', targetRef: before ? `v${before.version}` : id, outcome: 'ok' });
    refresh();
    return { ok: true };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

/* ── The owner's decisions ───────────────────────────────────────────── */

/**
 * Approve exactly this document. `confirm` must repeat the version number, so
 * an approval is never one stray click.
 */
export async function approveAction(id: string, confirm: string): Promise<CommercialResult> {
  const g = await gate('commercial.approve');
  if (!g.ok) return g;
  if (!UUID.test(id)) return { ok: false, reason: 'invalid' };
  try {
    const before = await findPolicy(id);
    if (!before || before.status !== 'draft') return { ok: false, reason: 'refused', detail: 'Only a draft can be approved.' };
    if (!before.document) return { ok: false, reason: 'refused', detail: `The stored document does not validate: ${before.documentError}` };
    if (confirm.trim() !== String(before.version)) return { ok: false, reason: 'invalid', detail: `Type the version number (${before.version}) to approve it.` };
    const record = await approvePolicy(id, g.operator.email);
    if (!record) return { ok: false, reason: 'refused', detail: 'It changed meanwhile. Reload the page.' };
    await audit({ operator: g.operator, action: 'commercial.approve', targetType: 'commercial_policy', targetRef: `v${record.version}`, outcome: 'ok' });
    refresh();
    return { ok: true, version: record.version };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

export async function activateAction(id: string, confirm: string): Promise<CommercialResult> {
  const g = await gate('commercial.approve');
  if (!g.ok) return g;
  if (!UUID.test(id)) return { ok: false, reason: 'invalid' };
  try {
    const before = await findPolicy(id);
    if (!before || (before.status !== 'approved' && before.status !== 'suspended')) {
      return { ok: false, reason: 'refused', detail: 'Only an approved or suspended version can be put in force.' };
    }
    if (!before.document) return { ok: false, reason: 'refused', detail: 'The stored document does not validate.' };
    if (confirm.trim() !== String(before.version)) return { ok: false, reason: 'invalid', detail: `Type the version number (${before.version}) to put it in force.` };
    const record = await activatePolicy(id, g.operator.email);
    await audit({ operator: g.operator, action: 'commercial.activate', targetType: 'commercial_policy', targetRef: `v${record.version}`, outcome: 'ok' });
    refresh();
    return { ok: true, version: record.version };
  } catch {
    await audit({ operator: g.operator, action: 'commercial.activate', targetType: 'commercial_policy', targetRef: id, outcome: 'error' });
    return { ok: false, reason: 'failed' };
  }
}

/** The emergency brake. Takes effect on the next quote; quotes and bookings already made keep their price. */
export async function suspendAction(id: string, reason: string): Promise<CommercialResult> {
  const g = await gate('commercial.suspend');
  if (!g.ok) return g;
  if (!UUID.test(id)) return { ok: false, reason: 'invalid' };
  const why = reason.trim().slice(0, 500);
  if (why.length < 3) return { ok: false, reason: 'invalid', detail: 'Say why, in a few words.' };
  try {
    const record = await suspendPolicy(id, g.operator.email, why);
    if (!record) return { ok: false, reason: 'refused', detail: 'This version is not in force. Reload the page.' };
    await audit({ operator: g.operator, action: 'commercial.suspend', targetType: 'commercial_policy', targetRef: `v${record.version}`, outcome: 'ok', detail: { reason: why } });
    refresh();
    return { ok: true, version: record.version };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

export async function retireAction(id: string, expected: string): Promise<CommercialResult> {
  const g = await gate('commercial.approve');
  if (!g.ok) return g;
  const allowed: PolicyStatus[] = ['draft', 'approved', 'active', 'suspended'];
  if (!UUID.test(id) || !allowed.includes(expected as PolicyStatus)) return { ok: false, reason: 'invalid' };
  try {
    const record = await retirePolicy(id, expected as PolicyStatus, g.operator.email);
    if (!record) return { ok: false, reason: 'refused', detail: 'It changed meanwhile. Reload the page.' };
    await audit({ operator: g.operator, action: 'commercial.retire', targetType: 'commercial_policy', targetRef: `v${record.version}`, outcome: 'ok', detail: { from: expected } });
    refresh();
    return { ok: true, version: record.version };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

/* ── Live preview: the real Beds24 offer, priced with a chosen version ── */

export interface PreviewLine {
  tier: 'public' | 'member';
  totalCents: number;
  adjustmentCents: number;
  components: QuoteComponent[];
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Read ONE live offer from Beds24 (the same read-only call a guest's quote
 * makes) and price it with a chosen version — any status, a draft included —
 * for a guest and for a member. Writes nothing anywhere.
 */
export async function previewAction(input: {
  unitSlug: string;
  checkIn: string;
  checkOut: string;
  adults: number;
  bedroomPackage: BedroomPackage;
  policyId: string;
}): Promise<CommercialResult> {
  const g = await operatorFor('commercial.view');
  if (!g.ok) return { ok: false, reason: g.reason };
  if (adminMode() !== 'supabase') return { ok: false, reason: adminMode() === 'preview' ? 'preview' : 'fixture' };

  try {
    rateLimit(clientKey(new Request('http://local', { headers: headers() }), `commercial-preview:${g.operator.id}`), 20, 60_000);
  } catch (cause) {
    if (cause instanceof BookingError) return { ok: false, reason: 'refused', detail: 'Too many previews. Wait a minute.' };
    throw cause;
  }

  const { unitSlug, checkIn, checkOut, policyId } = input;
  const adults = Number(input.adults);
  if (!ISO.test(checkIn) || !ISO.test(checkOut) || checkOut <= checkIn) return { ok: false, reason: 'invalid', detail: 'Choose an arrival before the departure.' };
  const nights = Math.round((Date.parse(`${checkOut}T00:00:00Z`) - Date.parse(`${checkIn}T00:00:00Z`)) / 86_400_000);
  if (nights < 1 || nights > 90) return { ok: false, reason: 'invalid', detail: 'Between 1 and 90 nights.' };
  if (input.bedroomPackage !== 'one_bedroom' && input.bedroomPackage !== 'two_bedroom') return { ok: false, reason: 'invalid' };
  if (!Number.isInteger(adults) || adults < 1 || adults > BEDROOM_PACKAGE_GUEST_LIMIT[input.bedroomPackage]) {
    return { ok: false, reason: 'invalid', detail: 'The party does not fit the bedroom setup.' };
  }
  if (!UUID.test(policyId)) return { ok: false, reason: 'invalid', detail: 'Choose a version.' };

  const logger = createLogger();
  try {
    const [unit, policy] = await Promise.all([findUnitBySlug(unitSlug), findPolicy(policyId)]);
    if (!unit?.providerRef) return { ok: false, reason: 'refused', detail: 'This residence has no Beds24 mapping.' };
    if (!policy?.document) return { ok: false, reason: 'refused', detail: 'That version does not exist or does not validate.' };

    const offer = providerQuoteOf(
      await bookingProvider().fetchOffer({
        unit: unit.providerRef,
        unitSlug: unit.slug,
        checkIn,
        checkOut,
        adults,
        children: 0,
        bedroomPackage: input.bedroomPackage,
      })
    );
    const bound = { id: policy.id, version: policy.version, document: policy.document };
    const lines: PreviewLine[] = (['public', 'member'] as const).map((tier) => {
      const priced = applyCommercialPolicy(offer, bound, { member: tier === 'member' });
      return { tier, totalCents: priced.totalCents, adjustmentCents: priced.pricing?.adjustmentCents ?? 0, components: priced.components };
    });
    return {
      ok: true,
      offerTotalCents: offer.totalCents,
      currency: offer.currency,
      nights: offer.nights,
      pricingSource: offer.bedroomPricing.status,
      version: policy.version,
      lines,
    };
  } catch (cause) {
    if (cause instanceof ProviderError) {
      const reason = typeof cause.meta?.reason === 'string' ? cause.meta.reason : cause.code;
      return { ok: false, reason: 'refused', detail: reason === 'no_offers' ? 'Beds24 offers no price for this stay (taken, closed or a stay rule).' : `Beds24: ${reason}.` };
    }
    logger.error('pricing.policy', cause, { outcome: 'preview_failed' });
    return { ok: false, reason: 'failed', detail: 'Beds24 could not be asked. Try again.' };
  }
}
