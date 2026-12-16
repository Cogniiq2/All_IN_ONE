/**
 * GET /admin/atelier/editions/<id>/export?kind=guests|orders — CSV for the
 * door list or the accountant. Behind middleware (noindex, no-store) and the
 * operator session; capability atelier.export. Every cell passes the
 * spreadsheet-formula guard (lib/atelier/admin-input.ts).
 */
import { operatorFor } from '@/lib/admin/auth';
import { guestList } from '@/lib/atelier/admin';
import { centsToCsv, toCsv } from '@/lib/atelier/admin-input';
import { atelierConfig } from '@/lib/atelier/config';
import { atelierDb } from '@/lib/atelier/db';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const local = (iso: string | null) => (iso ? new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' }) : '');

export async function GET(request: Request, { params }: { params: { id: string } }) {
  const g = await operatorFor('atelier.export');
  if (!g.ok) return new Response(null, { status: g.reason === 'unauthenticated' ? 401 : 403 });
  if (!UUID.test(params.id) || !atelierConfig().database.configured) return new Response(null, { status: 404 });
  const kind = new URL(request.url).searchParams.get('kind') === 'orders' ? 'orders' : 'guests';
  const db = atelierDb();
  const { data: e } = await db.from('editions').select('slug').eq('id', params.id).maybeSingle();
  if (!e) return new Response(null, { status: 404 });

  let csv: string;
  if (kind === 'guests') {
    const rows = await guestList(params.id);
    csv = toCsv(
      ['Order', 'Ticket', 'Code', 'First name', 'Last name', 'Ticket status', 'Checked in', 'Order status'],
      rows
        .filter((t) => t.orders && ['paid', 'partially_refunded', 'requires_review', 'refund_pending'].includes(t.orders.status))
        .map((t) => [t.orders.order_number, t.seq, t.code, t.orders.first_name, t.orders.last_name, t.status, local(t.checked_in_at), t.orders.status]),
    );
  } else {
    const { data, error } = await db
      .from('orders')
      .select('order_number,status,quantity,unit_price_cents,total_cents,amount_received_cents,refunded_cents,vat_rate_bp,currency,paid_at,livemode,stripe_payment_intent,first_name,last_name,email,marketing_consent')
      .eq('edition_id', params.id)
      .not('paid_at', 'is', null)
      .order('paid_at');
    if (error) return new Response(null, { status: 500 });
    csv = toCsv(
      ['Order', 'Status', 'Seats', 'Unit price', 'Total', 'Received', 'Refunded', 'Kept after refunds', 'VAT rate %', 'VAT contained', 'Currency', 'Paid at', 'Mode', 'Stripe payment', 'First name', 'Last name', 'Email', 'Marketing consent'],
      (data ?? []).map((o) => {
        const received = o.amount_received_cents ?? 0;
        const net = received - o.refunded_cents;
        // Integer half-up: net × rate / (10000 + rate), exactly as edition_figures.
        const vat = Math.floor((net * o.vat_rate_bp * 2 + (10000 + o.vat_rate_bp)) / (2 * (10000 + o.vat_rate_bp)));
        return [o.order_number, o.status, o.quantity, centsToCsv(o.unit_price_cents), centsToCsv(o.total_cents), centsToCsv(received), centsToCsv(o.refunded_cents),
          centsToCsv(net), (o.vat_rate_bp / 100).toFixed(2).replace('.', ','), centsToCsv(vat), o.currency, local(o.paid_at), o.livemode ? 'live' : 'test',
          o.stripe_payment_intent, o.first_name, o.last_name, o.email, o.marketing_consent ? 'yes' : 'no'];
      }),
    );
  }

  await db.from('audit_log').insert({ actor: g.operator.email, action: `export.${kind}`, entity: 'edition', entity_id: params.id, detail: {} });
  return new Response(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="atelier-${e.slug}-${kind}.csv"`,
      'cache-control': 'no-store',
    },
  });
}
