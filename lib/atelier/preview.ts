/**
 * ══════════════════════════════════════════════════════════════════════════
 * BoLaGio Atelier — STAGING PREVIEW DATA. Demonstration only.
 *
 * Read only when `atelierConfig().preview` is true, which requires
 * APP_ENV ≠ production AND no Atelier database (lib/atelier/config.ts).
 * With no database there is nothing to write to: every command, checkout,
 * waitlist entry and enquiry still fails exactly as it does without the
 * preview. These rows exist so the owners can review the design.
 *
 * Rules this file keeps (and tests/atelier/preview.test.ts proves):
 *   - every title says "Vorschau"/"Preview"; every description says the
 *     evening does not take place;
 *   - no artist, DJ or host is named (none is confirmed);
 *   - no scarcity: no edition is "few left" or sold out;
 *   - prices are the formats' seeded defaults (migration 20261216120000);
 *   - no VAT rate is invented (admin rows carry none);
 *   - guests are "Demo" names at example.invalid, a reserved domain that
 *     can never receive mail;
 *   - edition costs and Stripe fees are labelled demonstration figures
 *     ("Vorschau · Beispieldaten"); costs carry no VAT rate; fees exist only
 *     for some demo payments, so both "verified" and "pending" can be seen;
 *   - dates are generated relative to today, so they never go stale and are
 *     never presented as a real schedule.
 * ══════════════════════════════════════════════════════════════════════════
 */
import type { FormatView, PublicEdition } from './types';
import type { AdminEdition, AdminMedia, AdminOrder, AdminPerson, AuditRow, EditionFigures } from './admin-types';
import { PREVIEW_TICKET_STATES, type PreviewTicketState, type TicketRecord } from './ticket-view';
import type { AtelierPaymentFeeRow, EditionCostRow } from '@/lib/platform/schema';

const DAY = 86_400_000;
const HOUR = 3_600_000;

export const PREVIEW_FORMATS: FormatView[] = [
  {
    code: 'session',
    name: { de: 'Atelier Session', en: 'Atelier Session' },
    summary: {
      de: 'Ein geführter Malabend in der Galerie 26: Leinwand, Material, Anleitung und ein Welcome Drink.',
      en: 'A guided painting evening at Galerie 26: canvas, materials, guidance and a welcome drink.',
    },
    durationMinutes: 180,
    defaultPriceCents: 5900,
    includes: [
      { de: 'Leinwand und Staffelei', en: 'Canvas and easel' },
      { de: 'Farben, Pinsel und Schürze', en: 'Paints, brushes and apron' },
      { de: 'Anleitung durch den Abend', en: 'Guidance through the evening' },
      { de: 'Welcome Drink und Wasser', en: 'Welcome drink and water' },
      { de: 'Zugang zur Galerie 26', en: 'Access to Galerie 26' },
    ],
    active: true,
  },
  {
    code: 'after_dark',
    name: { de: 'Atelier After Dark', en: 'Atelier After Dark' },
    summary: {
      de: 'Der längere Abend: Gast-DJ, ein Thema und mehr Zeit füreinander.',
      en: 'The longer evening: a guest DJ, a theme and more time together.',
    },
    durationMinutes: 210,
    defaultPriceCents: 6900,
    includes: [
      { de: 'Alles aus der Atelier Session', en: 'Everything in the Atelier Session' },
      { de: 'Gast-DJ', en: 'Guest DJ' },
      { de: 'Ein Thema für den Abend', en: 'A theme for the evening' },
      { de: 'Mehr Zeit danach', en: 'More time afterwards' },
    ],
    active: true,
  },
];

const INACTIVE_FORMATS = [
  { code: 'masterclass', nameDe: 'Atelier Masterclass', durationMinutes: 240, defaultCapacity: 12 },
  { code: 'brunch', nameDe: 'Atelier Brunch', durationMinutes: 180, defaultCapacity: 20 },
];

interface Spec {
  id: string;
  slug: string;
  format: 'session' | 'after_dark';
  /** Days from today, moved forward to the next Friday (session) or Saturday (after dark). */
  after: number;
  sold: number;
  salesOpenInDays?: number;
}

