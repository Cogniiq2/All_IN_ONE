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
 *   • the runner: the send is marked in the ledger BEFORE the POST; an
 *     uncertain POST (timeout, 5xx) becomes `uncertain` and is never posted
 *     again — the next run reconciles it from the thread by hash; only
 *     outcomes that prove nothing was sent (refusal, 429, 401/403, thread
 *     unreadable before posting) are retried; a lost lease posts nothing
 *   • apartment isolation: the reservation's room must match the unit's
 *     room AND Beds24's fresh answer; access instructions are looked up by
 *     that room id only, never another apartment's; cancelled / moved at
 *     Beds24 just before sending → nothing sent
 *   • the route: 401 without the secret; switched off, or no enablement
 *     timestamp → touches nothing; the response carries counts only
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
import {
  runChannelMessages,
  type ChannelMessageDeps,
  type ClaimedChannelMessage,
  type ClaimedReconciliation,
  type CompleteInput,
  type LiveBooking,
} from '@/lib/messaging/channel/runner';
import {
  accessInstructionRooms,
  accessInstructionsFor,
  channelMessagingEnabledSince,
  channelMessagingRoomAllowlist,
  channelMessagingSources,
  channelTestBookingIds,
} from '@/lib/messaging/channel/config';
import { messageSha256, normalizeMessageText } from '@/lib/messaging/channel/hash';
import { classifyChannelSendFailure } from '@/lib/messaging/channel/failures';
import { ProviderError } from '@/lib/integrations/provider';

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
  it('access instructions are keyed by Beds24 room id; a malformed secret means "not configured"', () => {
    const both = JSON.stringify({ '731147': { de: 'I-de', en: 'I-en' }, '731146': { de: 'II-de', en: 'II-en' } });
    expect(accessInstructionsFor('731147', { CHANNEL_ACCESS_INSTRUCTIONS: both })).toEqual({ de: 'I-de', en: 'I-en' });
    expect(accessInstructionsFor('731146', { CHANNEL_ACCESS_INSTRUCTIONS: both })).toEqual({ de: 'II-de', en: 'II-en' });
    expect(accessInstructionsFor('731147', { CHANNEL_ACCESS_INSTRUCTIONS: '{not json' })).toBeUndefined();
    expect(accessInstructionsFor('731147', { CHANNEL_ACCESS_INSTRUCTIONS: JSON.stringify({ '731147': { de: 'a' } }) })).toBeUndefined();
  });
  it('no fallback: a room without its own entry gets nothing, never another apartment\'s', () => {
    const onlyI = JSON.stringify({ '731147': { de: 'I-de', en: 'I-en' } });
    expect(accessInstructionsFor('731146', { CHANNEL_ACCESS_INSTRUCTIONS: onlyI })).toBeUndefined();
    // Slug keys are not accepted at all (they are not the verified identity).
    expect(accessInstructionsFor('schulstrasse-i', { CHANNEL_ACCESS_INSTRUCTIONS: JSON.stringify({ 'schulstrasse-i': { de: 'a', en: 'b' } }) })).toBeUndefined();
    expect(accessInstructionsFor('__proto__', { CHANNEL_ACCESS_INSTRUCTIONS: onlyI })).toBeUndefined();
    expect(accessInstructionRooms({ CHANNEL_ACCESS_INSTRUCTIONS: onlyI })).toEqual(['731147']);
  });
  it('the enablement timestamp is required and parsed strictly', () => {
    expect(channelMessagingEnabledSince({})).toBeNull();
    expect(channelMessagingEnabledSince({ CHANNEL_MESSAGING_ENABLED_SINCE: 'yesterday' })).toBeNull();
    expect(channelMessagingEnabledSince({ CHANNEL_MESSAGING_ENABLED_SINCE: '2027-01-10T09:00:00+01:00' })).toBe('2027-01-10T08:00:00.000Z');
  });
});

describe('messaging room allowlist (Beds24 tokens cannot be property-restricted)', () => {
  it('defaults to the verified active Schulstraße rooms only', () => {
    expect(Array.from(channelMessagingRoomAllowlist({}).entries()).sort()).toEqual([['731146', '354658'], ['731147', '354659']]);
  });
  it('the environment can only narrow it, never add a room or re-pair a property', () => {
    expect(Array.from(channelMessagingRoomAllowlist({ CHANNEL_MESSAGING_ROOMS: '354658:731146' }).keys())).toEqual(['731146']);
    expect(channelMessagingRoomAllowlist({ CHANNEL_MESSAGING_ROOMS: '999999:888888' }).size).toBe(0);
    expect(channelMessagingRoomAllowlist({ CHANNEL_MESSAGING_ROOMS: '354659:731146' }).size).toBe(0);
  });
});

