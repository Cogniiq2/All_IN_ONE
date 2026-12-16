import type { Metadata } from 'next';
import { requireOperator } from '@/lib/admin/auth';
import { can } from '@/lib/admin/permissions';
import { atelierConfig } from '@/lib/atelier/config';
import { listEnquiries, listGeneralWaitlist } from '@/lib/atelier/admin';
import { EmptyState, PageHeader, Section } from '@/components/admin/primitives';
import { EnquiryStatus } from '@/components/admin/atelier/controls';

export const metadata: Metadata = { title: 'Atelier enquiries' };
export const dynamic = 'force-dynamic';

const KIND: Record<string, string> = { private_atelier: 'Private Atelier', corporate_atelier: 'Corporate Atelier', private_after_dark: 'Private After Dark', other: 'Other' };
const when = (iso: string) => new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'short' });

export default async function EnquiriesPage() {
  const operator = await requireOperator('atelier.view', '/admin/atelier/enquiries', { atelierDemoData: atelierConfig().preview });
  const mayEdit = can(operator.role, 'atelier.edit') && !operator.preview;
  const config = atelierConfig();
  const configured = config.database.configured || config.preview;
  const [enquiries, waitlist] = configured ? await Promise.all([listEnquiries(), listGeneralWaitlist()]).catch(() => [[], []] as const) : [[], []];
  return (
    <>
      <PageHeader eyebrow="BoLaGio Atelier" title="Enquiries & waitlist" description="Private and corporate evenings, and guests waiting for the next date. Proposed prices are never binding until you send an offer." />
      <Section title="Private & corporate enquiries" meta={<span>{enquiries.length}</span>}>
        {enquiries.length === 0 ? <EmptyState title="No enquiry yet" /> : (
          <div className="grid gap-2">
            {enquiries.map((q) => (
              <article key={q.id} className="bc-card grid gap-2" style={{ padding: 14 }}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <strong>{KIND[q.kind] ?? q.kind}</strong> · {q.groupSize} guests{q.preferredDate ? ` · ${new Date(q.preferredDate).toLocaleDateString('de-DE')}` : ''}
                    <div className="bc-meta">{q.name}{q.company ? ` · ${q.company}` : ''} · <a href={`mailto:${q.email}`}>{q.email}</a>{q.phone ? ` · ${q.phone}` : ''} · {when(q.createdAt)}</div>
                  </div>
                  {mayEdit ? <EnquiryStatus id={q.id} status={q.status} /> : <span className="bc-badge">{q.status}</span>}
                </div>
                {q.message && <p className="text-[13px]" style={{ whiteSpace: 'pre-wrap' }}>{q.message}</p>}
              </article>
            ))}
          </div>
        )}
      </Section>
      <Section title="Waiting for the next date" meta={<span>{waitlist.length} · not tied to an evening</span>}>
        {waitlist.length === 0 ? <p className="bc-meta">Nobody yet.</p> : (
          <ul className="grid gap-1 text-[13px]">{waitlist.map((w) => <li key={w.id}>{w.name} · {w.email} · {w.quantity} seat(s) · {when(w.createdAt)}</li>)}</ul>
        )}
      </Section>
    </>
  );
}
