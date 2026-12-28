/**
 * Money that moves outside the ordinary checkout: disputes, refunds made in
 * the provider's dashboard, captures that land after the booking is over, and
 * a payment still under review when the lease runs out. Real routes, real
 * Postgres, simulated PayPal and Beds24.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { approveOrder, holdBooking, intentRow, jobs, outboxTypes, startHarness, SYNC_SECRET, waitFor, type Harness } from './harness';

let h: Harness;
beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.stop(); });
beforeEach(async () => { await h.resetDb(); await h.sync(); await h.paypal.config({ autoWebhook: 'none' }); });

const expire = (reference: string, seconds = 120) => h.sql(`update bolagio_booking_intents set hold_expires_at = now() - interval '${seconds} seconds' where reference = '${reference}'`);
const sweep = () => h.call('POST', '/api/booking/holds/sweep', {}, { 'x-bolagio-signature': SYNC_SECRET });

async function confirmed(): Promise<{ reference: string; captureId: string; total: number }> {
  const { reference } = await holdBooking(h);
  await approveOrder(h, reference, false);
  await h.call('POST', '/api/booking/payment/capture', { reference });
  const row = await waitFor(h, reference, (r) => r.status === 'confirmed');
  return { reference, captureId: row.payment_capture_id, total: row.paid_amount_cents };
}

const value = (cents: number) => ({ currency_code: 'EUR', value: (cents / 100).toFixed(2) });

async function dispute(captureId: string, total: number, type: string, over: Record<string, unknown> = {}) {
  await h.paypal.webhook({
    captureId, type: `CUSTOMER.DISPUTE.${type}`,
    resourceOverride: { id: undefined, custom_id: undefined, supplementary_data: undefined, dispute_id: 'PP-D-1', status: 'OPEN', dispute_amount: value(total), disputed_transactions: [{ seller_transaction_id: captureId }], ...over },
  });
  await h.reconcile();
}

describe('PayPal disputes', () => {
  it('finds the booking by the capture alone, marks the payment, tells a person, and leaves the stay alone', async () => {
    const { reference, captureId, total } = await confirmed();
    await dispute(captureId, total, 'CREATED');
    const row = await intentRow(h, reference);
    expect(row).toMatchObject({ status: 'confirmed', payment_status: 'disputed' });
    expect((await jobs(h, reference)).map((j: any) => [j.reason, j.severity])).toContainEqual(['PAYMENT_DISPUTED', 1]);
    expect((await h.paypal.state()).refunds).toHaveLength(0);
    expect((await h.beds24.state()).bookings[0].status).toBe('confirmed');
  });

  it('refuses a refund while the bank may still take the money', async () => {
    const { reference, captureId, total } = await confirmed();
    await dispute(captureId, total, 'CREATED');
    const row = await intentRow(h, reference);
    // Cancelling the stay stays possible; starting the refund does not.
    h.sql(`select bolagio_request_cancellation('${row!.id}'::uuid, 'staff', 'test', true, ${total})`);
    expect(JSON.parse(h.sql(`select bolagio_begin_refund('${row!.id}'::uuid, 'staff')`))).toMatchObject({ ok: false, code: 'PAYMENT_DISPUTED' });
    expect((await h.paypal.state()).refunds).toHaveLength(0);
  });

  it('won: the payment counts as paid again; lost: it stays disputed', async () => {
    const won = await confirmed();
    await dispute(won.captureId, won.total, 'CREATED');
    await dispute(won.captureId, won.total, 'RESOLVED', { status: 'RESOLVED', dispute_outcome: { outcome_code: 'RESOLVED_SELLER_FAVOUR' } });
    expect((await intentRow(h, won.reference))!.payment_status).toBe('paid');

    await h.resetDb(); await h.sync(); await h.paypal.config({ autoWebhook: 'none' });
    const lost = await confirmed();
    await dispute(lost.captureId, lost.total, 'CREATED');
    await dispute(lost.captureId, lost.total, 'RESOLVED', { status: 'RESOLVED', dispute_outcome: { outcome_code: 'RESOLVED_BUYER_FAVOUR' } });
    expect((await intentRow(h, lost.reference))!.payment_status).toBe('disputed');
  });

  it('a reversal is not a refund we made', async () => {
    const { reference, captureId } = await confirmed();
    await h.paypal.webhook({ captureId, type: 'PAYMENT.CAPTURE.REVERSED', resourceOverride: { status: 'REFUNDED' } });
    await h.reconcile();
    const row = await intentRow(h, reference);
    expect(row).toMatchObject({ payment_status: 'disputed', external_refunded_cents: 0, refund_state: 'none' });
  });
});

describe('refunds made in the dashboard', () => {
  const refund = (captureId: string, id: string, cents: number, status = 'COMPLETED') =>
    h.paypal.webhook({ captureId, type: 'PAYMENT.CAPTURE.REFUNDED', resourceOverride: { id, status, amount: value(cents) } });

  it('two partial refunds add up, and the same one twice counts once', async () => {
    const { reference, captureId, total } = await confirmed();
    await refund(captureId, 'DASH-1', 5000);
    await h.reconcile();
    expect(await intentRow(h, reference)).toMatchObject({ payment_status: 'partially_refunded', external_refunded_cents: 5000, status: 'confirmed' });
    await refund(captureId, 'DASH-1', 5000); // redelivered under a new event id
    await h.reconcile();
    expect((await intentRow(h, reference))!.external_refunded_cents).toBe(5000);
    await refund(captureId, 'DASH-2', total - 5000);
    await h.reconcile();
    expect(await intentRow(h, reference)).toMatchObject({ payment_status: 'refunded', external_refunded_cents: total });
  });

  it('a pending refund is not money returned, and a failed one is taken off again', async () => {
    const { reference, captureId } = await confirmed();
    await refund(captureId, 'DASH-1', 5000, 'PENDING');
    await h.reconcile();
    expect(await intentRow(h, reference)).toMatchObject({ payment_status: 'paid', external_refunded_cents: 0 });
    await refund(captureId, 'DASH-1', 5000);
    await h.reconcile();
    await refund(captureId, 'DASH-1', 5000, 'FAILED');
    await h.reconcile();
    expect(await intentRow(h, reference)).toMatchObject({ payment_status: 'paid', external_refunded_cents: 0 });
    expect((await jobs(h, reference)).map((j: any) => j.reason)).toContain('PAYMENT_REFUND_FAILED');
  });
});

describe('payment and expiry crossing', () => {
  it('a capture that lands after the release is recorded and escalated; the nights stay released', async () => {
    const { reference } = await holdBooking(h);
    const orderId = await approveOrder(h, reference, false);
    h.sql(`update bolagio_booking_intents set payment_status = 'order_created' where reference = '${reference}'`);
    expire(reference);
    expect((await sweep()).body.released).toBe(1);
    // PayPal completed it anyway (the order was approved before the release).
    const total = (await intentRow(h, reference))!.quoted_total_cents;
    await h.paypal.webhook({ orderId, type: 'PAYMENT.CAPTURE.COMPLETED', resourceOverride: { id: 'LATE-CAP-1', status: 'COMPLETED', amount: value(total), custom_id: reference, supplementary_data: { related_ids: { order_id: orderId } } } });
    await h.reconcile();
    const row = await intentRow(h, reference);
    expect(row!.status).toBe('released');
    expect(row!.payment_capture_id).toBe('LATE-CAP-1');
    expect((await jobs(h, reference)).map((j: any) => [j.reason, j.severity])).toContainEqual(['PAYMENT_AFTER_TERMINAL_STATE', 1]);
    expect(await outboxTypes(h, reference)).not.toContain('booking.confirmed');
    expect((await h.beds24.state()).bookings[0].status).toBe('cancelled');
    expect((await h.paypal.state()).refunds).toHaveLength(0);
  });

  it('a pending capture that was declined meanwhile gives the nights back without a webhook', async () => {
    const { reference } = await holdBooking(h);
    await approveOrder(h, reference, false);
    await h.paypal.mode('capture', 'pending');
    await h.call('POST', '/api/booking/payment/capture', { reference });
    expire(reference);
    expect((await sweep()).body).toMatchObject({ released: 0, heldForPayment: 1 });
    // Still under review: held.
    await h.reconcile();
    expect((await intentRow(h, reference))!.status).toBe('payment_pending');
    const captureId = (await h.paypal.state()).captures[0].id;
    await h.paypal.setCapture(captureId, 'DECLINED');
    for (let i = 0; i < 3; i += 1) { h.dueNow(); await h.reconcile(); await sweep(); }
    const row = await intentRow(h, reference);
    expect(row!.status).toBe('released');
    expect((await h.beds24.state()).bookings[0].status).toBe('cancelled');
  });
});
