import 'server-only';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * TRACKED EXTERNAL MUTATIONS.
 *
 * PostgreSQL cannot transact with Beds24 or PayPal. That is not a limitation
 * to be engineered around — it is a fact to be modelled. This module models it.
 *
 * ── The situation this exists for ────────────────────────────────────────
 * We POST "create a booking" to Beds24. The connection dies. There are three
 * possibilities and, locally, they are indistinguishable:
 *
 *   the request never arrived           → retrying is correct
 *   it arrived and was rejected         → retrying is correct
 *   it arrived and CREATED A BOOKING    → retrying double-books the guest
 *
 * The previous implementation assumed the first two and moved the intent to
 * `cancelled`, which both released the local range and abandoned an invisible
 * Beds24 hold that would block Booking.com and Airbnb indefinitely.
 *
 * So: a row is written BEFORE the call, and a call that does not answer is
 * `outcome_unknown` — not `failed`. An `outcome_unknown` operation is a hard
 * block on retrying the same mutation until a READ of the provider has
 * resolved it.
 *
 * ── What makes a key ─────────────────────────────────────────────────────
 * Deterministic and derived from the logical operation, never random:
 *
 *   beds24:create_hold:<intent uuid>
 *   beds24:release:<beds24 booking id>
 *   <provider>:create_order:<payment attempt uuid>
 *   <provider>:capture:<provider order id>
 *   <provider>:cancel:<provider order id>
 *   <provider>:refund:<capture id>
 *
 * A retry of the same logical operation therefore finds the same row and can
 * see what the previous attempt learned. `create_order` is keyed by the
 * payment ATTEMPT (bolagio_payment_attempts), and an attempt is opened for one
 * provider and one quote: a re-quoted booking, or a guest switching from card
 * to PayPal, gets a new attempt and so a new order — never a reused one for a
 * different amount.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { supabaseAdmin } from '@/lib/supabase/server';
import type { BookingLogger } from '@/lib/booking/logger';
import { observeIntegration } from '@/lib/booking/commands';

export type ExternalProvider = 'beds24' | 'paypal' | 'stripe';

/** The payment providers among them. */
export type PaymentOperationProvider = 'paypal' | 'stripe';

export type OperationOutcome =
  | 'in_flight'
  | 'succeeded'
  | 'failed'
  | 'outcome_unknown'
  | 'reconciled';

export interface ExternalOperation {
  id: string;
  operationKey: string;
  provider: ExternalProvider;
  operationType: string;
  intentId: string | null;
  resourceId: string | null;
  outcome: OperationOutcome;
  attempts: number;
  startedAt: string;
  updatedAt: string;
  uncertainAt: string | null;
  lastError: string | null;
}

/**
 * Thrown when a call's outcome could not be determined.
 *
 * Distinct from a provider error ON PURPOSE. A `ProviderError` means the
 * provider answered; this means it did not, and the two demand opposite
 * responses — one may be retried, the other may not be.
 */
export class UncertainOperationError extends Error {
  constructor(
    readonly operationKey: string,
    readonly provider: ExternalProvider,
    readonly operationType: string,
    cause?: unknown
  ) {
    super(`External operation ${operationKey} did not return an outcome`);
    this.name = 'UncertainOperationError';
    // The cause is kept for the log line only. It is never rendered and never
    // attached to a response: a transport error message can echo a URL with a
    // token in the query string.
    this.detail = cause instanceof Error ? `${cause.name}: ${cause.message}` : undefined;
  }
  readonly detail?: string;
}

const ROW =
  'id, operation_key, provider, operation_type, intent_id, resource_id,' +
  ' outcome, attempts, started_at, updated_at, uncertain_at, last_error';

interface Row {
  id: string;
  operation_key: string;
  provider: ExternalProvider;
  operation_type: string;
  intent_id: string | null;
  resource_id: string | null;
  outcome: OperationOutcome;
  attempts: number;
  started_at: string;
  updated_at: string;
  uncertain_at: string | null;
  last_error: string | null;
}

function toOperation(row: Row): ExternalOperation {
  return {
    id: row.id,
    operationKey: row.operation_key,
    provider: row.provider,
    operationType: row.operation_type,
    intentId: row.intent_id,
    resourceId: row.resource_id,
    outcome: row.outcome,
    attempts: row.attempts,
    startedAt: row.started_at,
    updatedAt: row.updated_at,
    uncertainAt: row.uncertain_at,
    lastError: row.last_error,
  };
}

