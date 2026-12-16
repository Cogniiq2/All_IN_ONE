import type { Metadata } from 'next';
import Link from 'next/link';
import { requireOperator } from '@/lib/admin/auth';
import { can } from '@/lib/admin/permissions';
import { atelierConfig } from '@/lib/atelier/config';
import { listAdminEditions, listFormatsAdmin, outboxBacklog, searchOrders } from '@/lib/atelier/admin';
import { formatEuro } from '@/lib/atelier/money';
import { PageHeader, Section, EmptyState, ErrorNotice, Metric } from '@/components/admin/primitives';
import { DrainOutboxButton, EditionForm } from '@/components/admin/atelier/controls';
import { loadAtelierOrders } from '@/lib/admin/ops-data';

export const metadata: Metadata = { title: 'Atelier' };
export const dynamic = 'force-dynamic';

const STATUS_TONE: Record<string, string> = { draft: 'neutral', published: 'positive', cancelled: 'critical', archived: 'muted' };
const when = (iso: string) => new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export default async function AtelierPage({ searchParams }: { searchParams: { q?: string } }) {
  const operator = await requireOperator('atelier.view', '/admin/atelier', { atelierDemoData: atelierConfig().preview });
  const config = atelierConfig();
  const mayEdit = can(operator.role, 'atelier.edit') && !operator.preview;
  // Staging preview: the same screens over labelled demonstration rows (lib/atelier/preview.ts).
  if (!config.database.configured && !config.preview) {
    return <PageHeader eyebrow="BoLaGio Atelier" title="Evenings" description="Drink & Paint in collaboration with Galerie 26." />;
  }

  let data: Awaited<ReturnType<typeof listAdminEditions>> = [];
  let formats: Awaited<ReturnType<typeof listFormatsAdmin>> = [];
  let backlog = { pending: 0, failed: 0 };
  let loadError = false;
  const q = (searchParams.q ?? '').slice(0, 80);
  let found: Awaited<ReturnType<typeof searchOrders>> = [];
  try {
    [data, formats, backlog, found] = await Promise.all([listAdminEditions(), listFormatsAdmin(), outboxBacklog(), q ? searchOrders(q) : Promise.resolve([])]);
  } catch {
    loadError = true;
  }

  const upcoming = data.filter((e) => Date.parse(e.endsAt) > Date.now() && e.status !== 'cancelled');
  const sold = upcoming.reduce((n, e) => n + e.figures.seatsSold, 0);
  const capacity = upcoming.filter((e) => e.status === 'published').reduce((n, e) => n + e.capacity, 0);
  const review = data.reduce((n, e) => n + e.figures.requiresReview + e.figures.refundsInFlight, 0);
  // A-10: a partly refunded order whose remainder is still owed needs a person too.
  const orders = await loadAtelierOrders();
  const partial = orders.state === 'ok' ? orders.data.filter((o) => o.status === 'partially_refunded' && o.remainderCents > 0).length : null;

  return (
    <>
      <PageHeader eyebrow="BoLaGio Atelier" title="Evenings" description="Drink & Paint in collaboration with Galerie 26. Prices, seats and VAT come from here; the public page and Stripe Checkout only ever read them." />
      {loadError && <ErrorNotice title="The Atelier database could not be read">Check that migrations 20261216120000 and 20261216130000 are applied to the Atelier project.</ErrorNotice>}

      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
        <Metric label="Upcoming evenings" value={upcoming.length} />
        <Metric label="Seats sold (upcoming)" value={capacity ? `${sold} / ${capacity}` : sold} />
        <Metric
          label="Needs a person"
          value={partial === null ? review : review + partial}
          note={
            <Link href="/admin/atelier/orders?status=attention">
              {partial === null ? 'orders in review or refunds in flight; partial refunds not measured' : review + partial ? `${review} in review or refunds in flight · ${partial} partly refunded` : 'see orders'}
            </Link>
          }
        />
        <Metric label="Emails queued" value={backlog.pending} note={backlog.failed ? `${backlog.failed} failed` : undefined} />
      </div>

      <Section title="Find an order" id="search">
        <form className="flex flex-wrap items-end gap-2" action="/admin/atelier" method="get">
          <label className="bc-field" style={{ flex: '1 1 260px' }}>
            <span className="bc-label">Booking number, email or last name</span>
            <input name="q" className="bc-input" defaultValue={q} minLength={3} />
          </label>
          <button className="bc-btn" type="submit">Search</button>
        </form>
        {q && (found.length === 0 ? <p className="bc-meta pt-2">No order matches “{q}”.</p> : (
          <div className="bc-table-wrap mt-3">
            <table className="bc-table">
              <thead><tr><th>Order</th><th>Guest</th><th>Seats</th><th>Status</th><th>Evening</th></tr></thead>
              <tbody>
                {found.map((o) => (
                  <tr key={o.id}>
                    <td><Link href={`/admin/atelier/orders/${o.orderNumber}`}>{o.orderNumber}</Link></td>
                    <td>{o.name}<div className="bc-meta">{o.email}</div></td>
                    <td>{o.quantity}</td>
                    <td><span className="bc-badge">{o.status}</span></td>
                    <td>{o.editionTitle}<div className="bc-meta">{o.startsAt ? when(o.startsAt) : ''}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </Section>

      <Section title="Evenings" meta={<span>newest first</span>} id="editions">
        {data.length === 0 ? (
          <EmptyState title="No evening yet">Create the first draft below. Nothing is visible to guests until an administrator publishes it.</EmptyState>
        ) : (
          <div className="bc-table-wrap">
            <table className="bc-table">
              <thead><tr><th>Evening</th><th>When</th><th>Status</th><th>Seats</th><th>Price</th><th>Kept after refunds</th></tr></thead>
              <tbody>
                {data.map((e) => (
                  <tr key={e.id}>
                    <td><Link href={`/admin/atelier/editions/${e.id}`}>{e.titleDe}</Link><div className="bc-meta">{e.formatCode} · /{e.slug}</div></td>
                    <td>{when(e.startsAt)}</td>
                    <td><span className="bc-badge" data-tone={STATUS_TONE[e.status]}>{e.status}</span>{e.vatRateBp === null && <div className="bc-meta">VAT not set</div>}</td>
                    <td>{e.figures.seatsSold} / {e.capacity}{e.figures.seatsHeld ? <div className="bc-meta">{e.figures.seatsHeld} held</div> : null}</td>
                    <td>{formatEuro(e.priceCents, 'de')}</td>
                    <td>{formatEuro(e.figures.netCents, 'de')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="pt-3"><DrainOutboxButton /></div>
      </Section>

      {mayEdit && !loadError && (
        <Section title="New evening" meta={<span>created as a draft</span>} id="new">
          <EditionForm defaults={{}} formats={formats} hasPayers={false} />
        </Section>
      )}
    </>
  );
}
