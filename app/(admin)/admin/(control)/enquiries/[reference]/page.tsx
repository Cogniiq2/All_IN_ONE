import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireOperator } from '@/lib/admin/auth';
import { can } from '@/lib/admin/permissions';
import { loadEnquiry } from '@/lib/admin/ops-data';
import { addEnquiryNoteAction, assignEnquiryAction, setEnquiryFollowUpAction, setEnquiryStatusAction } from '@/lib/admin/ops-actions';
import { DIVISION_LABEL, ENQUIRY_STATUSES, LOST_REASONS, LOST_REASON_LABEL, STATUS_LABEL, STATUS_TONE, isEnquiryReference, isoToBerlinLocal } from '@/lib/admin/enquiries';
import { formatInstant } from '@/lib/admin/format';
import { BackLink, DegradedNotice, KeyValue, PageHeader, Section, When } from '@/components/admin/primitives';
import { DemoNotice, StateNotice, Timeline, ToneBadge } from '@/components/admin/ops/ops';
import { OpsForm, StatusFields } from '@/components/admin/ops/ops-form';

export const dynamic = 'force-dynamic';

export function generateMetadata({ params }: { params: { reference: string } }): Metadata {
  return { title: isEnquiryReference(params.reference) ? params.reference : 'Enquiry' };
}

/**
 * One enquiry: what was asked, what was sent, what was decided. The timeline
 * is assembled from the records themselves (enquiry, mail ledger, notes,
 * operator audit, system events); a record that could not be read is named.
 */
export default async function EnquiryPage({ params }: { params: { reference: string } }) {
  const operator = await requireOperator('enquiries.view', `/admin/enquiries/${encodeURIComponent(params.reference)}`);
  const reference = params.reference;
  if (!isEnquiryReference(reference)) notFound();
  const view = await loadEnquiry(reference);
  const mayEdit = can(operator.role, 'enquiries.edit') && !operator.preview;

  if (view.state !== 'ok') {
    return (
      <>
        <BackLink href="/admin/enquiries">Enquiries</BackLink>
        <PageHeader eyebrow="Enquiry" title={reference} />
        <StateNotice state={view} subject="This enquiry" />
      </>
    );
  }
  if (!view.data) notFound();
  const { detail: e, timeline, gaps } = view.data;

  return (
    <>
      <BackLink href="/admin/enquiries">Enquiries</BackLink>
      <PageHeader
        eyebrow={`Enquiry · ${e.division ? DIVISION_LABEL[e.division] : 'Unknown division'}`}
        title={<span className="bc-mono" style={{ fontSize: 'inherit' }}>{e.reference}</span>}
        description={e.summary || undefined}
      />
      <DemoNotice demo={view.demo} />
      {gaps.length > 0 && (
        <div className="mb-6">
          <DegradedNotice what={`Not shown: ${gaps.join(', ')}.`} />
        </div>
      )}

      <div className="grid gap-x-10 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <Section title="Timeline" meta={<span>oldest first</span>} id="timeline">
            <div className="pt-3">
              <Timeline entries={timeline} empty="Nothing recorded yet." />
            </div>
          </Section>

          <Section title="What was asked" id="details">
            <div className="pt-3">
              {e.details.length === 0 ? (
                <p className="bc-meta">No further fields.</p>
              ) : (
                <KeyValue rows={e.details.map(([k, v]) => [k, <span key={k} className="bc-ops-wrap">{v}</span>])} />
              )}
            </div>
          </Section>
        </div>

        <div className="min-w-0">
          <Section title="Enquiry" id="summary">
            <div className="pt-3">
              <KeyValue
                rows={[
                  ['Status', e.status ? <ToneBadge label={STATUS_LABEL[e.status]} tone={STATUS_TONE[e.status]} /> : e.rawStatus],
                  e.lostReason ? ['Reason lost', LOST_REASON_LABEL[e.lostReason]] : null,
                  e.outcomeRef ? ['Outcome', <span key="o" className="bc-mono">{e.outcomeRef}</span>] : null,
                  ['Owner', e.owner ?? <span className="dim">unassigned</span>],
                  ['Follow up', e.followUpAt ? <span key="f">{formatInstant(e.followUpAt)}{e.overdue ? <> · <ToneBadge label="Past follow-up" tone="caution" ghost /></> : null}</span> : <span className="dim">no date</span>],
                  ['Received', <When key="r" value={e.receivedAt} />],
                  ['Form', <span key="k" className="bc-mono">{e.kind}</span>],
                  ['Language', e.locale.toUpperCase()],
                  ['Name', e.name],
                  ['E-mail', <a key="m" href={`mailto:${e.email}`} className="bc-ops-wrap">{e.email}</a>],
                  e.phone ? ['Phone', <a key="p" href={`tel:${e.phone.replace(/[^+\d]/g, '')}`}>{e.phone}</a>] : null,
                  e.artworkSlug ? ['Artwork', <span key="a" className="bc-mono">{e.artworkSlug}</span>] : null,
                ]}
              />
            </div>
          </Section>

          {mayEdit ? (
            <>
              <Section title="Status" id="status">
                <div className="pt-3">
                  <OpsForm action={setEnquiryStatusAction.bind(null, e.reference)} submitLabel="Save status">
                    <StatusFields
                      current={e.rawStatus}
                      statuses={ENQUIRY_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))}
                      lostReasons={LOST_REASONS.map((r) => ({ value: r, label: LOST_REASON_LABEL[r] }))}
                    />
                  </OpsForm>
                </div>
              </Section>

              <Section title="Owner and follow-up" id="owner">
                <div className="grid gap-6 pt-3">
                  <OpsForm action={assignEnquiryAction.bind(null, e.reference)} submitLabel="Save owner" secondary>
                    <div className="bc-field">
                      <label htmlFor="enq-owner">Owner (name or e-mail; empty removes it)</label>
                      <input id="enq-owner" name="owner" className="bc-input" defaultValue={e.owner ?? ''} maxLength={200} placeholder="me" />
                    </div>
                  </OpsForm>
                  <OpsForm action={setEnquiryFollowUpAction.bind(null, e.reference)} submitLabel="Save follow-up" secondary>
                    <div className="bc-field">
                      <label htmlFor="enq-follow">Follow up by (Berlin time; empty clears it)</label>
                      <input id="enq-follow" name="follow_up_at" type="datetime-local" className="bc-input" defaultValue={isoToBerlinLocal(e.followUpAt)} />
                    </div>
                  </OpsForm>
                </div>
              </Section>

              <Section title="Add a note" meta={<span>notes are permanent</span>} id="note">
                <div className="pt-3">
                  <OpsForm action={addEnquiryNoteAction.bind(null, e.reference)} submitLabel="Add note" resetOnSuccess>
                    <div className="bc-field">
                      <label htmlFor="enq-note">Note</label>
                      <textarea id="enq-note" name="body" className="bc-input" rows={4} maxLength={4000} style={{ height: 'auto', padding: '8px 12px' }} required />
                    </div>
                  </OpsForm>
                </div>
              </Section>
            </>
          ) : (
            <p className="bc-meta mt-6">{operator.preview ? 'Preview — read-only.' : 'Your role can read this enquiry; changes are made by operators.'}</p>
          )}
        </div>
      </div>
    </>
  );
}
