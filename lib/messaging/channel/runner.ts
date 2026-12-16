/**
 * ══════════════════════════════════════════════════════════════════════════
 * CHANNEL GUEST MESSAGES — one pass: reconcile → plan → claim → verify →
 * render → mark → send → settle.
 *
 * Pure orchestration. Every side effect is a dependency (the database RPCs,
 * the Beds24 booking read, the thread read and post, the unit facts), so the
 * whole lifecycle is tested with fakes in `tests/channel-messages.test.ts`
 * and the ledger rules against Postgres in `tests/sql/channel-messages.sql`.
 *
 * ── What this guarantees, and what it does not ──────────────────────────
 * Beds24 documents no idempotency for POST /bookings/messages, so no code
 * can promise "exactly once" across a lost response. What IS guaranteed:
 *
 *   • AT MOST ONE automatic send per delivery row. The row is marked
 *     `post_started_at` (with a hash of the text) in the database before the
 *     POST. From then on, a timeout, a 5xx, a dropped connection or a worker
 *     that dies mid-request all lead to `uncertain` — never to a second POST.
 *   • An uncertain row is RECONCILED by reading the booking's thread (every
 *     page) for a host message with that hash. Found → sent. Not found within
 *     the window → failed, not retryable, raised to a person, who decides.
 *   • Only outcomes that prove nothing was sent are retried automatically:
 *     a definite refusal, a rate limit, a credential refusal, a thread that
 *     could not be read before posting.
 *
 * ── The apartment is checked twice before a check-in message ─────────────
 *   1. The database row: the reservation's Beds24 room must equal the room
 *      this unit is mapped to. A mismatch fails the row for a person.
 *   2. Beds24 itself, read fresh just before sending: the booking must still
 *      be confirmed, in that same room, with the same arrival date.
 *   Access instructions are looked up by that verified Beds24 ROOM id, with
 *   no fallback to another apartment. Missing → not sent, urgent alert.
 *
 * Off by default. Outside production only allow-listed test bookings are
 * messaged. Log lines carry ids, kinds and outcomes — never a text, a name
 * or an access code.
 * ══════════════════════════════════════════════════════════════════════════
 */

import {
  ChannelMessageRenderError,
  isChannelMessageKind,
  renderChannelMessage,
  type Bilingual,
  type ChannelMessageKind,
} from '@/lib/messaging/channel/templates';

export interface ClaimedChannelMessage {
  id: string;
  claimToken: string;
  kind: ChannelMessageKind;
  dueOn: string;
  attempt: number;
  externalBookingId: string;
  source: string;
  reservationPropertyId: string | null;
  reservationRoomId: string | null;
  unitPropertyId: string | null;
  unitRoomId: string | null;
  unitSlug: string;
  checkIn: string;
  checkOut: string;
  checkInTime: string;
  checkOutTime: string;
}

export interface ClaimedReconciliation {
  id: string;
  claimToken: string;
  kind: string;
  externalBookingId: string;
  textSha256: string | null;
}

export type CompleteOutcome = 'sent' | 'failed' | 'uncertain' | 'skipped' | 'suppressed';

export interface CompleteInput {
  id: string;
  claimToken: string;
  outcome: CompleteOutcome;
  templateId?: string;
  templateVersion?: string;
  providerMessageId?: string;
  error?: string;
  retryable?: boolean;
}

/** What Beds24 says about the booking right now. */
export interface LiveBooking {
  statusClass: 'active' | 'provisional' | 'cancelled' | 'blocked' | 'unknown';
  roomId?: string;
  propertyId?: string;
  checkIn: string;
}

/** How a failed POST is classified. Only `not_sent` and `refused` prove the guest got nothing. */
export type SendFailure = 'refused' | 'not_sent' | 'uncertain';

export interface ChannelMessageDeps {
  reconcileClaim(limit: number): Promise<ClaimedReconciliation[]>;
  reconcileSettle(input: { id: string; claimToken: string; readOk: boolean; found: boolean; providerMessageId?: string }): Promise<string>;
  plan(sources: string[]): Promise<{ planned: number; suppressed: number }>;
  claim(limit: number): Promise<{ claimed: ClaimedChannelMessage[]; suppressed: number; uncertain: number }>;
  /** Records the send as started. False → the lease is gone; do NOT post. */
  markPosting(id: string, claimToken: string, textSha256: string): Promise<boolean>;
  complete(input: CompleteInput): Promise<boolean>;
  /** Fresh read of the booking from Beds24. Null when it no longer exists. */
  readBooking(bookingId: string): Promise<LiveBooking | null>;
  /** Host messages in the thread whose normalised text hashes to `sha256`. All pages. */
  findInThread(bookingId: string, sha256: string): Promise<{ found: boolean; messageId?: string }>;
  post(bookingId: string, text: string): Promise<{ id?: string }>;
  hashText(text: string): Promise<string>;
  unitName(slug: string): Bilingual | undefined;
  /** Keyed by the VERIFIED Beds24 room id. No fallback. */
  accessInstructions(roomId: string): Bilingual | undefined;
  parkingInstructions(roomId: string): Bilingual | undefined;
  classifySendFailure(cause: unknown): SendFailure;
  log?(fields: Record<string, unknown>): void;
}

