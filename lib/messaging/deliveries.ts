import 'server-only';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * MESSAGE DELIVERIES — prepare and complete one guest message.
 *
 * Used by the application's own sender (lib/messaging/guest-sender.ts) and,
 * while BOLAGIO_GUEST_MAIL is not `app`, by an external transport through
 * /api/internal/messages. Rendering, the state check and the exactly-once
 * ledger live here, whoever carries the message.
 *
 *   prepare   context → still true? → render → claim the ledger slot
 *             → the message, or a reason nothing should be sent
 *   complete  the transport's verdict → the ledger
 *
 * ── Exactly once ─────────────────────────────────────────────────────────
 * `bolagio_begin_message_delivery` hands out ONE claim per (booking, kind).
 * A redelivered outbox event, a second n8n worker or a re-run pump gets
 * `already_sent` or `in_progress` and must ack without sending. The ledger
 * row is written BEFORE the message leaves this server, so a crash between
 * the two leaves a lease that lapses, not a second email.
 *
 * ── Checked at the last moment ───────────────────────────────────────────
 * An event says a message was due when it was written. `refusalFor` asks
 * again, from the booking as it is NOW: a cancelled stay gets no arrival
 * mail, a confirmed one no "confirmation is delayed".
 *
 * ── PII ──────────────────────────────────────────────────────────────────
 * The rendered message carries the guest's name and email — it has to, to
 * be sent. It is returned once, on an authenticated request, and never
 * stored: the ledger keeps a masked address and a hash, no body.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { beginMessageDelivery, completeMessageDelivery, type DeliveryClaim } from '@/lib/booking/commands';
import { messagingContact, testCompletionsAllowed } from '@/lib/booking/config';
import { formatDateOrDash } from '@/lib/booking/date-format';
import type { BookingLogger } from '@/lib/booking/logger';
import { findIntentByReference, findUnitBySlug, guestRebookedStay, readGuestMailFacts, readTermsEvidence, type IntentRecord } from '@/lib/booking/repository';
import { cancellationPolicyByVersion, withdrawalNoticeByVersion } from '@/lib/legal/booking-terms';
import { REVIEW_REQUEST_BASIS } from '@/lib/legal/messaging';
import { contractingPartyLine } from '@/lib/legal/company';
import { nightsBetween } from '@/lib/booking/stay-rules';
import { brand, contact, SITE_URL } from '@/lib/content/brand';
import { getRentalUnit } from '@/lib/content/apartments';
import { TemplateRenderError } from '@/lib/messaging/render';
import { renderMessageEmail } from '@/lib/messaging/email';
import { renderLifecycleEmail } from '@/lib/messaging/lifecycle';
import { isMessageKind, MESSAGE_EMAIL_COPY, toMessageLocale, type GuestLifecycleKind, type GuestMailKind, type MessageLocale } from '@/lib/messaging/templates';

export interface PreparedMessage {
  channel: 'email';
  to: string;
  subject: string;
  text: string;
  /** The same message on the shared email layout (F-10: no longer the raw text). */
  html: string;
  /** Answers go to the monitored company inbox, not the sending address. */
  replyTo?: string;
  locale: string;
  templateId: string;
  templateVersion: string;
}

export type PrepareOutcome =
  | { outcome: 'claimed'; deliveryId: string; attempt: number; message: PreparedMessage }
  | { outcome: 'already_sent'; deliveryId: string; status: string }
  | { outcome: 'in_progress'; deliveryId: string }
  | { outcome: 'backoff'; deliveryId: string; nextAttemptAt: string }
  | { outcome: 'not_retryable'; deliveryId: string; reason: string | null }
  | { outcome: 'suppressed'; deliveryId?: string; reason: string }
  | { outcome: 'unknown_reference' };

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  return `${local.slice(0, 1)}***@${domain}`;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value.trim().toLowerCase()));
  return Array.prototype.slice.call(new Uint8Array(digest)).map((b: number) => b.toString(16).padStart(2, '0')).join('');
}

function money(cents: number | null, currency: string, locale: 'de' | 'en'): string {
  if (cents === null) return '';
  return new Intl.NumberFormat(locale === 'de' ? 'de-DE' : 'en-GB', { style: 'currency', currency: currency || 'EUR' }).format(cents / 100);
}

/**
 * The contract-term variables for a booking confirmation, by stored version.
 *
 * Never "the current policy": a guest who booked under version 1 gets version
 * 1 in their confirmation even if version 2 was approved an hour later.
 */
