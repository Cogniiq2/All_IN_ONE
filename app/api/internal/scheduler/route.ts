/**
 * POST /api/internal/scheduler   { job: "booking.reconcile" | … }
 *
 * The application side of the Worker's `scheduled()` handler
 * (lib/ops/scheduler.ts → lib/ops/jobs.ts). The Worker calls this route
 * in-process, once per due job; an operator can call it by hand with the same
 * secret to run one job now.
 *
 * ── Authentication ───────────────────────────────────────────────────────
 * `x-bolagio-signature: BOOKING_SYNC_SECRET`, compared in constant time — the
 * same secret the existing scheduled routes (`/api/booking/reconcile`,
 * `/api/booking/sync`, `/api/booking/reservations/sync`) already require, and
 * which the scheduler then presents to them. Unset secret → 401 for everyone.
 *
 * ── What comes back ──────────────────────────────────────────────────────
 * `{ job, status: ok|skipped|failed, detail }` — counts or a sanitised reason.
 * No reference, no guest data. 200 for ok/skipped, 500 for failed.
 */

import type { NextRequest } from 'next/server';
import { inventorySyncSecret } from '@/lib/booking/config';
import { verifySharedSecret } from '@/lib/booking/http';
import { jobByKey } from '@/lib/ops/scheduler';
import { runScheduledJob } from '@/lib/ops/jobs';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const NO_STORE = { 'cache-control': 'no-store, max-age=0', 'x-robots-tag': 'noindex' } as const;

export async function POST(request: NextRequest) {
  if (!verifySharedSecret(request, inventorySyncSecret())) return new Response(null, { status: 401, headers: NO_STORE });

  const raw = await request.text();
  if (raw.length > 1_000) return new Response(null, { status: 413, headers: NO_STORE });
  let job: unknown;
  try {
    job = (JSON.parse(raw) as { job?: unknown }).job;
  } catch {
    job = undefined;
  }
  if (typeof job !== 'string' || !jobByKey(job)) return Response.json({ error: 'invalid_input' }, { status: 400, headers: NO_STORE });

  const result = await runScheduledJob(job);
  return Response.json(result, { status: result.status === 'failed' ? 500 : 200, headers: NO_STORE });
}
