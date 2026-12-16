import type { Metadata } from 'next';
import { currentOperator, requireOperator } from '@/lib/admin/auth';
import { adminMode } from '@/lib/admin/config';
import { can } from '@/lib/admin/permissions';
import { commercialPolicyEnabled } from '@/lib/booking/config';
import { appEnvironment } from '@/lib/config/environment';
import { listMappedUnits } from '@/lib/booking/repository';
import { formatBps, formFromDocument, PROPOSED_POLICY_DOCUMENT } from '@/lib/pricing/policy-form';
import { inEffectiveWindow, listPolicies, type PolicyRecord } from '@/lib/pricing/policy-repository';
import type { TierRule } from '@/lib/pricing/commercial-policy';
import { PageHeader, Section, Notice, ErrorNotice, EmptyState, When } from '@/components/admin/primitives';
import { PolicyEditor } from '@/components/admin/commercial/policy-editor';
import { VersionActions } from '@/components/admin/commercial/version-actions';
import { LivePreview, MarginSimulator, type VersionOption } from '@/components/admin/commercial/price-tools';

export const metadata: Metadata = { title: 'Direct rates' };

const STATUS_TONE: Record<string, string> = {
  draft: 'neutral',
  approved: 'progress',
  active: 'positive',
  suspended: 'caution',
  retired: 'muted',
};

const eur = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

function tierSummary(rule: TierRule | null, member: boolean): string {
  if (!rule) return member ? 'No member tier' : 'No public tier';
  const parts = [`${formatBps(rule.reductionBps)} %`];
  if (rule.maxReductionCents !== null) {
    parts.push(member && rule.capMode === 'above_public' ? `extra above public capped at ${eur.format(rule.maxReductionCents / 100)}` : `capped at ${eur.format(rule.maxReductionCents / 100)}`);
  }
  if (rule.minNights) parts.push(`from ${rule.minNights} nights`);
  if (rule.maxNights) parts.push(`up to ${rule.maxNights} nights`);
  if (rule.unitSlugs) parts.push(rule.unitSlugs.join(', '));
  if (rule.excludedPeriods.length) parts.push(`${rule.excludedPeriods.length} excluded period(s)`);
  return parts.join(' · ');
}

function StatusBadge({ status }: { status: string }) {
  return (
    <span className="bc-badge" data-tone={STATUS_TONE[status] ?? 'neutral'}>
      {status === 'active' ? 'In force' : status.charAt(0).toUpperCase() + status.slice(1)}
    </span>
  );
}

function VersionDetail({ record }: { record: PolicyRecord }) {
  const doc = record.document;
  return (
    <div className="grid gap-2 text-[13px]">
      {doc ? (
        <>
          <div><span className="bc-label">Public · </span>{tierSummary(doc.tiers.public, false)}</div>
          <div><span className="bc-label">Member · </span>{tierSummary(doc.tiers.member, true)}</div>
          {doc.minAccommodationCentsPerNight !== null && (
            <div><span className="bc-label">Margin floor · </span>{eur.format(doc.minAccommodationCentsPerNight / 100)} per night</div>
          )}
          {[...(doc.tiers.public?.excludedPeriods ?? []), ...(doc.tiers.member?.excludedPeriods ?? [])]
            .filter((p, i, all) => all.findIndex((q) => q.from === p.from && q.to === p.to && q.label === p.label) === i)
            .map((p) => (
              <div key={`${p.from}${p.label}`} className="bc-meta">Excluded {p.from} – {p.to}: {p.label}</div>
            ))}
        </>
      ) : (
        <ErrorNotice title="This stored document does not validate and is never priced">{record.documentError}</ErrorNotice>
      )}
      <div className="bc-meta">
        Created by {record.createdBy} <When value={record.createdAt} relative />
        {record.approvedBy && <> · approved by {record.approvedBy} <When value={record.approvedAt} relative /></>}
        {record.activatedBy && <> · put in force by {record.activatedBy} <When value={record.activatedAt} relative /></>}
        {record.suspendedBy && <> · suspended by {record.suspendedBy} <When value={record.suspendedAt} relative /> ({record.suspensionReason})</>}
        {record.retiredBy && <> · retired by {record.retiredBy} <When value={record.retiredAt} relative /></>}
      </div>
      {(record.effectiveFrom || record.effectiveTo) && (
        <div className="bc-meta">
          Window: {record.effectiveFrom ? <When value={record.effectiveFrom} /> : 'from activation'} – {record.effectiveTo ? <When value={record.effectiveTo} /> : 'open-ended'}
        </div>
      )}
      {record.note && <div className="bc-meta">Note: {record.note}</div>}
    </div>
  );
}

/**
 * Direct rates: BoLaGio's versioned direct and member advantage over the
 * Beds24 offer (ADR-002). Two switches decide whether anything is priced —
 * the deployment flag and an ACTIVE, owner-approved version — and this page
 * says plainly which of them is off.
 */