const SPECS: Spec[] = [
  { id: '00000000-0000-4000-8000-00000000a001', slug: 'atelier-session-vorschau', format: 'session', after: 7, sold: 6 },
  { id: '00000000-0000-4000-8000-00000000a002', slug: 'atelier-after-dark-vorschau', format: 'after_dark', after: 14, sold: 3 },
  { id: '00000000-0000-4000-8000-00000000a003', slug: 'atelier-session-vorschau-2', format: 'session', after: 21, sold: 0 },
  { id: '00000000-0000-4000-8000-00000000a004', slug: 'atelier-after-dark-vorschau-2', format: 'after_dark', after: 35, sold: 0, salesOpenInDays: 10 },
];

const CAPACITY = 20;
const MAX_PER_ORDER = 6;

const TEXT = {
  session: {
    title: { de: 'Atelier Session · Vorschau', en: 'Atelier Session · Preview' },
    theme: { de: 'Demonstrationsabend — Datum und Thema sind Beispiele', en: 'Demonstration evening — date and theme are examples' },
  },
  after_dark: {
    title: { de: 'Atelier After Dark · Vorschau', en: 'Atelier After Dark · Preview' },
    theme: { de: 'Demonstrationsabend — Datum, Thema und Musik sind Beispiele', en: 'Demonstration evening — date, theme and music are examples' },
  },
} as const;

const NOT_REAL = {
  de: 'Dieser Abend ist ein Beispiel für die Staging-Vorschau. Er findet nicht statt und kann nicht gebucht werden.',
  en: 'This evening is an example for the staging preview. It does not take place and cannot be booked.',
};

function weekdayOnOrAfter(fromMs: number, weekday: number): number {
  const d = new Date(fromMs);
  const base = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const shift = (weekday - new Date(base).getUTCDay() + 7) % 7;
  return base + shift * DAY;
}

interface Built {
  spec: Spec;
  doorsAt: string;
  startsAt: string;
  endsAt: string;
  salesOpenAt: string | null;
}

function build(now: Date): Built[] {
  return SPECS.map((spec) => {
    const day = weekdayOnOrAfter(now.getTime() + spec.after * DAY, spec.format === 'session' ? 5 : 6);
    // UTC offsets: 19:00 / 19:30 Berlin in winter (one hour later in summer — it is a demonstration).
    const start = day + (spec.format === 'session' ? 18 : 18.5) * HOUR;
    const minutes = spec.format === 'session' ? 180 : 210;
    return {
      spec,
      doorsAt: new Date(start - 30 * 60_000).toISOString(),
      startsAt: new Date(start).toISOString(),
      endsAt: new Date(start + minutes * 60_000).toISOString(),
      salesOpenAt: spec.salesOpenInDays ? new Date(now.getTime() + spec.salesOpenInDays * DAY).toISOString() : null,
    };
  });
}

function format(code: 'session' | 'after_dark'): FormatView {
  return PREVIEW_FORMATS.find((f) => f.code === code)!;
}

/** The public view: aggregate seats only, as `public_editions` would return. */
export function previewEditions(now: Date = new Date()): PublicEdition[] {
  return build(now).map(({ spec, doorsAt, startsAt, endsAt, salesOpenAt }) => {
    const f = format(spec.format);
    return {
      id: spec.id,
      slug: spec.slug,
      formatCode: spec.format,
      title: { ...TEXT[spec.format].title },
      theme: { ...TEXT[spec.format].theme },
      description: { de: `${f.summary.de}\n\n${NOT_REAL.de}`, en: `${f.summary.en}\n\n${NOT_REAL.en}` },
      doorsAt,
      startsAt,
      endsAt,
      capacity: CAPACITY,
      priceCents: f.defaultPriceCents,
      currency: 'EUR',
      vatConfigured: true,
      maxPerOrder: MAX_PER_ORDER,
      minimumAge: 18,
      salesOpenAt,
      salesCloseAt: null,
      remaining: CAPACITY - spec.sold,
      hero: { url: '', alt: { de: 'Platzhalter', en: 'Placeholder' }, isPlaceholder: true },
      cancelled: false,
      people: [],
    };
  });
}

/* ── BoLaGio Control ──────────────────────────────────────────────────── */

