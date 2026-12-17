/**
 * ══════════════════════════════════════════════════════════════════════════
 * Row shapes of the operations-platform schema — types only, no runtime.
 *
 * One file for every table and column the two operations migrations add, so
 * the work packages that read and write them (mail ledger, Control, ops,
 * public enquiry routes) share one contract instead of re-declaring it:
 *
 *   core     supabase/migrations/20261217120000_operations_platform.sql (#17)
 *   Atelier  supabase/atelier/migrations/20261217120000_atelier_operations.sql
 *
 * Column names are the database's (snake_case), exactly as PostgREST returns
 * them. Timestamps are ISO strings, money is integer cents, enumerations are
 * the CHECK constraints' closed vocabularies. When a migration changes a
 * column, this file changes in the same commit.
 *
 * Imports nothing, so both the accommodation code and the Atelier (which may
 * import nothing from the accommodation domain) can use it.
 * ══════════════════════════════════════════════════════════════════════════
 */

/* ── Shared vocabularies ───────────────────────────────────────────────── */

/** Delivery state of one email, core and Atelier alike (monotonic; see lib/email/delivery.ts). */
export const DELIVERY_STATES = [
  'queued', 'processing', 'accepted', 'delivered', 'delayed',
  'bounced', 'complained', 'suppressed', 'failed_retryable', 'dead', 'unconfirmed',
] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];

export const OPS_DIVISIONS = ['residences', 'galerie', 'atelier', 'platform', 'cafe'] as const;
export type OpsDivision = (typeof OPS_DIVISIONS)[number];

/** APP_ENV, or 'unknown' for a row written by a database function. */
export const OPS_ENVIRONMENTS = ['local', 'preview', 'staging', 'production', 'unknown'] as const;
export type OpsEnvironment = (typeof OPS_ENVIRONMENTS)[number];

export const OPS_SUBJECT_TYPES = ['booking', 'order', 'enquiry', 'edition', 'system'] as const;
export type OpsSubjectType = (typeof OPS_SUBJECT_TYPES)[number];

export const OPS_ORIGINS = ['stripe', 'paypal', 'beds24', 'resend', 'app', 'cron', 'n8n', 'operator'] as const;
export type OpsOrigin = (typeof OPS_ORIGINS)[number];

export const OPS_STATUSES = ['ok', 'pending', 'retrying', 'failed', 'dead', 'skipped'] as const;
export type OpsStatus = (typeof OPS_STATUSES)[number];

/** `bolagio_ops_events` and `atelier.ops_events` (04 §4.3.2). Append-only. */
export interface OpsEventRow {
  id: string;
  /** Dotted, lower case: `payment.verified`, `refund.failed_after_success`. */
  event_type: string;
  schema_version: number;
  division: OpsDivision;
  environment: OpsEnvironment;
  occurred_at: string;
  recorded_at: string;
  correlation_id: string;
  causation_id: string | null;
  subject_type: OpsSubjectType;
  /** A ledger reference (BLG-…, ATL-…, ENQ-…), never personal data. ≤ 80 chars. */
  subject_ref: string | null;
  origin: OpsOrigin;
  /** `^[a-z][a-z0-9_.-]{1,60}$`, e.g. `webhook.stripe`. */
  component: string;
  status: OpsStatus;
  attempt: number;
  last_attempt_at: string | null;
  next_attempt_at: string | null;
  /** `^[A-Z][A-Z0-9_]{1,60}$`. */
  error_code: string | null;
  /** Sanitised before insert; ≤ 500 chars enforced by the database. */
  error_detail: string | null;
  provider_ref: string | null;
  workflow_ref: string | null;
  delivery_ref: string | null;
  actor: string | null;
  incident_id: string | null;
}
/** What a writer supplies; the database fills id, schema_version, recorded_at, attempt. */
export type OpsEventInsert = Omit<OpsEventRow, 'id' | 'schema_version' | 'recorded_at' | 'attempt' | 'causation_id' | 'subject_ref' | 'last_attempt_at' | 'next_attempt_at' | 'error_code' | 'error_detail' | 'provider_ref' | 'workflow_ref' | 'delivery_ref' | 'actor' | 'incident_id'> &
  Partial<Pick<OpsEventRow, 'attempt' | 'causation_id' | 'subject_ref' | 'last_attempt_at' | 'next_attempt_at' | 'error_code' | 'error_detail' | 'provider_ref' | 'workflow_ref' | 'delivery_ref' | 'actor' | 'incident_id'>>;

/** `bolagio_heartbeats` and `atelier.heartbeats`. */
export interface HeartbeatRow {
  /** `^[a-z][a-z0-9_.-]{1,60}$`, e.g. `cron.outbox`. */
  key: string;
  expected_every_seconds: number;
  last_started_at: string | null;
  last_ok_at: string | null;
  last_error_at: string | null;
  last_error_code: string | null;
  /** A JSON object ≤ 8 KB; no personal data. */
  details: Record<string, unknown> | null;
}

