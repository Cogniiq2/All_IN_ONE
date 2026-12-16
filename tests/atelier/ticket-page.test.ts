/**
 * /atelier/tickets/[token] (07 §7.3, D-6): live status, QR only for a usable
 * ticket, the same not-found for every failure, fail closed without the
 * secret, the demo only inside the staging preview, and the private headers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createTicketToken, TICKET_PAGE_HEADERS } from '@/lib/atelier/ticket-link';
import { ticketIcs, ticketState, toTicketPageView, type TicketRecord } from '@/lib/atelier/ticket-view';
import { previewTicketRecord, PREVIEW_TICKET_STATES } from '@/lib/atelier/preview';
import type { OrderStatus } from '@/lib/atelier/types';

const repo = vi.hoisted(() => ({ ticketRecordForOrder: vi.fn() }));
vi.mock('@/lib/atelier/repository', () => repo);

const SECRET = ['ticket', 'page', 'secret', 'for', 'tests', 'only', '0123456789'].join('_');
const ORDER_ID = '0b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8';

const record = (over: { order?: Partial<TicketRecord['order']>; edition?: Partial<TicketRecord['edition']>; tickets?: TicketRecord['tickets'] } = {}): TicketRecord => ({
  order: { id: ORDER_ID, order_number: 'ATL-7K2M-9QXA', status: 'paid', quantity: 2, ...over.order },
  edition: {
    slug: 'atelier-session-maerz',
    title_de: 'Atelier Session',
    title_en: 'Atelier Session',
    theme_de: 'Frühling',
    theme_en: 'Spring',
    doors_at: '2027-03-12T17:30:00Z',
    starts_at: '2027-03-12T18:00:00Z',
    ends_at: '2027-03-12T21:00:00Z',
    status: 'published',
    updated_at: '2027-02-01T10:00:00Z',
    ...over.edition,
  },
  tickets: over.tickets ?? [
    { seq: 2, code: 'AB2CD-EF3GH-JK4MN-PQ5RS', status: 'valid', checked_in_at: null },
    { seq: 1, code: 'TV6WX-YZ7AB-CD8EF-GH9JK', status: 'valid', checked_in_at: null },
  ],
});

describe('ticket states', () => {
  it('only a valid ticket on a seat-holding order of a live evening is scannable', () => {
    for (const s of ['paid', 'partially_refunded', 'refund_pending'] as OrderStatus[]) expect(ticketState({ status: 'valid' }, s, 'published')).toBe('valid');
    expect(ticketState({ status: 'valid' }, 'paid', 'cancelled')).toBe('cancelled');
    expect(ticketState({ status: 'valid' }, 'refunded', 'published')).toBe('refunded');
    expect(ticketState({ status: 'valid' }, 'cancelled', 'published')).toBe('cancelled');
    expect(ticketState({ status: 'checked_in' }, 'paid', 'published')).toBe('checked_in');
    expect(ticketState({ status: 'void' }, 'refunded', 'published')).toBe('refunded');
    expect(ticketState({ status: 'void' }, 'partially_refunded', 'published')).toBe('refunded');
    expect(ticketState({ status: 'void' }, 'paid', 'cancelled')).toBe('cancelled');
  });

  it('builds the view in seat order and never marks a refunded or cancelled ticket scannable', () => {
    const v = toTicketPageView(record())!;
    expect(v.tickets.map((t) => t.seq)).toEqual([1, 2]);
    expect(v.tickets.every((t) => t.scannable)).toBe(true);

    const refunded = toTicketPageView(record({ order: { status: 'refunded' }, tickets: [{ seq: 1, code: 'X', status: 'void', checked_in_at: null }] }))!;
    expect(refunded.tickets[0]).toMatchObject({ state: 'refunded', scannable: false });

    const cancelled = toTicketPageView(record({ edition: { status: 'cancelled' } }))!;
    expect(cancelled.edition.cancelled).toBe(true);
    expect(cancelled.tickets.some((t) => t.scannable)).toBe(false);

    const partial = toTicketPageView(record({ order: { status: 'partially_refunded' }, tickets: [
      { seq: 1, code: 'A', status: 'void', checked_in_at: null },
      { seq: 2, code: 'B', status: 'valid', checked_in_at: null },
    ] }))!;
    expect(partial.tickets.map((t) => [t.state, t.scannable])).toEqual([['refunded', false], ['valid', true]]);
  });

  it('has no page for an order without tickets (pending, review, expired)', () => {
    expect(toTicketPageView(record({ order: { status: 'pending' }, tickets: [] }))).toBeNull();
  });
});

describe('calendar file', () => {
  it('describes the event only and updates by UID', () => {
    const v = toTicketPageView(record())!;
    const ics = ticketIcs(v, 'https://bolagio-residences.de/atelier/tickets/abc', new Date('2027-02-02T00:00:00Z'));
    expect(ics).toContain(`UID:atelier-${ORDER_ID}@bolagio-residences.de`);
    expect(ics).toContain('DTSTART:20270312T180000Z');
    expect(ics).toContain('LOCATION:BoLaGio Atelier · Galerie 26\\, Schulstraße 1\\, 95444 Bayreuth');
    expect(ics).toContain('STATUS:CONFIRMED');
    expect(ics).not.toMatch(/AB2CD|TV6WX|ATL-7K2M/);
  });

  it('is CANCELLED for a cancelled evening or an order with no usable ticket', () => {
    const now = new Date('2027-02-02T00:00:00Z');
    expect(ticketIcs(toTicketPageView(record({ edition: { status: 'cancelled' } }))!, undefined, now)).toContain('STATUS:CANCELLED');
    expect(ticketIcs(toTicketPageView(record({ order: { status: 'refunded' }, tickets: [{ seq: 1, code: 'X', status: 'void', checked_in_at: null }] }))!, undefined, now)).toContain('STATUS:CANCELLED');
  });
});

describe('demo ticket (staging preview fixtures)', () => {
  it('covers every state, labelled with demo codes the real alphabet can never produce', () => {
    for (const s of PREVIEW_TICKET_STATES) {
      const v = toTicketPageView(previewTicketRecord(s), true)!;
      expect(v.demo).toBe(true);
      expect(v.orderNumber).toMatch(/^ATL-DEMO-/);
      expect(v.edition.title.de).toMatch(/Vorschau/);
      for (const t of v.tickets) expect(t.code).not.toMatch(/^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){3}$/);
      if (s === 'refunded' || s === 'cancelled') expect(v.tickets.some((t) => t.scannable)).toBe(false);
      if (s === 'valid') expect(v.tickets.every((t) => t.scannable)).toBe(true);
    }
  });
});

describe('resolveTicketPage', () => {
  const ENV = ['APP_ENV', 'ATELIER_PREVIEW', 'ATELIER_SUPABASE_URL', 'ATELIER_SUPABASE_SERVICE_ROLE_KEY', 'ATELIER_TICKET_LINK_SECRET', 'ATELIER_SALES_ENABLED'];
  function env(vars: Record<string, string>) {
    for (const name of ENV) vi.stubEnv(name, '');
    for (const [k, v] of Object.entries(vars)) vi.stubEnv(k, v);
  }
  const DB = { ATELIER_SUPABASE_URL: 'https://atelier-project.example.invalid', ATELIER_SUPABASE_SERVICE_ROLE_KEY: 'atelier-service-role' };

  beforeEach(() => {
    repo.ticketRecordForOrder.mockReset();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('serves the demo only inside the staging preview', async () => {
    const { resolveTicketPage } = await import('@/lib/atelier/tickets');
    env({ APP_ENV: 'staging', ATELIER_PREVIEW: 'true' });
    expect((await resolveTicketPage('demo'))?.demo).toBe(true);
    expect((await resolveTicketPage('demo', { demoState: 'refunded' }))?.tickets[0].state).toBe('refunded');
    expect((await resolveTicketPage('demo', { demoState: '<script>' }))?.tickets[0].state).toBe('valid');

    env({ APP_ENV: 'staging' });
    expect(await resolveTicketPage('demo')).toBeNull();
    env({ APP_ENV: 'production', ATELIER_PREVIEW: 'true' });
    expect(await resolveTicketPage('demo')).toBeNull();
    env({ APP_ENV: 'staging', ATELIER_PREVIEW: 'true', ...DB });
    expect(await resolveTicketPage('demo')).toBeNull();
    expect(repo.ticketRecordForOrder).not.toHaveBeenCalled();
  });

  it('fails closed without the secret — even for a correctly signed token', async () => {
    const { resolveTicketPage } = await import('@/lib/atelier/tickets');
    const token = await createTicketToken(ORDER_ID, SECRET);
    env({ APP_ENV: 'production', ...DB });
    repo.ticketRecordForOrder.mockResolvedValue(record());
    expect(await resolveTicketPage(token)).toBeNull();
    env({ APP_ENV: 'production', ...DB, ATELIER_TICKET_LINK_SECRET: 'too-short' });
    expect(await resolveTicketPage(token)).toBeNull();
    expect(repo.ticketRecordForOrder).not.toHaveBeenCalled();
  });

  it('answers forged, tampered and malformed tokens with the same null, without reading the database', async () => {
    const { resolveTicketPage } = await import('@/lib/atelier/tickets');
    env({ APP_ENV: 'production', ...DB, ATELIER_TICKET_LINK_SECRET: SECRET });
    const good = await createTicketToken(ORDER_ID, SECRET);
    const other = await createTicketToken(ORDER_ID, `${SECRET}-other`);
    const tampered = `${good.slice(0, 30)}${good[30] === 'A' ? 'B' : 'A'}${good.slice(31)}`;
    for (const t of [other, tampered, 'demo-x', '', 'x'.repeat(43), '../../etc/passwd', `${good}=`]) {
      expect(await resolveTicketPage(t), t).toBeNull();
    }
    expect(repo.ticketRecordForOrder).not.toHaveBeenCalled();
  });

  it('reads the LIVE order for a valid token; unknown, ticketless or failing reads are not found', async () => {
    const { resolveTicketPage } = await import('@/lib/atelier/tickets');
    env({ APP_ENV: 'production', ...DB, ATELIER_TICKET_LINK_SECRET: SECRET });
    const token = await createTicketToken(ORDER_ID, SECRET);

    repo.ticketRecordForOrder.mockResolvedValueOnce(record({ order: { status: 'refunded' }, tickets: [{ seq: 1, code: 'X', status: 'void', checked_in_at: null }] }));
    const v = await resolveTicketPage(token);
    expect(repo.ticketRecordForOrder).toHaveBeenCalledWith(ORDER_ID);
    expect(v?.tickets[0]).toMatchObject({ state: 'refunded', scannable: false });

    repo.ticketRecordForOrder.mockResolvedValueOnce(null);
    expect(await resolveTicketPage(token)).toBeNull();

    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    repo.ticketRecordForOrder.mockRejectedValueOnce(new Error('connection refused'));
    expect(await resolveTicketPage(token)).toBeNull();
    // The log names neither the token nor the order.
    expect(JSON.stringify(error.mock.calls)).not.toContain(token);
    expect(JSON.stringify(error.mock.calls)).not.toContain(ORDER_ID);
    error.mockRestore();
  });

  it('never reads without a database (a token alone is not enough)', async () => {
    const { resolveTicketPage } = await import('@/lib/atelier/tickets');
    env({ APP_ENV: 'staging', ATELIER_TICKET_LINK_SECRET: SECRET });
    expect(await resolveTicketPage(await createTicketToken(ORDER_ID, SECRET))).toBeNull();
    expect(repo.ticketRecordForOrder).not.toHaveBeenCalled();
  });
});

describe('privacy of the page', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('sends no-store, noindex and no-referrer on every /atelier/tickets/ answer, in production too', async () => {
    vi.stubEnv('APP_ENV', 'production');
    const { middleware } = await import('@/middleware');
    for (const path of ['/atelier/tickets/demo', '/atelier/tickets/abc/calendar.ics', '/atelier/tickets/x']) {
      const res = await middleware(new NextRequest(new URL(path, 'https://bolagio.example')));
      for (const [name, value] of Object.entries(TICKET_PAGE_HEADERS)) expect(res.headers.get(name), `${path} ${name}`).toBe(value);
    }
    expect(TICKET_PAGE_HEADERS['Cache-Control']).toContain('no-store');
  });

  it('is noindex in its metadata, disallowed in robots.txt and absent from the sitemap', async () => {
    const page = await import('@/app/(site)/atelier/tickets/[token]/page');
    expect(page.metadata.robots).toMatchObject({ index: false, follow: false });
    expect(page.metadata.referrer).toBe('no-referrer');
    const robots = (await import('@/app/robots')).default();
    expect(JSON.stringify(robots.rules)).toContain('/atelier/tickets/');
    const sitemap = (await import('@/app/sitemap')).default();
    const urls = (Array.isArray(sitemap) ? sitemap : await sitemap).map((e: { url: string }) => e.url);
    expect(urls.some((u: string) => u.includes('/atelier/tickets'))).toBe(false);
  });

  it('the calendar route answers 404 with the same headers for a bad token', async () => {
    vi.stubEnv('APP_ENV', 'production');
    const { GET } = await import('@/app/(site)/atelier/tickets/[token]/calendar.ics/route');
    const res = await GET(new Request('https://bolagio.example/atelier/tickets/demo/calendar.ics'), { params: { token: 'demo' } });
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });
});