function adminEdition(b: Built, now: Date): AdminEdition {
  const f = format(b.spec.format);
  const t = TEXT[b.spec.format];
  return {
    id: b.spec.id,
    slug: b.spec.slug,
    formatCode: b.spec.format,
    titleDe: t.title.de,
    titleEn: t.title.en,
    themeDe: t.theme.de,
    themeEn: t.theme.en,
    descriptionDe: `${f.summary.de}\n\n${NOT_REAL.de}`,
    descriptionEn: `${f.summary.en}\n\n${NOT_REAL.en}`,
    doorsAt: b.doorsAt,
    startsAt: b.startsAt,
    endsAt: b.endsAt,
    capacity: CAPACITY,
    priceCents: f.defaultPriceCents,
    vatRateBp: null,
    maxPerOrder: MAX_PER_ORDER,
    minimumAge: 18,
    status: 'published',
    salesOpenAt: b.salesOpenAt,
    salesCloseAt: null,
    heroMediaId: null,
    publishedAt: new Date(now.getTime() - 3 * DAY).toISOString(),
    updatedAt: new Date(now.getTime() - 3 * DAY).toISOString(),
  };
}

interface DemoOrder { n: number; edition: string; quantity: number; status: 'paid' | 'expired'; guest: string; daysAgo: number }
const ORDERS: DemoOrder[] = [
  { n: 1001, edition: SPECS[0].id, quantity: 2, status: 'paid', guest: 'A', daysAgo: 2 },
  { n: 1002, edition: SPECS[0].id, quantity: 4, status: 'paid', guest: 'B', daysAgo: 1 },
  { n: 1003, edition: SPECS[0].id, quantity: 1, status: 'expired', guest: 'C', daysAgo: 1 },
  { n: 1004, edition: SPECS[1].id, quantity: 3, status: 'paid', guest: 'D', daysAgo: 1 },
];

function adminOrder(o: DemoOrder, now: Date): AdminOrder {
  const price = format(SPECS.find((s) => s.id === o.edition)!.format).defaultPriceCents;
  const created = new Date(now.getTime() - o.daysAgo * DAY).toISOString();
  const paid = o.status === 'paid';
  return {
    id: `00000000-0000-4000-8000-0000000b${o.n}`,
    orderNumber: `ATL-DEMO-${o.n}`,
    status: o.status,
    quantity: o.quantity,
    totalCents: price * o.quantity,
    amountReceivedCents: paid ? price * o.quantity : null,
    refundedCents: 0,
    firstName: 'Demo',
    lastName: `Gast ${o.guest}`,
    email: `demo-${o.guest.toLowerCase()}@example.invalid`,
    locale: 'de',
    marketingConsent: false,
    paidAt: paid ? created : null,
    createdAt: created,
    holdExpiresAt: new Date(Date.parse(created) + 15 * 60_000).toISOString(),
    reviewReason: null,
    livemode: false,
    tickets: { total: paid ? o.quantity : 0, checkedIn: 0, void: 0 },
    refunds: [],
  };
}

function figuresFor(editionId: string): EditionFigures {
  const paid = ORDERS.filter((o) => o.edition === editionId && o.status === 'paid');
  const spec = SPECS.find((s) => s.id === editionId)!;
  const price = format(spec.format).defaultPriceCents;
  const seats = paid.reduce((n, o) => n + o.quantity, 0);
  return {
    seatsSold: seats,
    seatsHeld: 0,
    checkedIn: 0,
    ordersPaid: paid.length,
    grossCents: seats * price,
    refundedCents: 0,
    netCents: seats * price,
    // No VAT rate is set (none is invented), so none is computed.
    vatContainedCents: 0,
    requiresReview: 0,
    refundsInFlight: 0,
  };
}

export function previewAdminEditions(now: Date = new Date()): Array<AdminEdition & { figures: EditionFigures }> {
  return build(now)
    .map((b) => ({ ...adminEdition(b, now), figures: figuresFor(b.spec.id) }))
    .sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt));
}

export function previewAdminEdition(id: string, now: Date = new Date()) {
  const b = build(now).find((x) => x.spec.id === id);
  if (!b) return null;
  const audit: AuditRow[] = [
    { at: new Date(now.getTime() - 3 * DAY).toISOString(), actor: 'preview@example.invalid', action: 'edition.published', detail: { preview: true } },
  ];
  return {
    edition: adminEdition(b, now),
    figures: figuresFor(id),
    people: [] as AdminPerson[],
    orders: ORDERS.filter((o) => o.edition === id).map((o) => adminOrder(o, now)),
    waitlist: [] as Array<{ id: string; name: string; email: string; quantity: number; notifiedAt: string | null; createdAt: string }>,
    media: [] as AdminMedia[],
    audit,
  };
}