/** `bolagio_mail_events` (core) — verified mail-provider webhook events. */
export interface MailEventRow {
  /** The provider's event id (dedupe key). */
  id: string;
  provider: 'resend';
  type: string;
  provider_message_id: string | null;
  occurred_at: string | null;
  received_at: string;
  delivery_id: string | null;
  applied: boolean;
}

/* ── Core (#17) ────────────────────────────────────────────────────────── */

export const ENQUIRY_DIVISIONS = ['residences', 'galerie'] as const;
export type EnquiryDivision = (typeof ENQUIRY_DIVISIONS)[number];

export const ENQUIRY_STATUSES = ['new', 'in_progress', 'offer_sent', 'won', 'lost', 'spam'] as const;
export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number];

export const ENQUIRY_LOST_REASONS = ['price', 'date', 'no_answer', 'other'] as const;
export type EnquiryLostReason = (typeof ENQUIRY_LOST_REASONS)[number];

/** `bolagio_enquiries` — the enquiry ledger (Residences and Galerie 26). */
export interface EnquiryRow {
  id: string;
  /** `ENQ-XXXX-XXXX`, Crockford base32. */
  reference: string;
  division: EnquiryDivision;
  /** `^[a-z][a-z0-9_-]{1,40}$`, e.g. `stay-enquiry`, `artwork`. */
  kind: string;
  status: EnquiryStatus;
  received_at: string;
  locale: 'de' | 'en';
  name: string;
  /** Lower-cased by bolagio_enquiry_record. */
  email: string;
  phone: string | null;
  /** Normalised form fields; a JSON object ≤ 32 KB, no HTML. */
  details: Record<string, unknown>;
  /** One line for lists, ≤ 300 chars ('' when none). */
  summary: string;
  artwork_slug: string | null;
  owner_operator: string | null;
  follow_up_at: string | null;
  outcome_ref: string | null;
  /** Only with status `lost`. */
  lost_reason: EnquiryLostReason | null;
  correlation_id: string;
  dedupe_key: string;
  created_at: string;
  updated_at: string;
}

/** The argument of `bolagio_enquiry_record(p jsonb)`. */
export interface EnquiryRecordInput {
  division: EnquiryDivision;
  kind: string;
  name: string;
  email: string;
  locale?: 'de' | 'en';
  phone?: string | null;
  details?: Record<string, unknown>;
  summary?: string | null;
  artwork_slug?: string | null;
  correlation_id?: string;
  /** 8–200 chars; the same submission must produce the same key. */
  dedupe_key: string;
}
export interface EnquiryRecordResult {
  enquiry_id: string;
  reference: string;
  /** false: this dedupe key was recorded before; nothing new was queued. */
  created: boolean;
}

/** `bolagio_enquiry_notes` — append-only. */
export interface EnquiryNoteRow {
  id: string;
  enquiry_id: string;
  author: string;
  body: string;
  created_at: string;
}

export const MESSAGE_DELIVERY_KINDS_ADDED = ['enquiry_ack', 'enquiry_notify'] as const;

/** Columns #17 adds to `bolagio_message_deliveries` (all nullable; older rows have none). */
export interface MessageDeliveryOperationsColumns {
  division: 'residences' | 'galerie' | 'atelier' | 'control' | null;
  subject_type: 'booking' | 'enquiry' | 'order' | 'edition' | 'system' | null;
  delivery_state: DeliveryState | null;
  delivered_at: string | null;
  last_event_at: string | null;
  resend_of: string | null;
}

export const INCIDENT_PRIORITIES = ['P0', 'P1', 'P2', 'P3'] as const;
export type IncidentPriority = (typeof INCIDENT_PRIORITIES)[number];

/** `bolagio_incidents` (04 §4.3.3). One OPEN incident per dedupe_key; resolved is final. */
export interface IncidentRow {
  id: string;
  dedupe_key: string;
  priority: IncidentPriority;
  title: string;
  division: OpsDivision;
  subject_ref: string | null;
  opened_at: string;
  last_seen_at: string;
  occurrences: number;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  /** A resolution needs a note or a verification. */
  resolution_note: string | null;
  verification: string | null;
}
/** `bolagio_observe_incident(dedupe_key, priority, title, division, subject_ref)`. */
export interface ObserveIncidentResult {
  incident_id: string;
  opened: boolean;
  occurrences: number;
}

/* ── Atelier (20261217120000_atelier_operations) ───────────────────────── */

export const ATELIER_OUTBOX_STATUSES = ['pending', 'sending', 'sent', 'failed', 'suppressed', 'dead'] as const;
export type AtelierOutboxStatus = (typeof ATELIER_OUTBOX_STATUSES)[number];

export const ATELIER_OUTBOX_KINDS = [
  'order_confirmation', 'reminder', 'schedule_change', 'event_cancelled', 'refund_confirmation',
  'waitlist_joined', 'waitlist_opening', 'enquiry_receipt', 'enquiry_notification', 'order_review', 'thank_you',
  // added by 20261217120000
  'payment_received_pending', 'cancellation_accepted', 'refund_pending', 'internal_alert', 'waitlist_next_evening',
] as const;
export type AtelierOutboxKind = (typeof ATELIER_OUTBOX_KINDS)[number];