export async function findOperation(key: string): Promise<ExternalOperation | null> {
  const { data, error } = await supabaseAdmin()
    .from('bolagio_external_operations')
    .select(ROW)
    .eq('operation_key', key)
    .maybeSingle();
  if (error) throw error;
  return data ? toOperation(data as unknown as Row) : null;
}

/** A provider call answers or times out well inside this; an older `in_flight` row is a process that died. */
const LIVE_CALL_MS = 60_000;
const CONCURRENT_READS = 20;
const CONCURRENT_PAUSE_MS = 100;

/**
 * What became of the call another request is making right now (a double click).
 *
 * `trackedCall` refuses the second caller while the first is in flight. That is
 * not an unknown outcome: the first caller is about to record one. Waits up to
 * two seconds for it. `running` means it is still going; `outcome_unknown`
 * includes a call whose process died before recording anything.
 */
export async function concurrentOutcome(
  key: string
): Promise<{ outcome: 'succeeded' | 'failed' | 'outcome_unknown' | 'running'; resourceId: string | null }> {
  for (let read = 0; read < CONCURRENT_READS; read += 1) {
    const operation = await findOperation(key);
    const resourceId = operation?.resourceId ?? null;
    if (!operation || operation.outcome === 'outcome_unknown') return { outcome: 'outcome_unknown', resourceId };
    if (operation.outcome === 'succeeded' || operation.outcome === 'reconciled') return { outcome: 'succeeded', resourceId };
    if (operation.outcome === 'failed') return { outcome: 'failed', resourceId };
    if (Date.now() - Date.parse(operation.updatedAt) > LIVE_CALL_MS) return { outcome: 'outcome_unknown', resourceId };
    await new Promise((resolve) => setTimeout(resolve, CONCURRENT_PAUSE_MS));
  }
  return { outcome: 'running', resourceId: null };
}

/** Every unresolved uncertainty for one booking. The lease check reads this. */
export async function findUncertainOperations(intentId: string): Promise<ExternalOperation[]> {
  const { data, error } = await supabaseAdmin()
    .from('bolagio_external_operations')
    .select(ROW)
    .eq('intent_id', intentId)
    .in('outcome', ['outcome_unknown', 'in_flight']);
  if (error) throw error;
  return ((data ?? []) as unknown as Row[]).map(toOperation);
}

export async function completeOperation(
  key: string,
  outcome: OperationOutcome,
  resourceId?: string,
  errorText?: string
): Promise<void> {
  const { error } = await supabaseAdmin().rpc('bolagio_complete_external_operation', {
    p_key: key,
    p_outcome: outcome,
    p_resource_id: resourceId ?? null,
    p_error: errorText ?? null,
  });
  if (error) throw error;
}

export interface TrackedCallOptions<T> {
  key: string;
  provider: ExternalProvider;
  type: string;
  intentId?: string;
  /** Enough to recognise the result at the provider. No guest PII beyond ids. */
  request?: Record<string, unknown>;
  logger: BookingLogger;
  /**
   * Decides whether a thrown error left the world in a known state.
   *
   * Default: nothing is certain. A caller must OPT IN to "this failure is
   * definitive", by recognising an error the provider itself produced — a 4xx,
   * a structured rejection. A timeout, a socket error, a 5xx and an unknown
   * throw are all uncertain, because in every one of them the request may have
   * been executed before the answer was lost.
   */
  isDefiniteFailure?: (cause: unknown) => boolean;
  /** Pulls the provider's id out of a success, so it can be recorded. */
  resourceIdOf?: (result: T) => string | undefined;
  /**
   * May this call run again while a previous attempt's outcome is unknown?
   *
   * Default NO: a create or a capture whose answer was lost must be READ
   * back, never re-sent. The two operations that opt in are finalize and
   * release, whose desired end state is idempotent by nature ("this booking
   * is confirmed", "this booking holds nothing") — re-sending them cannot
   * produce a second reservation or a second charge.
   */
  retryAfterUnknown?: boolean;
}

/** Raised when a mutation is refused because an earlier attempt is unresolved. */
export class UnresolvedOperationError extends UncertainOperationError {
  constructor(operationKey: string, provider: ExternalProvider, operationType: string) {
    super(operationKey, provider, operationType);
    this.name = 'UnresolvedOperationError';
  }
}

/**
 * Run an external mutation with its outcome recorded.
 *
 * Three exits, and the middle one is the reason this function exists:
 *
 *   resolves            → 'succeeded', with the provider's resource id
 *   definite failure    → 'failed'; the caller may compensate and retry
 *   anything else       → 'outcome_unknown' + UncertainOperationError thrown.
 *                         The caller MUST NOT retry. It must reconcile.
 */