describe('message fingerprint and failure classes', () => {
  it('hash ignores re-wrapping, nothing else', async () => {
    expect(normalizeMessageText('  a\n\n b\tc ')).toBe('a b c');
    expect(await messageSha256('Hallo\nWelt')).toBe(await messageSha256('Hallo  Welt '));
    expect(await messageSha256('Hallo Welt')).not.toBe(await messageSha256('Hallo Welt!'));
    expect(await messageSha256('x')).toMatch(/^[0-9a-f]{64}$/);
  });
  it('only answers that prove nothing was processed are "not sent"', () => {
    expect(classifyChannelSendFailure(new ProviderError('rejected', 'no', { status: 400 }))).toBe('refused');
    expect(classifyChannelSendFailure(new ProviderError('unavailable', 'rate', { status: 429 }))).toBe('not_sent');
    expect(classifyChannelSendFailure(new ProviderError('unavailable', 'creds', { status: 403 }))).toBe('not_sent');
    expect(classifyChannelSendFailure(new ProviderError('unavailable', 'timeout', { transport: 'timeout' }))).toBe('uncertain');
    expect(classifyChannelSendFailure(new ProviderError('unavailable', '502', { status: 502 }))).toBe('uncertain');
    expect(classifyChannelSendFailure(new ProviderError('unavailable', 'body', { status: 200, body: 'not_json' }))).toBe('uncertain');
    expect(classifyChannelSendFailure(new Error('anything else'))).toBe('uncertain');
  });
});

/* ── Runner with fakes ─────────────────────────────────────────────────── */

const ROOM_I = '731147';
const ROOM_II = '731146';
const ACCESS_II = { de: 'Box rechts, Code 9922.', en: 'Box on the right, code 9922.' };

function row(kind: ChannelMessageKind, id = 'd-1', booking = '90000001', room = ROOM_I): ClaimedChannelMessage {
  const prop = room === ROOM_I ? '354659' : '354658';
  return {
    id, claimToken: `tok-${id}`, kind, dueOn: '2027-05-10', attempt: 1, externalBookingId: booking, source: 'airbnb',
    reservationPropertyId: prop, reservationRoomId: room, unitPropertyId: prop, unitRoomId: room,
    unitSlug: room === ROOM_I ? 'schulstrasse-i' : 'schulstrasse-ii',
    checkIn: '2027-05-10', checkOut: '2027-05-14', checkInTime: '14:00', checkOutTime: '11:00',
  };
}

type PostMode = 'ok' | 'refused' | 'timeout' | 'rate_limited' | 'server_error';

interface FakeOpts {
  thread?: string[];
  post?: PostMode;
  threadFails?: boolean;
  access?: Record<string, { de: string; en: string }>;
  live?: Partial<LiveBooking> | null | 'throws';
  markRefused?: boolean;
  reconcile?: ClaimedReconciliation[];
}