/* ── Edition economics (costs, Stripe fees) — demonstration figures ───── */

export const PREVIEW_FIGURES_LABEL = 'Vorschau · Beispieldaten';
const PREVIEW_OPERATOR = 'preview@example.invalid';

/**
 * Demo cost entries: the first evening has budget and actual lines, one
 * entry voided (entered twice) and one corrected; the second only budgets;
 * the others none. No VAT rate (none is invented). Every note is labelled.
 */
export function previewEditionCosts(editionId: string, now: Date = new Date()): EditionCostRow[] {
  const at = (daysAgo: number, minutes = 0) => new Date(now.getTime() - daysAgo * DAY + minutes * 60_000).toISOString();
  const row = (n: number, category: EditionCostRow['category'], kind: EditionCostRow['kind'], cents: number, daysAgo: number, extra: Partial<EditionCostRow> = {}): EditionCostRow => ({
    id: `00000000-0000-4000-8000-0c${editionId.slice(-4)}${String(n).padStart(6, '0')}`,
    edition_id: editionId,
    category,
    kind,
    amount_cents: cents,
    vat_rate_bp: null,
    supplier: null,
    document_ref: null,
    entered_by: PREVIEW_OPERATOR,
    entered_at: at(daysAgo),
    note: PREVIEW_FIGURES_LABEL,
    voided_at: null,
    voided_by: null,
    void_reason: null,
    corrects_id: null,
    ...extra,
  });
  if (editionId === SPECS[0].id) {
    const materials = row(5, 'materials', 'actual', 10850, 2, { supplier: 'Beispiel-Künstlerbedarf', document_ref: 'BEISPIEL-RE-0001', voided_at: at(1), voided_by: PREVIEW_OPERATOR, void_reason: 'corrected: Beispiel — Lieferkosten fehlten' });
    return [
      row(1, 'artist', 'budget', 25000, 6),
      row(2, 'materials', 'budget', 12000, 6),
      row(3, 'drinks_cogs', 'budget', 8000, 6),
      row(4, 'artist', 'actual', 25000, 2, { supplier: 'Beispiel-Atelier', document_ref: 'BEISPIEL-HON-0001' }),
      materials,
      row(6, 'materials', 'actual', 11900, 1, { supplier: 'Beispiel-Künstlerbedarf', document_ref: 'BEISPIEL-RE-0001', corrects_id: materials.id }),
      row(7, 'drinks_cogs', 'actual', 6240, 2, { voided_at: at(2, 30), voided_by: PREVIEW_OPERATOR, void_reason: 'Beispiel — doppelt erfasst' }),
      row(8, 'drinks_cogs', 'actual', 6240, 2, { supplier: 'Beispiel-Getränke', document_ref: 'BEISPIEL-LS-0007' }),
    ];
  }
  if (editionId === SPECS[1].id) return [row(1, 'artist', 'budget', 25000, 4), row(2, 'dj', 'budget', 20000, 4), row(3, 'materials', 'budget', 9000, 4)];
  return [];
}

/**
 * Demo Stripe fees: stored for the first evening's two paid demo orders, none
 * for the second evening's (shown as "pending"). Labelled figures for the
 * preview, not Stripe's price list.
 */
export function previewEditionFees(editionId: string, now: Date = new Date()): AtelierPaymentFeeRow[] {
  const fees: Record<number, number> = { 1001: 202, 1002: 379 };
  return ORDERS.filter((o) => o.edition === editionId && o.status === 'paid' && fees[o.n] !== undefined).map((o) => {
    const amount = format(SPECS.find((s) => s.id === o.edition)!.format).defaultPriceCents * o.quantity;
    return {
      id: `00000000-0000-4000-8000-0000000f${o.n}`,
      order_id: `00000000-0000-4000-8000-0000000b${o.n}`,
      payment_intent: `pi_DEMO_${o.n}`,
      balance_transaction_id: `txn_DEMO_${o.n}`,
      amount_cents: amount,
      fee_cents: fees[o.n],
      net_cents: amount - fees[o.n],
      currency: 'EUR',
      basis: 'verified' as const,
      source: 'webhook' as const,
      recorded_at: new Date(now.getTime() - o.daysAgo * DAY + 60_000).toISOString(),
    };
  });
}

