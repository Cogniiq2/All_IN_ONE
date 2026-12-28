import type { AutomationCenter, BacklogFigures, FeeFigures, MailSenderFigures, PageFigures } from '@/lib/admin/ops-data';
import type { LoadState } from '@/lib/admin/load-state';
import { JOB_STATE_LABEL, N8N_WORKFLOWS, SCHEDULER_NOT_ENABLED, SCHEDULER_TRIGGER_ENABLED } from '@/lib/admin/automation-center';
import { formatCents } from '@/lib/finance/money';
import { KeyValue, Notice, Section, When } from '@/components/admin/primitives';
import { DemoNotice, StateBadge, StateNotice, ToneBadge } from '@/components/admin/ops/ops';
import { RequeueDeadButton, RunNowButton } from '@/components/admin/ops/run-now-button';
import { isRunNowJob } from '@/lib/admin/run-now';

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

function NotLoaded({ state }: { state: LoadState<unknown> }) {
  if (state.state === 'ok') return null;
  return <p className="bc-meta bc-ops-wrap">{state.state === 'awaiting_infrastructure' ? `Needs ${state.what}.` : state.state === 'unknown' ? state.reason : state.error}</p>;
}

function CardHead({ title, state, badge }: { title: string; state: LoadState<unknown>; badge?: { label: string; tone: string; title?: string } | null }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 style={{ fontWeight: 500 }}>{title}</h3>
      <div className="flex flex-wrap items-center gap-2">
        {state.state === 'ok' && badge ? <ToneBadge label={badge.label} tone={badge.tone} title={badge.title} /> : null}
        {state.state === 'ok' ? state.demo && <ToneBadge label="Preview · demo data" tone="caution" ghost /> : <StateBadge state={state} />}
      </div>
    </div>
  );
}

const SENDER_BADGE: Record<MailSenderFigures['sender'], { label: string; tone: string }> = {
  ready: { label: 'Sender ready', tone: 'positive' },
  disabled: { label: 'Transport disabled', tone: 'muted' },
  not_configured: { label: 'Not configured', tone: 'muted' },
  refused: { label: 'Refused (contradiction)', tone: 'critical' },
};

/** Who mails the team, whether the sender can send, and what waits. Unknown is never green. */
function MailSenderCard({ state, requeue }: { state: LoadState<MailSenderFigures>; requeue: string | null | undefined }) {
  const d = state.state === 'ok' ? state.data : null;
  const badge = d ? (d.via === 'n8n' ? { label: 'n8n sends (default)', tone: 'neutral' } : SENDER_BADGE[d.sender]) : null;
  return (
    <article className="bc-ops-card" data-tone={d ? (d.dead > 0 ? 'critical' : d.retrying > 0 || (d.via === 'app' && d.sender !== 'ready' && d.queued > 0) ? 'caution' : 'neutral') : 'muted'}>
      <CardHead title="Enquiry mail (application sender)" state={state} badge={badge ? { ...badge, title: d?.reason ?? undefined } : null} />
      {d ? (
        <>
          <KeyValue
            rows={[
              ['Team notification via', d.via === 'app' ? 'Application (BOLAGIO_ENQUIRY_NOTIFY_VIA=app)' : 'n8n (default) — ledger rows recorded as skipped'],
              ['Sender', d.sender === 'ready' ? (d.ackOnly ? 'Ready — acknowledgements only (BOLAGIO_MAIL_NOTIFY not set)' : 'Ready') : <span key="r" className="bc-ops-wrap">{d.reason ?? d.sender}</span>],
              ['Booking guests', d.guestMailOff === null ? 'Sent by the application' : <span key="g" className="bc-ops-wrap">Off — {d.guestMailOff}</span>],
              ['Queued', d.queued],
              ['Retrying', d.retrying],
              ['Dead', <span key="d" style={d.dead > 0 ? { color: 'hsl(var(--bc-critical))', fontWeight: 600 } : undefined}>{d.dead}</span>],
              ['Accepted (24 h)', d.accepted24h],
              ['Last accepted', <When key="l" value={d.lastAcceptedAt} relative />],
            ]}
          />
          {d.dead > 0 && requeue !== undefined && (
            <div className="mt-3 grid gap-2">
              <RequeueDeadButton kind="enquiry_ack" label="Requeue dead acknowledgements" disabledReason={requeue} />
              <RequeueDeadButton kind="enquiry_notify" label="Requeue dead team notifications" disabledReason={requeue} />
            </div>
          )}
          <p className="bc-meta bc-ops-wrap mt-2">Accepted means the provider took the message; delivered is known only from its webhook.</p>
        </>
      ) : (
        <NotLoaded state={state} />
      )}
    </article>
  );
}