export interface ChannelMessageOptions {
  sources: string[];
  limit: number;
  production: boolean;
  testBookingIds: Set<string>;
  /**
   * Beds24 room id → property id that messages may be sent for (Beds24 cannot
   * restrict a token to properties, so this service does). Empty → nothing is sent.
   */
  allowedRooms: ReadonlyMap<string, string>;
}

export interface ChannelMessageReport {
  reconciled: number;
  stillUncertain: number;
  planned: number;
  suppressed: number;
  claimed: number;
  sent: number;
  alreadyInThread: number;
  uncertain: number;
  failed: number;
  skipped: number;
}

export async function runChannelMessages(deps: ChannelMessageDeps, opts: ChannelMessageOptions): Promise<ChannelMessageReport> {
  const report: ChannelMessageReport = {
    reconciled: 0, stillUncertain: 0, planned: 0, suppressed: 0, claimed: 0,
    sent: 0, alreadyInThread: 0, uncertain: 0, failed: 0, skipped: 0,
  };
  if (opts.sources.length === 0) return report;

  // 1. Settle what an earlier run left uncertain, before anything new goes out.
  for (const row of await deps.reconcileClaim(opts.limit)) {
    let readOk = false;
    let found = false;
    let messageId: string | undefined;
    if (row.textSha256) {
      try {
        const hit = await deps.findInThread(row.externalBookingId, row.textSha256);
        readOk = true;
        found = hit.found;
        messageId = hit.messageId;
      } catch {
        readOk = false;
      }
    } else {
      readOk = true; // no hash recorded: nothing can be found; the window decides
    }
    const result = await deps.reconcileSettle({ id: row.id, claimToken: row.claimToken, readOk, found, providerMessageId: messageId });
    if (result === 'sent') report.reconciled += 1;
    else report.stillUncertain += 1;
    deps.log?.({ eventType: row.kind, providerBookingId: row.externalBookingId, outcome: `reconcile_${result}` });
  }

  // 2. Plan and claim.
  const plan = await deps.plan(opts.sources);
  report.planned = plan.planned;
  report.suppressed = plan.suppressed;

  const claim = await deps.claim(opts.limit);
  report.suppressed += claim.suppressed;
  report.uncertain += claim.uncertain;
  report.claimed = claim.claimed.length;

  for (const row of claim.claimed) {
    const log = (outcome: string, reason?: string) =>
      deps.log?.({ eventType: row.kind, providerBookingId: row.externalBookingId, unitSlug: row.unitSlug, attempt: row.attempt, outcome, reason });
    const settle = (input: Omit<CompleteInput, 'id' | 'claimToken'>) => deps.complete({ id: row.id, claimToken: row.claimToken, ...input });

    if (!isChannelMessageKind(row.kind)) {
      await settle({ outcome: 'failed', error: 'unknown kind', retryable: false });
      report.failed += 1;
      log('failed', 'unknown_kind');
      continue;
    }

    // Never a real guest outside production.
    if (!opts.production && !opts.testBookingIds.has(row.externalBookingId)) {
      await settle({ outcome: 'skipped', error: 'non-production: booking not on the test allow list' });
      report.skipped += 1;
      log('skipped', 'non_production');
      continue;
    }

    // Apartment identity, as recorded: the reservation's room must be the unit's room.
    if (!row.unitRoomId || !row.reservationRoomId || row.unitRoomId !== row.reservationRoomId
        || (row.unitPropertyId && row.reservationPropertyId && row.unitPropertyId !== row.reservationPropertyId)) {
      await settle({ outcome: 'failed', error: 'apartment mismatch: reservation room does not match the unit mapping', retryable: false });
      report.failed += 1;
      log('failed', 'apartment_mismatch');
      continue;
    }
    const roomId = row.unitRoomId;

    // Property/room allowlist, enforced here because the token cannot be.
    if (opts.allowedRooms.get(roomId) === undefined || (row.unitPropertyId && opts.allowedRooms.get(roomId) !== row.unitPropertyId)) {
      await settle({ outcome: 'failed', error: 'apartment mismatch: room not on the messaging allowlist', retryable: false });
      report.failed += 1;
      log('failed', 'room_not_allowlisted');
      continue;
    }

    // Fresh read from Beds24 immediately before sending. Every kind: it is one
    // cheap GET, and no message should reach a stay that was just cancelled.
    let live: LiveBooking | null;
    try {
      live = await deps.readBooking(row.externalBookingId);
    } catch {
      await settle({ outcome: 'failed', error: 'booking could not be re-read before sending', retryable: true });
      report.failed += 1;
      log('failed', 'booking_read');
      continue;
    }
    if (!live || live.statusClass !== 'active') {
      await settle({ outcome: 'suppressed', error: `booking is ${live ? live.statusClass : 'gone'} at Beds24` });
      report.suppressed += 1;
      log('suppressed', 'not_active_live');
      continue;
    }
    if (live.roomId !== roomId || (live.propertyId && row.unitPropertyId && live.propertyId !== row.unitPropertyId)
        || (live.propertyId && opts.allowedRooms.get(roomId) !== live.propertyId)) {
      await settle({ outcome: 'failed', error: 'apartment mismatch: Beds24 now has the booking in another room', retryable: false });
      report.failed += 1;
      log('failed', 'apartment_mismatch_live');
      continue;
    }
    if (row.kind === 'checkin' || row.kind === 'prearrival' || row.kind === 'welcome') {
      if (live.checkIn !== row.checkIn) {
        // Dates moved and the import has not caught up: the next import replans.
        await settle({ outcome: 'suppressed', error: 'arrival date changed at Beds24' });
        report.suppressed += 1;
        log('suppressed', 'dates_changed_live');
        continue;
      }
    }

    const unitName = deps.unitName(row.unitSlug);
    let rendered;
    try {
      if (!unitName) throw new ChannelMessageRenderError('unknown unit', 'unit');
      rendered = renderChannelMessage({
        kind: row.kind,
        unitName,
        checkIn: row.checkIn,
        checkOut: row.checkOut,
        checkInTime: row.checkInTime,
        checkOutTime: row.checkOutTime,
        accessInstructions: row.kind === 'checkin' ? deps.accessInstructions(roomId) : undefined,
        parkingInstructions: row.kind === 'prearrival' ? deps.parkingInstructions(roomId) : undefined,
      });
    } catch (cause) {
      const missing = cause instanceof ChannelMessageRenderError ? cause.missing : 'render';
      await settle({ outcome: 'failed', templateId: `channel.${row.kind}`, error: `not rendered: ${missing}`, retryable: false });
      report.failed += 1;
      log('failed', `render_${missing}`);
      continue;
    }

    const base = { templateId: rendered.templateId, templateVersion: rendered.templateVersion };
    const sha = await deps.hashText(rendered.text);

    // An earlier attempt may have landed (e.g. an operator requeued an
    // uncertain row). Found → sent, without a second POST.
    try {
      const hit = await deps.findInThread(row.externalBookingId, sha);
      if (hit.found) {
        await settle({ ...base, outcome: 'sent', providerMessageId: hit.messageId ?? 'already-in-thread' });
        report.alreadyInThread += 1;
        log('sent', 'already_in_thread');
        continue;
      }
    } catch {
      await settle({ ...base, outcome: 'failed', error: 'thread read failed', retryable: true });
      report.failed += 1;
      log('failed', 'thread_read');
      continue;
    }

    // Point of no return: recorded before the POST, refused if the lease lapsed.
    if (!(await deps.markPosting(row.id, row.claimToken, sha))) {
      report.skipped += 1;
      log('skipped', 'lease_lost');
      continue;
    }

    try {
      const posted = await deps.post(row.externalBookingId, rendered.text);
      await settle({ ...base, outcome: 'sent', providerMessageId: posted.id });
      report.sent += 1;
      log('sent');
    } catch (cause) {
      const kind = deps.classifySendFailure(cause);
      if (kind === 'uncertain') {
        await settle({ ...base, outcome: 'uncertain', error: 'send outcome unknown; reconciling from the thread, no automatic resend' });
        report.uncertain += 1;
        log('uncertain', 'send_outcome_unknown');
      } else {
        await settle({
          ...base,
          outcome: 'failed',
          error: kind === 'refused' ? 'Beds24 refused the message' : 'not sent (rate limit or credentials); will retry',
          retryable: kind === 'not_sent',
        });
        report.failed += 1;
        log('failed', kind);
      }
    }
  }

  return report;
}
