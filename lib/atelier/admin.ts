import 'server-only';
import { atelierDb } from './db';

/**
 * Reads for the Atelier screens in BoLaGio Control. Service role, the
 * Atelier's OWN database. Every caller has passed `requireOperator('atelier.view')`
 * first; nothing here is reachable from the public site.
 */
type Row = Record<string, any>;

export interface AdminEdition {
  id: string;
  slug: string;
  formatCode: string;
  titleDe: string;
  titleEn: string;
  themeDe: string | null;
  themeEn: string | null;
  descriptionDe: string;
  descriptionEn: string;
  doorsAt: string;
  startsAt: string;
  endsAt: string;
  capacity: number;
  priceCents: number;
  vatRateBp: number | null;
  maxPerOrder: number;
  minimumAge: number | null;
  status: 'draft' | 'published' | 'cancelled' | 'archived';
  salesOpenAt: string | null;
  salesCloseAt: string | null;
  heroMediaId: string | null;
  publishedAt: string | null;
  updatedAt: string;
}

export interface EditionFigures {
  seatsSold: number;
  seatsHeld: number;
  checkedIn: number;
  ordersPaid: number;
  grossCents: number;
  refundedCents: number;
  netCents: number;
  vatContainedCents: number;
  requiresReview: number;
  refundsInFlight: number;
}

export const EMPTY_FIGURES: EditionFigures = {
  seatsSold: 0, seatsHeld: 0, checkedIn: 0, ordersPaid: 0, grossCents: 0, refundedCents: 0, netCents: 0, vatContainedCents: 0, requiresReview: 0, refundsInFlight: 0,
};

function edition(r: Row): AdminEdition {
  return {
    id: r.id, slug: r.slug, formatCode: r.format_code, titleDe: r.title_de, titleEn: r.title_en, themeDe: r.theme_de, themeEn: r.theme_en,
    descriptionDe: r.description_de, descriptionEn: r.description_en, doorsAt: r.doors_at, startsAt: r.starts_at, endsAt: r.ends_at,
    capacity: r.capacity, priceCents: r.price_cents, vatRateBp: r.vat_rate_bp, maxPerOrder: r.max_per_order, minimumAge: r.minimum_age,
    status: r.status, salesOpenAt: r.sales_open_at, salesCloseAt: r.sales_close_at, heroMediaId: r.hero_media_id, publishedAt: r.published_at,
    updatedAt: r.updated_at,
  };
}

function figures(r: Row | undefined): EditionFigures {
  if (!r) return EMPTY_FIGURES;
  return {
    seatsSold: r.seats_sold, seatsHeld: r.seats_held, checkedIn: r.checked_in, ordersPaid: r.orders_paid,
    grossCents: Number(r.gross_cents), refundedCents: Number(r.refunded_cents), netCents: Number(r.net_cents),
    vatContainedCents: Number(r.vat_contained_cents), requiresReview: r.requires_review, refundsInFlight: r.refunds_in_flight,
  };
}

function check<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return (res.data ?? ([] as unknown)) as T;
}

export async function listAdminEditions(): Promise<Array<AdminEdition & { figures: EditionFigures }>> {
  const db = atelierDb();
  const [eds, figs] = await Promise.all([
    db.from('editions').select('*').order('starts_at', { ascending: false }).limit(200),
    db.rpc('edition_figures', { p_edition_id: null }),
  ]);
  const byId = new Map((check<Row[]>(figs, 'figures')).map((f) => [f.edition_id, f]));
  return check<Row[]>(eds, 'editions').map((r) => ({ ...edition(r), figures: figures(byId.get(r.id)) }));
}

