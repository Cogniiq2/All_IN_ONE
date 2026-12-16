/**
 * ══════════════════════════════════════════════════════════════════════════
 * CHANNEL GUEST MESSAGES — one pass: plan → claim → render → send → settle.
 *
 * Pure orchestration. Every side effect is a dependency (the database RPCs,
 * the Beds24 thread read and post, the unit facts), so the whole lifecycle is
 * tested with fakes in `tests/channel-messages.test.ts` and the real ledger
 * rules are tested against Postgres in `tests/sql/channel-messages.sql`.
 *
 * ── The order of a send, and why ─────────────────────────────────────────
 *   1. The DATABASE decides what is due and re-reads the current reservation
 *      at claim time. A cancelled or moved stay is suppressed there, never
 *      here; this code trusts no webhook payload and no earlier state.
 *   2. Render. A missing fact (no access instructions for the unit) fails
 *      the row for good — an operator fixes the secret and requeues. Nothing
 *      with a hole in it is ever sent.
 *   3. Read the thread. If the identical text is already there (an earlier
 *      attempt whose POST timed out but arrived), settle as sent. This is what
 *      makes a retry after an uncertain POST safe.
 *   4. POST. Success → sent. A definite refusal → failed, not retryable.
 *      Anything uncertain → failed, retryable: step 3 catches a duplicate.
 *
 * Off by default. On any environment but production only allow-listed test
 * bookings are messaged; every other claimed row is settled `skipped`.
 * Log lines carry ids, kinds and outcomes — never a text, never a name.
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
  kind: ChannelMessageKind;
  dueOn: string;
  attempt: number;
  externalBookingId: string;
  source: string;
  unitSlug: string;
  checkIn: string;
  checkOut: string;
  checkInTime: string;
  checkOutTime: string;
}

export type CompleteOutcome = 'sent' | 'failed' | 'skipped' | 'suppressed';

export interface CompleteInput {
  id: string;
  outcome: CompleteOutcome;
  templateId?: string;
  templateVersion?: string;
  providerMessageId?: string;
  error?: string;
  retryable?: boolean;
}

export interface ChannelMessageDeps {
  plan(sources: string[]): Promise<{ planned: number; suppressed: number }>;
  claim(limit: number): Promise<{ claimed: ClaimedChannelMessage[]; suppressed: number }>;
  complete(input: CompleteInput): Promise<boolean>;
  threadContains(bookingId: string, text: string): Promise<boolean>;
  post(bookingId: string, text: string, idempotencyKey: string): Promise<{ id?: string }>;
  unitName(slug: string): Bilingual | undefined;
  accessInstructions(slug: string): Bilingual | undefined;
  parkingInstructions(slug: string): Bilingual | undefined;
  /** Classifies a send failure: 'rejected' = Beds24 answered no; anything else is uncertain. */
  isDefiniteRefusal(cause: unknown): boolean;
  log?(fields: Record<string, unknown>): void;
}

export interface ChannelMessageOptions {
  sources: string[];
  limit: number;
  production: boolean;
  testBookingIds: Set<string>;
}

export interface ChannelMessageReport {
  planned: number;
  suppressed: number;
  claimed: number;
  sent: number;
  alreadyInThread: number;
  failed: number;
  skipped: number;
}

export async function runChannelMessages(deps: ChannelMessageDeps, opts: ChannelMessageOptions): Promise<ChannelMessageReport> {
  const report: ChannelMessageReport = { planned: 0, suppressed: 0, claimed: 0, sent: 0, alreadyInThread: 0, failed: 0, skipped: 0 };
  if (opts.sources.length === 0) return report;

  const plan = await deps.plan(opts.sources);
  report.planned = plan.planned;
  report.suppressed = plan.suppressed;

  const claim = await deps.claim(opts.limit);
  report.suppressed += claim.suppressed;
  report.claimed = claim.claimed.length;

  for (const row of claim.claimed) {
    const log = (outcome: string, reason?: string) =>
      deps.log?.({ eventType: row.kind, providerBookingId: row.externalBookingId, unitSlug: row.unitSlug, attempt: row.attempt, outcome, reason });

    if (!isChannelMessageKind(row.kind)) {
      await deps.complete({ id: row.id, outcome: 'failed', error: 'unknown kind', retryable: false });
      report.failed += 1;
      log('failed', 'unknown_kind');
      continue;
    }

    // Never a real guest outside production.
    if (!opts.production && !opts.testBookingIds.has(row.externalBookingId)) {
      await deps.complete({ id: row.id, outcome: 'skipped', error: 'non-production: booking not on the test allow list' });
      report.skipped += 1;
      log('skipped', 'non_production');
      continue;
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
        accessInstructions: row.kind === 'checkin' ? deps.accessInstructions(row.unitSlug) : undefined,
        parkingInstructions: row.kind === 'prearrival' ? deps.parkingInstructions(row.unitSlug) : undefined,
      });
    } catch (cause) {
      const missing = cause instanceof ChannelMessageRenderError ? cause.missing : 'render';
      await deps.complete({ id: row.id, outcome: 'failed', templateId: `channel.${row.kind}`, error: `not rendered: ${missing}`, retryable: false });
      report.failed += 1;
      log('failed', `render_${missing}`);
      continue;
    }

    const base = { id: row.id, templateId: rendered.templateId, templateVersion: rendered.templateVersion };

    try {
      if (await deps.threadContains(row.externalBookingId, rendered.text)) {
        await deps.complete({ ...base, outcome: 'sent', providerMessageId: 'already-in-thread' });
        report.alreadyInThread += 1;
        log('sent', 'already_in_thread');
        continue;
      }
    } catch {
      // The thread could not be read: nothing has been posted on this attempt.
      await deps.complete({ ...base, outcome: 'failed', error: 'thread read failed', retryable: true });
      report.failed += 1;
      log('failed', 'thread_read');
      continue;
    }

    try {
      const posted = await deps.post(row.externalBookingId, rendered.text, `bolagio:channel:${row.id}`);
      await deps.complete({ ...base, outcome: 'sent', providerMessageId: posted.id });
      report.sent += 1;
      log('sent');
    } catch (cause) {
      const definite = deps.isDefiniteRefusal(cause);
      await deps.complete({
        ...base,
        outcome: 'failed',
        error: definite ? 'Beds24 refused the message' : 'send outcome uncertain; the thread is re-read before any retry',
        retryable: !definite,
      });
      report.failed += 1;
      log('failed', definite ? 'refused' : 'uncertain');
    }
  }

  return report;
}
