import type { Metadata } from 'next';
import Link from 'next/link';
import { requireOperator } from '@/lib/admin/auth';
import { loadCommunications } from '@/lib/admin/ops-data';
import { deliveryStatePresentation, kindLabel, type MailDto } from '@/lib/admin/communications';
import { Metric, Notice, PageHeader, Section, When } from '@/components/admin/primitives';
import { RefreshControl } from '@/components/admin/shell/refresh-control';
import { DemoNotice, StateBadge, StateNotice, SystemTabs, ToneBadge } from '@/components/admin/ops/ops';

export const metadata: Metadata = { title: 'Communications' };
export const dynamic = 'force-dynamic';

const DIVISION: Record<string, string> = { residences: 'Residences', galerie: 'Galerie 26', atelier: 'Atelier', control: 'Control' };

function refHref(ref: string | null): string | null {
  if (!ref) return null;
  if (/^BLG-/.test(ref)) return `/admin/bookings/${ref}`;
  if (/^ENQ-/.test(ref)) return `/admin/enquiries/${ref}`;
  if (/^ATL-/.test(ref)) return `/admin/atelier/orders/${ref}`;
  return null;
}

const FILTERS = [
  { key: null, label: 'All' },
  { key: 'problem', label: 'Needs a look' },
  { key: 'core', label: 'Residences & Galerie' },
  { key: 'atelier', label: 'Atelier' },
] as const;

const PROBLEM = new Set(['bounced', 'complained', 'dead', 'failed_retryable', 'unconfirmed', 'delayed']);

function matches(m: MailDto, f: string | null): boolean {
  if (f === 'problem') return m.state !== null && PROBLEM.has(m.state);
  if (f === 'core') return m.ledger === 'core';
  if (f === 'atelier') return m.ledger === 'atelier';
  return true;
}

/**
 * Both mail ledgers, one list: what was sent to whom (masked), and what the
 * provider said happened to it. "Accepted" is not "delivered"; a state the
 * ledger only infers from its send status says so.
 */
export default async function CommunicationsPage({ searchParams = {} }: { searchParams?: Record<string, string | string[] | undefined> }) {
  await requireOperator('view', '/admin/system/communications');
  const board = await loadCommunications();
  const f = typeof searchParams.show === 'string' && FILTERS.some((x) => x.key === searchParams.show) ? (searchParams.show as string) : null;

  return (
    <>
      <SystemTabs />
      <PageHeader eyebrow="System" title="Communications" description="Every guest and team e-mail across both divisions, with its delivery state. Delivered means the provider reported it; accepted means only that the provider took it." actions={<RefreshControl loadedAt={board.loadedAt} every={60} />} />
      <DemoNotice demo={board.state === 'ok' && board.demo} />
      {board.state !== 'ok' ? (
        <StateNotice state={board} subject="Communications" />
      ) : (
        (() => {
          const all = board.data.mails;
          const mails = all.filter((m) => matches(m, f));
          const count = (states: string[]) => all.filter((m) => m.state !== null && states.includes(m.state)).length;
          return (
            <>
              <div className="bc-metrics" style={{ ['--cols' as string]: 4 }}>
                <Metric label="Delivered" value={count(['delivered'])} />
                <Metric label="Accepted, not confirmed" value={count(['accepted', 'unconfirmed'])} />
                <Metric label="Waiting or retrying" value={count(['queued', 'processing', 'failed_retryable', 'delayed'])} />
                <Metric label="Bounced, complained or dead" value={count(['bounced', 'complained', 'dead'])} />
              </div>

              <div className="flex flex-wrap items-center gap-3 mb-4">
                <span className="bc-meta">Residences & Galerie ledger: {board.data.ledgers.core.state === 'ok' ? `${board.data.ledgers.core.data} read` : <StateBadge state={board.data.ledgers.core} />}</span>
                <span className="bc-meta">Atelier ledger: {board.data.ledgers.atelier.state === 'ok' ? `${board.data.ledgers.atelier.data} read` : <StateBadge state={board.data.ledgers.atelier} />}</span>
              </div>

              <div className="bc-ops-filters">
                <nav className="bc-seg bc-ops-seg" aria-label="Show">
                  {FILTERS.map((x) => (
                    <Link key={x.label} href={x.key ? `/admin/system/communications?show=${x.key}` : '/admin/system/communications'} aria-current={f === x.key ? 'true' : undefined}>
                      {x.label}
                    </Link>
                  ))}
                </nav>
              </div>

              <Section title="Messages" meta={<span>{mails.length} shown · newest first</span>} id="messages">
                {mails.length === 0 ? (
                  <div className="pt-3">
                    <Notice tone="neutral">No message matches.</Notice>
                  </div>
                ) : (
                  <div className="bc-rows">
                    {mails.map((m) => {
                      const p = deliveryStatePresentation(m.state, m.status);
                      const href = refHref(m.reference);
                      return (
                        <div key={`${m.ledger}:${m.id}`} className="bc-row" style={{ gridTemplateColumns: 'minmax(0,1fr)', padding: '10px 0' }}>
                          <div className="flex flex-wrap items-center gap-2">
                            <span style={{ fontWeight: 500 }}>{kindLabel(m.kind)}</span>
                            <ToneBadge label={p.label} tone={p.tone} title={p.meaning} />
                            {m.stateSource === 'derived' && <span className="bc-meta" title="No delivery tracking for this row yet: the state is inferred from the send status.">from send status</span>}
                            {m.reference && (href ? <Link href={href} className="bc-ref">{m.reference}</Link> : <span className="bc-mono bc-meta">{m.reference}</span>)}
                            <span className="bc-meta ml-auto whitespace-nowrap">
                              <When value={m.createdAt} relative />
                            </span>
                          </div>
                          <div className="bc-meta mt-0.5 bc-ops-wrap">
                            {m.division ? DIVISION[m.division] : m.ledger === 'atelier' ? 'Atelier' : 'Residences / Galerie'}
                            {m.destinationMasked ? ` · to ${m.destinationMasked}` : ''}
                            {m.locale ? ` · ${m.locale.toUpperCase()}` : ''}
                            {m.attempts > 1 ? ` · ${m.attempts} attempts` : ''}
                            {m.deliveredAt ? ' · delivered ' : ''}
                            {m.deliveredAt ? <When value={m.deliveredAt} relative /> : null}
                            {m.providerRef ? ` · ${m.providerRef}` : ''}
                            {m.lastError ? ` · ${m.lastError}` : ''}
                          </div>
                        </div>
                      );
                    })}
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