async function contractTermsFor(intentId: string, logger: BookingLogger): Promise<Record<string, string | undefined>> {
  try {
    const evidence = await readTermsEvidence(intentId);
    if (!evidence) return {};
    const locale = evidence.locale;
    const cancellation = cancellationPolicyByVersion(evidence.versions.cancellation);
    const withdrawal = withdrawalNoticeByVersion(evidence.versions.withdrawal);
    const party = contractingPartyLine();
    return {
      contractingParty: party ?? undefined,
      cancellationPolicy: cancellation?.text[locale],
      withdrawalNotice: withdrawal?.text[locale],
      termsUrl: `${SITE_URL}/agb`,
      privacyUrl: `${SITE_URL}/datenschutz`,
    };
  } catch (cause) {
    logger.error('message.delivery', cause, { outcome: 'terms_evidence_unreadable' });
    return {};
  }
}

/** Today's date on the property's calendar. */
function propertyToday(timezone: string, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Paid, and Beds24 has not been read back as confirmed yet. */
const AWAITING_CONFIRMATION: readonly string[] = ['paid', 'finalizing', 'paid_unfinalized', 'finalization_failed'];
const ENDED_UNPAID: readonly string[] = ['expired', 'releasing', 'released', 'release_failed'];

/**
 * Why this message must not go out, judged on the booking as it is now; null
 * when it may. The reason is for operators and the log.
 */
async function refusalFor(kind: GuestMailKind, intent: IntentRecord, today: string): Promise<string | null> {
  switch (kind) {
    case 'payment_received':
      if (intent.paymentStatus !== 'paid') return `payment is ${intent.paymentStatus}, not paid`;
      return AWAITING_CONFIRMATION.includes(intent.status) ? null : `booking is ${intent.status}`;
    case 'payment_failed':
    case 'hold_expired': {
      const expected = kind === 'payment_failed' ? 'denied' : 'cancelled';
      if (!ENDED_UNPAID.includes(intent.status)) return `booking is ${intent.status}`;
      if (intent.paymentStatus !== expected) return `payment is ${intent.paymentStatus}, not ${expected}`;
      return (await guestRebookedStay(intent)) ? 'the guest has booked these nights again' : null;
    }
    case 'cancellation_confirmed':
      return intent.status === 'cancelled' ? null : `booking is ${intent.status}`;
    case 'refund_completed':
      return intent.refundState === 'completed' ? null : `refund is ${intent.refundState}`;
  }

  // The stay must still be a stay. An event emitted before a cancellation is
  // not a reason to write to a guest whose booking has ended.
  if (intent.status !== 'confirmed') return `booking is ${intent.status}`;
  // The confirmation states two facts, so both are checked at the moment it
  // would go out, not only inferred from the status: the money was captured,
  // and Beds24 itself was read back holding the confirmed reservation.
  if (kind === 'booking_confirmation') {
    if (intent.paymentStatus !== 'paid') return `payment is ${intent.paymentStatus}, not paid`;
    if (!intent.beds24VerifiedAt) return 'the Beds24 confirmation has not been verified';
  }
  // Late is worse than never for these: an arrival message after the arrival.
  if (kind === 'prearrival' && intent.checkIn < today) return 'the arrival date has passed';
  if (kind === 'checkin' && intent.checkIn < today) return 'the arrival day has passed';
  if ((kind === 'checkout' || kind === 'booking_confirmation') && intent.checkOut < today) return 'the stay is over';
  // A feedback request is advertising in German law. Nothing leaves until a
  // legal basis is recorded — see lib/legal/messaging.ts.
  if (kind === 'review_request' && !REVIEW_REQUEST_BASIS) return 'review_request has no confirmed legal basis (lib/legal/messaging.ts)';
  return null;
}

export interface PrepareInput {
  kind: GuestMailKind;
  reference: string;
  outboxEventId?: string | null;
  sequence?: number;
  /** refund_completed: the amount of THIS refund, from the event that reported it. */
  refundCents?: number;
}

interface RenderedGuestMail { templateId: string; templateVersion: string; subject: string; html: string; text: string }

async function renderGuestMail(input: PrepareInput, intent: IntentRecord, locale: MessageLocale, logger: BookingLogger): Promise<RenderedGuestMail> {
  const guest = intent.guest!;
  const unit = await findUnitBySlug(intent.unitSlug);
  const content = getRentalUnit(intent.unitSlug);
  const unitName = content?.name[locale] ?? unit?.displayName ?? intent.unitSlug;
  const currency = intent.paidCurrency ?? intent.currency;
  const facts = await readGuestMailFacts(intent.id);

  if (!isMessageKind(input.kind)) {
    return renderLifecycleEmail(input.kind, locale, {
      firstName: guest.firstName,
      reference: intent.reference,
      unitName,
      checkInDate: formatDateOrDash(intent.checkIn),
      checkOutDate: formatDateOrDash(intent.checkOut),
      amount: money(intent.paidAmountCents, currency, locale),
      siteUrl: SITE_URL,
      ...lifecycleFacts(input.kind, input, intent, facts.externalRefundedCents, locale),
      ...(input.kind === 'cancellation_confirmed' ? { cancellationPolicy: (await contractTermsFor(intent.id, logger)).cancellationPolicy } : {}),
    });
  }

  // The confirmation carries the contract terms the guest was SHOWN, looked up
  // by the versions stored at checkout. Unreadable evidence leaves them
  // undefined, and the template — which requires them — refuses to render.
  const contractTerms = input.kind === 'booking_confirmation' ? await contractTermsFor(intent.id, logger) : {};
  const offer = facts.bedroomPackage === 'one_bedroom' || facts.bedroomPackage === 'two_bedroom' ? MESSAGE_EMAIL_COPY.offers[facts.bedroomPackage][locale] : undefined;
  return renderMessageEmail(input.kind, locale, {
    firstName: guest.firstName,
    lastName: guest.lastName,
    reference: intent.reference,
    unitName,
    checkInDate: formatDateOrDash(intent.checkIn),
    checkOutDate: formatDateOrDash(intent.checkOut),
    checkInTime: unit?.checkInTime,
    checkOutTime: unit?.checkOutTime,
    nights: nightsBetween(intent.checkIn, intent.checkOut),
    adults: intent.adults,
    children: intent.children,
    totalAmount: money(intent.paidAmountCents, currency, locale),
    paidVia: intent.paymentProvider ? MESSAGE_EMAIL_COPY.paidVia[intent.paymentProvider]?.[locale] : undefined,
    balanceDue: intent.quotedTotalCents !== null && intent.paidAmountCents !== null
      ? money(Math.max(0, intent.quotedTotalCents - intent.paidAmountCents), currency, locale)
      : undefined,
    offerName: offer,
    brandName: brand.name,
    // From configuration, never invented: an environment override
    // (messagingContact) wins, else the official company address in the
    // brand file. A template that needs one and finds none refuses to render.
    contactEmail: messagingContact().email ?? contact.email ?? undefined,
    contactPhone: messagingContact().phone ?? contact.phone,
    siteUrl: SITE_URL,
    daysUntilArrival: Math.max(0, nightsBetween(propertyToday(unit?.timezone ?? 'Europe/Berlin'), intent.checkIn) ?? 0),
    ...contractTerms,
  });
}

/** The facts each lifecycle message states. Absent ones make the renderer refuse. */
function lifecycleFacts(kind: GuestLifecycleKind, input: PrepareInput, intent: IntentRecord, externalRefundedCents: number, locale: MessageLocale) {
  const amount = (cents: number | null | undefined) => (cents ? money(cents, intent.paidCurrency ?? intent.currency, locale) : undefined);
  switch (kind) {
    case 'payment_failed':
    case 'hold_expired':
      // Both states are only ever written from the provider's own answer.
      return { noChargeConfirmed: true };
    case 'refund_completed':
      return { refundAmount: amount(input.refundCents) };
    case 'cancellation_confirmed':
      if (intent.refundState === 'completed') return { refundDecision: 'made' as const, refundAmount: amount(intent.refundedAmountCents) };
      if (intent.refundState === 'required' || intent.refundState === 'pending' || intent.refundState === 'unknown' || intent.refundState === 'failed') {
        return { refundDecision: 'refund' as const, refundAmount: amount(intent.refundRequiredCents) };
      }
      // "No refund" would be false where one was made at the provider.
      if (externalRefundedCents > 0) return { refundDecision: 'made' as const, refundAmount: amount(externalRefundedCents) };
      return { refundDecision: 'none' as const };
    default:
      return {};
  }
}

/**
 * Prepare a guest message: the rendered content and a claimed ledger slot,
 * or the reason nothing should be sent.
 *
 * `sequence` > 1 is a deliberate resend (an operator's decision), which gets
 * its own ledger row rather than overwriting the record of the first send.
 */
export async function prepareGuestMessage(input: PrepareInput, logger: BookingLogger): Promise<PrepareOutcome> {
  const intent = await findIntentByReference(input.reference);
  if (!intent) return { outcome: 'unknown_reference' };

  const unit = await findUnitBySlug(intent.unitSlug);
  const refusal = !intent.guest?.email ? 'booking has no guest email' : await refusalFor(input.kind, intent, propertyToday(unit?.timezone ?? 'Europe/Berlin'));
  if (refusal || !intent.guest) {
    logger.info('message.delivery', { reference: input.reference, eventType: input.kind, outcome: 'suppressed', status: intent.status, reason: refusal ?? undefined });
    return { outcome: 'suppressed', reason: refusal ?? 'booking has no guest email' };
  }

  const locale = toMessageLocale(intent.guest.locale);
  const replyTo = messagingContact().email ?? contact.email ?? undefined;
  const slot = {
    reference: intent.reference, kind: input.kind, channel: 'email' as const, locale,
    destinationMasked: maskEmail(intent.guest.email), destinationHash: await sha256Hex(intent.guest.email),
    outboxEventId: input.outboxEventId ?? null, sequence: input.sequence,
  };

  let rendered: RenderedGuestMail;
  try {
    rendered = await renderGuestMail(input, intent, locale, logger);
  } catch (cause) {
    if (!(cause instanceof TemplateRenderError)) throw cause; // a read failed: nothing is claimed, the event is tried again
    // A template that cannot be rendered is a configuration fault, not a
    // reason to send something else. The ledger records the refusal so an
    // operator sees it; nothing leaves.
    logger.error('message.delivery', cause, { reference: input.reference, eventType: input.kind, outcome: 'render_failed' });
    const claim = await beginMessageDelivery({ ...slot, templateId: `${input.kind}.${locale}`, templateVersion: 'unrendered' });
    if (claim.outcome === 'claimed') {
      await completeMessageDelivery({ id: claim.id, outcome: 'failed', provider: 'renderer', error: cause.message, retryable: false });
      return { outcome: 'not_retryable', deliveryId: claim.id, reason: cause.message };
    }
    return toOutcome(claim);
  }

  const claim = await beginMessageDelivery({ ...slot, templateId: rendered.templateId, templateVersion: rendered.templateVersion });
  if (claim.outcome !== 'claimed') return toOutcome(claim);

  logger.info('message.delivery', { reference: input.reference, eventType: input.kind, outcome: 'claimed', attempt: claim.attempt });
  return {
    outcome: 'claimed',
    deliveryId: claim.id,
    attempt: claim.attempt,
    message: {
      channel: 'email',
      to: intent.guest.email,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
      ...(replyTo ? { replyTo } : {}),
      locale,
      templateId: rendered.templateId,
      templateVersion: rendered.templateVersion,
    },
  };
}

function toOutcome(claim: Exclude<DeliveryClaim, { outcome: 'claimed' }>): PrepareOutcome {
  switch (claim.outcome) {
    case 'already_sent':
      return { outcome: 'already_sent', deliveryId: claim.id, status: claim.status };
    case 'in_progress':
      return { outcome: 'in_progress', deliveryId: claim.id };
    case 'backoff':
      return { outcome: 'backoff', deliveryId: claim.id, nextAttemptAt: claim.nextAttemptAt };
    case 'not_retryable':
      return { outcome: 'not_retryable', deliveryId: claim.id, reason: claim.lastError };
    default:
      return { outcome: 'unknown_reference' };
  }
}

export interface CompleteInput {
  deliveryId: string;
  outcome: 'sent' | 'failed' | 'skipped';
  provider: string;
  providerMessageId?: string;
  error?: string;
  retryable?: boolean;
}

/**
 * Record the transport's verdict.
 *
 * A `sent` from provider `test` is only believed where no real guest exists
 * (`testCompletionsAllowed`); elsewhere it is recorded as a non-retryable
 * failure, so a mis-set transport cannot make the ledger claim a
 * confirmation went out when it did not.
 */
export async function completeGuestMessage(input: CompleteInput, logger: BookingLogger): Promise<{ recorded: boolean; refused?: string }> {
  const provider = input.provider.trim().toLowerCase().slice(0, 60);
  if (input.outcome === 'sent' && provider === 'test' && !testCompletionsAllowed()) {
    await completeMessageDelivery({
      id: input.deliveryId, outcome: 'failed', provider: 'test',
      error: 'a test transport may not report a delivery as sent on this deployment', retryable: false,
    });
    logger.warn('message.delivery', { jobId: input.deliveryId, outcome: 'test_completion_refused' });
    return { recorded: true, refused: 'test_completion_refused' };
  }
  const recorded = await completeMessageDelivery({
    id: input.deliveryId,
    outcome: input.outcome,
    provider,
    providerMessageId: input.providerMessageId,
    error: input.error,
    retryable: input.retryable,
  });
  logger.info('message.delivery', { jobId: input.deliveryId, outcome: recorded ? input.outcome : 'stale_completion', provider });
  return { recorded };
}
