/**
 * ══════════════════════════════════════════════════════════════════════════
 * Channel guest messages (Airbnb / Booking.com via the Beds24 thread).
 *
 * MOCKED tests: the database RPCs and Beds24 are fakes. The ledger rules
 * themselves (what is due, suppression on cancel/move, leases, back-off) are
 * proven against real Postgres in tests/sql/channel-messages.sql.
 *
 * Proven here:
 *   • the wording: bilingual, no links / emails / phone numbers, no payment
 *     request, no review request; check-in refuses to render without access
 *     instructions; access instructions appear ONLY in the check-in message
 *   • the runner: send; already-in-thread → no second post; thread unreadable
 *     → nothing posted, retryable; definite refusal → not retryable; uncertain
 *     POST → retryable, and the retry finds it in the thread instead of
 *     posting twice; non-production → only allow-listed bookings
 *   • the route: 401 without the secret; switched off → touches nothing;
 *     the response carries counts only
 * ══════════════════════════════════════════════════════════════════════════
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  CHANNEL_MESSAGE_KINDS,
  ChannelMessageRenderError,
  renderChannelMessage,
  type ChannelMessageContext,
  type ChannelMessageKind,
} from '@/lib/messaging/channel/templates';
import { runChannelMessages, type ChannelMessageDeps, type ClaimedChannelMessage, type CompleteInput } from '@/lib/messaging/channel/runner';
import { accessInstructionsFor, channelMessagingSources, channelTestBookingIds } from '@/lib/messaging/channel/config';

const ACCESS = { de: 'Schlüsselbox links, Code 4711.', en: 'Key box on the left, code 4711.' };

function ctx(kind: ChannelMessageKind, extra: Partial<ChannelMessageContext> = {}): ChannelMessageContext {
  return {
    kind,
    unitName: { de: 'Apartment I', en: 'Apartment I' },
    checkIn: '2027-05-10',
    checkOut: '2027-05-14',
    checkInTime: '14:00',
    checkOutTime: '11:00',
    accessInstructions: kind === 'checkin' ? ACCESS : undefined,
    ...extra,
  };
}

describe('channel message wording', () => {
  for (const kind of CHANNEL_MESSAGE_KINDS) {
    it(`${kind}: bilingual, no link, address, phone, payment or review request`, () => {
      const m = renderChannelMessage(ctx(kind));
      expect(m.templateId).toBe(`channel.${kind}`);
      expect(m.text).toContain('— English —');
      expect(m.text).toContain('BoLaGio-Team');
      expect(m.text).not.toMatch(/https?:\/\/|www\.|@[a-z0-9-]+\.[a-z]/i);
      expect(m.text).not.toMatch(/\+?\d[\d\s/-]{7,}\d/); // no phone number (dates are dd.mm.yyyy)
      expect(m.text).not.toMatch(/paypal|stripe|überweis|bezahl|zahlung|payment|pay now|bank|iban|kreditkarte|credit card/i);
      expect(m.text).not.toMatch(/bewert|review|sterne|stars/i);
      expect(m.text).not.toMatch(/\{\{|\}\}|undefined|null/);
      if (kind !== 'checkin') expect(m.text).not.toContain('4711');
    });
  }

  it('dates in both languages', () => {
    const m = renderChannelMessage(ctx('welcome'));
    expect(m.text).toContain('10.05.2027 bis 14.05.2027');
    expect(m.text).toContain('10 May 2027 to 14 May 2027');
  });

  it('check-in refuses to render without access instructions', () => {
    expect(() => renderChannelMessage(ctx('checkin', { accessInstructions: undefined }))).toThrow(ChannelMessageRenderError);
    expect(() => renderChannelMessage(ctx('checkin', { accessInstructions: { de: ' ', en: 'x' } }))).toThrow(ChannelMessageRenderError);
  });

  it('check-in carries the access instructions in both languages', () => {
    const m = renderChannelMessage(ctx('checkin'));
    expect(m.text).toContain(ACCESS.de);
    expect(m.text).toContain(ACCESS.en);
  });

  it('parking text appears only when configured', () => {
    expect(renderChannelMessage(ctx('prearrival')).text).not.toMatch(/Parkhaus|car park/);
    const m = renderChannelMessage(ctx('prearrival', { parkingInstructions: { de: 'Parkhaus X.', en: 'Car park X.' } }));
    expect(m.text).toContain('Parkhaus X.');
    expect(m.text).toContain('Car park X.');
  });
});

describe('channel message config', () => {
  it('sources default to Airbnb and ignore anything unknown', () => {
    expect(channelMessagingSources({})).toEqual(['airbnb']);
    expect(channelMessagingSources({ CHANNEL_MESSAGING_SOURCES: 'airbnb, booking_com, direct, x' })).toEqual(['airbnb', 'booking_com']);
  });
  it('test booking ids are digits only', () => {
    expect(Array.from(channelTestBookingIds({ CHANNEL_MESSAGING_TEST_BOOKING_IDS: '123, abc, 456' }))).toEqual(['123', '456']);
  });
  it('a malformed access secret means "not configured"', () => {
    expect(accessInstructionsFor('schulstrasse-i', { CHANNEL_ACCESS_INSTRUCTIONS: '{not json' })).toBeUndefined();
    expect(accessInstructionsFor('schulstrasse-i', { CHANNEL_ACCESS_INSTRUCTIONS: JSON.stringify({ 'schulstrasse-i': { de: 'a' } }) })).toBeUndefined();
    expect(accessInstructionsFor('schulstrasse-i', { CHANNEL_ACCESS_INSTRUCTIONS: JSON.stringify({ 'schulstrasse-i': { de: 'a', en: 'b' } }) })).toEqual({ de: 'a', en: 'b' });
  });
});

/* ── Runner with fakes ─────────────────────────────────────────────────── */