export interface AdminPerson { id: string; role: 'artist' | 'dj' | 'host'; name: string; noteDe: string | null; noteEn: string | null; link: string | null; confirmed: boolean; sort: number }
export interface AdminOrder {
  id: string; orderNumber: string; status: string; quantity: number; totalCents: number; amountReceivedCents: number | null; refundedCents: number;
  firstName: string; lastName: string; email: string; locale: string; marketingConsent: boolean; paidAt: string | null; createdAt: string;
  holdExpiresAt: string; reviewReason: string | null; livemode: boolean; tickets: { total: number; checkedIn: number; void: number };
  refunds: Array<{ id: string; status: string; amountCents: number; stripeRefundId: string | null; requestedBy: string | null; createdAt: string }>;
}
export interface AdminMedia { id: string; url: string; altDe: string; altEn: string; credit: string | null; isPlaceholder: boolean; consentConfirmed: boolean }
export interface AuditRow { at: string; actor: string; action: string; detail: Record<string, unknown> }

export async function getAdminEdition(id: string) {
  const db = atelierDb();
  const [e, figs, people, orders, waitlist, media] = await Promise.all([
    db.from('editions').select('*').eq('id', id).maybeSingle(),
    db.rpc('edition_figures', { p_edition_id: id }),
    db.from('edition_people').select('*').eq('edition_id', id).order('sort').order('name'),
    db.from('orders').select('*, tickets(status), refunds(id,status,amount_cents,stripe_refund_id,requested_by,created_at)').eq('edition_id', id).order('created_at', { ascending: false }).limit(500),
    db.from('waitlist').select('*').eq('edition_id', id).order('created_at'),
    db.from('media').select('*').order('created_at', { ascending: false }).limit(100),
  ]);
  const row = check<Row | null>(e, 'edition');
  if (!row) return null;
  const orderRows = check<Row[]>(orders, 'orders');
  const audit = await db
    .from('audit_log')
    .select('at,actor,action,detail')
    .in('entity_id', [id, ...orderRows.slice(0, 300).map((o) => o.id as string)])
    .order('at', { ascending: false })
    .limit(60);
  return {
    edition: edition(row),
    figures: figures(check<Row[]>(figs, 'figures')[0]),
    people: check<Row[]>(people, 'people').map((p): AdminPerson => ({ id: p.id, role: p.role, name: p.name, noteDe: p.note_de, noteEn: p.note_en, link: p.link, confirmed: p.confirmed, sort: p.sort })),
    orders: orderRows.map((o): AdminOrder => {
      const tickets = (o.tickets ?? []) as Row[];
      return {
        id: o.id, orderNumber: o.order_number, status: o.status, quantity: o.quantity, totalCents: o.total_cents, amountReceivedCents: o.amount_received_cents,
        refundedCents: o.refunded_cents, firstName: o.first_name, lastName: o.last_name, email: o.email, locale: o.locale, marketingConsent: o.marketing_consent,
        paidAt: o.paid_at, createdAt: o.created_at, holdExpiresAt: o.hold_expires_at, reviewReason: o.review_reason, livemode: o.livemode,
        tickets: { total: tickets.length, checkedIn: tickets.filter((t) => t.status === 'checked_in').length, void: tickets.filter((t) => t.status === 'void').length },
        refunds: ((o.refunds ?? []) as Row[]).map((r) => ({ id: r.id, status: r.status, amountCents: r.amount_cents, stripeRefundId: r.stripe_refund_id, requestedBy: r.requested_by, createdAt: r.created_at })),
      };
    }),
    waitlist: check<Row[]>(waitlist, 'waitlist').map((w) => ({ id: w.id as string, name: w.name as string, email: w.email as string, quantity: w.quantity as number, notifiedAt: w.notified_at as string | null, createdAt: w.created_at as string })),
    media: check<Row[]>(media, 'media').map((m): AdminMedia => ({ id: m.id, url: m.url, altDe: m.alt_de, altEn: m.alt_en, credit: m.credit, isPlaceholder: m.is_placeholder, consentConfirmed: m.consent_confirmed })),
    audit: check<Row[]>(audit, 'audit')
      .map((a): AuditRow => ({ at: a.at, actor: a.actor, action: a.action, detail: a.detail ?? {} })),
  };
}