export function previewFormatsAdmin() {
  return [
    ...PREVIEW_FORMATS.map((f) => ({ code: f.code as string, nameDe: f.name.de, active: true, durationMinutes: f.durationMinutes, defaultPriceCents: f.defaultPriceCents, defaultCapacity: CAPACITY })),
    ...INACTIVE_FORMATS.map((f) => ({ ...f, active: false, defaultPriceCents: 0 })),
  ];
}

export function previewSearchOrders(q: string, now: Date = new Date()) {
  const term = q.trim().toLowerCase();
  if (term.length < 3) return [];
  const eds = build(now);
  return ORDERS.map((o) => adminOrder(o, now))
    .filter((o) => [o.orderNumber, o.email, o.lastName].some((v) => v.toLowerCase().includes(term)))
    .map((o) => {
      const src = ORDERS.find((x) => `ATL-DEMO-${x.n}` === o.orderNumber)!;
      const e = eds.find((x) => x.spec.id === src.edition)!;
      return { id: o.id, orderNumber: o.orderNumber, status: o.status, name: `${o.firstName} ${o.lastName}`, email: o.email, quantity: o.quantity, editionId: src.edition, editionTitle: TEXT[e.spec.format].title.de, startsAt: e.startsAt };
    });
}

export function previewEnquiries(now: Date = new Date()) {
  return [
    {
      id: '00000000-0000-4000-8000-00000000c001',
      kind: 'corporate_atelier',
      groupSize: 14,
      preferredDate: null as string | null,
      name: 'Demo Anfrage',
      email: 'demo-anfrage@example.invalid',
      phone: null as string | null,
      company: 'Demo GmbH',
      message: 'Beispielanfrage der Staging-Vorschau — keine echte Anfrage.',
      status: 'new',
      createdAt: new Date(now.getTime() - DAY).toISOString(),
    },
  ];
}

/** The door screen lists the next demonstration evening (check-in itself is refused). */
export function previewDoorEditions(now: Date = new Date()) {
  const first = build(now)[0];
  return [{ id: first.spec.id, title: TEXT.session.title.de, startsAt: first.startsAt }];
}

/* ── The ticket page (/atelier/tickets/demo) ──────────────────────────── */

export { PREVIEW_TICKET_STATES, type PreviewTicketState };

/**
 * A demonstration order for the ticket page: the first demo evening and the
 * first demo order (ATL-DEMO-1001, two seats), in one of the four states the
 * page can show. The codes contain "DEMO" — letters the real code alphabet
 * (Crockford, no O) can never produce — so no door scan could ever accept them.
 */
export function previewTicketRecord(state: PreviewTicketState = 'valid', now: Date = new Date()): TicketRecord {
  const b = build(now)[0];
  const o = ORDERS[0];
  const t = TEXT[b.spec.format];
  const orderStatus = state === 'refunded' ? 'refunded' : 'paid';
  const ticketStatus = (seq: number): 'valid' | 'checked_in' | 'void' =>
    state === 'refunded' || state === 'cancelled' ? 'void' : state === 'checked_in' && seq === 1 ? 'checked_in' : 'valid';
  return {
    order: { id: `00000000-0000-4000-8000-0000000b${o.n}`, order_number: `ATL-DEMO-${o.n}`, status: orderStatus, quantity: o.quantity },
    edition: {
      slug: b.spec.slug,
      title_de: t.title.de,
      title_en: t.title.en,
      theme_de: t.theme.de,
      theme_en: t.theme.en,
      doors_at: b.doorsAt,
      starts_at: b.startsAt,
      ends_at: b.endsAt,
      status: state === 'cancelled' ? 'cancelled' : 'published',
      updated_at: new Date(now.getTime() - 3 * DAY).toISOString(),
    },
    tickets: Array.from({ length: o.quantity }, (_, i) => ({
      seq: i + 1,
      code: `DEMO-VORSCHAU-${o.n}-${i + 1}`,
      status: ticketStatus(i + 1),
      checked_in_at: ticketStatus(i + 1) === 'checked_in' ? b.doorsAt : null,
    })),
  };
}