class Refused extends Error {}

function row(kind: ChannelMessageKind, id = 'd-1', booking = '90000001'): ClaimedChannelMessage {
  return {
    id, kind, dueOn: '2027-05-10', attempt: 1, externalBookingId: booking, source: 'airbnb', unitSlug: 'schulstrasse-i',
    checkIn: '2027-05-10', checkOut: '2027-05-14', checkInTime: '14:00', checkOutTime: '11:00',
  };
}

function fakes(rows: ClaimedChannelMessage[], opts: { thread?: string[]; postFails?: 'refused' | 'timeout'; threadFails?: boolean; access?: boolean } = {}) {
  const thread = [...(opts.thread ?? [])];
  const posts: Array<{ bookingId: string; text: string; key: string }> = [];
  const completes: CompleteInput[] = [];
  const logs: Array<Record<string, unknown>> = [];
  const deps: ChannelMessageDeps = {
    plan: async () => ({ planned: rows.length, suppressed: 0 }),
    claim: async () => ({ claimed: rows, suppressed: 0 }),
    complete: async (input) => { completes.push(input); return true; },
    threadContains: async (_b, text) => {
      if (opts.threadFails) throw new Error('read failed');
      return thread.includes(text);
    },
    post: async (bookingId, text, key) => {
      if (opts.postFails === 'refused') throw new Refused('no');
      thread.push(text); // the POST arrives…
      if (opts.postFails === 'timeout') throw new Error('timeout'); // …but the answer is lost
      posts.push({ bookingId, text, key });
      return { id: `m-${posts.length}` };
    },
    unitName: (slug) => (slug === 'schulstrasse-i' ? { de: 'Apartment I', en: 'Apartment I' } : undefined),
    accessInstructions: () => (opts.access === false ? undefined : ACCESS),
    parkingInstructions: () => undefined,
    isDefiniteRefusal: (cause) => cause instanceof Refused,
    log: (f) => logs.push(f),
  };
  return { deps, posts, completes, logs, thread };
}

const PROD = { sources: ['airbnb'], limit: 10, production: true, testBookingIds: new Set<string>() };

