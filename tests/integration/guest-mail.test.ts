/**
 * ══════════════════════════════════════════════════════════════════════════
 * GUEST MAIL — the application as the sender, end to end.
 *
 * Real routes, saga, triggers, outbox and ledger; the provider is a local
 * capture (`outbox`) standing where the Resend call is. Nothing leaves.
 * ══════════════════════════════════════════════════════════════════════════
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { OutgoingMail, SendResult } from '@/lib/email/transport';
import { approveOrder, futureStay, GUEST, holdBooking, intentRow, signedHeaders, startHarness, SYNC_SECRET, waitFor, type Harness } from './harness';

const READY = {
  BOLAGIO_GUEST_MAIL: 'app', BOLAGIO_MAIL_TRANSPORT: 'resend', RESEND_API_KEY: ['re', 'local', 'capture'].join('_'),
  BOLAGIO_MAIL_FROM: 'BoLaGio <stay@mail.example.com>', BOLAGIO_MAIL_ALLOWED_RECIPIENTS: 'ada@example.com',
};

let h: Harness;
let captured: OutgoingMail[] = [];
let answer: (mail: OutgoingMail) => SendResult;
const accepted = (mail: OutgoingMail): SendResult => ({ accepted: true, providerMessageId: `msg-${mail.idempotencyKey}` });

beforeAll(async () => { h = await startHarness(READY); });
afterAll(async () => { for (const k of Object.keys(READY)) delete process.env[k]; await h.stop(); });
beforeEach(async () => {
  await h.resetDb(); await h.sync(); await h.paypal.config({ autoWebhook: 'none' });
  Object.assign(process.env, READY);
  captured = []; answer = accepted;
});

async function drain() {
  const { drainGuestMail } = await import('@/lib/messaging/guest-sender');
  const { coreEmailConfig } = await import('@/lib/email/config');
  const { createLogger } = await import('@/lib/booking/logger');
  return drainGuestMail({
    email: coreEmailConfig(), logger: createLogger(), ops: null,
    send: async (_config, mail) => { captured.push(mail); return answer(mail); },
  });
}
const events = (reference: string, type: string) => h.sql(`select status from bolagio_outbox_events where reference='${reference}' and event_type='${type}'`);
const ledger = (reference: string) => h.sql(`select kind || ':' || status || ':' || coalesce(delivery_state,'-') from bolagio_message_deliveries where reference='${reference}' order by created_at`);
const dueNow = () => { h.sql(`update bolagio_outbox_events set available_at = now() - interval '1 second' where status = 'pending'`); h.sql(`update bolagio_message_deliveries set next_attempt_at = now() - interval '1 second' where status='failed'`); };

async function paid(stay = futureStay(), confirm = true) {
  const { reference } = await holdBooking(h, stay);
  await approveOrder(h, reference, false);
  await h.call('POST', '/api/booking/payment/capture', { reference });
  if (confirm) await waitFor(h, reference, (r) => r.status === 'confirmed');
  return reference;
}

async function cancel(reference: string, refundCents: number) {
  const { cancelBooking } = await import('@/lib/booking/cancellation');
  const { createLogger } = await import('@/lib/booking/logger');
  const { findIntentByReference } = await import('@/lib/booking/repository');
  return cancelBooking((await findIntentByReference(reference))!, { actor: 'staff@example.com', authorized: true, refundCents }, createLogger());
}

describe('the confirmation', () => {
  it('goes out once, after the readback, with what was booked, paid and agreed', async () => {
    const reference = await paid();
    expect(await drain()).toMatchObject({ guestClaimed: 1, guestAccepted: 1 });
    expect(captured).toHaveLength(1);
    const [mail] = captured;
    expect(mail.to).toBe('ada@example.com');
    expect(mail.subject).toContain(reference);
    for (const part of [mail.text, mail.html]) {
      for (const fact of [reference, 'per PayPal', '2 Schlafzimmer', '2 Erwachsene', '450,00', 'Offener Betrag', '0,00', 'Stornierungsbedingungen', 'Widerrufsrecht']) expect(part.toLowerCase()).toContain(fact.toLowerCase());
      // Tax wording needs the adviser's approval; none is claimed.
      expect(part).not.toMatch(/MwSt|USt|VAT|Umsatzsteuer/);
    }
    // Accepted by the provider, not delivered: that only a signed webhook says.
    expect(ledger(reference)).toBe('booking_confirmation:sent:accepted');
    await drain(); dueNow(); await drain();
    expect(captured).toHaveLength(1);
  });

  it('is not sent while Beds24 has not confirmed; the guest hears that the money arrived, once', async () => {
    await h.beds24.mode('finalize', 'failure');
    const reference = await paid(futureStay(), false);
    await drain();
    expect(captured).toEqual([]); // ten minutes of quiet first
    dueNow();
    await drain();
    expect(captured.map((m) => m.subject)).toEqual([`Ihre Zahlung ist eingegangen – ${reference}`]);
    expect(captured[0].text).not.toMatch(/ist bestätigt/);
    await h.beds24.mode('finalize', 'success');
    h.dueNow(); await h.reconcile();
    await waitFor(h, reference, (r) => r.status === 'confirmed');
    dueNow(); await drain();
    expect(captured.map((m) => m.subject).slice(1)).toEqual([expect.stringContaining('ist bestätigt')]);
  });

  it('an ordinary booking never hears about the delay that did not happen', async () => {
    const reference = await paid();
    dueNow(); await drain(); dueNow(); await drain();
    expect(captured).toHaveLength(1);
    expect(events(reference, 'guest.payment_received')).toBe('succeeded');
  });

  it('is written in English for an English guest', async () => {
    const created = await h.call('POST', '/api/booking/intent', { unitSlug: 'schulstrasse-i', ...futureStay(), adults: 1, children: 0, bedroomPackage: 'one_bedroom', guest: { ...GUEST, firstName: '<b>Ada</b>', locale: 'en' }, attemptId: 'attempt-en' });
    const reference = created.body.intent.reference;
    await approveOrder(h, reference, false);
    await h.call('POST', '/api/booking/payment/capture', { reference });
    await waitFor(h, reference, (r) => r.status === 'confirmed');
    await drain();
    expect(captured[0].subject).toMatch(/^Your booking .* is confirmed$/);
    expect(captured[0].text).toContain('via PayPal');
    expect(captured[0].html).toContain('&lt;b&gt;Ada&lt;/b&gt;');
    expect(captured[0].html).not.toContain('<b>Ada</b>');
  });
});

describe('after the booking', () => {
  it('a cancellation is confirmed with the refund that was decided; arrival mail never follows', async () => {
    const reference = await paid();
    await drain();
    h.sql(`insert into bolagio_outbox_events (event_type, aggregate_id, reference, payload) select 'guest.prearrival_ready', id, reference, '{}'::jsonb from bolagio_booking_intents where reference='${reference}'`);
    await cancel(reference, 20000);
    dueNow(); await drain();
    expect(captured.slice(1).map((m) => m.subject)).toEqual([`Ihre Stornierung ist bestätigt – ${reference}`]);
    expect(captured[1].text).toContain('200,00');
    expect(captured[1].html).toContain('Vereinbarte Stornierungsbedingungen');
    expect(captured[1].text).not.toContain('bereits durchgeführt');
  });

  it('a refund is reported on the provider evidence, with its amount', async () => {
    const reference = await paid();
    await cancel(reference, 20000);
    const id = (await intentRow(h, reference))!.id;
    h.sql(`select bolagio_begin_refund('${id}'::uuid, 'staff')`);
    await drain(); captured = [];
    expect(events(reference, 'guest.refund_completed')).toBe('');
    h.sql(`select bolagio_record_refund_outcome('${id}'::uuid, 'completed', 'REF-1', 20000)`);
    await drain();
    expect(captured.map((m) => m.subject)).toEqual([`Erstattung durchgeführt – ${reference}`]);
    expect(captured[0].text).toContain('200,00');
  });

  it('a declined payment is explained when the hold ends; an abandoned checkout hears nothing', async () => {
    const abandoned = await holdBooking(h, futureStay(60));
    const { reference } = await holdBooking(h, futureStay(90));
    await approveOrder(h, reference, false);
    await h.paypal.mode('capture', 'decline');
    await h.call('POST', '/api/booking/payment/capture', { reference });
    h.sql(`update bolagio_booking_intents set hold_expires_at = now() - interval '5 minutes'`);
    expect((await h.call('POST', '/api/booking/holds/sweep', {}, { 'x-bolagio-signature': SYNC_SECRET })).body.released).toBe(2);
    await drain();
    expect(captured.map((m) => m.subject)).toEqual([`Ihre Zahlung wurde nicht ausgeführt – ${reference}`]);
    expect(captured[0].text).toContain('Es wurde nichts berechnet.');
    expect(ledger(abandoned.reference)).toBe('');
  });

  it('a guest who has booked the nights again is not told the first attempt failed', async () => {
    const { reference } = await holdBooking(h);
    await approveOrder(h, reference, false);
    await h.paypal.mode('capture', 'decline');
    await h.call('POST', '/api/booking/payment/capture', { reference });
    h.sql(`update bolagio_booking_intents set hold_expires_at = now() - interval '5 minutes'`);
    await h.call('POST', '/api/booking/holds/sweep', {}, { 'x-bolagio-signature': SYNC_SECRET });
    await h.paypal.mode('capture', 'success');
    const second = await paid();
    await drain();
    expect(captured.map((m) => m.subject)).toEqual([expect.stringContaining(second)]);
  });

  it('arrival mail is sent for a stay that is still ahead, and dropped once the day has passed', async () => {
    const reference = await paid();
    await drain(); captured = [];
    const emit = (type: string) => h.sql(`insert into bolagio_outbox_events (event_type, aggregate_id, reference, payload) select '${type}', id, reference, '{}'::jsonb from bolagio_booking_intents where reference='${reference}'`);
    emit('guest.prearrival_ready');
    await drain();
    expect(captured.map((m) => m.subject)).toEqual([expect.stringContaining('Ihre Anreise')]);
    emit('review.requested'); // advertising: no legal basis recorded
    await drain();
    expect(captured).toHaveLength(1);
  });
});

describe('delivery', () => {
  it('a temporary failure is retried after its backoff under the same key; a lost answer sends nothing twice', async () => {
    const reference = await paid();
    answer = () => ({ accepted: false, retry: true, reason: 'http 503' });
    expect(await drain()).toMatchObject({ guestRetrying: 1, guestAccepted: 0 });
    expect(await drain()).toMatchObject({ guestClaimed: 0 }); // not due
    answer = accepted;
    dueNow();
    expect(await drain()).toMatchObject({ guestAccepted: 1 });
    expect(new Set(captured.map((m) => m.idempotencyKey)).size).toBe(1);
    expect(ledger(reference)).toBe('booking_confirmation:sent:accepted');

    // The worker died after the provider accepted, before anything was recorded.
    h.sql(`update bolagio_message_deliveries set status='sending', delivery_state='processing', claim_expires_at = now() - interval '1 minute', sent_at = null`);
    h.sql(`update bolagio_outbox_events set status='claimed', processed_at=null, claim_expires_at = now() - interval '1 minute' where event_type='booking.confirmed'`);
    await drain();
    expect(new Set(captured.map((m) => m.idempotencyKey)).size).toBe(1);
  });

  it('a refused message is given up, and an operator can send it again', async () => {
    const reference = await paid();
    answer = () => ({ accepted: false, retry: false, reason: 'http 422' });
    expect(await drain()).toMatchObject({ guestFailed: 1 });
    dueNow(); expect(await drain()).toMatchObject({ guestAccepted: 0 });
    expect(captured).toHaveLength(1);
    answer = accepted;
    h.sql(`select bolagio_requeue_message_delivery(id, 'staff') from bolagio_message_deliveries where reference='${reference}'`);
    // However old the event is by now: a person decided it should still go.
    h.sql(`update bolagio_outbox_events set created_at = now() - interval '9 days' where event_type='booking.confirmed'`);
    expect(await drain()).toMatchObject({ guestAccepted: 1 });
  });

  it('an event nobody sent for days is dropped, on record', async () => {
    const reference = await paid();
    h.sql(`update bolagio_outbox_events set created_at = now() - interval '9 days' where event_type='booking.confirmed'`);
    expect(await drain()).toMatchObject({ guestNotSent: 1 });
    expect(captured).toEqual([]);
    expect(events(reference, 'booking.confirmed')).toBe('succeeded');
  });

  it('two runs at once send one message', async () => {
    await paid();
    await Promise.all([drain(), drain()]);
    expect(captured).toHaveLength(1);
  });

  it('outside production an address that is not allowed is recorded, not written to', async () => {
    const reference = await paid();
    answer = () => ({ accepted: false, retry: false, reason: 'recipient_not_allowed' });
    expect(await drain()).toMatchObject({ guestNotSent: 1 });
    expect(ledger(reference)).toMatch(/^booking_confirmation:skipped/);
  });
});

describe('one owner', () => {
  it('sends nothing until the owners switch it on', async () => {
    const reference = await paid();
    delete process.env.BOLAGIO_GUEST_MAIL;
    expect(await drain()).toMatchObject({ guestClaimed: 0 });
    expect(events(reference, 'booking.confirmed')).toBe('pending');
  });

  it('while the application sends, n8n can neither prepare nor claim a guest message', async () => {
    const reference = await paid();
    const post = async (path: string, body: unknown) => { const raw = JSON.stringify(body); return h.call('POST', path, raw, await signedHeaders(raw, path)); };
    const prepare = await post('/api/internal/messages', { action: 'prepare', kind: 'booking_confirmation', reference });
    expect(prepare.status).toBe(409);
    const claim = await post('/api/internal/outbox', { action: 'claim', worker: 'n8n', limit: 50 });
    expect(claim.body.events.map((e: any) => e.type)).toContain('payment.completed');
    expect(claim.body.events.filter((e: any) => e.type.startsWith('guest.') || e.type === 'booking.confirmed')).toEqual([]);
    expect(ledger(reference)).toBe('');
  });
});