export async function trackedCall<T>(options: TrackedCallOptions<T>, call: () => Promise<T>): Promise<T> {
  const { key, provider, type, intentId, request, logger } = options;

  const { data: begun, error: beginError } = await supabaseAdmin().rpc('bolagio_begin_external_operation', {
    p_key: key,
    p_provider: provider,
    p_type: type,
    p_intent_id: intentId ?? null,
    p_request: request ?? null,
    p_allow_retry_after_unknown: options.retryAfterUnknown === true,
  });
  // A failure to RECORD the intent to call must abort the call. Making an
  // untracked external mutation is precisely the thing this module prevents.
  if (beginError) {
    if (isUnresolvedRefusal(beginError)) {
      logger.warn('external.operation', { provider, eventType: type, outcome: 'refused_unresolved' });
      throw new UnresolvedOperationError(key, provider, type);
    }
    throw beginError;
  }
  // Belt to the database's braces: the same refusal, decided from the row the
  // database handed back, so a database that predates the guard still cannot
  // be talked into a blind retry by this code.
  const previous = begun as { outcome?: OperationOutcome } | null;
  if (previous?.outcome === 'outcome_unknown' && options.retryAfterUnknown !== true) {
    logger.warn('external.operation', { provider, eventType: type, outcome: 'refused_unresolved' });
    throw new UnresolvedOperationError(key, provider, type);
  }

  const started = Date.now();
  try {
    const result = await call();
    await completeOperation(key, 'succeeded', options.resourceIdOf?.(result));
    observeIntegration(provider, 'last_success', type);
    logger.info('external.operation', {
      provider,
      eventType: type,
      outcome: 'succeeded',
      durationMs: Date.now() - started,
    });
    return result;
  } catch (cause) {
    const definite = options.isDefiniteFailure?.(cause) === true;

    observeIntegration(provider, 'last_failure', `${type}: ${describe(cause).slice(0, 120)}`);
    if (definite) {
      await completeOperation(key, 'failed', undefined, describe(cause));
      logger.warn('external.operation', {
        provider,
        eventType: type,
        outcome: 'failed',
        durationMs: Date.now() - started,
      });
      throw cause;
    }

    await completeOperation(key, 'outcome_unknown', undefined, describe(cause));
    // Deliberately `error`, not `warn`. An unresolved external mutation is an
    // operational incident, not a handled condition.
    logger.error('external.operation', cause, {
      provider,
      eventType: type,
      outcome: 'outcome_unknown',
      errorCode: 'PAYMENT_PROVIDER_UNCERTAIN',
      durationMs: Date.now() - started,
    });
    throw new UncertainOperationError(key, provider, type, cause);
  }
}

/** The database's own refusal of a blind retry: SQLSTATE `BLG01`. */
function isUnresolvedRefusal(error: { code?: string; message?: string }): boolean {
  return error.code === 'BLG01' || /unresolved unknown outcome/.test(error.message ?? '');
}

/** Error text for a database column. Never for a response, never for a guest. */
function describe(cause: unknown): string {
  if (cause instanceof Error) return `${cause.name}: ${cause.message}`.slice(0, 480);
  return 'unknown';
}

/* ── Key builders ──────────────────────────────────────────────────────── */

export const operationKey = {
  beds24Hold: (intentId: string) => `beds24:create_hold:${intentId}`,
  beds24Finalize: (bookingId: string) => `beds24:finalize:${bookingId}`,
  beds24Release: (bookingId: string) => `beds24:release:${bookingId}`,
  /**
   * Keyed by the payment attempt, which is opened for exactly one provider,
   * amount and quote: a re-quoted booking gets a NEW order, never one priced
   * at the old total.
   */
  paymentOrder: (provider: PaymentOperationProvider, attemptId: string) => `${provider}:create_order:${attemptId}`,
  /** Before #16 a PayPal create was keyed by intent and quote hash. Read-only, for reconciliation. */
  legacyPaypalOrder: (intentId: string, quoteHash: string) => `paypal:create_order:${intentId}:${quoteHash}`,
  paymentCapture: (provider: PaymentOperationProvider, orderId: string) => `${provider}:capture:${orderId}`,
  paymentCancel: (provider: PaymentOperationProvider, orderId: string) => `${provider}:cancel:${orderId}`,
  paymentRefund: (provider: PaymentOperationProvider, captureId: string) => `${provider}:refund:${captureId}`,
} as const;