describe('channel message runner', () => {
  it('sends a due message and records it as sent', async () => {
    const f = fakes([row('welcome')]);
    const r = await runChannelMessages(f.deps, PROD);
    expect(r.sent).toBe(1);
    expect(f.posts).toHaveLength(1);
    expect(f.posts[0].key).toBe('bolagio:channel:d-1');
    expect(f.completes[0]).toMatchObject({ outcome: 'sent', templateId: 'channel.welcome', templateVersion: '1', providerMessageId: 'm-1' });
  });

  it('never posts what is already in the thread (duplicate prevention)', async () => {
    const text = renderChannelMessage(ctx('welcome')).text;
    const f = fakes([row('welcome')], { thread: [text] });
    const r = await runChannelMessages(f.deps, PROD);
    expect(f.posts).toHaveLength(0);
    expect(r.alreadyInThread).toBe(1);
    expect(f.completes[0]).toMatchObject({ outcome: 'sent', providerMessageId: 'already-in-thread' });
  });

  it('an unreadable thread posts nothing and stays retryable', async () => {
    const f = fakes([row('welcome')], { threadFails: true });
    await runChannelMessages(f.deps, PROD);
    expect(f.posts).toHaveLength(0);
    expect(f.completes[0]).toMatchObject({ outcome: 'failed', retryable: true });
  });

  it('a definite refusal is failed for good', async () => {
    const f = fakes([row('welcome')], { postFails: 'refused' });
    await runChannelMessages(f.deps, PROD);
    expect(f.completes[0]).toMatchObject({ outcome: 'failed', retryable: false });
  });

  it('an uncertain POST is retryable, and the retry does not post a second time', async () => {
    const f = fakes([row('welcome')], { postFails: 'timeout' });
    await runChannelMessages(f.deps, PROD);
    expect(f.completes[0]).toMatchObject({ outcome: 'failed', retryable: true });
    expect(f.thread).toHaveLength(1); // it did arrive
    // Retry: same row, the thread now holds the text.
    const g = fakes([{ ...row('welcome'), attempt: 2 }], { thread: f.thread });
    const r = await runChannelMessages(g.deps, PROD);
    expect(g.posts).toHaveLength(0);
    expect(r.alreadyInThread).toBe(1);
    expect(g.thread).toHaveLength(1); // still exactly one message in the guest's thread
  });

  it('check-in without access instructions is not sent and needs a person', async () => {
    const f = fakes([row('checkin')], { access: false });
    const r = await runChannelMessages(f.deps, PROD);
    expect(f.posts).toHaveLength(0);
    expect(r.failed).toBe(1);
    expect(f.completes[0]).toMatchObject({ outcome: 'failed', retryable: false, error: 'not rendered: access_instructions' });
  });

  it('an unknown unit is not sent', async () => {
    const f = fakes([{ ...row('welcome'), unitSlug: 'nowhere' }]);
    await runChannelMessages(f.deps, PROD);
    expect(f.posts).toHaveLength(0);
    expect(f.completes[0]).toMatchObject({ outcome: 'failed', retryable: false });
  });

  it('outside production only allow-listed bookings are messaged', async () => {
    const f = fakes([row('welcome', 'd-1', '111'), row('welcome', 'd-2', '222')]);
    const r = await runChannelMessages(f.deps, { ...PROD, production: false, testBookingIds: new Set(['222']) });
    expect(f.posts.map((p) => p.bookingId)).toEqual(['222']);
    expect(r.skipped).toBe(1);
    expect(f.completes.find((c) => c.id === 'd-1')).toMatchObject({ outcome: 'skipped' });
  });

  it('no sources → nothing planned, nothing claimed', async () => {
    const f = fakes([row('welcome')]);
    const spy = vi.spyOn(f.deps, 'plan');
    const r = await runChannelMessages(f.deps, { ...PROD, sources: [] });
    expect(spy).not.toHaveBeenCalled();
    expect(r.claimed).toBe(0);
  });

  it('logs ids, kinds and outcomes — never the text or the access code', async () => {
    const f = fakes([row('checkin')]);
    await runChannelMessages(f.deps, PROD);
    const serialised = JSON.stringify(f.logs);
    expect(serialised).not.toContain('4711');
    expect(serialised).not.toContain('Hallo');
    expect(f.logs[0]).toMatchObject({ eventType: 'checkin', outcome: 'sent' });
  });
});

/* ── The route ─────────────────────────────────────────────────────────── */

