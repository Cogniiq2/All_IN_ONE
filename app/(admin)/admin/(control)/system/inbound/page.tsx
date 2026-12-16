import type { Metadata } from 'next';
import Link from 'next/link';
import { requireOperator } from '@/lib/admin/auth';
import { loadInbound } from '@/lib/admin/ops-data';
import { APPLIED_LABEL, INBOUND_SOURCE_LABEL, VERIFICATION_LABEL, summariseInbound, type InboundSource } from '@/lib/admin/inbound';
import { Metric, Notice, PageHeader, Section, When } from '@/components/admin/primitives';
import { RefreshControl } from '@/components/admin/shell/refresh-control';
import { DemoNotice, StateBadge, StateNotice, SystemTabs, ToneBadge } from '@/components/admin/ops/ops';

export const metadata: Metadata = { title: 'Inbound events' };
export const dynamic = 'force-dynamic';

function refHref(ref: string | null): string | null {
  if (!ref) return null;
  if (/^BLG-/.test(ref)) return `/admin/bookings/${ref}`;
  if (/^ATL-/.test(ref)) return `/admin/atelier/orders/${ref}`;
  return null;
}

/**
 * The provider webhook inbox: Stripe (both accounts), PayPal, Beds24 and
 * Resend. Type, received, verified, applied — never a body. A source that
 * could not be read says so; it is not shown as quiet.
 */
export default async function InboundPage({ searchParams = {} }: { searchParams?: Record<string, string | string[] | undefined> }) {
  await requireOperator('view', '/admin/system/inbound');
  const board = await loadInbound();
  const wanted = typeof searchParams.source === 'string' && searchParams.source in INBOUND_SOURCE_LABEL ? (searchParams.source as InboundSource) : null;

  return (
    <>
      <SystemTabs />
      <PageHeader eyebrow="System" title="Inbound events" description="Every provider webhook as stored: what it was, when it arrived, whether it was verified and whether it was applied. Bodies are never shown." actions={<RefreshControl loadedAt={board.loadedAt} every={60} />} />
      <DemoNotice demo={board.state === 'ok' && board.demo} />
      {board.state !== 'ok' ? (
        <StateNotice state={board} subject="Inbound events" />
      ) : (
        (() => {
          const events = wanted ? board.data.events.filter((e) => e.source === wanted) : board.data.events;
          const s = summariseInbound(board.data.events);
          return (
            <>
              <div className="bc-metrics" style={{ ['--cols' as string]: 4 }}>
                <Metric label="Events read" value={s.total} note="latest 100 per source" />
                <Metric label="Failed verification" value={s.failedVerification} />
                <Metric label="Failed to apply" value={s.failedProcessing} />
                <Metric label="Not yet applied" value={s.pending} />
              </div>

              <Section title="Sources" id="sources">
                <div className="bc-table-wrap mt-3">
                  <table className="bc-table">
                    <thead>
                      <tr>
                        <th scope="col">Source</th>
                        <th scope="col">State</th>
                        <th scope="col" className="num">Rows</th>
                      </tr>
                    </thead>
                    <tbody>
                      {board.data.sources.map(({ source, status }) => (
                        <tr key={source}>
                          <td>
                            <Link href={wanted === source ? '/admin/system/inbound' : `/admin/system/inbound?source=${source}`} aria-current={wanted === source ? 'true' : undefined}>
                              {INBOUND_SOURCE_LABEL[source]}
                            </Link>
                          </td>
                          <td>{status.state === 'ok' ? <span className="dim">read</span> : <StateBadge state={status} />}</td>
                          <td className="num">{status.state === 'ok' ? status.data : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Section>

              <Section title={wanted ? INBOUND_SOURCE_LABEL[wanted] : 'Latest events'} meta={<span>{events.length} shown · newest first</span>} id="events">
                {events.length === 0 ? (
                  <div className="pt-3">
                    <Notice tone="neutral">No event has been stored{wanted ? ' for this source' : ''}.</Notice>
                  </div>
                ) : (
                  <div className="bc-table-wrap mt-3">
                    <table className="bc-table">
                      <thead>
                        <tr>
                          <th scope="col">Received</th>
                          <th scope="col">Source</th>
                          <th scope="col">Type</th>
                          <th scope="col">Verified</th>
                          <th scope="col">Applied</th>
                          <th scope="col">Reference</th>
                          <th scope="col">Event</th>
                        </tr>
                      </thead>
                      <tbody>
                        {events.map((e) => {
                          const v = VERIFICATION_LABEL[e.verification];
                          const a = APPLIED_LABEL[e.applied];
                          const href = refHref(e.reference);
                          return (
                            <tr key={`${e.source}:${e.id}`}>
                              <td className="dim whitespace-nowrap"><When value={e.receivedAt} relative /></td>
                              <td className="whitespace-nowrap">{INBOUND_SOURCE_LABEL[e.source]}</td>
                              <td className="bc-mono">{e.type}</td>
                              <td><ToneBadge label={v.label} tone={v.tone} ghost /></td>
                              <td>
                                <ToneBadge label={a.label} tone={a.tone} ghost />
                                {e.attempts !== null && e.attempts > 1 ? <div className="bc-meta">{e.attempts} attempts</div> : null}
                              </td>
                              <td>{e.reference ? href ? <Link href={href} className="bc-ref">{e.reference}</Link> : <span className="bc-mono">{e.reference}</span> : <span className="dim">—</span>}</td>
                              <td className="bc-mono dim">{e.eventId}</td>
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
        })()
      )}
    </>
  );
}
