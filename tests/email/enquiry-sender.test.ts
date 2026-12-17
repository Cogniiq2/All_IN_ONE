/**
 * The application enquiry sender (WP-G): claim → render → send → record,
 * against a mocked database and a mocked transport. No network, no email.
 */
import { describe, expect, it } from 'vitest';
import { coreEmailConfig } from '@/lib/email/config';
import { drainEnquiryDeliveries, emailInputFromLedger, enquirySenderState, type SenderDb } from '@/lib/email/enquiry-sender';
import type { OutgoingMail, ResendTransportConfig, SendResult } from '@/lib/email/transport';
import { fakeDb } from '../ops/fake-db';
import { coreTarget } from '@/lib/ops/db';

const KEY = ['re', 'test', 'key0000000000'].join('_');
const ENV_READY = {
  APP_ENV: 'staging',
  BOLAGIO_MAIL_TRANSPORT: 'resend',
  RESEND_API_KEY: KEY,
  BOLAGIO_MAIL_FROM: 'BoLaGio <residences@mail.example.invalid>',
  BOLAGIO_MAIL_REPLY_TO: 'info@example.invalid',
  BOLAGIO_MAIL_NOTIFY: 'team@example.invalid',
  BOLAGIO_MAIL_ALLOWED_RECIPIENTS: '@example.invalid',
};

const ACK_ID = '11111111-1111-4111-8111-111111111111';
const NOTIFY_ID = '22222222-2222-4222-8222-222222222222';
const CORRELATION = '33333333-3333-4333-8333-333333333333';

function enquiry(over: Record<string, unknown> = {}) {
  return {
    reference: 'ENQ-7K2M-Q9XA',
    division: 'residences',
    kind: 'stay-enquiry',
    locale: 'en',
    name: 'Ada Lovelace',
    email: 'ada@example.invalid',
    received_at: '2027-01-01T10:00:00Z',
    details: {
      environment: 'staging',
      test: true,
      notify_via: 'app',
      residence: { slug: 'schulstrasse-ii', name: 'Schulstraße II', kind: 'apartment' },
      stay: { arrival: '2027-01-08', departure: '2027-01-10', nights: 2, guests: 3, bedroomPackage: null },
      payment: { preferredMethod: null, captured: false },
    },
    has_message: true,
    artwork_slug: null,
    correlation_id: CORRELATION,
    ...over,
  };
}

const claimRow = (id: string, kind: string, over: Record<string, unknown> = {}) => ({
  delivery_id: id,
  kind,
  attempt: 1,
  max_attempts: 5,
  reference: 'ENQ-7K2M-Q9XA',
  locale: 'en',
  enquiry: enquiry(),
  ...over,
});

type Call = { name: string; args: Record<string, unknown> };
function db(rows: unknown[], options: { claimError?: boolean } = {}) {
  const calls: Call[] = [];
  const d: SenderDb = {
    rpc(name, args) {
      calls.push({ name, args });
      if (name === 'bolagio_claim_enquiry_deliveries') return Promise.resolve(options.claimError ? { data: null, error: { code: 'XX000' } } : { data: rows, error: null });
      return Promise.resolve({ data: true, error: null });
    },
  };
  return { d, calls, completions: () => calls.filter((c) => c.name === 'bolagio_complete_message_delivery').map((c) => c.args) };
}

function transport(answer: (mail: OutgoingMail) => SendResult = () => ({ accepted: true, providerMessageId: 'msg_1' })) {
  const sent: Array<{ config: ResendTransportConfig; mail: OutgoingMail }> = [];
  return {
    sent,
    send: async (config: ResendTransportConfig, mail: OutgoingMail) => {
      sent.push({ config, mail });
      return answer(mail);
    },
  };
}