function fakes(rows: ClaimedChannelMessage[], opts: FakeOpts = {}) {
  const thread = [...(opts.thread ?? [])];
  const posts: Array<{ bookingId: string; text: string }> = [];
  const completes: CompleteInput[] = [];
  const marks: Array<{ id: string; sha: string }> = [];
  const settles: Array<Record<string, unknown>> = [];
  const accessLookups: string[] = [];
  const events: string[] = [];
  const logs: Array<Record<string, unknown>> = [];
  const access = opts.access ?? { [ROOM_I]: ACCESS, [ROOM_II]: ACCESS_II };
  const deps: ChannelMessageDeps = {
    reconcileClaim: async () => opts.reconcile ?? [],
    reconcileSettle: async (input) => { settles.push(input); return input.readOk && input.found ? 'sent' : 'waiting'; },
    plan: async () => ({ planned: rows.length, suppressed: 0 }),
    claim: async () => ({ claimed: rows, suppressed: 0, uncertain: 0 }),
    markPosting: async (id, _t, sha) => { events.push('mark'); marks.push({ id, sha }); return !opts.markRefused; },
    complete: async (input) => { events.push(`complete:${input.outcome}`); completes.push(input); return true; },
    readBooking: async () => {
      if (opts.live === 'throws') throw new Error('beds24 down');
      if (opts.live === null) return null;
      const r = rows[0];
      return { statusClass: 'active', roomId: r?.unitRoomId ?? ROOM_I, propertyId: r?.unitPropertyId ?? '354659', checkIn: r?.checkIn ?? '2027-05-10', ...(opts.live ?? {}) } as LiveBooking;
    },
    findInThread: async (_b, sha) => {
      if (opts.threadFails) throw new Error('read failed');
      for (const t of thread) if ((await messageSha256(t)) === sha) return { found: true, messageId: 'm-thread' };
      return { found: false };
    },
    post: async (bookingId, text) => {
      events.push('post');
      if (opts.post === 'refused') throw new ProviderError('rejected', 'no', { status: 400 });
      if (opts.post === 'rate_limited') throw new ProviderError('unavailable', 'rate', { status: 429 });
      thread.push(text); // the POST arrives…
      if (opts.post === 'timeout') throw new ProviderError('unavailable', 'timeout', { transport: 'timeout' }); // …answer lost
      if (opts.post === 'server_error') throw new ProviderError('unavailable', '502', { status: 502 });
      posts.push({ bookingId, text });
      return { id: `m-${posts.length}` };
    },
    hashText: messageSha256,
    unitName: (slug) => (slug.startsWith('schulstrasse') ? { de: slug, en: slug } : undefined),
    accessInstructions: (roomId) => { accessLookups.push(roomId); return access[roomId]; },
    parkingInstructions: () => undefined,
    classifySendFailure: classifyChannelSendFailure,
    log: (f) => logs.push(f),
  };
  return { deps, posts, completes, marks, settles, accessLookups, events, logs, thread };
}

const ALLOWED = new Map([['731147', '354659'], ['731146', '354658']]);
const PROD = { sources: ['airbnb'], limit: 10, production: true, testBookingIds: new Set<string>(), allowedRooms: ALLOWED };

