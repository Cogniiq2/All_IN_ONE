/**
 * A guest who changes something after their nights were held: contact details,
 * bedroom setup, dates, or simply comes back too late. Their own hold must
 * never be what stands in their way, and nobody else's may be touched.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { approveOrder, futureStay, GUEST, holdBooking, intentRow, startHarness, SYNC_SECRET, waitFor, type Harness } from './harness';

let h: Harness;
beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.stop(); });
beforeEach(async () => { await h.resetDb(); await h.sync(); await h.paypal.config({ autoWebhook: 'none' }); });

/** The total on screen, as the page sends it: the harness would otherwise quote again. */
const TOTAL = { two_bedroom: 45000, one_bedroom: 36000 };
const press = (over: Record<string, unknown> = {}) =>
  h.call('POST', '/api/booking/intent', { unitSlug: 'schulstrasse-i', ...futureStay(), adults: 2, children: 0, bedroomPackage: 'two_bedroom', guest: GUEST, attemptId: 'one-dialog', expectedTotalCents: over.bedroomPackage === 'one_bedroom' ? TOTAL.one_bedroom : TOTAL.two_bedroom, ...over });
const letGo = (reference: string) => h.call('POST', '/api/booking/holds/release', { reference });
const active = () => h.sql(`select count(*) from bolagio_booking_intents where status not in ('released','cancelled','expired')`);
const atBeds24 = async () => ((await h.beds24.state()).bookings).filter((b: any) => b.status !== 'cancelled').length;

describe('changing a held booking', () => {
  it('corrected contact details replace the hold instead of being ignored', async () => {
    const first = (await press()).body.intent.reference;
    const second = await press({ guest: { ...GUEST, phone: '+49 921 555 0000' }, replacesReference: first });
    expect(second.status).toBe(201);
    expect(second.body.intent.reference).not.toBe(first);
    expect(h.sql(`select guest_phone from bolagio_booking_intents where reference='${second.body.intent.reference}'`)).toBe('+49 921 555 0000');
    expect((await intentRow(h, first))!.status).toBe('released');
    expect(active()).toBe('1');
    expect(await atBeds24()).toBe(1);
  });

  it('another bedroom setup for the same nights is not refused because of the own hold', async () => {
    const first = (await press()).body.intent.reference;
    const second = await press({ bedroomPackage: 'one_bedroom', replacesReference: first });
    expect(second.status).toBe(201);
    expect(active()).toBe('1');
  });

  it('the nights can be priced again once the guest has let go of them', async () => {
    const first = (await press()).body.intent.reference;
    const quote = () => h.call('POST', '/api/booking/quote', { unitSlug: 'schulstrasse-i', ...futureStay(), adults: 1, children: 1, bedroomPackage: 'one_bedroom' });
    expect((await quote()).body.error).toBe('availability_conflict');
    await letGo(first);
    expect((await quote()).status).toBe(200);
  });

  it('an approved but uncaptured payment is withdrawn with the hold it belonged to', async () => {
    const first = (await press()).body.intent.reference;
    await approveOrder(h, first, false);
    const second = await press({ bedroomPackage: 'one_bedroom', replacesReference: first });
    expect(second.status).toBe(201);
    expect((await h.call('POST', '/api/booking/payment/capture', { reference: first })).status).toBeGreaterThanOrEqual(400);
    expect((await h.paypal.state()).captures ?? []).toHaveLength(0);
  });

  it('pressing the same button again keeps the same hold', async () => {
    const first = (await press()).body.intent.reference;
    expect((await press({ replacesReference: first })).body.intent.reference).toBe(first);
    expect(await atBeds24()).toBe(1);
  });

  it('a hold that ran out is replaced by a fresh one on the next press', async () => {
    const first = (await press()).body.intent.reference;
    h.sql(`update bolagio_booking_intents set hold_expires_at = now() - interval '1 second' where reference='${first}'`);
    const second = await press({ replacesReference: first });
    expect(second.status).toBe(201);
    expect(second.body.intent.reference).not.toBe(first);
    expect(Date.parse(second.body.intent.holdExpiresAt)).toBeGreaterThan(Date.now());
    expect((await press({ replacesReference: second.body.intent.reference })).body.intent.reference).toBe(second.body.intent.reference);
  });
});