const SECRET = 'a-long-random-sync-secret-value';
const h = vi.hoisted(() => ({ rpcs: [] as string[], heartbeats: [] as Array<Record<string, unknown>>, posts: 0 }));

vi.mock('@/lib/supabase/server', () => ({
  isSupabaseConfigured: () => true,
  supabaseAdmin: () => ({
    rpc: async (name: string) => {
      h.rpcs.push(name);
      if (name === 'bolagio_plan_channel_messages') return { data: { planned: 1, suppressed: 0 }, error: null };
      if (name === 'bolagio_claim_channel_messages') {
        return {
          data: {
            claimed: [{ id: 'd-9', kind: 'welcome', dueOn: '2027-05-01', attempt: 1, externalBookingId: '90000009', source: 'airbnb',
              unitSlug: 'schulstrasse-i', checkIn: '2027-05-10', checkOut: '2027-05-14', checkInTime: '14:00', checkOutTime: '11:00' }],
            suppressed: 0,
          },
          error: null,
        };
      }
      return { data: true, error: null };
    },
  }),
}));

vi.mock('@/lib/booking/commands', () => ({
  recordSchedulerRun: async (input: Record<string, unknown>) => { h.heartbeats.push(input); },
  observeIntegration: () => undefined,
}));

vi.mock('@/lib/integrations/beds24/messages', () => ({
  threadContains: async () => false,
  postBookingMessage: async () => { h.posts += 1; return { id: 'm-route' }; },
}));

function req(secret?: string) {
  return new NextRequest('https://example.test/api/internal/channel-messages', {
    method: 'POST',
    headers: secret ? { 'x-bolagio-signature': secret, 'content-type': 'application/json' } : { 'content-type': 'application/json' },
    body: '{}',
  });
}

describe('POST /api/internal/channel-messages', () => {
  beforeEach(() => {
    h.rpcs = []; h.heartbeats = []; h.posts = 0;
    vi.stubEnv('BOOKING_SYNC_SECRET', SECRET);
    vi.stubEnv('SUPABASE_URL', 'https://x.supabase.co');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'k');
    vi.stubEnv('APP_ENV', 'production');
    vi.stubEnv('CHANNEL_MESSAGING_ENABLED', 'true');
    vi.stubEnv('CHANNEL_MESSAGING_SOURCES', 'airbnb');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('refuses without the secret, before anything else', async () => {
    const { POST } = await import('@/app/api/internal/channel-messages/route');
    const res = await POST(req());
    expect(res.status).toBe(401);
    expect(h.rpcs).toHaveLength(0);
  });

  it('switched off: answers enabled=false and touches nothing', async () => {
    vi.stubEnv('CHANNEL_MESSAGING_ENABLED', 'false');
    const { POST } = await import('@/app/api/internal/channel-messages/route');
    const res = await POST(req(SECRET));
    expect(await res.json()).toEqual({ enabled: false });
    expect(h.rpcs).toHaveLength(0);
    expect(h.posts).toBe(0);
  });

  it('switched on: plans, claims, posts, completes; the response is counts only', async () => {
    const { POST } = await import('@/app/api/internal/channel-messages/route');
    const res = await POST(req(SECRET));
    const body = await res.json();
    expect(body).toMatchObject({ enabled: true, planned: 1, claimed: 1, sent: 1 });
    expect(h.rpcs).toEqual(['bolagio_plan_channel_messages', 'bolagio_claim_channel_messages', 'bolagio_complete_channel_message']);
    expect(h.posts).toBe(1);
    expect(JSON.stringify(body)).not.toMatch(/90000009|Hallo|schulstrasse/);
    expect(h.heartbeats[0]).toMatchObject({ job: 'channel_messages', ok: true });
  });

  it('staging never messages a booking that is not allow-listed', async () => {
    vi.stubEnv('APP_ENV', 'staging');
    const { POST } = await import('@/app/api/internal/channel-messages/route');
    const body = await (await POST(req(SECRET))).json();
    expect(body).toMatchObject({ skipped: 1, sent: 0 });
    expect(h.posts).toBe(0);
  });
});