describe('enquirySenderState()', () => {
  it('disabled by default, and names variables, never values', () => {
    expect(enquirySenderState(coreEmailConfig({}))).toMatchObject({ state: 'disabled', ackOnly: true });
    const missing = enquirySenderState(coreEmailConfig({ ...ENV_READY, RESEND_API_KEY: '' }));
    expect(missing).toMatchObject({ state: 'not_configured', reason: 'RESEND_API_KEY not set' });
    const refused = enquirySenderState(coreEmailConfig({ ...ENV_READY, BOLAGIO_MAIL_ALLOWED_RECIPIENTS: '' }));
    expect(refused.state).toBe('refused');
    expect(JSON.stringify(refused)).not.toContain(KEY);
    expect(enquirySenderState(coreEmailConfig(ENV_READY))).toEqual({ state: 'ready', ackOnly: false });
    expect(enquirySenderState(coreEmailConfig({ ...ENV_READY, BOLAGIO_MAIL_NOTIFY: '' }))).toEqual({ state: 'ready', ackOnly: true });
  });
});

describe('drainEnquiryDeliveries()', () => {
  it('claims nothing while the transport cannot send (rows wait as queued)', async () => {
    const { d, calls } = db([claimRow(ACK_ID, 'enquiry_ack')]);
    const t = transport();
    const out = await drainEnquiryDeliveries({ db: d, email: coreEmailConfig({}), ops: null, send: t.send });
    expect(out).toMatchObject({ state: 'disabled', claimed: 0 });
    expect(calls).toHaveLength(0);
    expect(t.sent).toHaveLength(0);
  });

  it('without a team address, only acknowledgements are claimed', async () => {
    const { d, calls } = db([]);
    await drainEnquiryDeliveries({ db: d, email: coreEmailConfig({ ...ENV_READY, BOLAGIO_MAIL_NOTIFY: '' }), ops: null, send: transport().send });
    expect(calls[0]).toMatchObject({ name: 'bolagio_claim_enquiry_deliveries', args: { p_kinds: ['enquiry_ack'] } });
  });

  it('sends the acknowledgement to the guest and the notification to the team, Reply-To the enquirer; idempotency key = delivery id', async () => {
    const { d, calls, completions } = db([claimRow(ACK_ID, 'enquiry_ack'), claimRow(NOTIFY_ID, 'enquiry_notify')]);
    const t = transport();
    const out = await drainEnquiryDeliveries({ db: d, email: coreEmailConfig(ENV_READY), ops: null, send: t.send, siteUrl: 'https://www.example.invalid' });
    expect(calls[0].args).toMatchObject({ p_kinds: ['enquiry_ack', 'enquiry_notify'], p_lease_seconds: 120 });
    expect(out).toEqual({ state: 'ready', claimed: 2, accepted: 2, retrying: 0, failed: 0, notSent: 0 });

    const [ack, notify] = t.sent.map((s) => s.mail);
    expect(ack).toMatchObject({ to: 'ada@example.invalid', idempotencyKey: ACK_ID, tags: { division: 'residences', kind: 'enquiry_ack' }, correlationId: CORRELATION });
    expect(ack.replyTo).toBeUndefined();
    expect(ack.subject).toContain('ENQ-7K2M-Q9XA');
    expect(notify).toMatchObject({ to: 'team@example.invalid', replyTo: 'ada@example.invalid', idempotencyKey: NOTIFY_ID });
    expect(notify.subject.startsWith('[TEST]')).toBe(true);
    // The team email carries initials only; the address travels only as Reply-To.
    expect(notify.html).not.toContain('ada@example.invalid');
    expect(notify.text).not.toContain('Lovelace');

    expect(completions()).toEqual([
      { p_id: ACK_ID, p_outcome: 'sent', p_provider: 'resend', p_provider_message_id: 'msg_1', p_error: null, p_retryable: false },
      { p_id: NOTIFY_ID, p_outcome: 'sent', p_provider: 'resend', p_provider_message_id: 'msg_1', p_error: null, p_retryable: false },
    ]);
  });

  it('an address outside the allow-list is recorded skipped (not sent), never retried', async () => {
    const { d, completions } = db([claimRow(ACK_ID, 'enquiry_ack')]);
    const t = transport(() => ({ accepted: false, reason: 'recipient_not_allowed', retry: false }));
    const out = await drainEnquiryDeliveries({ db: d, email: coreEmailConfig(ENV_READY), ops: null, send: t.send });
    expect(out.notSent).toBe(1);
    expect(completions()[0]).toMatchObject({ p_outcome: 'skipped', p_retryable: false });
  });

  it('a provider failure is recorded retryable (the database backs off), and dead on the last attempt; ops events carry no address', async () => {
    const { d, completions } = db([claimRow(ACK_ID, 'enquiry_ack'), claimRow(NOTIFY_ID, 'enquiry_notify', { attempt: 5 })]);
    const { db: opsDb, writes } = fakeDb();
    const t = transport(() => ({ accepted: false, reason: 'http_503', retry: true }));
    const out = await drainEnquiryDeliveries({ db: d, email: coreEmailConfig(ENV_READY), ops: coreTarget(opsDb), send: t.send });
    expect(out).toMatchObject({ retrying: 1, failed: 1 });
    expect(completions().map((c) => [c.p_outcome, c.p_error, c.p_retryable])).toEqual([
      ['failed', 'http_503', true],
      ['failed', 'http_503', true],
    ]);
    const events = writes.filter((w) => w.table === 'bolagio_ops_events').map((w) => w.values as Record<string, unknown>);
    expect(events.map((e) => [e.event_type, e.status, e.error_code, e.subject_ref, e.delivery_ref])).toEqual([
      ['mail.failed', 'retrying', 'HTTP_503', 'ENQ-7K2M-Q9XA', ACK_ID],
      ['mail.dead', 'dead', 'HTTP_503', 'ENQ-7K2M-Q9XA', NOTIFY_ID],
    ]);
    expect(JSON.stringify(events)).not.toMatch(/ada@|Lovelace|team@/);
  });

  it('a row the templates cannot render fails for good without a send', async () => {
    const { d, completions } = db([claimRow(ACK_ID, 'enquiry_ack', { enquiry: enquiry({ kind: 'unknown-kind' }) })]);
    const t = transport();
    const out = await drainEnquiryDeliveries({ db: d, email: coreEmailConfig(ENV_READY), ops: null, send: t.send });
    expect(t.sent).toHaveLength(0);
    expect(out.failed).toBe(1);
    expect(completions()[0]).toMatchObject({ p_outcome: 'failed', p_error: 'UNRENDERABLE_ENQUIRY', p_retryable: false });
  });

  it('a failing claim fails the job (its heartbeat records it)', async () => {
    const { d } = db([], { claimError: true });
    await expect(drainEnquiryDeliveries({ db: d, email: coreEmailConfig(ENV_READY), ops: null, send: transport().send })).rejects.toThrow('CLAIM_FAILED');
  });

  it('ignores malformed claim rows', async () => {
    const { d } = db([{ delivery_id: 'not-a-uuid', kind: 'enquiry_ack', reference: 'ENQ-7K2M-Q9XA' }, null]);
    const out = await drainEnquiryDeliveries({ db: d, email: coreEmailConfig(ENV_READY), ops: null, send: transport().send });
    expect(out.claimed).toBe(0);
  });
});

describe('emailInputFromLedger()', () => {
  it('maps a Galerie 26 row: artwork and intent, no availability or price', () => {
    const { input } = emailInputFromLedger(
      enquiry({ division: 'galerie', kind: 'gallery-artwork-enquiry', details: { environment: 'production', test: false, intent: 'purchase', artwork: { id: 'g26-001', title: 'Ohne Titel', artist: 'K', availability: 'available' } } }),
    );
    expect(input).toMatchObject({ division: 'galerie', kind: 'gallery-artwork-enquiry', intent: 'purchase', artwork: { title: 'Ohne Titel', artist: 'K' } });
  });

  it('refuses an unknown division or kind', () => {
    expect(() => emailInputFromLedger(enquiry({ division: 'cafe' }))).toThrow('UNRENDERABLE_ENQUIRY');
    expect(() => emailInputFromLedger(enquiry({ kind: 'x' }))).toThrow('UNRENDERABLE_ENQUIRY');
  });
});
