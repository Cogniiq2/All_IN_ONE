/**
 * POST /api/internal/channel-messages
 *
 *   x-bolagio-signature: BOOKING_SYNC_SECRET      { limit? }   // 1..25, default 10
 *
 * One pass of guest messaging for CHANNEL reservations (Airbnb at launch):
 * plan what is due, claim it, render it, post it into the channel thread
 * through Beds24, record the outcome. See docs/channel-guest-messages.md.
 *
 * ── Off unless switched on ───────────────────────────────────────────────
 * `CHANNEL_MESSAGING_ENABLED=true` is required; otherwise the route answers
 * `{ enabled: false }` and touches nothing — no planning, no claims.
 *
 * ── Why a plain shared secret is enough here ─────────────────────────────
 * The request carries no data and no authority. What is due, to whom and
 * when is decided by the database from the current reservation; a forged
 * call can only make the system do its ordinary scheduled pass early.
 *
 * ── What comes back ──────────────────────────────────────────────────────
 * Counts only. No text, no booking id, no guest fact.
 */

import type { NextRequest } from 'next/server';
import { createLogger } from '@/lib/booking/logger';
import { inventorySyncSecret } from '@/lib/booking/config';
import { bookingErrorResponse, bookingJson, requireBackend, verifySharedSecret } from '@/lib/booking/http';
import { recordSchedulerRun } from '@/lib/booking/commands';
import { supabaseAdmin } from '@/lib/supabase/server';
import { appEnvironment } from '@/lib/config/environment';
import { getApartment } from '@/lib/content/apartments';
import { findInThread, postBookingMessage, readBookingForMessaging } from '@/lib/integrations/beds24/messages';
import { beds24Config } from '@/lib/booking/config';
import {
  accessInstructionsFor,
  channelMessagingEnabled,
  channelMessagingEnabledSince,
  channelMessagingRoomAllowlist,
  channelMessagingSources,
  channelTestBookingIds,
  parkingInstructionsFor,
} from '@/lib/messaging/channel/config';
import { messageSha256 } from '@/lib/messaging/channel/hash';
import { ProviderError } from '@/lib/integrations/provider';
import { classifyChannelSendFailure } from '@/lib/messaging/channel/failures';
import { runChannelMessages, type ClaimedChannelMessage, type ClaimedReconciliation } from '@/lib/messaging/channel/runner';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const logger = createLogger(request);

  if (!verifySharedSecret(request, inventorySyncSecret())) {
    return new Response(null, { status: 401 });
  }

  if (!channelMessagingEnabled()) {
    return bookingJson({ enabled: false }, logger);
  }
  // Fail closed: without the enablement moment the planner cannot tell a
  // backlog from a fresh booking, so nothing runs.
  const enabledSince = channelMessagingEnabledSince();
  if (!enabledSince) {
    return bookingJson({ enabled: false, reason: 'CHANNEL_MESSAGING_ENABLED_SINCE missing' }, logger);
  }
  // Fail closed: the dedicated messaging credential is required; the main
  // production credential is never used for guest messages.
  if (!beds24Config().messagingRefreshToken) {
    return bookingJson({ enabled: false, reason: 'messaging credential missing' }, logger);
  }
  const allowedRooms = channelMessagingRoomAllowlist();
  // Bookings re-read from Beds24 in THIS pass and found in an allowlisted
  // room. A POST for any other booking is refused here as a second guard.
  const verified = new Set<string>();

  const started = new Date();
  try {
    requireBackend();

    let limit = 10;
    try {
      const body = (await request.json()) as Record<string, unknown>;
      if (typeof body.limit === 'number' && Number.isInteger(body.limit)) limit = Math.min(25, Math.max(1, body.limit));
    } catch {
      // empty body: the scheduled case
    }

    const db = supabaseAdmin();
    const report = await runChannelMessages(
      {
        async reconcileClaim(n) {
          const { data, error } = await db.rpc('bolagio_claim_channel_reconciliations', { p_limit: n, p_lease_seconds: 120 });
          if (error) throw new Error(`reconcile claim failed: ${error.code ?? 'db'}`);
          const r = (data ?? {}) as { claimed?: ClaimedReconciliation[] };
          return Array.isArray(r.claimed) ? r.claimed : [];
        },
        async reconcileSettle(input) {
          const { data, error } = await db.rpc('bolagio_settle_channel_reconciliation', {
            p_id: input.id,
            p_claim_token: input.claimToken,
            p_read_ok: input.readOk,
            p_found: input.found,
            p_provider_message_id: input.providerMessageId ?? null,
          });
          if (error) throw new Error(`reconcile settle failed: ${error.code ?? 'db'}`);
          return typeof data === 'string' ? data : 'ignored';
        },
        async plan(sources) {
          const { data, error } = await db.rpc('bolagio_plan_channel_messages', { p_sources: sources, p_enabled_since: enabledSince });
          if (error) throw new Error(`plan failed: ${error.code ?? 'db'}`);
          const r = (data ?? {}) as { planned?: number; suppressed?: number };
          return { planned: r.planned ?? 0, suppressed: r.suppressed ?? 0 };
        },
        async claim(n) {
          const { data, error } = await db.rpc('bolagio_claim_channel_messages', { p_limit: n, p_lease_seconds: 300 });
          if (error) throw new Error(`claim failed: ${error.code ?? 'db'}`);
          const r = (data ?? {}) as { claimed?: ClaimedChannelMessage[]; suppressed?: number; uncertain?: number };
          return { claimed: Array.isArray(r.claimed) ? r.claimed : [], suppressed: r.suppressed ?? 0, uncertain: r.uncertain ?? 0 };
        },
        async markPosting(id, claimToken, textSha256) {
          const { data, error } = await db.rpc('bolagio_mark_channel_message_posting', {
            p_id: id,
            p_claim_token: claimToken,
            p_text_sha256: textSha256,
          });
          if (error) throw new Error(`mark failed: ${error.code ?? 'db'}`);
          return data === true;
        },
        async complete(input) {
          const { data, error } = await db.rpc('bolagio_complete_channel_message', {
            p_id: input.id,
            p_claim_token: input.claimToken,
            p_outcome: input.outcome,
            p_template_id: input.templateId ?? null,
            p_template_version: input.templateVersion ?? null,
            p_provider_message_id: input.providerMessageId ?? null,
            p_error: input.error ?? null,
            p_retryable: input.retryable ?? true,
          });
          if (error) throw new Error(`complete failed: ${error.code ?? 'db'}`);
          return data === true;
        },
        async readBooking(bookingId) {
          const live = await readBookingForMessaging(bookingId);
          if (!live) return null;
          if (live.externalRoomId && allowedRooms.get(live.externalRoomId) === live.externalPropertyId) verified.add(bookingId);
          return { statusClass: live.statusClass, roomId: live.externalRoomId, propertyId: live.externalPropertyId, checkIn: live.checkIn };
        },
        findInThread,
        async post(bookingId, text) {
          if (!verified.has(bookingId)) throw new ProviderError('rejected', 'booking not verified in an allowlisted room this pass');
          return postBookingMessage(bookingId, text);
        },
        hashText: messageSha256,
        unitName(slug) {
          const apartment = getApartment(slug);
          return apartment ? { de: apartment.name.de, en: apartment.name.en } : undefined;
        },
        accessInstructions: (roomId) => accessInstructionsFor(roomId),
        parkingInstructions: (roomId) => parkingInstructionsFor(roomId),
        classifySendFailure: classifyChannelSendFailure,
        log: (fields) => logger.info('channel.message', fields),
      },
      {
        sources: channelMessagingSources(),
        limit,
        production: appEnvironment() === 'production',
        testBookingIds: channelTestBookingIds(),
        allowedRooms,
      }
    );

    await recordSchedulerRun({ job: 'channel_messages', startedAt: started, ok: true, report: { ...report } });
    return bookingJson({ enabled: true, ...report }, logger);
  } catch (cause) {
    await recordSchedulerRun({
      job: 'channel_messages',
      startedAt: started,
      ok: false,
      error: cause instanceof Error ? cause.message.slice(0, 200) : 'error',
    });
    return bookingErrorResponse(cause, logger);
  }
}
