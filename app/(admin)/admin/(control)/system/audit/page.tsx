import type { Metadata } from 'next';
import Link from 'next/link';
import { requireOperator } from '@/lib/admin/auth';
import { loadAudit } from '@/lib/admin/queries';
import { ErrorNotice, Notice, PageHeader, Section, When } from '@/components/admin/primitives';
import { RefreshControl } from '@/components/admin/shell/refresh-control';
import { SystemTabs, ToneBadge } from '@/components/admin/ops/ops';

export const metadata: Metadata = { title: 'Audit log' };
export const dynamic = 'force-dynamic';

function targetHref(type: string | null, ref: string | null): string | null {
  if (!ref) return null;
  if (type === 'enquiry' || /^ENQ-/.test(ref)) return `/admin/enquiries/${ref}`;
  if (type === 'incident') return `/admin/system/incidents?incident=${ref}`;
  if (/^BLG-/.test(ref)) return `/admin/bookings/${ref}`;
  return null;
}

function outcomeTone(outcome: string): string {
  if (outcome === 'ok' || outcome === 'moved') return 'positive';
  if (outcome.startsWith('denied') || outcome === 'error') return 'critical';
  return 'neutral';
}

/**
 * The operator audit log, read-only and append-only: who did what, to which
 * record, with which outcome. The detail column is not shown here — it holds
 * operational facts for investigation, read in the database.
 */
export default async function AuditPage() {
  await requireOperator('view', '/admin/system/audit');
  const audit = await loadAudit(200);

  return (
    <>
      <SystemTabs />
      <PageHeader eyebrow="System" title="Audit log" description="Every operator action and sign-in, newest first. Append-only: nobody, including administrators, can change or delete an entry from Control." actions={<RefreshControl loadedAt={audit.loadedAt} every={60} />} />
      <Section title="Entries" meta={<span>latest 200</span>} id="audit">
        {!audit.ok ? (
          <div className="pt-3">
            <ErrorNotice title="The audit log could not be loaded." tone="caution">{audit.error}</ErrorNotice>
          </div>
        ) : audit.data.length === 0 ? (
          <div className="pt-3">
            <Notice tone="neutral">No operator action has been recorded yet.</Notice>
          </div>
        ) : (
          <div className="bc-table-wrap mt-3">
            <table className="bc-table">
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Action</th>
                  <th scope="col">Outcome</th>
                  <th scope="col">Target</th>
                  <th scope="col">Operator</th>
                </tr>
              </thead>
              <tbody>
                {audit.data.map((a) => {
                  const href = targetHref(a.target_type, a.target_ref);
                  return (
                    <tr key={a.id}>
                      <td className="dim whitespace-nowrap"><When value={a.created_at} /></td>
                      <td className="bc-mono">{a.action}</td>
                      <td><ToneBadge label={a.outcome} tone={outcomeTone(a.outcome)} ghost /></td>
                      <td>{a.target_ref ? href ? <Link href={href} className="bc-ref">{a.target_ref}</Link> : <span className="bc-mono">{a.target_ref}</span> : <span className="dim">—</span>}</td>
                      <td className="dim">{a.operator_email ?? '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </>
  );
}
