/**
 * ══════════════════════════════════════════════════════════════════════════
 * STRIPE, end to end against the simulator — the official SDK, the real
 * adapter, the real routes, the real database.
 *
 * The sequence under test (ADR-001):
 *   quote → verified Beds24 hold → Stripe AUTHORISATION (manual capture)
 *   → server revalidates payment AND hold → server capture
 *   → verified Beds24 finalisation → confirmation
 *
 * What these establish locally, before any Stripe test-mode run: the
 * adapter's contract, signature verification over the raw body, the
 * pre-capture revalidation, uncertain-outcome handling and the ingress
 * filter. What they cannot establish — Stripe's real API, 3-D Secure, real
 * declines, the dashboard's webhook delivery — is in
 * docs/booking-platform/stripe-configuration.md.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { holdBooking, intentRow, jobs, sleep, startHarness, waitFor, type Harness } from './harness';

let h: Harness;
beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.stop(); });
beforeEach(async () => { await h.resetDb(); await h.sync(); });

async function stripeOrder(reference: string) {
  const order = await h.call('POST', '/api/booking/payment/order', { reference, provider: 'stripe' });
  if (order.status !== 201) throw new Error(`order failed: ${order.status} ${JSON.stringify(order.body)}`);
  return order.body as { provider: string; orderId: string; clientSecret: string; amountCents: number; currency: string };
}

async function captureCalls(): Promise<any[]> {
  return (await h.stripe.calls()).filter((c: any) => c.path.endsWith('/capture'));
}

async function storedEvents(): Promise<Array<{ event_type: string; verification: string; provider: string }>> {
  const { data } = await h.db.from('bolagio_payment_events').select('event_type, verification, provider').eq('provider', 'stripe').order('received_at');
  return (data ?? []) as any;
}

describe('Stripe — the authorisation / capture sequence', () => {
  it('authorises in the browser, revalidates, captures once on the server, finalises, confirms', async () => {
    const { reference } = await holdBooking(h);
    const row0 = await intentRow(h, reference);
    const order = await stripeOrder(reference);

    // The browser receives a client secret, never a capture capability.
    expect(order.provider).toBe('stripe');
    expect(order.clientSecret).toMatch(/^pi_.+_secret_/);
    expect(order.amountCents).toBe(row0!.quoted_total_cents);

    // What Stripe was asked for: the server's amount, manual capture, card
    // only, and metadata that carries no guest data.
    const create = (await h.stripe.calls()).find((c: any) => c.path === '/v1/payment_intents' && c.method === 'POST');
    expect(Number(create.form.amount)).toBe(row0!.quoted_total_cents);
    expect(create.form.currency).toBe('eur');
    expect(create.form.capture_method).toBe('manual');
    expect(create.form.allowed_payment_method_types).toEqual(['card']);
    expect(Object.keys(create.form.metadata).sort()).toEqual(['attempt_id', 'environment', 'quote_hash', 'reference']);
    expect(create.form.metadata.reference).toBe(reference);
    expect(JSON.stringify(create.form)).not.toContain('Lovelace');
    expect(JSON.stringify(create.form)).not.toContain('ada@example.com');
    expect(create.idempotencyKey).toMatch(/^bolagio:/);

    // Stripe.js confirms → authorised, NOT charged.
    await h.stripe.confirm(order.orderId);
    await sleep(100);
    await h.reconcile();
    let row = await intentRow(h, reference);
    expect(row!.payment_status).toBe('approved');
    expect(await captureCalls()).toHaveLength(0);

    const captured = await h.call('POST', '/api/booking/payment/capture', { reference });
    expect(captured.status).toBe(200);
    expect(captured.body.status).toBe('confirmed');

    row = await intentRow(h, reference);
    expect(row!.status).toBe('confirmed');
    expect(row!.payment_status).toBe('paid');
    expect(row!.payment_capture_id).toMatch(/^ch_/);
    expect(row!.paid_amount_cents).toBe(row0!.quoted_total_cents);
    expect((await h.beds24.state()).bookings[0].status).toBe('confirmed');

    // Revalidation read the PaymentIntent and the hold BEFORE the one capture.
    const calls = await h.stripe.calls();
    const captureAt = calls.findIndex((c: any) => c.path.endsWith('/capture'));
    expect(calls.slice(0, captureAt).some((c: any) => c.method === 'GET' && c.path === `/v1/payment_intents/${order.orderId}`)).toBe(true);
    expect(await captureCalls()).toHaveLength(1);

    // The succeeded webhook, processed afterwards, is a duplicate — no second confirm.
    await sleep(100);
    await h.reconcile();
    expect(h.sql(`select count(*) from bolagio_booking_intent_events where to_status = 'paid'`)).toBe('1');
  });

  it('never captures an intent the guest has not authorised', async () => {
    const { reference } = await holdBooking(h);
    await stripeOrder(reference);
    const r = await h.call('POST', '/api/booking/payment/capture', { reference });
    expect(r.body.error).toBe('invalid_input');
    expect(await captureCalls()).toHaveLength(0);
    const row = await intentRow(h, reference);
    expect(row!.status).not.toBe('payment_failed');
  });

  it('a declined card is a failed authorisation: nothing charged, hold kept', async () => {
    const { reference } = await holdBooking(h);
    const order = await stripeOrder(reference);
    await h.stripe.confirm(order.orderId, 'declined');
    await sleep(100);
    await h.reconcile();
    const row = await intentRow(h, reference);
    expect(row!.payment_status).toBe('denied');
    expect(['payment_failed', 'payment_session_created', 'awaiting_payment']).toContain(row!.status);
    expect((await h.beds24.state()).bookings[0].status).not.toBe('cancelled');
    expect(await captureCalls()).toHaveLength(0);
  });

  it('never captures against a Beds24 hold that is gone — the authorisation is cancelled', async () => {
    const { reference } = await holdBooking(h);
    const order = await stripeOrder(reference);
    await h.stripe.confirm(order.orderId);
    const booking = (await h.beds24.state()).bookings[0];
    await h.beds24.edit(booking.id, { status: 'cancelled' });

    const r = await h.call('POST', '/api/booking/payment/capture', { reference });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('availability_conflict');
    expect(await captureCalls()).toHaveLength(0);

    const pi = (await h.stripe.state()).intents.find((i: any) => i.id === order.orderId);
    expect(pi.status).toBe('canceled');
    expect((await jobs(h, reference)).map((j: any) => j.reason)).toContain('BEDS24_HOLD_LOST_BEFORE_CAPTURE');
    const row = await intentRow(h, reference);
    expect(row!.payment_status).not.toBe('paid');
  });

  it('a hold that cannot be read is not captured against — retryable, authorisation intact', async () => {
    const { reference } = await holdBooking(h);
    const order = await stripeOrder(reference);
    await h.stripe.confirm(order.orderId);
    await h.beds24.mode('read', 'server_error');

    const r = await h.call('POST', '/api/booking/payment/capture', { reference });
    expect(r.body.error).toBe('provider_unavailable');
    expect(await captureCalls()).toHaveLength(0);
    const pi = (await h.stripe.state()).intents.find((i: any) => i.id === order.orderId);
    expect(pi.status).toBe('requires_capture');
  });

  it('a capture whose response is lost is never repeated: reconciliation reads Stripe and confirms', async () => {
    const { reference } = await holdBooking(h);
    const order = await stripeOrder(reference);
    await h.stripe.confirm(order.orderId);
    await h.stripe.config({ autoWebhook: 'none' });
    await h.stripe.mode('capture', 'response_lost');

    const r = await h.call('POST', '/api/booking/payment/capture', { reference });
    expect(r.body.error).toBe('pending_verification');
    let row = await intentRow(h, reference);
    expect(row!.payment_status).toBe('unknown');

    // A second press does not capture again.
    await h.stripe.mode('capture', 'success');
    const again = await h.call('POST', '/api/booking/payment/capture', { reference });
    expect(again.body.error).toBe('pending_verification');

    h.dueNow();
    await h.reconcile();
    row = await waitFor(h, reference, (x) => x.status === 'confirmed');
    expect(row.payment_status).toBe('paid');
    expect(await captureCalls()).toHaveLength(1);
  });

  it('a captured amount different from the quote is never confirmed', async () => {
    const { reference } = await holdBooking(h);
    const order = await stripeOrder(reference);
    await h.stripe.confirm(order.orderId);
    await h.stripe.mode('capture', 'wrong_amount');
    await h.call('POST', '/api/booking/payment/capture', { reference });
    const row = await intentRow(h, reference);
    expect(row!.status).not.toBe('confirmed');
    expect((await jobs(h, reference)).map((j: any) => j.reason)).toContain('PAYMENT_AMOUNT_MISMATCH');
  });

  it('switching from card to PayPal withdraws the Stripe authorisation first', async () => {
    const { reference } = await holdBooking(h);
    const order = await stripeOrder(reference);
    await h.stripe.confirm(order.orderId);
    await sleep(100);
    await h.reconcile();

    const paypal = await h.call('POST', '/api/booking/payment/order', { reference, provider: 'paypal' });
    expect(paypal.status).toBe(201);
    const pi = (await h.stripe.state()).intents.find((i: any) => i.id === order.orderId);
    expect(pi.status).toBe('canceled');
    expect(h.sql(`select state from bolagio_payment_attempts where provider_object_id = '${order.orderId}'`)).toBe('superseded');
    // The replacement order is RECORDED (not "created_unrecorded"), and the
    // booking stays where it was rather than taking an illegal edge.
    const row = await intentRow(h, reference);
    expect(row!.payment_provider).toBe('paypal');
    expect(row!.payment_order_id).toBe(paypal.body.orderId);
    expect(row!.payment_status).toBe('order_created');
    expect(row!.status).toBe('awaiting_payment');
  });
});

describe('Stripe — webhook ingress', () => {
  it('stores a verified event once, however often Stripe delivers it', async () => {
    const { reference } = await holdBooking(h);
    const order = await stripeOrder(reference);
    await h.stripe.config({ autoWebhook: 'none' });
    await h.stripe.confirm(order.orderId);
    await h.stripe.webhook({ type: 'payment_intent.amount_capturable_updated', paymentIntentId: order.orderId, count: 3 });
    const events = await storedEvents();
    expect(events.filter((e) => e.verification === 'verified')).toHaveLength(1);
  });

  it('a forged signature, a replayed timestamp and a live-mode event are stored as failed and never acted on', async () => {
    const { reference } = await holdBooking(h);
    const order = await stripeOrder(reference);
    await h.stripe.config({ autoWebhook: 'none' });
    await h.stripe.confirm(order.orderId);
    await h.stripe.webhook({ type: 'payment_intent.amount_capturable_updated', paymentIntentId: order.orderId, tamper: true });
    await h.stripe.webhook({ type: 'payment_intent.amount_capturable_updated', paymentIntentId: order.orderId, staleSeconds: 900 });
    await h.stripe.webhook({ type: 'payment_intent.amount_capturable_updated', paymentIntentId: order.orderId, livemode: true });
    const events = await storedEvents();
    expect(events).toHaveLength(3);
    expect(events.every((e) => e.verification === 'failed')).toBe(true);
    await h.reconcile();
    const row = await intentRow(h, reference);
    expect(row!.payment_status).not.toBe('approved');
  });

  it('drops events that are not BoLaGio bookings without storing them', async () => {
    await h.stripe.webhook({
      type: 'payment_intent.succeeded',
      object: { id: 'pi_elsewhere', object: 'payment_intent', status: 'succeeded', amount: 1200, amount_received: 1200, currency: 'eur', metadata: { order: 'gallery-17' } },
    });
    await h.stripe.webhook({ type: 'refund.created', object: { id: 're_elsewhere', object: 'refund', status: 'succeeded', amount: 1200, currency: 'eur', payment_intent: 'pi_elsewhere' } });
    expect(await storedEvents()).toHaveLength(0);
  });

  it('drops BoLaGio Atelier events — the other business area — without storing or acting on them', async () => {
    const atelierMeta = { bolagio_area: 'atelier', atelier_order: 'ATL-7K2M-9QXR', atelier_order_id: '0f9e8d7c-6b5a-4c3d-8e2f-1a0b9c8d7e6f' };
    await h.stripe.webhook({
      type: 'checkout.session.completed',
      object: { id: 'cs_test_atelier1', object: 'checkout.session', mode: 'payment', payment_status: 'paid', amount_total: 11800, currency: 'eur', payment_intent: 'pi_atelier1', metadata: atelierMeta },
    });
    await h.stripe.webhook({
      type: 'payment_intent.succeeded',
      object: { id: 'pi_atelier1', object: 'payment_intent', status: 'succeeded', amount: 11800, amount_received: 11800, currency: 'eur', metadata: atelierMeta },
    });
    // Even a forged accommodation-looking reference inside Atelier metadata needs this environment too.
    await h.stripe.webhook({
      type: 'payment_intent.amount_capturable_updated',
      object: { id: 'pi_atelier2', object: 'payment_intent', status: 'requires_capture', amount: 5900, currency: 'eur', metadata: { ...atelierMeta, reference: 'BLG-ABC123' } },
    });
    await h.stripe.webhook({ type: 'refund.created', object: { id: 're_atelier1', object: 'refund', status: 'succeeded', amount: 11800, currency: 'eur', payment_intent: 'pi_atelier1', metadata: atelierMeta } });
    expect(await storedEvents()).toHaveLength(0);
  });

  it('a dispute on a confirmed booking is recorded and escalated, never auto-handled', async () => {
    const { reference } = await holdBooking(h);
    const order = await stripeOrder(reference);
    await h.stripe.confirm(order.orderId);
    await h.call('POST', '/api/booking/payment/capture', { reference });
    const chargeId = (await intentRow(h, reference))!.payment_capture_id;
    await h.stripe.webhook({ type: 'charge.dispute.created', chargeId });
    await h.reconcile();
    // Escalated to a person (severity 1). The booking is not changed; the
    // payment is marked `disputed`, which is what stops a refund on top of the
    // money the bank may already have taken back.
    const row = await intentRow(h, reference);
    expect(row!.status).toBe('confirmed');
    expect(row!.payment_status).toBe('disputed');
    expect(row!.refund_state).toBe('none');
    expect((await jobs(h, reference)).map((j: any) => j.reason)).toContain('PAYMENT_DISPUTED');
  });
});