export default async function CommercialPage() {
  // C-02: every page authorises itself; the layout is not a guarantee (it renders in parallel).
  await requireOperator('commercial.view', '/admin/commercial');
  const operator = await currentOperator();
  const role = operator?.role;
  const preview = operator?.preview ?? false;
  const mayEdit = can(role, 'commercial.edit') && !preview;
  const mayApprove = can(role, 'commercial.approve') && !preview;
  const maySuspend = can(role, 'commercial.suspend') && !preview;
  const switchOn = commercialPolicyEnabled();
  const environment = appEnvironment();
  const live = adminMode() === 'supabase';

  let records: PolicyRecord[] = [];
  let units: Array<{ slug: string; name: string }> = [];
  let loadError: string | null = null;
  if (live) {
    try {
      [records, units] = await Promise.all([
        listPolicies(),
        listMappedUnits().then((list) => list.map((u) => ({ slug: u.slug, name: u.displayName }))),
      ]);
    } catch {
      loadError = 'The policy table could not be read. If migration 20261214120000_commercial_policies has not been applied to this database yet, apply it first (docs/booking-platform/README.md).';
    }
  }

  const active = records.find((r) => r.status === 'active') ?? null;
  const activeNow = active ? inEffectiveWindow(active, new Date()) : false;
  const pricing = switchOn && active && activeNow && active.document;
  const latestDraft = records.find((r) => r.status === 'draft') ?? null;
  const options: VersionOption[] = records.filter((r) => r.status !== 'retired').map((r) => ({ id: r.id, version: r.version, status: r.status, document: r.document }));
  const simulatorOptions: VersionOption[] = options.length > 0 ? options : [{ id: 'proposal', version: 0, status: 'proposal (not saved)', document: PROPOSED_POLICY_DOCUMENT }];

  return (
    <>
      <PageHeader
        eyebrow="Behind the scenes"
        title="Direct rates"
        description="BoLaGio’s own advantage for guests who book direct, over the authoritative Beds24 offer. Versioned, approved by an owner, suspendable at once."
      />

      <Section title="What guests are charged right now" id="posture">
        {pricing ? (
          <Notice tone="positive" icon="check" title={`Version ${active!.version} prices every new direct quote`}>
            {tierSummary(active!.document!.tiers.public, false)}. Members: {tierSummary(active!.document!.tiers.member, true)} — once membership is verified on the server (Milestone 5; until then every guest is priced as public).
          </Notice>
        ) : (
          <Notice tone="neutral" title="Every quote is exactly the Beds24 offer">
            {!switchOn
              ? `The deployment switch COMMERCIAL_POLICY_ENABLED is off on ${environment}: no version is read, whatever its status.`
              : !active
              ? 'No version is in force. An owner approves a draft and puts it in force.'
              : !activeNow
              ? `Version ${active.version} is in force but outside its window.`
              : `Version ${active.version} does not validate and is not priced.`}
          </Notice>
        )}
        <p className="bc-meta pt-2">
          A version prices only NEW quotes. Quotes already shown, holds, payments and bookings keep the price they were made with; a change
          between a guest’s quote and their click shows them the new total to confirm. Guests see one line, “Ihr Direktbuchungsvorteil”, never a
          comparison with another platform.
        </p>
      </Section>

      {!live && (
        <Notice tone="caution" title="No database on this deployment">
          Versions live in the database. The simulator below works with the unsaved proposal; drafting, approval and the live preview need the
          database.
        </Notice>
      )}
      {loadError && <ErrorNotice title="Versions unavailable">{loadError}</ErrorNotice>}

      {live && !loadError && (
        <Section title="Versions" meta={<span>newest first</span>} id="versions">
          {records.length === 0 ? (
            <EmptyState title="No version yet">Create the first draft below — it starts from the proposal in the decision register (D-05 – D-09).</EmptyState>
          ) : (
            <div className="grid gap-3">
              {records.map((r) => (
                <article key={r.id} className="bc-card" style={{ padding: 14 }}>
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                    <div className="flex items-center gap-2"><strong>v{r.version}</strong><StatusBadge status={r.status} /></div>
                    <VersionActions id={r.id} version={r.version} status={r.status} mayEdit={mayEdit} mayApprove={mayApprove} maySuspend={maySuspend} />
                  </div>
                  <VersionDetail record={r} />
                  {r.status === 'draft' && mayEdit && r.document && (
                    <details className="bc-details mt-3">
                      <summary>Edit this draft</summary>
                      <PolicyEditor id={r.id} defaults={formFromDocument(r.document)} effectiveFrom={r.effectiveFrom} effectiveTo={r.effectiveTo} note={r.note} />
                    </details>
                  )}
                </article>
              ))}
            </div>
          )}
          {mayEdit && (
            <details className="bc-details mt-4">
              <summary>New draft{latestDraft ? '' : ' — from the proposal'}</summary>
              <PolicyEditor defaults={formFromDocument(records[0]?.document ?? PROPOSED_POLICY_DOCUMENT)} note={records.length === 0 ? 'Proposal D-05 – D-09 (decision register, 14 Dec 2026)' : null} />
            </details>
          )}
        </Section>
      )}

      {live && !loadError && units.length > 0 && options.length > 0 && (
        <Section title="Live preview" meta={<span>one read-only Beds24 offer, priced with any version</span>} id="preview">
          <LivePreview versions={options} units={units} />
        </Section>
      )}

      <Section title="Margin simulator" meta={<span>estimates — nothing is stored or charged</span>} id="simulator">
        <MarginSimulator
          versions={simulatorOptions}
          units={units.length > 0 ? units : [{ slug: 'schulstrasse-i', name: 'Schulstraße I' }, { slug: 'schulstrasse-ii', name: 'Schulstraße II' }]}
        />
      </Section>
    </>
  );
}
