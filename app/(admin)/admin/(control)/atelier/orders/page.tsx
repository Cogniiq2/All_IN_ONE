import { atelierConfig } from '@/lib/atelier/config';
import type { Metadata } from 'next';
import Link from 'next/link';
import { requireOperator } from '@/lib/admin/auth';
import { loadAtelierOrders } from '@/lib/admin/ops-data';
import { applyOrderFilter, needsPerson, orderStatusPresentation, parseOrderFilter, type OrderFilter } from '@/lib/admin/atelier-orders';
import { formatEuro } from '@/lib/atelier/money';
import { EmptyState, Metric, PageHeader, Section, When } from '@/components/admin/primitives';
import { DemoNotice, StateNotice, ToneBadge } from '@/components/admin/ops/ops';

export const metadata: Metadata = { title: 'Atelier orders' };
export const dynamic = 'force-dynamic';

const FILTERS: Array<{ status: string | null; label: string }> = [
  { status: null, label: 'All' },
  { status: 'attention', label: 'Needs a person' },
  { status: 'paid', label: 'Paid' },
  { status: 'requires_review', label: 'Needs review' },
  { status: 'partially_refunded', label: 'Partly refunded' },
  { status: 'refund_pending', label: 'Refund pending' },
  { status: 'refunded', label: 'Refunded' },
  { status: 'pending', label: 'In checkout' },
  { status: 'expired', label: 'Expired' },
];

function href(filter: OrderFilter, change: Partial<OrderFilter>): string {
  const f = { ...filter, ...change };
  const q = new URLSearchParams();
  if (f.status) q.set('status', f.status);
  if (f.q) q.set('q', f.q);
  const s = q.toString();
  return `/admin/atelier/orders${s ? `?${s}` : ''}`;
}

/**
 * Every Atelier order across evenings. Read-only: what an order is comes from
 * Stripe's verified webhook and the database, never from a button here. The
 * one money action — a refund request — lives on the order and stays gated.
 */
export default async function AtelierOrdersPage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  await requireOperator('atelier.view', '/admin/atelier/orders', { atelierDemoData: atelierConfig().preview });
  const filter = parseOrderFilter(searchParams);
  const orders = await loadAtelierOrders();

  return (
    <>
      <PageHeader eyebrow="BoLaGio Atelier" title="Orders" description="Every ticket order, newest first. Paid means Stripe’s signed webhook confirmed the money; nothing on this page can change an order’s state." />
      <DemoNotice demo={orders.state === 'ok' && orders.demo} />
      {orders.state !== 'ok' ? (
        <StateNotice state={orders} subject="Atelier orders" />
      ) : (
        (() => {
          const all = orders.data;
          const items = applyOrderFilter(all, filter);
          const attention = all.filter(needsPerson);
          const owed = all.reduce((n, o) => n + o.remainderCents, 0);
          return (
            <>
              <div className="bc-metrics" style={{ ['--cols' as string]: 4 }}>
                <Metric label="Orders" value={all.length} note={`${all.filter((o) => o.paidAt).length} paid at some point`} />
                <Metric label="Needs a person" value={attention.length} note="review, refund pending, remainder owed" />
                <Metric label="In review" value={all.filter((o) => o.status === 'requires_review').length} note="paid, no ticket issued" />
                <Metric label="Remainder owed" value={formatEuro(owed, 'de')} note="partly refunded orders" />
              </div>

              <div className="bc-ops-filters">
                <nav className="bc-seg bc-ops-seg" aria-label="Status">
                  {FILTERS.map((f) => (
                    <Link key={f.label} href={href(filter, { status: f.status })} aria-current={filter.status === f.status ? 'true' : undefined}>
                      {f.label}
                    </Link>
                  ))}
                </nav>
                <form action="/admin/atelier/orders" method="get" className="flex min-w-0 flex-wrap items-center gap-2">
                  {filter.status && <input type="hidden" name="status" value={filter.status} />}
                  <input name="q" className="bc-input" style={{ width: 220 }} defaultValue={filter.q} placeholder="Order number or guest" aria-label="Search orders" />
                  <button type="submit" className="bc-btn sm">Search</button>
                </form>
              </div>

              <Section title="Orders" meta={<span>{items.length} shown</span>} id="orders">
                {items.length === 0 ? (
                  <EmptyState title={all.length === 0 ? 'No order yet' : 'Nothing matches'}>{all.length === 0 ? 'Orders appear when a guest starts checkout.' : <Link href="/admin/atelier/orders">Show all orders</Link>}</EmptyState>
                ) : (
                  <div className="bc-rows">
                    {items.map((o) => {
                      const s = orderStatusPresentation(o.status);
                      return (
                        <Link key={o.id} href={`/admin/atelier/orders/${o.orderNumber}`} className="bc-row-link">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="bc-ref bc-mono">{o.orderNumber}</span>
                            <ToneBadge label={s.label} tone={s.tone} />
                            {needsPerson(o) && <ToneBadge label="Needs a person" tone="critical" ghost />}
                            {!o.livemode && <span className="bc-meta">test mode</span>}
                            <span className="bc-meta ml-auto whitespace-nowrap">
                              <When value={o.createdAt} relative />
                            </span>
                          </div>
                          <div className="bc-meta mt-0.5 bc-ops-wrap">
                            {o.guestLabel} · {o.quantity} seat(s) · {formatEuro(o.receivedCents ?? o.totalCents, 'de')}
                            {o.refundedCents ? ` · −${formatEuro(o.refundedCents, 'de')} refunded` : ''}
                            {o.remainderCents ? ` · ${formatEuro(o.remainderCents, 'de')} remainder` : ''}
                            {o.editionTitle ? ` · ${o.editionTitle}` : ''}
                          </div>
                        </Link>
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