describe('channel message runner — sending', () => {
  it('marks the send in the ledger BEFORE posting, then records it as sent', async () => {
    const f = fakes([row('welcome')]);
    const r = await runChannelMessages(f.deps, PROD);
    expect(r.sent).toBe(1);
    expect(f.events).toEqual(['mark', 'post', 'complete:sent']);
    expect(f.marks[0].sha).toBe(await messageSha256(f.posts[0].text));
    expect(f.completes[0]).toMatchObject({ outcome: 'sent', claimToken: 'tok-d-1', templateId: 'channel.welcome', templateVersion: '1', providerMessageId: 'm-1' });
  });

  it('never posts what is already in the thread', async () => {
    const text = renderChannelMessage({ ...ctx('welcome'), unitName: { de: 'schulstrasse-i', en: 'schulstrasse-i' } }).text;
    const f = fakes([row('welcome')], { thread: [text.replace(/\n/g, '\n\n')] }); // re-wrapped by the channel
    const r = await runChannelMessages(f.deps, PROD);
    expect(f.posts).toHaveLength(0);
    expect(f.marks).toHaveLength(0);
    expect(r.alreadyInThread).toBe(1);
  });

  it('an unreadable thread before posting: nothing posted, nothing marked, retryable', async () => {
    const f = fakes([row('welcome')], { threadFails: true });
    await runChannelMessages(f.deps, PROD);
    expect(f.events).toEqual(['complete:failed']);
    expect(f.completes[0]).toMatchObject({ outcome: 'failed', retryable: true });
  });

  it('a definite refusal is failed for good', async () => {
    const f = fakes([row('welcome')], { post: 'refused' });
    await runChannelMessages(f.deps, PROD);
    expect(f.completes[0]).toMatchObject({ outcome: 'failed', retryable: false });
  });

  it('a rate limit proves nothing was sent: failed, retryable', async () => {
    const f = fakes([row('welcome')], { post: 'rate_limited' });
    await runChannelMessages(f.deps, PROD);
    expect(f.completes[0]).toMatchObject({ outcome: 'failed', retryable: true });
    expect(f.thread).toHaveLength(0);
  });

  for (const mode of ['timeout', 'server_error'] as const) {
    it(`an uncertain POST (${mode}) becomes uncertain — never failed-retryable, never posted twice`, async () => {
      const f = fakes([row('welcome')], { post: mode });
      const r = await runChannelMessages(f.deps, PROD);
      expect(r.uncertain).toBe(1);
      expect(f.completes[0]).toMatchObject({ outcome: 'uncertain' });
      expect(f.completes[0].retryable).toBeUndefined();
      expect(f.thread).toHaveLength(1);
      // The next run reconciles it from the thread, by hash, and posts nothing.
      const g = fakes([], { thread: f.thread, reconcile: [{ id: 'd-1', claimToken: 'r-1', kind: 'welcome', externalBookingId: '90000001', textSha256: f.marks[0].sha }] });
      const r2 = await runChannelMessages(g.deps, PROD);
      expect(r2.reconciled).toBe(1);
      expect(g.settles[0]).toMatchObject({ id: 'd-1', readOk: true, found: true, providerMessageId: 'm-thread' });
      expect(g.events).not.toContain('post');
      expect(g.thread).toHaveLength(1); // exactly one message in the guest's thread
    });
  }

  it('reconciliation that cannot read the thread reports readOk=false (stays uncertain)', async () => {
    const g = fakes([], { threadFails: true, reconcile: [{ id: 'd-1', claimToken: 'r-1', kind: 'checkin', externalBookingId: '90000001', textSha256: 'a'.repeat(64) }] });
    const r = await runChannelMessages(g.deps, PROD);
    expect(g.settles[0]).toMatchObject({ readOk: false, found: false });
    expect(r.stillUncertain).toBe(1);
  });

  it('a lost lease at the point of no return posts nothing', async () => {
    const f = fakes([row('welcome')], { markRefused: true });
    const r = await runChannelMessages(f.deps, PROD);
    expect(f.events).toEqual(['mark']);
    expect(f.posts).toHaveLength(0);
    expect(r.skipped).toBe(1);
  });

  it('outside production only allow-listed bookings are messaged', async () => {
    const f = fakes([row('welcome', 'd-1', '111'), row('welcome', 'd-2', '222')]);
    const r = await runChannelMessages(f.deps, { ...PROD, production: false, testBookingIds: new Set(['222']) });
    expect(f.posts.map((p) => p.bookingId)).toEqual(['222']);
    expect(r.skipped).toBe(1);
    expect(f.completes.find((c) => c.id === 'd-1')).toMatchObject({ outcome: 'skipped' });
  });

  it('no sources → nothing reconciled, planned or claimed', async () => {
    const f = fakes([row('welcome')]);
    const spy = vi.spyOn(f.deps, 'plan');
    const r = await runChannelMessages(f.deps, { ...PROD, sources: [] });
    expect(spy).not.toHaveBeenCalled();
    expect(r.claimed).toBe(0);
  });

  it('an unknown unit is not sent', async () => {
    const f = fakes([{ ...row('welcome'), unitSlug: 'nowhere' }]);
    await runChannelMessages(f.deps, PROD);
    expect(f.posts).toHaveLength(0);
    expect(f.completes[0]).toMatchObject({ outcome: 'failed', retryable: false });
  });
});

