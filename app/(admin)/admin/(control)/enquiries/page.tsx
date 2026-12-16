import type { Metadata } from 'next';
import Link from 'next/link';
import { requireOperator } from '@/lib/admin/auth';
import { can } from '@/lib/admin/permissions';
import { loadEnquiryInbox } from '@/lib/admin/ops-data';
import {
  DIVISION_LABEL,
  ENQUIRY_STATUSES,
  STATUS_LABEL,
  STATUS_TONE,
  applyEnquiryFilter,
  filterQuery,
  inboxCounts,
  parseEnquiryFilter,
  sortInbox,
  type EnquiryFilter,
} from '@/lib/admin/enquiries';
import { formatInstant } from '@/lib/admin/format';
import { EmptyState, Metric, PageHeader, Section, When } from '@/components/admin/primitives';
import { RefreshControl } from '@/components/admin/shell/refresh-control';
import { DemoNotice, StateNotice, ToneBadge } from '@/components/admin/ops/ops';

export const metadata: Metadata = { title: 'Enquiries' };
export const dynamic = 'force-dynamic';

function Seg({ items, label }: { items: Array<{ href: string; label: string; current: boolean }>; label: string }) {
  return (
    <nav className="bc-seg bc-ops-seg" aria-label={label}>
      {items.map((i) => (
        <Link key={i.href + i.label} href={i.href} aria-current={i.current ? 'true' : undefined}>
          {i.label}
        </Link>
      ))}
    </nav>
  );
}

/**
 * The enquiry inbox: Residences and Galerie 26 in one list, overdue first.
 * Filters are links (shareable, no client state). Atelier private evenings
 * have their own queue in the Atelier's database and are linked, not merged.
 */
export default async function EnquiriesPage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  const operator = await requireOperator('enquiries.view', '/admin/enquiries');
  const filter = parseEnquiryFilter(searchParams);
  const inbox = await loadEnquiryInbox();
  const base = '/admin/enquiries';
  const q = (change: Partial<EnquiryFilter>) => `${base}${filterQuery(filter, change)}`;
  const mayEdit = can(operator.role, 'enquiries.edit') && !operator.preview;

  return (
    <>
      <PageHeader
        eyebrow="Daily"
        title="Enquiries"
        description="Every website enquiry for the residences and Galerie 26, with its reference, owner and follow-up date. Overdue means past its follow-up date and still open."
        actions={<RefreshControl loadedAt={inbox.loadedAt} every={60} />}
      />
      <DemoNotice demo={inbox.state === 'ok' && inbox.demo} />

      {inbox.state !== 'ok' ? (
        <StateNotice state={inbox} subject="The enquiry inbox" />
      ) : (
        (() => {
          const counts = inboxCounts(inbox.data);
          const items = sortInbox(applyEnquiryFilter(inbox.data, filter, operator.email));
          return (
            <>
              <div className="bc-metrics" style={{ ['--cols' as string]: 4 }}>
                <Metric label="Open" value={counts.open} note={`${counts.byDivision.residences} residences · ${counts.byDivision.galerie} Galerie 26`} />
                <Metric label="Past follow-up" value={counts.overdue} />
                <Metric label="Unassigned" value={counts.unassigned} />
                <Metric label="In this view" value={items.length} />
              </div>

              <div className="bc-ops-filters" role="group" aria-label="Filters">
                <Seg
                  label="Status"
                  items={[
                    { href: q({ status: 'open' }), label: 'Open', current: filter.status === 'open' },
                    ...ENQUIRY_STATUSES.map((s) => ({ href: q({ status: s }), label: STATUS_LABEL[s], current: filter.status === s })),
                    { href: q({ status: 'all' }), label: 'All', current: filter.status === 'all' },
                  ]}
                />
                <Seg
                  label="Division"
                  items={[
                    { href: q({ division: null }), label: 'Both divisions', current: filter.division === null },
                    { href: q({ division: 'residences' }), label: DIVISION_LABEL.residences, current: filter.division === 'residences' },
                    { href: q({ division: 'galerie' }), label: DIVISION_LABEL.galerie, current: filter.division === 'galerie' },
                  ]}
                />
                <Seg
                  label="Owner"
                  items={[
                    { href: q({ owner: null }), label: 'Anyone', current: filter.owner === null },
                    { href: q({ owner: 'me' }), label: 'Mine', current: filter.owner === 'me' },
                    { href: q({ owner: 'unassigned' }), label: 'Unassigned', current: filter.owner === 'unassigned' },
                  ]}
                />
                <Seg label="Overdue" items={[{ href: q({ overdue: !filter.overdue }), label: filter.overdue ? 'Past follow-up only ✓' : 'Past follow-up only', current: filter.overdue }]} />
              </div>

              <Section title="Inbox" meta={<span>{filter.owner && filter.owner !== 'me' && filter.owner !== 'unassigned' ? `owner: ${filter.owner}` : 'overdue first, then newest'}</span>} id="inbox">
                {items.length === 0 ? (
                  <EmptyState title={inbox.data.length === 0 ? 'No enquiry recorded yet' : 'Nothing matches these filters'}>
                    {inbox.data.length === 0 ? 'Enquiries appear here as soon as the website stores them.' : <Link href={base}>Show the open enquiries</Link>}
                  </EmptyState>
                ) : (
                  <div className="bc-rows">
                    {items.map((e) => (
                      <Link key={e.reference} href={`${base}/${e.reference}`} className="bc-row-link">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="bc-ref bc-mono">{e.reference}</span>
                          {e.status ? <ToneBadge label={STATUS_LABEL[e.status]} tone={STATUS_TONE[e.status]} /> : <ToneBadge label={e.rawStatus} tone="neutral" />}
                          {e.overdue && <ToneBadge label="Past follow-up" tone="caution" ghost title={e.followUpAt ? `Follow-up was due ${formatInstant(e.followUpAt)}` : undefined} />}
                          <span className="bc-meta">{e.division ? DIVISION_LABEL[e.division] : 'Unknown division'}</span>
                          <span className="bc-meta ml-auto whitespace-nowrap">
                            <When value={e.receivedAt} relative />
                          </span>
                        </div>
                        <div className="mt-1 bc-ops-wrap" style={{ fontWeight: 500 }}>
                          {e.summary || <span className="dim">No summary</span>}
                        </div>
                        <div className="bc-meta mt-0.5 bc-ops-wrap">
                          {e.nameLabel} · {e.owner ? `owner ${e.owner}` : 'unassigned'}
                          {e.followUpAt ? ` · follow up ${formatInstant(e.followUpAt)}` : ''}
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
              </Section>
            </>
          );
        })()
      )}

      <p className="bc-meta mt-8" style={{ fontSize: 12 }}>
        Atelier private and corporate evenings are enquiries in the Atelier’s own database: <Link href="/admin/atelier/enquiries">Atelier enquiries</Link>.{' '}
        {mayEdit ? 'Open an enquiry to change its status, owner or follow-up date.' : operator.preview ? 'Preview data is read-only.' : 'Your role can read the inbox; changes are made by operators.'}
      </p>
    </>
  );
}