/** `atelier.email_outbox`, with the delivery columns 20261217120000 adds. */
export interface AtelierOutboxRow {
  id: string;
  dedupe_key: string;
  kind: AtelierOutboxKind;
  order_id: string | null;
  ref_id: string | null;
  note: string | null;
  status: AtelierOutboxStatus;
  attempts: number;
  /** Older column; 20261217120000 copies it into provider_message_id. */
  provider_id: string | null;
  last_error: string | null;
  created_at: string;
  claimed_at: string | null;
  sent_at: string | null;
  next_attempt_at: string | null;
  provider_message_id: string | null;
  /** Default 'queued' for new rows; older rows backfilled from status. */
  delivery_state: DeliveryState | null;
  delivered_at: string | null;
  last_event_at: string | null;
  resend_of: string | null;
}

/** `atelier.email_events` — like core `bolagio_mail_events`, keyed to the outbox row. */
export interface AtelierEmailEventRow {
  id: string;
  provider: 'resend';
  type: string;
  provider_message_id: string | null;
  occurred_at: string | null;
  received_at: string;
  outbox_id: string | null;
  applied: boolean;
}

export const EDITION_COST_CATEGORIES = [
  'artist', 'dj', 'staff', 'materials', 'cleaning', 'marketing', 'venue_allocation', 'drinks_cogs', 'other',
] as const;
export type EditionCostCategory = (typeof EDITION_COST_CATEGORIES)[number];
export type EditionCostKind = 'budget' | 'actual';

/** `atelier.edition_costs` (04 §4.8). Gross integer cents. */
export interface EditionCostRow {
  id: string;
  edition_id: string;
  category: EditionCostCategory;
  kind: EditionCostKind;
  amount_cents: number;
  /** Only when a supplier document states it; never assumed. */
  vat_rate_bp: number | null;
  supplier: string | null;
  document_ref: string | null;
  entered_by: string;
  entered_at: string;
  note: string | null;
  /** Void: an entry is never edited or deleted — it is voided, with operator and reason. */
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  /** The entry this one replaces (a correction voids the original). */
  corrects_id: string | null;
}

/** `atelier.payment_fees` — Stripe's own fee for a verified payment (balance transaction). Append-only. */
export interface AtelierPaymentFeeRow {
  id: string;
  order_id: string;
  payment_intent: string;
  /** `txn_…` — the idempotency key. */
  balance_transaction_id: string;
  amount_cents: number;
  fee_cents: number;
  net_cents: number;
  /** Upper-case ISO code, as Stripe reports it. */
  currency: string;
  basis: 'verified';
  source: 'webhook' | 'retry';
  recorded_at: string;
}

/** Outcome of `atelier.record_payment_fee(…)`. */
export interface AtelierPaymentFeeResult {
  outcome: 'recorded' | 'duplicate' | 'unknown_order' | 'not_verified' | 'conflict';
  order_id?: string;
  fee_cents?: number;
}

/** A row of `atelier.orders_awaiting_fee(limit)`. */
export interface AtelierOrderAwaitingFee {
  order_id: string;
  order_number: string;
  payment_intent: string;
  paid_at: string | null;
}

/** A row of `atelier.expire_stale_holds_by_edition()`. */
export interface AtelierExpiredHolds {
  edition_id: string;
  released_seats: number;
  orders: number;
}

/** Column 20261217120000 adds to `atelier.private_enquiries`. */
export interface PrivateEnquiryOperationsColumns {
  /** Unique; null only for rows from before the migration. */
  dedupe_key: string | null;
}

/** The argument of `atelier.record_private_enquiry(p jsonb)`. */
export interface PrivateEnquiryRecordInput {
  kind: 'private_atelier' | 'corporate_atelier' | 'private_after_dark' | 'other';
  group_size: number;
  preferred_date: string | null;
  name: string;
  email: string;
  phone: string | null;
  company: string | null;
  message: string;
  locale: 'de' | 'en';
  dedupe_key: string;
}
export interface PrivateEnquiryRecordResult {
  enquiry_id: string;
  created: boolean;
}

/** A row of `atelier.notify_waitlist_batch(edition_id, per_seat)`: notified now, email queued. */
export interface WaitlistBatchRow {
  waitlist_id: string;
  name: string;
  email: string;
  locale: 'de' | 'en';
  quantity: number;
  /** Free seats when the batch was taken. */
  remaining: number;
  /** `edition`: the evening's own waitlist; `general`: the "next evening" list (told once). */
  scope: 'edition' | 'general';
}

/** Review reasons `atelier.confirm_order_paid` may set (20261217120000 adds edition_not_published). */
export const ATELIER_REVIEW_REASONS = [
  'amount_mismatch', 'currency_mismatch', 'mode_mismatch', 'payment_intent_missing',
  'edition_not_published', 'capacity_lost_after_hold', 'partial_refund',
] as const;
export type AtelierReviewReason = (typeof ATELIER_REVIEW_REASONS)[number];
