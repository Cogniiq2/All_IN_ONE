import type { Metadata } from 'next';
import Link from 'next/link';
import { currentOperator, requireOperator } from '@/lib/admin/auth';
import { can } from '@/lib/admin/permissions';
import { loadAlerts, loadAudit, loadQueues, loadRecentJobs, loadRecentOperations, loadRecentOutbox, loadSystemHealth } from '@/lib/admin/queries';
import { codeTitle } from '@/lib/admin/presentation';
import { HealthSectionCard } from '@/components/admin/health-section-card';
import { PageHeader, Section, ErrorNotice, JobBadge, OperationBadge, When, Notice } from '@/components/admin/primitives';
import { RefreshControl } from '@/components/admin/shell/refresh-control';
import { RunPassButton } from '@/components/admin/system/run-pass-button';
import { BookingTesterControl } from '@/components/admin/system/booking-tester-control';
import { LivePreflight } from '@/components/admin/system/live-preflight';
import { runLivePreflight } from '@/lib/booking/live-test';
import { cookies } from 'next/headers';
import { isBookingTester, testerGateApplies } from '@/lib/booking/tester';
import { loadFinanceHealth } from '@/lib/finance/queries';
import { redirect } from 'next/navigation';
import { SystemTabs } from '@/components/admin/ops/ops';

export const metadata: Metadata = { title: 'System' };

const SYSTEM_SUBPAGES = new Set(['health', 'incidents', 'inbound', 'communications', 'emails', 'audit', 'version']);

const QUEUE_LABEL: Record<string, string> = {
  outbox: 'Automation outbox',
  payment_events: 'Payment inbox',
  reconciliation: 'Reconciliation jobs',
  external_operations: 'External operations',
};

/**
 * Operator-facing health. Each section says what was measured and what
 * was not; a subsystem nothing can measure is "Not instrumented", never
 * green. Configuration appears as states, never as values.
 */
