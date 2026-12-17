/**
 * POST /api/internal/ops/ack — n8n W3 reports a page DELIVERED (or failed).
 *
 *   { "incidentId": "<uuid>", "slot": 0, "outcome": "delivered" | "failed",
 *     "channel": "email", "workflowRef": "<n8n execution id>"? }
 *
 * Records the page on the incident (`last_paged_at`, `pages_delivered`) and
 * one ops event `incident.page.delivered|failed`. That is all it can do:
 *
 *   - it does NOT acknowledge or resolve an incident — that is a signed-in
 *     operator's command in Control, with a note (lib/ops/incidents.ts);
 *   - a resolved incident is answered 200 and left untouched;
 *   - an unknown incident is 404 (the body names nothing).
 *
 * Authentication: HMAC v2 (lib/n8n/signing.ts), as every internal route; a
 * failure is 401 with no body. The body carries no address and no message.
 */

import type { NextRequest } from 'next/server';
import { createLogger } from '@/lib/booking/logger';
import { bookingErrorResponse, bookingJson, requireBackend } from '@/lib/booking/http';
import { BookingError } from '@/lib/booking/service';
import { verifyN8nSignature } from '@/lib/n8n/signing';
import { supabaseAdmin } from '@/lib/supabase/server';
import { coreTarget, type OpsDb } from '@/lib/ops/db';
import { recordPageDelivery } from '@/lib/ops/incidents';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MAX_BODY_BYTES = 4_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHANNEL = /^[a-z][a-z0-9_-]{1,23}$/;
const WORKFLOW_REF = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

export async function POST(request: NextRequest) {
  const logger = createLogger(request);
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return new Response(null, { status: 413 });

  const verified = await verifyN8nSignature(request, raw);
  if (!verified.ok) {
    logger.warn('n8n.request', { outcome: 'unauthorised', reason: verified.reason });
    return new Response(null, { status: 401 });
  }

  try {
    requireBackend();
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
      body = parsed as Record<string, unknown>;
    } catch {
      throw new BookingError('invalid_input');
    }
    const incidentId = typeof body.incidentId === 'string' && UUID.test(body.incidentId) ? body.incidentId : null;
    const slot = typeof body.slot === 'number' && Number.isInteger(body.slot) && body.slot >= 0 && body.slot <= 100_000 ? body.slot : null;
    const outcome = body.outcome === 'delivered' || body.outcome === 'failed' ? body.outcome : null;
    const channel = typeof body.channel === 'string' && CHANNEL.test(body.channel) ? body.channel : null;
    const workflowRef = typeof body.workflowRef === 'string' && WORKFLOW_REF.test(body.workflowRef) ? body.workflowRef : null;
    if (!incidentId || slot === null || !outcome || !channel) throw new BookingError('invalid_input');

    const result = await recordPageDelivery(coreTarget(supabaseAdmin() as unknown as OpsDb), { incidentId, slot, outcome, channel, workflowRef });
    if (!result.ok) {
      logger.warn('ops.page', { outcome: result.reason });
      return result.reason === 'not_found' ? bookingJson({ error: 'not_found' }, logger, 404) : bookingJson({ error: 'unavailable' }, logger, 503);
    }
    logger.info('ops.page', { outcome, channel, slot, recorded: result.recorded, incident: result.incident });
    // `incident` tells W3 to stop repeating a page for an acknowledged or resolved incident.
    return bookingJson({ recorded: result.recorded, incident: result.incident }, logger);
  } catch (error) {
    return bookingErrorResponse(error, logger);
  }
}
