import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireOperator } from '@/lib/admin/auth';
import { can } from '@/lib/admin/permissions';
import { atelierConfig } from '@/lib/atelier/config';
import { getAdminEdition, listFormatsAdmin } from '@/lib/atelier/admin';
import { formatBpAsPercent, formatCentsAsInput, isoToBerlinLocal } from '@/lib/atelier/admin-input';
import { formatEuro } from '@/lib/atelier/money';
import { BackLink, EmptyState, KeyValue, Metric, Notice, PageHeader, Section } from '@/components/admin/primitives';
import { EditionForm, EditionLifecycle, HeroButton, MediaForm, NotifyWaitlistButton, PersonForm, PersonRowActions, RefundControls } from '@/components/admin/atelier/controls';
import { atelierSource } from '@/lib/admin/ops-data';
import { loadEditionEconomics } from '@/lib/atelier/economics';
import { EditionProfitability } from '@/components/admin/atelier/profitability';

export const metadata: Metadata = { title: 'Atelier evening' };
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'short' }) : '—');
const ORDER_TONE: Record<string, string> = { paid: 'positive', pending: 'progress', requires_review: 'critical', refund_pending: 'caution', refunded: 'muted', partially_refunded: 'caution', expired: 'muted', cancelled: 'muted' };

export default async function EditionPage({ params }: { params: { id: string } }) {
  const operator = await requireOperator('atelier.view', `/admin/atelier/editions/${params.id}`, { atelierDemoData: atelierConfig().preview });
  if (!UUID.test(params.id)) notFound();
  const config = atelierConfig();
  if (!config.database.configured && !config.preview) notFound();
  const [data, formats] = await Promise.all([getAdminEdition(params.id), listFormatsAdmin()]);
  if (!data) notFound();
  const { edition: e, figures: f } = data;
  const live = !operator.preview;
  const profitability = await loadEditionEconomics(e.id, data.orders, atelierSource());
  const mayEdit = can(operator.role, 'atelier.edit') && live;
  const mayPublish = can(operator.role, 'atelier.publish') && live;
  const mayRefund = can(operator.role, 'atelier.refund') && live;
  const mayExport = can(operator.role, 'atelier.export') && live;
  const final = e.status === 'cancelled' || e.status === 'archived';
  const payers = data.orders.filter((o) => ['paid', 'partially_refunded', 'requires_review'].includes(o.status)).length;
  const waiting = data.waitlist.filter((w) => !w.notifiedAt).length;
  const free = Math.max(e.capacity - f.seatsSold - f.seatsHeld, 0);
  const visibleOrders = data.orders.filter((o) => o.status !== 'expired' && o.status !== 'cancelled');
  const releasedOrders = data.orders.length - visibleOrders.length;

  return (
    <>
      <BackLink href="/admin/atelier">All evenings</BackLink>
      <PageHeader
        eyebrow={`Atelier · ${e.formatCode} · ${e.status}`}
        title={e.titleDe}
        description={`${when(e.startsAt)} · ${formatEuro(e.priceCents, 'de')} per seat · VAT ${e.vatRateBp === null ? 'not set' : `${formatBpAsPercent(e.vatRateBp)} %`}`}
        actions={e.status === 'published' ? <Link className="bc-btn sm" href={`/atelier/events/${e.slug}`} target="_blank">Public page ↗</Link> : undefined}
      />

      {e.vatRateBp === null && !final && (
        <Notice tone="caution" title="VAT is not set">The database refuses to publish this evening until the VAT rate — agreed with the Steuerberater — is entered below.</Notice>
      )}
      {f.requiresReview > 0 && (
        <Notice tone="critical" title={`${f.requiresReview} order(s) need a person`}>
          Stripe reported a payment that did not match the order (amount, currency, mode, or a hold that had ended). No ticket was issued. Check the payment in Stripe, then either refund it or contact the guest.
        </Notice>
      )}

      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        <Metric label="Seats sold" value={`${f.seatsSold} / ${e.capacity}`} note={f.seatsHeld ? `${f.seatsHeld} held in checkout` : `${free} free`} />
        <Metric label="Checked in" value={f.checkedIn} />
        <Metric label="Gross received" value={formatEuro(f.grossCents, 'de')} note={`${f.ordersPaid} paid order(s)`} />
        <Metric label="Refunded" value={formatEuro(f.refundedCents, 'de')} note={f.refundsInFlight ? `${f.refundsInFlight} in flight` : undefined} />
        <Metric label="Kept after refunds" value={formatEuro(f.netCents, 'de')} note={`of which VAT ${formatEuro(f.vatContainedCents, 'de')} (at each order’s rate)`} />
      </div>

      <Section title="Costs and profitability" meta={<span>{profitability.state === 'ok' && profitability.demo ? 'Preview · demo figures' : 'integer cents · verified figures only'}</span>} id="profitability">
        {/* Costs stay enterable after a cancellation (an artist fee is still owed). In any preview every command is refused ("Preview — read-only"). */}
        <EditionProfitability view={profitability} editionId={e.id} controls={can(operator.role, 'atelier.edit')} readOnly={!live || config.preview || profitability.state !== 'ok' || profitability.demo} />
      </Section>

      <Section title="Status" id="status">
        <EditionLifecycle id={e.id} slug={e.slug} status={e.status} mayPublish={mayPublish} mayEdit={mayEdit} />
        {mayExport && (
          <div className="flex flex-wrap gap-2 pt-3">
            <a className="bc-btn sm" href={`/admin/atelier/editions/${e.id}/export?kind=guests`}>Guest list (CSV)</a>
            <a className="bc-btn sm" href={`/admin/atelier/editions/${e.id}/export?kind=orders`}>Orders & money (CSV)</a>
          </div>
        )}
      </Section>

      <Section title="Orders" meta={<span>{visibleOrders.length} shown{releasedOrders ? ` · ${releasedOrders} expired or released hidden` : ''}</span>} id="orders">
        {!config.refundsEnabled && mayRefund && <p className="bc-meta pb-2">Refunds from Control are off on this deployment (ATELIER_REFUNDS_ENABLED). A refund made in the Stripe dashboard is still recorded here by the webhook.</p>}
        {visibleOrders.length === 0 ? <EmptyState title="No orders yet" /> : (
          <div className="bc-table-wrap">
            <table className="bc-table">
              <thead><tr><th>Order</th><th>Guest</th><th>Seats</th><th>Amount</th><th>Status</th><th>Tickets</th>{mayRefund && <th>Refund</th>}</tr></thead>
              <tbody>
                {visibleOrders.map((o) => (
                  <tr key={o.id}>
                    <td><Link href={`/admin/atelier/orders/${o.orderNumber}`} className="bc-ref">{o.orderNumber}</Link><div className="bc-meta">{when(o.paidAt ?? o.createdAt)}{o.livemode ? '' : ' · test'}</div></td>
                    <td>{o.firstName} {o.lastName}<div className="bc-meta">{o.email}{o.marketingConsent ? ' · newsletter yes' : ''}</div></td>
                    <td>{o.quantity}</td>
                    <td>{formatEuro(o.amountReceivedCents ?? o.totalCents, 'de')}{o.refundedCents ? <div className="bc-meta">−{formatEuro(o.refundedCents, 'de')} refunded</div> : null}</td>
                    <td><span className="bc-badge" data-tone={ORDER_TONE[o.status] ?? 'neutral'}>{o.status}</span>{o.reviewReason && <div className="bc-meta">{o.reviewReason}</div>}</td>
                    <td>{o.tickets.total ? `${o.tickets.checkedIn}/${o.tickets.total - o.tickets.void} in` : '—'}{o.tickets.void ? <div className="bc-meta">{o.tickets.void} void</div> : null}</td>
                    {mayRefund && (
                      <td>
                        {o.refunds.length > 0 && <div className="bc-meta pb-1">{o.refunds.map((r) => `${r.status} ${formatEuro(r.amountCents, 'de')}`).join(' · ')}</div>}
                        <RefundControls order={o} refundsEnabled={config.refundsEnabled && config.stripe.configured} />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title="Artists, DJs and hosts" meta={<span>shown publicly only when confirmed</span>} id="people">
        {data.people.length === 0 ? <p className="bc-meta">Nobody yet. Do not announce a name before the booking is confirmed.</p> : (
          <div className="grid gap-2">
            {data.people.map((p) => (
              <div key={p.id} className="bc-card flex flex-wrap items-center justify-between gap-2" style={{ padding: 12 }}>
                <div><strong>{p.name}</strong> <span className="bc-meta">{p.role}</span> <span className="bc-badge" data-tone={p.confirmed ? 'positive' : 'neutral'}>{p.confirmed ? 'confirmed' : 'not confirmed'}</span></div>
                <PersonRowActions id={p.id} confirmed={p.confirmed} mayEdit={mayEdit && !final} />
              </div>
            ))}
          </div>
        )}
        {mayEdit && !final && <details className="bc-details mt-3"><summary>Add a person</summary><PersonForm editionId={e.id} /></details>}
      </Section>

      <Section title="Waitlist" meta={<span>{data.waitlist.length} on this evening · {waiting} not yet told</span>} id="waitlist">
        {data.waitlist.length === 0 ? <p className="bc-meta">Nobody is waiting.</p> : (
          <ul className="grid gap-1 text-[13px]">
            {data.waitlist.map((w) => <li key={w.id}>{w.name} · {w.email} · {w.quantity} seat(s) · {w.notifiedAt ? `told ${when(w.notifiedAt)}` : `since ${when(w.createdAt)}`}</li>)}
          </ul>
        )}
        {mayEdit && waiting > 0 && e.status === 'published' && free > 0 && <div className="pt-3"><NotifyWaitlistButton editionId={e.id} waiting={waiting} /></div>}
      </Section>

      <Section title="Images" meta={<span>real photography only in production; placeholders are labelled</span>} id="media">
        {data.media.length === 0 ? <p className="bc-meta">No image registered yet.</p> : (
          <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
            {data.media.map((m) => (
              <div key={m.id} className="bc-card grid gap-2" style={{ padding: 10 }}>
                <div className="bc-meta" style={{ wordBreak: 'break-all' }}>{m.url}</div>
                <div className="text-[13px]">{m.altDe}</div>
                <div className="flex flex-wrap gap-1">
                  {m.isPlaceholder && <span className="bc-badge" data-tone="caution">placeholder</span>}
                  {m.consentConfirmed && <span className="bc-badge" data-tone="positive">consent</span>}
                </div>
                <HeroButton editionId={e.id} mediaId={m.id} current={e.heroMediaId === m.id} mayEdit={mayEdit && !final} />
              </div>
            ))}
          </div>
        )}
        {mayEdit && !final && <details className="bc-details mt-3"><summary>Register an image</summary><MediaForm editionId={e.id} placeholdersAllowed={config.placeholderMedia} /></details>}
      </Section>

      {mayEdit && !final && (
        <Section title="Edit" id="edit">
          <EditionForm
            hasPayers={payers > 0}
            formats={formats}
            defaults={{
              id: e.id, updated_at: e.updatedAt, slug: e.slug, format_code: e.formatCode, title_de: e.titleDe, title_en: e.titleEn,
              theme_de: e.themeDe ?? '', theme_en: e.themeEn ?? '', description_de: e.descriptionDe, description_en: e.descriptionEn,
              doors_at: isoToBerlinLocal(e.doorsAt), starts_at: isoToBerlinLocal(e.startsAt), ends_at: isoToBerlinLocal(e.endsAt),
              capacity: String(e.capacity), price: formatCentsAsInput(e.priceCents), vat: formatBpAsPercent(e.vatRateBp),
              max_per_order: String(e.maxPerOrder), minimum_age: e.minimumAge === null ? '' : String(e.minimumAge),
              sales_open_at: isoToBerlinLocal(e.salesOpenAt), sales_close_at: isoToBerlinLocal(e.salesCloseAt),
            }}
          />
          <p className="bc-meta pt-2">A new price applies to new orders only; paid orders keep theirs. Capacity cannot go below seats sold or held — the database refuses it.</p>
        </Section>
      )}

      <Section title="History" id="audit">
        {data.audit.length === 0 ? <p className="bc-meta">Nothing recorded yet.</p> : (
          <KeyValue rows={data.audit.map((a) => [when(a.at), `${a.action} · ${a.actor}`] as [string, string])} />
        )}
      </Section>
    </>
  );
}