describe('what a replacement may not do', () => {
  it('answers every reference alike, and frees only what is unpaid', async () => {
    const unpaid = await holdBooking(h, futureStay(60));
    const paid = await holdBooking(h, futureStay(90));
    await approveOrder(h, paid.reference, false);
    await h.call('POST', '/api/booking/payment/capture', { reference: paid.reference });
    await waitFor(h, paid.reference, (r) => r.status === 'confirmed');
    const answers = [await letGo(unpaid.reference), await letGo(paid.reference), await letGo('BLG-ZZZZZZ'), await letGo(unpaid.reference)];
    expect(answers.map((a) => [a.status, a.body.ok])).toEqual([[200, true], [200, true], [200, true], [200, true]]);
    expect((await intentRow(h, unpaid.reference))!.status).toBe('released');
    expect((await intentRow(h, paid.reference))!.status).toBe('confirmed');
    expect(await atBeds24()).toBe(1);
    expect((await letGo("x' or 1=1")).status).toBe(400);
  });

  it('never touches a paid booking', async () => {
    const paid = await holdBooking(h, futureStay(60));
    await approveOrder(h, paid.reference, false);
    await h.call('POST', '/api/booking/payment/capture', { reference: paid.reference });
    await waitFor(h, paid.reference, (r) => r.status === 'confirmed');
    expect((await press({ replacesReference: paid.reference })).status).toBe(201);
    expect((await intentRow(h, paid.reference))!.status).toBe('confirmed');
  });

  it('waits while a capture of the first booking has no known outcome', async () => {
    const first = (await press()).body.intent.reference;
    await approveOrder(h, first, false);
    await h.paypal.mode('capture', 'timeout');
    await h.call('POST', '/api/booking/payment/capture', { reference: first });
    const second = await press({ bedroomPackage: 'one_bedroom', replacesReference: first });
    expect(second.body.error).toBe('pending_verification');
    expect((await intentRow(h, first))!.status).not.toBe('released');
  });
});

describe('after the money moved', () => {
  it('a database failure is never answered with "nothing was charged"', async () => {
    const { reference } = await holdBooking(h);
    await approveOrder(h, reference, false);
    const fn = 'bolagio_record_payment_capture(text,bolagio_payment_provider,text,text,integer,character,text)';
    h.sql(`alter function ${fn} rename to capture_unavailable`);
    let answer;
    try {
      answer = await h.call('POST', '/api/booking/payment/capture', { reference });
    } finally {
      h.sql(`alter function ${fn.replace('bolagio_record_payment_capture', 'capture_unavailable')} rename to bolagio_record_payment_capture`);
    }
    expect(answer.body.error).toBe('pending_verification');
    // Not even an expired lease frees nights that are paid for.
    h.sql(`delete from bolagio_reconciliation_jobs`);
    h.sql(`update bolagio_booking_intents set hold_expires_at = now() - interval '5 minutes' where reference='${reference}'`);
    const sweep = await h.call('POST', '/api/booking/holds/sweep', {}, { 'x-bolagio-signature': SYNC_SECRET });
    expect(sweep.body).toMatchObject({ released: 0, heldForPayment: 1 });
    h.dueNow(); await h.reconcile();
    await waitFor(h, reference, (r) => r.payment_status === 'paid');
  });
});

describe('the hold itself', () => {
  it('keeps the price valid for as long as the nights are held', async () => {
    const { reference } = await holdBooking(h);
    expect(h.sql(`select quote_expires_at >= hold_expires_at from bolagio_booking_intents where reference='${reference}'`)).toBe('t');
  });

  it('an apartment in preparation stays unbookable even if its database row is switched on', async () => {
    h.sql(`insert into bolagio_unit_integrations (unit_id, provider, external_property_id, external_room_id) select id, 'beds24', 'sim-property', 'sim-room' from bolagio_units where slug = 'opernstrasse-i'`);
    h.sql(`update bolagio_units set is_bookable = true where slug = 'opernstrasse-i'`);
    try {
      const refused = await press({ unitSlug: 'opernstrasse-i' });
      expect(refused.body.error).toBe('not_bookable');
      expect(await atBeds24()).toBe(0);
    } finally {
      h.sql(`update bolagio_units set is_bookable = false where slug = 'opernstrasse-i'`);
      h.sql(`delete from bolagio_unit_integrations where external_room_id = 'sim-room'`);
    }
  });
});
