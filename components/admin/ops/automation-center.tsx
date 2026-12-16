import type { AutomationCenter, BacklogFigures } from '@/lib/admin/ops-data';
import type { LoadState } from '@/lib/admin/load-state';
import { JOB_STATE_LABEL, N8N_WORKFLOWS, SCHEDULER_NOT_ENABLED, SCHEDULER_TRIGGER_ENABLED } from '@/lib/admin/automation-center';
import { formatCents } from '@/lib/finance/money';
import { KeyValue, Notice, Section, When } from '@/components/admin/primitives';
import { DemoNotice, StateBadge, StateNotice, ToneBadge } from '@/components/admin/ops/ops';

function Backlog({ title, state, deadLabel }: { title: string; state: LoadState<BacklogFigures>; deadLabel: string }) {
  return (
    <article className="bc-ops-card" data-tone={state.state === 'ok' ? (state.data.dead > 0 ? 'critical' : state.data.retrying > 0 ? 'caution' : 'neutral') : 'muted'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 style={{ fontWeight: 500 }}>{title}</h3>
        {state.state === 'ok' ? state.demo && <ToneBadge label="Preview · demo data" tone="caution" ghost /> : <StateBadge state={state} />}
      </div>
      {state.state === 'ok' ? (
        <KeyValue
          rows={[
            ['Waiting', state.data.pending],
            ['Oldest waiting', <When key="o" value={state.data.oldestPendingAt} relative />],
            ['Retrying', state.data.retrying],
            [deadLabel, <span key="d" style={state.data.dead > 0 ? { color: 'hsl(var(--bc-critical))', fontWeight: 600 } : undefined}>{state.data.dead}</span>],
          ]}
        />
      ) : (
        <p className="bc-meta bc-ops-wrap">{state.state === 'awaiting_infrastructure' ? `Needs ${state.what}.` : state.state === 'unknown' ? state.reason : state.error}</p>
      )}
    </article>
  );
}

/**
 * The Automation Center: the ten scheduled jobs with their heartbeats, the
 * n8n workflows and what each may never do, the outbox backlog with dead
 * letters, and the digest as it would be sent. The cron trigger is not
 * enabled yet, so no job is "late" — it is "not enabled".
 */
export function AutomationCenterSections({ center, demo }: { center: AutomationCenter; demo: boolean }) {
  const { jobs, heartbeats, backlog, digest } = center;
  return (
    <>
      <DemoNotice demo={demo} />
      {!SCHEDULER_TRIGGER_ENABLED && (
        <div className="mb-6">
          <Notice tone="muted" title={`${SCHEDULER_NOT_ENABLED}.`}>
            The Worker’s cron trigger is commented out in wrangler.jsonc until the paid plan is bought. Jobs run only when called by hand or by n8n; none is reported as late.
          </Notice>
        </div>
      )}

      <Section title="Scheduled jobs" meta={<span>heartbeat per job · {jobs.length} jobs</span>} id="jobs">
        <div className="flex flex-wrap gap-3 pt-2 bc-meta">
          <span>Core heartbeats: {heartbeats.core.state === 'ok' ? `${heartbeats.core.data} read` : <StateBadge state={heartbeats.core} />}</span>
          <span>Atelier heartbeats: {heartbeats.atelier.state === 'ok' ? `${heartbeats.atelier.data} read` : <StateBadge state={heartbeats.atelier} />}</span>
        </div>
        <div className="bc-table-wrap mt-3">
          <table className="bc-table bc-ops-stack">
            <thead>
              <tr>
                <th scope="col">Job</th>
                <th scope="col">Expected</th>
                <th scope="col">State</th>
                <th scope="col">Last ok</th>
                <th scope="col">Last error</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((j) => {
                const s = JOB_STATE_LABEL[j.state];
                return (
                  <tr key={j.key}>
                    <td>
                      <span className="bc-mono">{j.key}</span>
                      <div className="bc-meta" style={{ maxWidth: 360, whiteSpace: 'normal' }}>{j.description}</div>
                    </td>
                    <td className="dim whitespace-nowrap" data-label="Expected">{j.cadence}</td>
                    <td data-label="State">
                      <ToneBadge label={s.label} tone={s.tone} title={j.reason} />
                    </td>
                    <td className="dim whitespace-nowrap" data-label="Last ok"><When value={j.lastOkAt} relative /></td>
                    <td className="dim" data-label="Last error">
                      {j.lastErrorAt ? (
                        <>
                          <When value={j.lastErrorAt} relative />
                          {j.lastErrorCode ? <div className="bc-mono">{j.lastErrorCode}</div> : null}
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Outbox backlog and dead letters" meta={<span>a dead letter needs a person</span>} id="backlog">
        <div className="bc-ops-cards pt-3">
          <Backlog title="Automation outbox (Residences)" state={backlog.core} deadLabel="Dead letters (exhausted)" />
          <Backlog title="Atelier e-mail outbox" state={backlog.atelier} deadLabel="Dead letters" />
        </div>
      </Section>

      <Section title="n8n workflows" meta={<span>n8n is never the authority for payment, booking, inventory or ticket state</span>} id="n8n">
        <div className="bc-ops-cards pt-3">
          {N8N_WORKFLOWS.map((w) => (
            <article key={w.id} className="bc-ops-card">
              <div className="flex flex-wrap items-center gap-2">
                <ToneBadge label={w.id} tone="neutral" />
                <h3 style={{ fontWeight: 500 }}>{w.name}</h3>
              </div>
              <p className="bc-meta bc-ops-wrap">{w.purpose}</p>
              <KeyValue
                rows={[
                  ['Trigger', w.trigger],
                  ['May', <span key="m" className="bc-ops-wrap">{w.may}</span>],
                  ['May not', <span key="n" className="bc-ops-wrap">{w.mayNot}</span>],
                  ['Seen in Control', w.signal],
                ]}
              />
            </article>
          ))}
        </div>
      </Section>

      <Section title="Digest preview" meta={<span>what W5 would send today · aggregates only</span>} id="digest">
        <div className="pt-3">
          {digest.state !== 'ok' ? (
            <StateNotice state={digest} subject="The digest" />
          ) : (
            <div className="grid gap-3">
              <KeyValue
                rows={[
                  ['Window', <span key="w"><When value={digest.data.window.from} /> – <When value={digest.data.window.to} /></span>],
                  ['Health', digest.data.health === 'healthy' ? 'Healthy' : digest.data.health === 'unknown' ? 'Unknown (never counts as healthy)' : digest.data.health],
                  digest.data.bookings ? ['Bookings', `${digest.data.bookings.created} created · ${digest.data.bookings.confirmed} confirmed · ${digest.data.bookings.cancelled} cancelled`] : null,
                  digest.data.enquiries ? ['Enquiries', `${digest.data.enquiries.received} received · ${digest.data.enquiries.pastDue} past follow-up`] : null,
                  digest.data.incidents ? ['Incidents', `${digest.data.incidents.opened} opened · ${digest.data.incidents.resolved} resolved · open P0 ${digest.data.incidents.open.P0} / P1 ${digest.data.incidents.open.P1}`] : null,
                  digest.data.deliveries ? ['E-mail', Object.entries(digest.data.deliveries).map(([k, v]) => `${v} ${k}`).join(' · ') || 'none'] : null,
                ]}
              />
              {digest.data.editions && digest.data.editions.length > 0 && (
                <div className="bc-table-wrap">
                  <table className="bc-table">
                    <thead>
                      <tr>
                        <th scope="col">Atelier evening</th>
                        <th scope="col" className="num">Sold</th>
                        <th scope="col" className="num">Gross</th>
                      </tr>
                    </thead>
                    <tbody>
                      {digest.data.editions.map((e) => (
                        <tr key={`${e.title}-${e.startsAt}`}>
                          <td>{e.title}<div className="bc-meta"><When value={e.startsAt} /></div></td>
                          <td className="num">{e.sold} / {e.capacity}</td>
                          <td className="num">{formatCents(e.grossCents)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {digest.data.notMeasured.length > 0 && (
                <Notice tone="neutral" title="Not measured.">
                  {digest.data.notMeasured.join(', ')} — named in the digest so absence is never read as zero.
                </Notice>
              )}
            </div>
          )}
        </div>
      </Section>
    </>
  );
}
