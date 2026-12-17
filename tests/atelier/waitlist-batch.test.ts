/**
 * A-12 / D-7: the waitlist hears about free seats when an evening is
 * published and when seats come back (released hold, full refund) — through
 * the one-statement `notify_waitlist_batch`, never while sales are closed,
 * never twice for one event, and never at the cost of the publish or refund.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleAtelierEvent, type WebhookDeps } from '@/lib/atelier/webhook';
import { AtelierError } from '@/lib/atelier/types';

const repo = vi.hoisted(() => ({
  getSetting: vi.fn(),
  notifyWaitlistBatch: vi.fn(),
  orderBySession: vi.fn(),
  orderByPaymentIntent: vi.fn(),
}));
vi.mock('@/lib/atelier/repository', () => repo);

const k = (...p: string[]) => p.join('_');
const OPEN = {
  APP_ENV: 'staging',
  ATELIER_SALES_ENABLED: 'true',
  ATELIER_SUPABASE_URL: 'https://atelier-project.example.invalid',
  ATELIER_SUPABASE_SERVICE_ROLE_KEY: 'atelier-service-role',
  ATELIER_STRIPE_MODE: 'test',
  ATELIER_STRIPE_SECRET_KEY: k('rk', 'test', 'atelierkey'),
  ATELIER_STRIPE_WEBHOOK_SECRET: k('whsec', 'atelier'),
};
const EDITION = '00000000-0000-4000-8000-00000000e001';

function env(vars: Record<string, string>) {
  for (const name of [...Object.keys(OPEN), 'ATELIER_PREVIEW']) vi.stubEnv(name, '');
  for (const [name, value] of Object.entries(vars)) vi.stubEnv(name, value);
}

beforeEach(() => {
  for (const fn of Object.values(repo)) fn.mockReset();
  repo.getSetting.mockResolvedValue('/atelier/ticketbedingungen');
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('notifyWaitlistOnChange', () => {
  it('takes one batch of three per free seat when sales are open', async () => {
    env(OPEN);
    repo.notifyWaitlistBatch.mockResolvedValue([
      { waitlist_id: 'w1', name: 'Demo A', email: 'a@example.invalid', locale: 'de', quantity: 1, remaining: 2 },
      { waitlist_id: 'w2', name: 'Demo B', email: 'b@example.invalid', locale: 'en', quantity: 1, remaining: 2 },
    ]);
    const { notifyWaitlistOnChange, WAITLIST_PER_SEAT } = await import('@/lib/atelier/waitlist');
    expect(WAITLIST_PER_SEAT).toBe(3);
    expect(await notifyWaitlistOnChange(EDITION, 'published')).toEqual({ outcome: 'notified', notified: 2, general: 0, remaining: 2 });
    expect(repo.notifyWaitlistBatch).toHaveBeenCalledWith(EDITION, 3);
    // The log line carries counts, never names or addresses.
    expect(JSON.stringify((console.info as unknown as { mock: { calls: unknown[] } }).mock.calls)).not.toMatch(/example\.invalid|Demo/);
  });

  it('never tells anyone "a seat is free" while sales are closed or the ticket conditions are unpublished', async () => {
    const { notifyWaitlistOnChange } = await import('@/lib/atelier/waitlist');
    env({ ...OPEN, ATELIER_SALES_ENABLED: '' });
    expect(await notifyWaitlistOnChange(EDITION, 'published')).toEqual({ outcome: 'sales_closed' });
    env(OPEN);
    repo.getSetting.mockResolvedValue(null);
    expect(await notifyWaitlistOnChange(EDITION, 'seats_freed')).toEqual({ outcome: 'sales_closed' });
    expect(repo.notifyWaitlistBatch).not.toHaveBeenCalled();
  });

  it('does nothing without a database, and nothing in the staging preview', async () => {
    const { notifyWaitlistOnChange } = await import('@/lib/atelier/waitlist');
    env({ APP_ENV: 'staging', ATELIER_PREVIEW: 'true' });
    expect(await notifyWaitlistOnChange(EDITION, 'published')).toEqual({ outcome: 'no_database' });
    expect(repo.notifyWaitlistBatch).not.toHaveBeenCalled();
  });

  it('reports the database refusal, a schema that is not applied yet, and any other failure — never throws', async () => {
    env(OPEN);
    const { notifyWaitlistOnChange } = await import('@/lib/atelier/waitlist');
    repo.notifyWaitlistBatch.mockRejectedValueOnce(new AtelierError('not_on_sale'));
    expect(await notifyWaitlistOnChange(EDITION, 'published')).toEqual({ outcome: 'not_on_sale' });
    repo.notifyWaitlistBatch.mockRejectedValueOnce(new Error('atelier db: Could not find the function atelier.notify_waitlist_batch(p_edition_id, p_per_seat) in the schema cache'));
    expect(await notifyWaitlistOnChange(EDITION, 'published')).toEqual({ outcome: 'awaiting_schema' });
    repo.notifyWaitlistBatch.mockRejectedValueOnce(new Error('atelier db: connection reset'));
    expect(await notifyWaitlistOnChange(EDITION, 'seats_freed')).toEqual({ outcome: 'failed' });
    repo.notifyWaitlistBatch.mockResolvedValueOnce([]);
    expect(await notifyWaitlistOnChange(EDITION, 'seats_freed')).toEqual({ outcome: 'nobody' });
  });

  it('finds the evening of freed seats by session or payment intent', async () => {
    env(OPEN);
    repo.notifyWaitlistBatch.mockResolvedValue([]);
    repo.orderBySession.mockResolvedValue({ edition_id: EDITION });
    repo.orderByPaymentIntent.mockResolvedValue(null);
    const { notifyWaitlistForFreedSeats } = await import('@/lib/atelier/waitlist');
    expect(await notifyWaitlistForFreedSeats({ sessionId: 'cs_test_abc' })).toEqual({ outcome: 'nobody' });
    expect(repo.notifyWaitlistBatch).toHaveBeenCalledWith(EDITION, 3);
    expect(await notifyWaitlistForFreedSeats({ paymentIntent: 'pi_unknown' })).toEqual({ outcome: 'nobody' });
    repo.orderBySession.mockRejectedValueOnce(new Error('db down'));
    expect(await notifyWaitlistForFreedSeats({ sessionId: 'cs_test_abc' })).toEqual({ outcome: 'failed' });
  });
});

describe('the Stripe handler reports freed seats only on the transition', () => {
  const META = { bolagio_area: 'atelier' };
  const event = (type: string, object: Record<string, unknown>) => ({ id: 'evt_1', type, livemode: false, data: { object } }) as never;
  const deps = (over: Partial<WebhookDeps> = {}): WebhookDeps => ({
    livemode: false,
    confirmOrderPaid: vi.fn(),
    cancelPendingOrder: vi.fn(async () => 'released'),
    recordRefund: vi.fn(async () => ({ outcome: 'recorded', order_status: 'refunded' })),
    orderByPaymentIntent: vi.fn(async () => ({ id: 'o-1' })),
    ...over,
  });
  const session = { id: 'cs_test_abc', mode: 'payment', metadata: META };

  it('a released hold frees seats; a no-op release does not', async () => {
    expect(await handleAtelierEvent(event('checkout.session.expired', session), deps())).toMatchObject({ freed: { sessionId: 'cs_test_abc' } });
    expect(await handleAtelierEvent(event('checkout.session.async_payment_failed', session), deps())).toMatchObject({ freed: { sessionId: 'cs_test_abc' } });
    const noop = await handleAtelierEvent(event('checkout.session.expired', session), deps({ cancelPendingOrder: vi.fn(async () => 'not_pending') }));
    expect(noop).not.toHaveProperty('freed');
  });

  it('a full refund just recorded frees seats; partial, repeated or pending refunds do not', async () => {
    const refund = { id: 're_1', amount: 5900, currency: 'eur', status: 'succeeded', payment_intent: 'pi_atelier', metadata: META };
    expect(await handleAtelierEvent(event('refund.updated', refund), deps())).toMatchObject({ freed: { paymentIntent: 'pi_atelier' } });
    for (const r of [
      { outcome: 'recorded', order_status: 'partially_refunded' },
      { outcome: 'recorded', order_status: 'refund_pending' },
      { outcome: 'already_final', order_status: 'refunded' },
      { outcome: 'unchanged', order_status: 'refunded' },
    ]) {
      const result = await handleAtelierEvent(event('refund.updated', refund), deps({ recordRefund: vi.fn(async () => r) }));
      expect(result, JSON.stringify(r)).not.toHaveProperty('freed');
    }
  });
});

describe('the batch size is a setting, held to a sane range', () => {
  it('reads 1–20 seats-worth per free seat, else the default of three', async () => {
    const { perSeatFrom } = await import('@/lib/atelier/waitlist');
    expect(perSeatFrom(5)).toBe(5);
    expect(perSeatFrom('4')).toBe(4);
    expect(perSeatFrom(20)).toBe(20);
    for (const bad of [0, 21, 2.5, -1, '3 people', '', null, undefined, {}, '/atelier/ticketbedingungen']) expect(perSeatFrom(bad), String(bad)).toBe(3);
  });
});

describe('expired holds reach the waitlist (WP-F)', () => {
  const FIRST = EDITION;
  const SECOND = '00000000-0000-4000-8000-00000000e002';

  it('runs one batch per evening that got seats back, once each, with the same gates', async () => {
    env(OPEN);
    repo.notifyWaitlistBatch.mockResolvedValue([]);
    const { notifyWaitlistAfterExpiry } = await import('@/lib/atelier/waitlist');
    const out = await notifyWaitlistAfterExpiry([FIRST, SECOND, FIRST]);
    expect(out).toHaveLength(2);
    expect(repo.notifyWaitlistBatch.mock.calls.map((c) => c[0])).toEqual([FIRST, SECOND]);
  });

  it('tells nobody while sales are closed, in the preview, or without a database', async () => {
    const { notifyWaitlistAfterExpiry } = await import('@/lib/atelier/waitlist');
    env({ ...OPEN, ATELIER_SALES_ENABLED: '' });
    expect(await notifyWaitlistAfterExpiry([FIRST])).toEqual([{ outcome: 'sales_closed' }]);
    env({ APP_ENV: 'staging', ATELIER_PREVIEW: 'true' });
    expect(await notifyWaitlistAfterExpiry([FIRST])).toEqual([{ outcome: 'no_database' }]);
    env({ APP_ENV: 'staging' });
    expect(await notifyWaitlistAfterExpiry([FIRST])).toEqual([{ outcome: 'no_database' }]);
    expect(repo.notifyWaitlistBatch).not.toHaveBeenCalled();
  });

  it('is bounded and never throws', async () => {
    env(OPEN);
    repo.notifyWaitlistBatch.mockRejectedValue(new Error('db down'));
    const { notifyWaitlistAfterExpiry } = await import('@/lib/atelier/waitlist');
    const many = Array.from({ length: 80 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    const out = await notifyWaitlistAfterExpiry(many);
    expect(out).toHaveLength(50);
    expect(out.every((o) => o.outcome === 'failed')).toBe(true);
  });
});

describe('a verified payment hands its payment intent on for the fee read (WP-F)', () => {
  const META = { bolagio_area: 'atelier' };
  const event = (type: string, object: Record<string, unknown>) => ({ id: 'evt_2', type, livemode: false, data: { object } }) as never;
  const deps = (outcome: string): WebhookDeps => ({
    livemode: false,
    confirmOrderPaid: vi.fn(async () => ({ outcome, order_id: 'o-1', reason: 'amount_mismatch' })) as never,
    cancelPendingOrder: vi.fn(),
    recordRefund: vi.fn(),
    orderByPaymentIntent: vi.fn(),
  });
  const paidSession = (pi: unknown) => ({ id: 'cs_test_paid', mode: 'payment', payment_status: 'paid', amount_total: 11800, currency: 'eur', livemode: false, payment_intent: pi, metadata: META });

  it('on every recorded payment — issued, repeated or held for review', async () => {
    for (const outcome of ['issued', 'already_issued', 'requires_review']) {
      expect(await handleAtelierEvent(event('checkout.session.completed', paidSession('pi_atelier')), deps(outcome)), outcome).toMatchObject({ paid: { paymentIntent: 'pi_atelier' } });
    }
    expect(await handleAtelierEvent(event('checkout.session.async_payment_succeeded', paidSession({ id: 'pi_obj' })), deps('issued'))).toMatchObject({ paid: { paymentIntent: 'pi_obj' } });
  });

  it('not for an unpaid session or one without a payment intent', async () => {
    expect(await handleAtelierEvent(event('checkout.session.completed', { ...paidSession('pi_atelier'), payment_status: 'unpaid' }), deps('issued'))).not.toHaveProperty('paid');
    expect(await handleAtelierEvent(event('checkout.session.completed', paidSession(null)), deps('issued'))).not.toHaveProperty('paid');
  });
});
