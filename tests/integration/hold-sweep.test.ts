/**
 * The hold sweep through its real route, against Postgres and a simulated
 * Beds24: its secret, its heartbeat, its independence from the inventory
 * refresh, and exactly one release when two ticks overlap.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { approveOrder, holdBooking, startHarness, SYNC_SECRET, type Harness } from './harness';

let h: Harness;
beforeAll(async () => { h = await startHarness(); });
afterAll(async () => { await h.stop(); });
beforeEach(async () => { await h.resetDb(); await h.sync(); });

const sweep = (secret = SYNC_SECRET) => h.call('POST', '/api/booking/holds/sweep', {}, { 'x-bolagio-signature': secret });
const expire = (reference: string, seconds: number) => h.sql(`update bolagio_booking_intents set hold_expires_at = now() - interval '${seconds} seconds' where reference = '${reference}'`);
const status = (reference: string) => h.sql(`select status from bolagio_booking_intents where reference = '${reference}'`);

describe('POST /api/booking/holds/sweep', () => {
  it('refuses a call without the secret', async () => {
    expect((await sweep('wrong')).status).toBe(401);
    expect(h.sql(`select count(*) from bolagio_scheduler_runs where job = 'hold_sweep'`)).toBe('0');
  });

  it('waits for the grace, releases after it, reopens the nights at Beds24 and records its run', async () => {
    const { reference } = await holdBooking(h);
    expire(reference, 20); // the harness runs with 30 seconds of grace
    expect((await sweep()).body).toMatchObject({ released: 0 });
    expect(status(reference)).not.toBe('released');
    expire(reference, 31);
    expect((await sweep()).body).toMatchObject({ scanned: 1, released: 1, failed: 0 });
    expect(status(reference)).toBe('released');
    expect((await h.beds24.state()).bookings[0].status).toBe('cancelled');
    expect(h.sql(`select ok || ':' || (report->>'released') from bolagio_scheduler_runs where job = 'hold_sweep' order by started_at desc limit 1`)).toBe('true:1');
    // Nobody is written to about a checkout they left.
    expect(h.sql(`select count(*) from bolagio_outbox_events where reference = '${reference}' and event_type like 'guest.%'`)).toBe('0');
  });

  it('two overlapping ticks cancel the Beds24 booking once', async () => {
    const { reference } = await holdBooking(h);
    expire(reference, 120);
    const [a, b] = await Promise.all([sweep(), sweep()]);
    expect(a.body.released + b.body.released).toBe(1);
    expect(status(reference)).toBe('released');
    expect(h.sql(`select count(*) from bolagio_booking_intent_events e join bolagio_booking_intents i on i.id = e.intent_id where i.reference = '${reference}' and e.to_status = 'expired' and e.from_status <> 'expired'`)).toBe('1');
  });

  it('leaves an approved payment alone', async () => {
    const { reference } = await holdBooking(h);
    await approveOrder(h, reference);
    await h.reconcile();
    expire(reference, 120);
    expect((await sweep()).body).toMatchObject({ released: 0, heldForPayment: 1 });
    expect((await h.beds24.state()).bookings[0].status).not.toBe('cancelled');
  });

  it('keeps releasing with sales switched off', async () => {
    const { reference } = await holdBooking(h);
    expire(reference, 120);
    process.env.DIRECT_BOOKING_ENABLED = 'false';
    try {
      expect((await sweep()).body.released).toBe(1);
    } finally {
      process.env.DIRECT_BOOKING_ENABLED = 'true';
    }
    expect(status(reference)).toBe('released');
  });
});
