import type { Metadata } from 'next';
import Link from 'next/link';
import { requireOperator } from '@/lib/admin/auth';
import { can } from '@/lib/admin/permissions';
import { loadIncidentBoard } from '@/lib/admin/ops-data';
import { acknowledgeIncidentAction, resolveIncidentAction } from '@/lib/admin/ops-actions';
import { sortIncidentsForAttention } from '@/lib/admin/needs-person';
import { incidentStatus, isMoneyIncident, type IncidentRow } from '@/lib/ops/incidents';
import { Metric, Notice, PageHeader, Section, When } from '@/components/admin/primitives';
import { RefreshControl } from '@/components/admin/shell/refresh-control';
import { DemoNotice, StateNotice, SystemTabs, ToneBadge } from '@/components/admin/ops/ops';
import { OpsForm } from '@/components/admin/ops/ops-form';

export const metadata: Metadata = { title: 'Incidents' };
export const dynamic = 'force-dynamic';

const PRIORITY_TONE: Record<string, string> = { P0: 'critical', P1: 'caution', P2: 'neutral', P3: 'muted' };
const STATUS: Record<string, { label: string; tone: string }> = {
  open: { label: 'Open', tone: 'critical' },
  acknowledged: { label: 'Acknowledged', tone: 'progress' },
  resolved: { label: 'Resolved', tone: 'positive' },
};

function subjectHref(ref: string | null): string | null {
  if (!ref) return null;
  if (/^ENQ-/.test(ref)) return `/admin/enquiries/${ref}`;
  if (/^ATL-/.test(ref)) return `/admin/atelier/orders/${ref}`;
  if (/^BLG-/.test(ref)) return `/admin/bookings/${ref}`;
  return null;
}

function IncidentItem({ row, mayAct, highlighted }: { row: IncidentRow; mayAct: boolean; highlighted: boolean }) {
  const status = STATUS[incidentStatus(row)];
  const href = subjectHref(row.subject_ref);
  const money = isMoneyIncident(row.dedupe_key);
  return (
    <article id={`incident-${row.id}`} className="bc-ops-card" data-tone={PRIORITY_TONE[row.priority] ?? 'neutral'} aria-current={highlighted ? 'true' : undefined}>
      <div className="flex flex-wrap items-center gap-2">
        <ToneBadge label={row.priority} tone={PRIORITY_TONE[row.priority] ?? 'neutral'} />
        <ToneBadge label={status.label} tone={status.tone} ghost />
        {money && <ToneBadge label="Money" tone="caution" ghost title="Resolving needs the verification you made" />}
        <span className="bc-meta">{row.division}</span>
        {row.subject_ref && (href ? <Link href={href} className="bc-ref bc-mono">{row.subject_ref}</Link> : <span className="bc-mono bc-meta">{row.subject_ref}</span>)}
      </div>
      <h3 className="bc-ops-wrap" style={{ fontWeight: 500 }}>{row.title}</h3>
      <p className="bc-meta">
        opened <When value={row.opened_at} relative /> · last seen <When value={row.last_seen_at} relative /> · {row.occurrences}× · <span className="bc-mono">{row.dedupe_key}</span>
      </p>
      {row.acknowledged_at && (
        <p className="bc-meta bc-ops-wrap">
          acknowledged <When value={row.acknowledged_at} relative /> by {row.acknowledged_by}
        </p>
      )}
      {row.resolved_at && (
        <p className="bc-meta bc-ops-wrap">
          resolved <When value={row.resolved_at} relative /> by {row.resolved_by}
          {row.verification ? ` · verification: ${row.verification}` : ''}
        </p>
      )}
      {row.resolution_note && <p className="bc-meta bc-ops-wrap">{row.resolution_note}</p>}
      {mayAct && !row.resolved_at && (
        <details className="bc-details" open={highlighted}>
          <summary>Acknowledge or resolve</summary>
          <div className="grid gap-5 pt-3">
            {!row.acknowledged_at && (
              <OpsForm action={acknowledgeIncidentAction} submitLabel="Acknowledge" secondary>
                <input type="hidden" name="incident_id" value={row.id} />
                <div className="bc-field">
                  <label htmlFor={`ack-${row.id}`}>Note (who is on it, what happens next)</label>
                  <input id={`ack-${row.id}`} name="note" className="bc-input" minLength={3} maxLength={1000} required />
                </div>
              </OpsForm>
            )}
            <OpsForm action={resolveIncidentAction} submitLabel="Resolve">
              <input type="hidden" name="incident_id" value={row.id} />
              <div className="bc-field">
                <label htmlFor={`res-${row.id}`}>Resolution note</label>
                <input id={`res-${row.id}`} name="note" className="bc-input" minLength={3} maxLength={1000} required />
              </div>
              {money && (
                <div className="bc-field">
                  <label htmlFor={`ver-${row.id}`}>Verification (required for money: what you checked, e.g. the provider reference)</label>
                  <input id={`ver-${row.id}`} name="verification" className="bc-input" minLength={3} maxLength={300} required />
                </div>
              )}
            </OpsForm>
          </div>
        </details>
      )}
    </article>
  );
}

/**
 * Incidents: one per condition (dedupe key), P0 first. An incident is
 * acknowledged and resolved here, with a note; a money incident needs the
 * verification that was made. A resolved incident is final.
 */
export default async function IncidentsPage({ searchParams = {} }: { searchParams?: Record<string, string | string[] | undefined> }) {
  const operator = await requireOperator('view', '/admin/system/incidents');
  const board = await loadIncidentBoard();
  const highlight = typeof searchParams.incident === 'string' ? searchParams.incident : null;
  const mayAct = can(operator.role, 'ops.resolve') && !operator.preview;

  return (
    <>
      <SystemTabs />
      <PageHeader eyebrow="System" title="Incidents" description="What the platform detected and a person has to close. P0 and P1 page; P2 and P3 go into the digest." actions={<RefreshControl loadedAt={board.loadedAt} every={60} />} />
      <DemoNotice demo={board.state === 'ok' && board.demo} />
      {board.state !== 'ok' ? (
        <StateNotice state={board} subject="Incidents" />
      ) : (
        <>
          <div className="bc-metrics" style={{ ['--cols' as string]: 4 }}>
            {(['P0', 'P1', 'P2', 'P3'] as const).map((p) => (
              <Metric key={p} label={`Open ${p}`} value={board.data.open.filter((r) => r.priority === p).length} />
            ))}
          </div>
          <Section title="Open" meta={<span>highest priority first</span>} id="open">
            <div className="grid gap-3 pt-3">
              {board.data.open.length === 0 ? (
                <Notice tone="positive" icon="check">No incident is open.</Notice>
              ) : (
                sortIncidentsForAttention(board.data.open).map((r) => <IncidentItem key={r.id} row={r} mayAct={mayAct} highlighted={highlight === r.id} />)
              )}
            </div>
          </Section>
          <Section title="Resolved" meta={<span>last 14 days</span>} id="resolved">
            <div className="grid gap-3 pt-3">
              {board.data.resolved.length === 0 ? <p className="bc-meta">Nothing resolved in the last 14 days.</p> : board.data.resolved.map((r) => <IncidentItem key={r.id} row={r} mayAct={false} highlighted={highlight === r.id} />)}
            </div>
          </Section>
          {!mayAct && <p className="bc-meta mt-6">{operator.preview ? 'Preview — read-only.' : 'Your role can read incidents; operators acknowledge and resolve them.'}</p>}
        </>
      )}
    </>
  );
}