function FeesCard({ state }: { state: LoadState<FeeFigures> }) {
  const d = state.state === 'ok' ? state.data : null;
  return (
    <article className="bc-ops-card" data-tone={d ? (d.gaveUp > 0 ? 'caution' : 'neutral') : 'muted'}>
      <CardHead title="Stripe fees (Residences)" state={state} badge={d && !d.stripeConfigured ? { label: 'Stripe not configured', tone: 'muted' } : null} />
      {d ? (
        <>
          <KeyValue
            rows={[
              ['Verified (stored)', d.verified],
              ['Pending', d.pending],
              ['Not verified (gave up)', <span key="g" style={d.gaveUp > 0 ? { color: 'hsl(var(--bc-caution))', fontWeight: 600 } : undefined}>{d.gaveUp}</span>],
              ['Last stored', <When key="l" value={d.lastVerifiedAt} relative />],
            ]}
          />
          <p className="bc-meta bc-ops-wrap mt-2">From Stripe’s balance transaction only — a fee is never estimated. Fee reading never changes a booking or a payment.</p>
        </>
      ) : (
        <NotLoaded state={state} />
      )}
    </article>
  );
}

function PagesCard({ state }: { state: LoadState<PageFigures> }) {
  const d = state.state === 'ok' ? state.data : null;
  return (
    <article className="bc-ops-card" data-tone={d ? (d.openUrgent > d.openUrgentPaged ? 'caution' : 'neutral') : 'muted'}>
      <CardHead title="Incident pages (n8n W3)" state={state} />
      {d ? (
        <>
          <KeyValue
            rows={[
              ['Last page delivered', <When key="l" value={d.lastPagedAt} relative />],
              ['Open P0/P1', d.openUrgent],
              ['…with a page delivered', d.openUrgentPaged],
            ]}
          />
          <p className="bc-meta bc-ops-wrap mt-2">Delivered is not acknowledged: an incident is acknowledged or resolved only here, signed in.</p>
        </>
      ) : (
        <NotLoaded state={state} />
      )}
    </article>
  );
}

/**
 * The Automation Center: the scheduled jobs with their heartbeats, the
 * n8n workflows and what each may never do, the outbox backlog with dead
 * letters, and the digest as it would be sent. The cron trigger is not
 * enabled yet, so no job is "late" — it is "not enabled".
 */
export function AutomationCenterSections({
  center,
  demo,
  runNow,
  requeue,
}: {
  center: AutomationCenter;
  demo: boolean;
  /** undefined: the role cannot run jobs (no button). null: allowed. A string: shown, disabled, with this reason. */
  runNow?: string | null;
  /** The same contract for the bulk requeue of dead enquiry mail. */
  requeue?: string | null;
}) {
  const { jobs, heartbeats, backlog, digest } = center;
  const showRun = runNow !== undefined;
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
                {showRun && <th scope="col">Run</th>}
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
                    {showRun && (
                      <td data-label="Run">{isRunNowJob(j.key) ? <RunNowButton job={j.key} disabledReason={runNow} /> : <span className="bc-meta">—</span>}</td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Mail, fees and pages" meta={<span>never green when unknown</span>} id="sender">
        <div className="bc-ops-cards pt-3">
          <MailSenderCard state={center.mailSender} requeue={requeue} />
          <FeesCard state={center.fees} />
          <PagesCard state={center.pages} />
        </div>
      </Section>

      <Section title="Outbox backlog and dead letters" meta={<span>a dead letter needs a person</span>} id="backlog">
        <div className="bc-ops-cards pt-3">
          <Backlog title="Automation outbox (Residences)" state={backlog.core} deadLabel="Dead letters (exhausted)" />
          <Backlog title="Atelier e-mail outbox" state={backlog.atelier} deadLabel="Dead letters" />
        </div>
        <p className="bc-meta bc-ops-wrap mt-2">Atelier dead letters are counted here only: requeueing them from Control is not built yet.</p>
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