describe('channel message runner — apartment isolation and the fresh Beds24 check', () => {
  it('each apartment gets its own access instructions, looked up by its own room id', async () => {
    const f = fakes([row('checkin', 'd-1', '1', ROOM_I)]);
    await runChannelMessages(f.deps, PROD);
    const g = fakes([row('checkin', 'd-2', '2', ROOM_II)]);
    await runChannelMessages(g.deps, PROD);
    expect(f.accessLookups).toEqual([ROOM_I]);
    expect(g.accessLookups).toEqual([ROOM_II]);
    expect(f.posts[0].text).toContain('4711');
    expect(f.posts[0].text).not.toContain('9922');
    expect(g.posts[0].text).toContain('9922');
    expect(g.posts[0].text).not.toContain('4711');
  });

  it('missing configuration for this room: nothing sent, never the other apartment\'s code', async () => {
    const f = fakes([row('checkin', 'd-1', '1', ROOM_II)], { access: { [ROOM_I]: ACCESS } });
    const r = await runChannelMessages(f.deps, PROD);
    expect(f.accessLookups).toEqual([ROOM_II]);
    expect(f.posts).toHaveLength(0);
    expect(r.failed).toBe(1);
    expect(f.completes[0]).toMatchObject({ outcome: 'failed', retryable: false, error: 'not rendered: access_instructions' });
  });

  it('reservation room ≠ unit mapping: failed for a person, Beds24 not even asked', async () => {
    const f = fakes([{ ...row('checkin'), reservationRoomId: ROOM_II }]);
    const spy = vi.spyOn(f.deps, 'readBooking');
    await runChannelMessages(f.deps, PROD);
    expect(spy).not.toHaveBeenCalled();
    expect(f.accessLookups).toHaveLength(0);
    expect(f.completes[0]).toMatchObject({ outcome: 'failed', retryable: false });
    expect(f.completes[0].error).toMatch(/^apartment mismatch/);
  });

  it('a room that is not on the allowlist is never messaged', async () => {
    const f = fakes([row('checkin', 'd-1', '1', ROOM_II)]);
    const spy = vi.spyOn(f.deps, 'readBooking');
    await runChannelMessages(f.deps, { ...PROD, allowedRooms: new Map([[ROOM_I, '354659']]) });
    expect(spy).not.toHaveBeenCalled();
    expect(f.posts).toHaveLength(0);
    expect(f.completes[0].error).toMatch(/allowlist/);
  });

  it('an empty allowlist sends nothing at all', async () => {
    const f = fakes([row('welcome')]);
    await runChannelMessages(f.deps, { ...PROD, allowedRooms: new Map() });
    expect(f.posts).toHaveLength(0);
  });

  it('a missing room on either side is a mismatch, not a guess', async () => {
    const f = fakes([{ ...row('checkin'), reservationRoomId: null }]);
    await runChannelMessages(f.deps, PROD);
    expect(f.posts).toHaveLength(0);
    expect(f.completes[0].error).toMatch(/^apartment mismatch/);
  });

  it('Beds24 now has the booking in the other apartment: nothing sent', async () => {
    const f = fakes([row('checkin')], { live: { roomId: ROOM_II } });
    await runChannelMessages(f.deps, PROD);
    expect(f.posts).toHaveLength(0);
    expect(f.accessLookups).toHaveLength(0);
    expect(f.completes[0]).toMatchObject({ outcome: 'failed', retryable: false });
  });

  for (const status of ['cancelled', 'provisional', 'blocked', 'unknown'] as const) {
    it(`cancelled right before sending (Beds24 says ${status}): suppressed, nothing sent`, async () => {
      const f = fakes([row('checkin')], { live: { statusClass: status } });
      await runChannelMessages(f.deps, PROD);
      expect(f.posts).toHaveLength(0);
      expect(f.completes[0]).toMatchObject({ outcome: 'suppressed' });
    });
  }

  it('booking gone at Beds24: suppressed', async () => {
    const f = fakes([row('checkin')], { live: null });
    await runChannelMessages(f.deps, PROD);
    expect(f.completes[0]).toMatchObject({ outcome: 'suppressed' });
  });

  it('arrival moved at Beds24 (import not caught up): suppressed', async () => {
    const f = fakes([row('checkin')], { live: { checkIn: '2027-05-11' } });
    await runChannelMessages(f.deps, PROD);
    expect(f.posts).toHaveLength(0);
    expect(f.completes[0]).toMatchObject({ outcome: 'suppressed' });
  });

  it('Beds24 unreadable before sending: nothing sent, retryable', async () => {
    const f = fakes([row('checkin')], { live: 'throws' });
    await runChannelMessages(f.deps, PROD);
    expect(f.posts).toHaveLength(0);
    expect(f.completes[0]).toMatchObject({ outcome: 'failed', retryable: true });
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
const h = vi.hoisted(() => ({ rpcs: [] as string[], args: {} as Record<string, unknown>, heartbeats: [] as Array<Record<string, unknown>>, posts: 0, liveRoom: '731147' as string | null }));

vi.mock('@/lib/supabase/server', () => ({
  isSupabaseConfigured: () => true,
  supabaseAdmin: () => ({
    rpc: async (name: string, args: unknown) => {
      h.rpcs.push(name);
      h.args[name] = args;
      if (name === 'bolagio_claim_channel_reconciliations') return { data: { claimed: [] }, error: null };
      if (name === 'bolagio_plan_channel_messages') return { data: { planned: 1, suppressed: 0 }, error: null };
      if (name === 'bolagio_claim_channel_messages') {
        return {
          data: {
            claimed: [{ id: 'd-9', claimToken: 't-9', kind: 'welcome', dueOn: '2027-05-01', attempt: 1, externalBookingId: '90000009', source: 'airbnb',
              reservationPropertyId: '354659', reservationRoomId: '731147', unitPropertyId: '354659', unitRoomId: '731147',
              unitSlug: 'schulstrasse-i', checkIn: '2027-05-10', checkOut: '2027-05-14', checkInTime: '14:00', checkOutTime: '11:00' }],
            suppressed: 0,
            uncertain: 0,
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
  findInThread: async () => ({ found: false }),
  postBookingMessage: async () => { h.posts += 1; return { id: 'm-route' }; },
  readBookingForMessaging: async () => (h.liveRoom === null ? null : { statusClass: 'active', externalRoomId: h.liveRoom, externalPropertyId: h.liveRoom === '731146' ? '354658' : '354659', checkIn: '2027-05-10' }),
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
    h.rpcs = []; h.args = {}; h.heartbeats = []; h.posts = 0; h.liveRoom = '731147';
    vi.stubEnv('BEDS24_MESSAGING_REFRESH_TOKEN', 'test-messaging-refresh-token');
    vi.stubEnv('BOOKING_SYNC_SECRET', SECRET);
    vi.stubEnv('SUPABASE_URL', 'https://x.supabase.co');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'k');
    vi.stubEnv('APP_ENV', 'production');
    vi.stubEnv('CHANNEL_MESSAGING_ENABLED', 'true');
    vi.stubEnv('CHANNEL_MESSAGING_ENABLED_SINCE', '2027-05-01T08:00:00Z');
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

  it('switched on without an enablement timestamp: fails closed, touches nothing', async () => {
    vi.stubEnv('CHANNEL_MESSAGING_ENABLED_SINCE', '');
    const { POST } = await import('@/app/api/internal/channel-messages/route');
    const body = await (await POST(req(SECRET))).json();
    expect(body).toMatchObject({ enabled: false });
    expect(h.rpcs).toHaveLength(0);
  });

  it('without the dedicated messaging credential: fails closed, never uses the main token', async () => {
    vi.stubEnv('BEDS24_MESSAGING_REFRESH_TOKEN', '');
    vi.stubEnv('BEDS24_REFRESH_TOKEN', 'main-token-present');
    const { POST } = await import('@/app/api/internal/channel-messages/route');
    const body = await (await POST(req(SECRET))).json();
    expect(body).toEqual({ enabled: false, reason: 'messaging credential missing' });
    expect(h.rpcs).toHaveLength(0);
    expect(JSON.stringify(body)).not.toContain('main-token-present');
  });

  it('CHANNEL_MESSAGING_ROOMS narrowed to Apartment II: an Apartment I booking is not messaged', async () => {
    vi.stubEnv('CHANNEL_MESSAGING_ROOMS', '354658:731146');
    const { POST } = await import('@/app/api/internal/channel-messages/route');
    const body = await (await POST(req(SECRET))).json();
    expect(body).toMatchObject({ sent: 0, failed: 1 });
    expect(h.posts).toBe(0);
  });

  it('switched on: reconciles, plans, claims, marks, posts, completes; counts only', async () => {
    const { POST } = await import('@/app/api/internal/channel-messages/route');
    const res = await POST(req(SECRET));
    const body = await res.json();
    expect(body).toMatchObject({ enabled: true, planned: 1, claimed: 1, sent: 1 });
    expect(h.rpcs).toEqual([
      'bolagio_claim_channel_reconciliations',
      'bolagio_plan_channel_messages',
      'bolagio_claim_channel_messages',
      'bolagio_mark_channel_message_posting',
      'bolagio_complete_channel_message',
    ]);
    expect(h.args.bolagio_plan_channel_messages).toMatchObject({ p_enabled_since: '2027-05-01T08:00:00.000Z' });
    expect(h.args.bolagio_mark_channel_message_posting).toMatchObject({ p_id: 'd-9', p_claim_token: 't-9' });
    expect((h.args.bolagio_mark_channel_message_posting as { p_text_sha256: string }).p_text_sha256).toMatch(/^[0-9a-f]{64}$/);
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
