import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireOperator } from '@/lib/admin/auth';
import { can } from '@/lib/admin/permissions';
import { atelierConfig } from '@/lib/atelier/config';
import { formatEuro } from '@/lib/atelier/money';
import { maskEmail } from '@/lib/admin/format';
import { atelierSource, loadAtelierOrder } from '@/lib/admin/ops-data';
import { isOrderNumber, orderStatusPresentation, shortId } from '@/lib/admin/atelier-orders';
import { BackLink, DegradedNotice, KeyValue, Notice, PageHeader, Section, When } from '@/components/admin/primitives';
import { RefundControls } from '@/components/admin/atelier/controls';
import { DemoNotice, StateNotice, Timeline, ToneBadge } from '@/components/admin/ops/ops';

export const dynamic = 'force-dynamic';

export function generateMetadata({ params }: { params: { orderNumber: string } }): Metadata {
  return { title: isOrderNumber(params.orderNumber) ? params.orderNumber : 'Atelier order' };
}

const REFUND_TONE: Record<string, string> = { requested: 'caution', pending: 'progress', succeeded: 'positive', failed: 'critical', canceled: 'muted' };
const euro = (cents: number) => formatEuro(cents, 'de');

/**
 * One Atelier order, as the records tell it: checkout, the verified payment,
 * tickets, mails with their delivery state, check-ins, refunds (a refund is
 * succeeded only when Stripe says so) and reviews. There is deliberately no
 * "mark as paid", no "re-run fulfilment" and no state override here.
 */