export default async function SystemPage({ searchParams = {} }: { searchParams?: Record<string, string | string[] | undefined> }) {
  // C-02: every page authorises itself; the layout is not a guarantee (it renders in parallel).
  await requireOperator('view', '/admin/system');
  // Deep links from incident pages and the digest (`/admin/system?tab=incidents&incident=…`).
  const tab = typeof searchParams.tab === 'string' ? searchParams.tab : null;
  if (tab && SYSTEM_SUBPAGES.has(tab)) {
    const incident = typeof searchParams.incident === 'string' && /^[0-9a-f-]{36}$/i.test(searchParams.incident) ? `?incident=${searchParams.incident}` : '';
    redirect(`/admin/system/${tab}${tab === 'incidents' ? incident : ''}`);
  }
  const [health, queues, jobs, outbox, operations, audit, operator, alerts, finance] = await Promise.all([
    loadSystemHealth(),
    loadQueues(),
    loadRecentJobs(12),
    loadRecentOutbox(12),
    loadRecentOperations(12),
    loadAudit(20),
    currentOperator(),
    loadAlerts(),
    loadFinanceHealth(),
  ]);
  const mayRun = can(operator?.role, 'run_reconciliation_pass') && !operator?.preview;
  const mayTest = can(operator?.role, 'manage_operators') && !operator?.preview && testerGateApplies();
  const testing = mayTest && (await isBookingTester({ cookies: cookies() }));
  const preflight = mayTest ? await runLivePreflight().catch(() => null) : null;

  return (
    <>
      <SystemTabs />
      <PageHeader eyebrow="Behind the scenes" title="System" description="What is measured, what is configured, and what nothing measures yet." actions={<RefreshControl loadedAt={health.loadedAt} every={120} />} />

      {mayTest && (
        <Section title="Test bookings" meta={<span>staging · live Beds24 · PayPal sandbox</span>} id="test-bookings">
          <BookingTesterControl active={testing} />
          {preflight ? <LivePreflight preflight={preflight} /> : <p className="bc-meta pt-3">The live test preflight could not run. See the server log.</p>}
        </Section>
      )}

      <Section title="Alerts" meta={<span>the same list the internal health endpoint serves</span>} id="alerts">
        {!alerts.ok ? (
          <div className="pt-3">
            <ErrorNotice title="Alerts could not be derived." tone="caution">{alerts.error}</ErrorNotice>
          </div>
        ) : alerts.data.alerts.length === 0 ? (
          <div className="pt-3">
            {/* O-01: "nothing alerting" is green only when everything was measured. */}
            {alerts.data.notInstrumented.length > 0 ? (
              <Notice tone="neutral">No measured check is alerting. Not measured, so not known to be healthy: {alerts.data.notInstrumented.join(', ')}.</Notice>
            ) : (
              <Notice tone="positive" icon="check">Nothing is alerting.</Notice>
            )}
          </div>
        ) : (
          <div className="bc-rows">
            {alerts.data.alerts.map((a) => (
              <div key={`${a.level}-${a.code}`} className="bc-row" style={{ gridTemplateColumns: 'minmax(0,1fr) auto', padding: '10px 0' }}>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="bc-badge" data-tone={a.level === 'CRITICAL' ? 'critical' : a.level === 'HIGH' ? 'caution' : 'neutral'}>{a.level}</span>
                    <span style={{ fontWeight: 500 }}>{a.title}</span>
                    {a.count !== undefined && <span className="bc-meta">× {a.count}</span>}
                    {a.references?.slice(0, 4).map((r) => (
                      <Link key={r} href={`/admin/bookings/${r}`} className="bc-ref">{r}</Link>
                    ))}
                  </div>
                  <div className="bc-meta mt-0.5">{a.detail}</div>
                </div>
                <span className="bc-mono bc-meta whitespace-nowrap">{a.code}</span>
              </div>
            ))}
            {alerts.data.notInstrumented.length > 0 && (
              <p className="bc-meta mt-3" style={{ fontSize: 12 }}>Not measured: {alerts.data.notInstrumented.join(', ')}.</p>
            )}
          </div>
        )}
      </Section>

      {!health.ok ? (
        <ErrorNotice title="System health could not be loaded.">{health.error}</ErrorNotice>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {[...health.data, { key: 'finance', title: 'Finance', status: finance.status, summary: finance.summary, facts: finance.facts }].map((s) => (
            <HealthSectionCard key={s.key} section={s} />
          ))}
        </div>
      )}

      <div className="grid gap-x-10 lg:grid-cols-2">
        <Section title="Reconciliation" id="reconcile">
          <div className="pt-3 grid gap-4">
            {mayRun ? (
              <RunPassButton />
            ) : (
              <p className="bc-meta">
                {operator?.preview
                  ? 'Preview data is read-only. The reconciliation engine is not reachable from this deployment.'
                  : 'A pass is run by operators; your role can read the result.'}
              </p>
            )}
            {!jobs.ok ? (
              <ErrorNotice title="Jobs could not be loaded." tone="caution">
                {jobs.error}
              </ErrorNotice>
            ) : jobs.data.length === 0 ? (
              <Notice tone="neutral">No reconciliation job has been recorded.</Notice>
            ) : (
              <div className="bc-rows">
                {jobs.data.map((j) => (
                  <div key={j.id} className="bc-row" style={{ gridTemplateColumns: 'minmax(0,1fr) auto', padding: '10px 0' }}>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span style={{ fontWeight: 500 }}>{codeTitle(j.reason)}</span>
                        <JobBadge status={j.status} />
                        {j.reference && (
                          <Link href={`/admin/bookings/${j.reference}`} className="bc-ref">
                            {j.reference}
                          </Link>
                        )}
                      </div>
                      <div className="bc-meta mt-0.5">
                        severity {j.severity} · {j.attempts} {j.attempts === 1 ? 'attempt' : 'attempts'} · {j.status === 'resolved' ? <>resolved <When value={j.resolvedAt} relative /></> : <>next <When value={j.nextAttemptAt} relative /></>}
                        {j.lastError ? ` · ${j.lastError}` : ''}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Section>

        <Section title="Queues" id="queues">
          {!queues.ok ? (
            <div className="pt-3">
              <ErrorNotice title="Queue counts could not be loaded." tone="caution">
                {queues.error}
              </ErrorNotice>
            </div>
          ) : queues.data.length === 0 ? (
            <div className="pt-3">
              <Notice tone="neutral">Every queue is empty.</Notice>
            </div>
          ) : (
            <div className="bc-table-wrap mt-3">
              <table className="bc-table">
                <thead>
                  <tr>
                    <th scope="col">Queue</th>
                    <th scope="col">State</th>
                    <th scope="col" className="num">
                      Items
                    </th>
                    <th scope="col">Oldest</th>
                  </tr>
                </thead>
                <tbody>
                  {queues.data
                    .slice()
                    .sort((a, b) => a.queue.localeCompare(b.queue) || a.state.localeCompare(b.state))
                    .map((q) => (
                      <tr key={`${q.queue}-${q.state}`}>
                        <td>{QUEUE_LABEL[q.queue] ?? q.queue}</td>
                        <td>{q.queue === 'external_operations' ? <OperationBadge outcome={q.state} /> : <JobBadge status={q.state} />}</td>
                        <td className="num">{q.items}</td>
                        <td className="dim">
                          <When value={q.oldest} relative />
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      </div>

      <div className="grid gap-x-10 lg:grid-cols-2">
        <Section title="Recent external operations" id="ops">
          {!operations.ok ? (
            <div className="pt-3">
              <ErrorNotice title="Operations could not be loaded." tone="caution">
                {operations.error}
              </ErrorNotice>
            </div>
          ) : operations.data.length === 0 ? (
            <div className="pt-3">
              <Notice tone="neutral">No external operation has been recorded.</Notice>
            </div>
          ) : (
            <div className="bc-rows">
              {operations.data.map((op) => (
                <div key={op.id} className="bc-row" style={{ gridTemplateColumns: 'minmax(0,1fr) auto', padding: '10px 0' }}>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span style={{ fontWeight: 500 }}>
                        {op.provider === 'paypal' ? 'PayPal' : 'Beds24'} · {op.operationType.replace(/_/g, ' ')}
                      </span>
                      <OperationBadge outcome={op.outcome} />
                      {op.reference && (
                        <Link href={`/admin/bookings/${op.reference}`} className="bc-ref">
                          {op.reference}
                        </Link>
                      )}
                    </div>
                    <div className="bc-meta mt-0.5">
                      <When value={op.startedAt} relative /> · {op.attempts} {op.attempts === 1 ? 'attempt' : 'attempts'}
                      {op.lastError ? ` · ${op.lastError}` : ''}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>

        <Section title="Recent automation events" meta={<span>booking.confirmed is the only confirmation trigger</span>} id="outbox">
          {!outbox.ok ? (
            <div className="pt-3">
              <ErrorNotice title="Outbox could not be loaded." tone="caution">
                {outbox.error}
              </ErrorNotice>
            </div>
          ) : outbox.data.length === 0 ? (
            <div className="pt-3">
              <Notice tone="neutral">No automation event has been emitted.</Notice>
            </div>
          ) : (
            <div className="bc-rows">
              {outbox.data.map((ev) => (
                <div key={ev.id} className="bc-row" style={{ gridTemplateColumns: 'minmax(0,1fr) auto', padding: '10px 0' }}>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="bc-mono" style={{ fontWeight: 500 }}>
                        {ev.eventType}
                      </span>
                      <JobBadge status={ev.status} />
                      {ev.reference && (
                        <Link href={`/admin/bookings/${ev.reference}`} className="bc-ref">
                          {ev.reference}
                        </Link>
                      )}
                    </div>
                    <div className="bc-meta mt-0.5">
                      <When value={ev.createdAt} relative /> · {ev.attempts} {ev.attempts === 1 ? 'attempt' : 'attempts'}
                      {ev.lastError ? ` · ${ev.lastError}` : ''}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>
      </div>

      <Section title="Operator activity" meta={<span>Append-only audit log</span>} id="audit">
        {!audit.ok ? (
          <div className="pt-3">
            <ErrorNotice title="The audit log could not be loaded." tone="caution">
              {audit.error}
            </ErrorNotice>
          </div>
        ) : audit.data.length === 0 ? (
          <div className="pt-3">
            <Notice tone="neutral">No operator action has been recorded yet.</Notice>
          </div>
        ) : (
          <div className="bc-rows">
            {audit.data.map((a) => (
              <div key={a.id} className="bc-row" style={{ gridTemplateColumns: 'minmax(0,1fr) auto', padding: '10px 0' }}>
                <div className="min-w-0 flex flex-wrap items-center gap-2">
                  <span className="bc-mono">{a.action}</span>
                  <span className="bc-badge ghost" data-tone={a.outcome === 'ok' || a.outcome === 'moved' ? 'positive' : a.outcome.startsWith('denied') || a.outcome === 'error' ? 'critical' : 'neutral'}>
                    {a.outcome}
                  </span>
                  {a.target_ref && (
                    <Link href={`/admin/bookings/${a.target_ref}`} className="bc-ref">
                      {a.target_ref}
                    </Link>
                  )}
                  <span className="bc-meta">{a.operator_email ?? '—'}</span>
                </div>
                <span className="bc-meta whitespace-nowrap">
                  <When value={a.created_at} />
                </span>
              </div>
            ))}
          </div>
        )}
      </Section>

      <p className="bc-meta mt-10" style={{ fontSize: 12 }}>
        No live call is made from this page. Provider reachability is shown as the last observed success, failure, verified webhook, claim and acknowledgement under Integration signals; a signal never observed is reported as such and never as healthy.
      </p>
    </>
  );
}