export async function listFormatsAdmin(): Promise<Array<{ code: string; nameDe: string; active: boolean; durationMinutes: number; defaultPriceCents: number; defaultCapacity: number }>> {
  const r = await atelierDb().from('formats').select('code,name_de,active,duration_minutes,default_price_cents,default_capacity').order('sort');
  return check<Row[]>(r, 'formats').map((f) => ({ code: f.code, nameDe: f.name_de, active: f.active, durationMinutes: f.duration_minutes, defaultPriceCents: f.default_price_cents, defaultCapacity: f.default_capacity }));
}

/** Order search across editions: booking number, email or last name. */
export async function searchOrders(q: string): Promise<Array<{ id: string; orderNumber: string; status: string; name: string; email: string; quantity: number; editionId: string; editionTitle: string; startsAt: string }>> {
  const term = q.trim().slice(0, 80);
  if (term.length < 3) return [];
  // PostgREST filter syntax is reserved: strip what could break out of the value.
  const safe = term.replace(/[,()*%\\]/g, ' ').trim();
  if (!safe) return [];
  const r = await atelierDb()
    .from('orders')
    .select('id,order_number,status,first_name,last_name,email,quantity,edition_id,editions(title_de,starts_at)')
    .or(`order_number.ilike.*${safe}*,email.ilike.*${safe}*,last_name.ilike.*${safe}*`)
    .order('created_at', { ascending: false })
    .limit(30);
  return check<Row[]>(r, 'orders').map((o) => ({
    id: o.id, orderNumber: o.order_number, status: o.status, name: `${o.first_name} ${o.last_name}`, email: o.email, quantity: o.quantity,
    editionId: o.edition_id, editionTitle: o.editions?.title_de ?? '', startsAt: o.editions?.starts_at ?? '',
  }));
}

export async function listEnquiries() {
  const r = await atelierDb().from('private_enquiries').select('*').order('created_at', { ascending: false }).limit(200);
  return check<Row[]>(r, 'enquiries').map((q) => ({
    id: q.id as string, kind: q.kind as string, groupSize: q.group_size as number, preferredDate: q.preferred_date as string | null, name: q.name as string,
    email: q.email as string, phone: q.phone as string | null, company: q.company as string | null, message: q.message as string, status: q.status as string,
    createdAt: q.created_at as string,
  }));
}

export async function listGeneralWaitlist() {
  const r = await atelierDb().from('waitlist').select('*').is('edition_id', null).order('created_at', { ascending: false }).limit(300);
  return check<Row[]>(r, 'waitlist').map((w) => ({ id: w.id as string, name: w.name as string, email: w.email as string, quantity: w.quantity as number, createdAt: w.created_at as string }));
}

export async function outboxBacklog(): Promise<{ pending: number; failed: number }> {
  const db = atelierDb();
  const [p, f] = await Promise.all([
    db.from('email_outbox').select('id', { count: 'exact', head: true }).in('status', ['pending', 'sending']),
    db.from('email_outbox').select('id', { count: 'exact', head: true }).eq('status', 'failed'),
  ]);
  return { pending: p.count ?? 0, failed: f.count ?? 0 };
}

/** Editions the door can check in for: today ±1 day, not cancelled. */
export async function editionsForDoor(): Promise<Array<{ id: string; title: string; startsAt: string }>> {
  const from = new Date(Date.now() - 36 * 3600_000).toISOString();
  const to = new Date(Date.now() + 36 * 3600_000).toISOString();
  const r = await atelierDb().from('editions').select('id,title_de,starts_at').eq('status', 'published').gte('starts_at', from).lte('starts_at', to).order('starts_at');
  return check<Row[]>(r, 'editions').map((e) => ({ id: e.id, title: e.title_de, startsAt: e.starts_at }));
}

export async function guestList(editionId: string) {
  const r = await atelierDb()
    .from('tickets')
    .select('seq,code,status,checked_in_at,orders(order_number,first_name,last_name,email,status,quantity,paid_at,total_cents,amount_received_cents,refunded_cents,vat_rate_bp,marketing_consent)')
    .eq('edition_id', editionId)
    .order('created_at');
  return check<Row[]>(r, 'tickets');
}