export default async function AtelierOrderPage({ params }: { params: { orderNumber: string } }) {
  const operator = await requireOperator('atelier.view', `/admin/atelier/orders/${encodeURIComponent(params.orderNumber)}`, { atelierDemoData: atelierConfig().preview });
  if (!isOrderNumber(params.orderNumber)) notFound();
  const view = await loadAtelierOrder(params.orderNumber);

  if (view.state !== 'ok') {
    return (
      <>
        <BackLink href="/admin/atelier/orders">Orders</BackLink>
        <PageHeader eyebrow="Atelier order" title={params.orderNumber} />
        <StateNotice state={view} subject="This order" />
      </>
    );
  }
  if (!view.data) notFound();
  const { order: o, item, tickets, refunds, timeline, gaps } = view.data;
  const status = orderStatusPresentation(o.status);
  const config = atelierConfig();
  const live = atelierSource() === 'live' && !operator.preview;
  const mayRefund = can(operator.role, 'atelier.refund') && live;

  return (
    <>
      <BackLink href="/admin/atelier/orders">Orders</BackLink>
      <PageHeader
        eyebrow={`Atelier order · ${status.label}`}
        title={<span className="bc-mono" style={{ fontSize: 'inherit' }}>{o.order_number}</span>}
        description={`${o.edition_title ?? 'Evening'}${o.edition_starts_at ? ` · ${new Date(o.edition_starts_at).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'short' })}` : ''} · ${o.quantity} seat(s)`}
      />
      <DemoNotice demo={view.demo} />
      {gaps.length > 0 && (
        <div className="mb-6">
          <DegradedNotice what={`Not shown: ${gaps.join(', ')}.`} />
        </div>
      )}

      {o.status === 'requires_review' && (
        <div className="mb-6">
          <Notice tone="critical" icon="warn" title="Needs a person.">
            Stripe confirmed a payment the database would not fulfil{o.review_reason ? ` (${o.review_reason.replace(/_/g, ' ')})` : ''}. No ticket was issued. Check the payment in the Stripe dashboard, then refund it or contact the guest.
          </Notice>
        </div>
      )}
      {item.remainderCents > 0 && (
        <div className="mb-6">
          <Notice tone="caution" icon="warn" title="Partly refunded.">
            {euro(o.refunded_cents)} of {euro(o.amount_received_cents ?? 0)} was refunded; {euro(item.remainderCents)} is still with BoLaGio. Decide whether the remainder is owed to the guest.
          </Notice>
        </div>
      )}

      <div className="grid gap-x-10 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <Section title="Timeline" meta={<span>oldest first</span>} id="timeline">
            <div className="pt-3">
              <Timeline entries={timeline} empty="Nothing recorded yet." />
            </div>
          </Section>
        </div>

        <div className="min-w-0">
          <Section title="Order" id="order">
            <div className="pt-3">
              <KeyValue
                rows={[
                  ['Status', <ToneBadge key="s" label={status.label} tone={status.tone} />],
                  ['Evening', <Link key="e" href={`/admin/atelier/editions/${o.edition_id}`}>{o.edition_title ?? 'Open the evening'}</Link>],
                  ['Seats', `${o.quantity} × ${euro(o.unit_price_cents)}`],
                  ['Total', euro(o.total_cents)],
                  ['Received', o.amount_received_cents === null ? <span className="dim">nothing verified</span> : euro(o.amount_received_cents)],
                  o.refunded_cents ? ['Refunded', `−${euro(o.refunded_cents)}`] : null,
                  item.remainderCents ? ['Remainder', euro(item.remainderCents)] : null,
                  ['Tickets', tickets.total ? `${tickets.valid} valid · ${tickets.checkedIn} checked in${tickets.void ? ` · ${tickets.void} void` : ''}` : <span className="dim">none issued</span>],
                  ['Guest', `${o.first_name} ${o.last_name}`],
                  ['E-mail', maskEmail(o.email)],
                  ['Language', o.locale.toUpperCase()],
                  ['Mode', o.livemode ? 'Live payment' : 'Stripe test mode'],
                  ['Created', <When key="c" value={o.created_at} />],
                  ['Paid', <When key="p" value={o.paid_at} />],
                  o.stripe_session_id ? ['Checkout', <span key="cs" className="bc-mono">{shortId(o.stripe_session_id)}</span>] : null,
                  o.stripe_payment_intent ? ['Payment', <span key="pi" className="bc-mono">{shortId(o.stripe_payment_intent)}</span>] : null,
                ]}
              />
            </div>
          </Section>

          <Section title="Refunds" meta={<span>succeeded only on Stripe’s confirmation</span>} id="refunds">
            <div className="grid gap-3 pt-3">
              {refunds.length === 0 ? (
                <p className="bc-meta">No refund requested.</p>
              ) : (
                <div className="bc-rows">
                  {refunds.map((r) => (
                    <div key={r.id} className="bc-row" style={{ gridTemplateColumns: 'minmax(0,1fr) auto', padding: '10px 0' }}>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span style={{ fontWeight: 500 }}>{euro(r.amount_cents)}</span>
                          <ToneBadge label={r.status} tone={REFUND_TONE[r.status] ?? 'neutral'} />
                          {r.stripe_refund_id && <span className="bc-mono bc-meta">{shortId(r.stripe_refund_id)}</span>}
                        </div>
                        <div className="bc-meta mt-0.5 bc-ops-wrap">
                          {r.requested_by ?? 'Stripe dashboard'}
                          {r.reason ? ` · ${r.reason}` : ''}
                        </div>
                      </div>
                      <span className="bc-meta whitespace-nowrap">
                        <When value={r.updated_at} relative />
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {mayRefund ? (
                <RefundControls
                  order={{ id: o.id, orderNumber: o.order_number, status: o.status, refunds: refunds.map((r) => ({ id: r.id, status: r.status, stripeRefundId: r.stripe_refund_id })) }}
                  refundsEnabled={config.refundsEnabled && config.stripe.configured}
                />
              ) : (
                <p className="bc-meta">{live ? 'Refunds are requested by administrators.' : 'Preview — read-only. Refunds cannot be requested from demo data.'}</p>
              )}
            </div>
          </Section>

          <p className="bc-meta mt-6" style={{ fontSize: 12 }}>
            An order’s state changes only through Stripe’s signed webhook and the database’s own rules. Control has no “mark as paid”, no “re-run fulfilment” and no state override.
          </p>
        </div>
      </div>
    </>
  );
}
