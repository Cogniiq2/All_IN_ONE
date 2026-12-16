import type { Metadata } from 'next';
import { requireOperator } from '@/lib/admin/auth';
import { loadHealthCards } from '@/lib/admin/ops-data';
import { overall, type HealthCard } from '@/lib/ops/health';
import { PageHeader, Section, When } from '@/components/admin/primitives';
import { RefreshControl } from '@/components/admin/shell/refresh-control';
import { DemoNotice, StateNotice, SystemTabs, ToneBadge } from '@/components/admin/ops/ops';

export const metadata: Metadata = { title: 'Health' };
export const dynamic = 'force-dynamic';

/** Unknown is grey and never counts as healthy; awaiting infrastructure is unknown with a reason. */
function presentation(card: Pick<HealthCard, 'state' | 'awaitingInfrastructure'>): { label: string; tone: string } {
  if (card.state === 'healthy') return { label: 'Healthy', tone: 'positive' };
  if (card.state === 'degraded') return { label: 'Degraded', tone: 'caution' };
  if (card.state === 'unavailable') return { label: 'Unavailable', tone: 'critical' };
  return card.awaitingInfrastructure ? { label: 'Awaiting infrastructure', tone: 'muted' } : { label: 'Unknown', tone: 'neutral' };
}

const OVERALL: Record<string, { label: string; tone: string; sentence: string }> = {
  healthy: { label: 'Healthy', tone: 'positive', sentence: 'Every card was measured and is healthy.' },
  degraded: { label: 'Degraded', tone: 'caution', sentence: 'At least one card is degraded.' },
  unavailable: { label: 'Unavailable', tone: 'critical', sentence: 'At least one card is unavailable. The internal health endpoint answers 503.' },
  unknown: { label: 'Not fully measured', tone: 'neutral', sentence: 'Nothing is reported broken, but at least one card is unknown — unknown is grey and never counts as healthy.' },
};

/**
 * The fifteen health cards (04 §4.10), from the same function the internal
 * health endpoint serves. No probe is started by this page beyond what that
 * function does, and no value — only states, counts and ages.
 */
export default async function HealthPage() {
  await requireOperator('view', '/admin/system/health');
  const cards = await loadHealthCards();

  return (
    <>
      <SystemTabs />
      <PageHeader eyebrow="System" title="Health" description="Healthy · degraded · unavailable · unknown. Unknown is grey and never counts as healthy; “awaiting infrastructure” means something still has to be bought or connected." actions={<RefreshControl loadedAt={cards.loadedAt} every={120} />} />
      <DemoNotice demo={cards.state === 'ok' && cards.demo}>These cards are not measurements.</DemoNotice>
      {cards.state !== 'ok' ? (
        <StateNotice state={cards} subject="Health" />
      ) : (
        (() => {
          const o = OVERALL[overall(cards.data)] ?? OVERALL.unknown;
          const awaitingCount = cards.data.filter((c) => c.state === 'unknown' && c.awaitingInfrastructure).length;
          return (
            <>
              <div className="bc-ops-card mb-6" data-tone={o.tone}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="bc-label" style={{ margin: 0 }}>Overall</span>
                  <ToneBadge label={o.label} tone={o.tone} />
                </div>
                <p className="bc-meta">
                  {o.sentence}
                  {awaitingCount ? ` ${awaitingCount} card(s) await infrastructure.` : ''}
                </p>
              </div>
              <Section title="Cards" meta={<span>{cards.data.length} checks</span>} id="cards">
                <div className="bc-ops-cards pt-3">
                  {cards.data.map((c) => {
                    const p = presentation(c);
                    return (
                      <article key={c.id} className="bc-ops-card" data-tone={p.tone}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 style={{ fontWeight: 500 }}>{c.label}</h3>
                          <ToneBadge label={p.label} tone={p.tone} />
                        </div>
                        <p className="bc-meta bc-ops-wrap">{c.summary}</p>
                        {c.observedAt && (
                          <p className="bc-meta">
                            observed <When value={c.observedAt} relative />
                          </p>
                        )}
                      </article>
                    );
                  })}
                </div>
              </Section>
            </>
          );
        })()
      )}
    </>
  );
}
