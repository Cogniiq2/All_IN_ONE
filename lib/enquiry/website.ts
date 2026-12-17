/**
 * ══════════════════════════════════════════════════════════════════════════
 * Website enquiries — the seven public accommodation and contact journeys.
 *
 *   kind                 form                                   confirmation
 *   booking-request      booking dialog (bookable residence)    /thank-you/booking-request
 *   waitlist             booking dialog (in preparation)        /thank-you/waitlist
 *   stay-enquiry         availability enquiry (short stays)     /thank-you/stay-enquiry
 *   rental-enquiry       long-term enquiry, private             /thank-you/rental-enquiry
 *   business-enquiry     long-term enquiry, company/commercial  /thank-you/business-enquiry
 *   appointment-request  viewing / consultation dialog          /thank-you/appointment-request
 *   message              general question on /contact           /thank-you/message
 *
 * The browser posts to the site's own `/api/enquiry`. The server validates and
 * sanitises, builds the canonical `bolagio.website-enquiry.v1` payload and
 * delivers it to the BoLaGio n8n instance server to server, with a bearer token
 * the browser never sees. Success is only ever reported on 2xx plus
 * `{"accepted": true, "id": <the enquiry id>}` — the same rule as Galerie 26
 * (lib/gallery/enquiry.ts), whose acknowledgement reader is reused. The gallery
 * schema is a different one and is never mixed with this one.
 *
 * Validation is deliberately no stricter than the forms' own: a field the form
 * accepted and the server would refuse is a guest told "failed" for nothing.
 * Optional fields that are malformed are dropped, not refused.
 *
 * Ledger first: a valid enquiry is recorded in `bolagio_enquiries` before n8n
 * is called (lib/enquiry/ledger.ts); the visitor then sees its ENQ- reference.
 * Without the ledger (not configured, schema not deployed, an error) the n8n
 * path runs exactly as before. "Received" still means n8n accepted it.
 *
 * Pure: no I/O, no environment reads. The route supplies time, ids, units,
 * the ledger recorder and the delivery function. Contract: docs/website-enquiry.md.
 * ══════════════════════════════════════════════════════════════════════════
 */
import type { DeliveryFailure, DeliveryResult, ErrorCategory } from '@/lib/gallery/enquiry';
import type { EnquiryRecordInput } from '@/lib/platform/schema';
import { plain, summaryLine, type LedgerOutcome, type LedgerRecorder } from '@/lib/enquiry/ledger';
import type { EnquiryNotifyVia } from '@/lib/enquiry/notify-via';

export const WEBSITE_ENQUIRY_SCHEMA = 'bolagio.website-enquiry.v1';

export const ENQUIRY_KINDS = [
  'booking-request',
  'waitlist',
  'stay-enquiry',
  'rental-enquiry',
  'business-enquiry',
  'appointment-request',
  'message',
] as const;
export type EnquiryKind = (typeof ENQUIRY_KINDS)[number];

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** The general question form's own minimum (components/contact/general-question-form.tsx). */
export const MIN_MESSAGE = 10;
const DUPLICATE_WINDOW_MS = 10 * 60_000;

export interface ResolvedResidence {
  slug: string;
  name: string;
  nameEn: string;
  kind: 'apartment' | 'commercial';
  status: string;
}

export interface WebsiteEnquiryPayload {
  schema: typeof WEBSITE_ENQUIRY_SCHEMA;
  id: string;
  kind: EnquiryKind;
  receivedAt: string;
  environment: string;
  /** true everywhere except production: the receiver prefixes [TEST] and never writes to a guest. */
  test: boolean;
  /** SHA-256 of kind, e-mail, residence, dates, message and the UTC day — the same for an identical re-send that day. */
  dedupeKey: string;
  locale: 'de' | 'en';
  contact: { name: string; email: string; phone: string | null; message: string | null };
  residence: ResolvedResidence | null;
  stay: { arrival: string | null; departure: string | null; nights: number | null; guests: number | null; bedroomPackage: string | null } | null;
  tenancy: {
    interest: string | null;
    partyType: string | null;
    company: string | null;
    desiredStart: string | null;
    timing: string | null;
    expectedDuration: string | null;
    request: string | null;
  } | null;
  /** A stated preference only — no payment is taken on any enquiry path. */
  payment: { preferredMethod: string | null; captured: false } | null;
  source: string | null;
}

export type WebsiteEnquiryOutcome =
  | { status: 'delivered'; reference: string; httpStatus: 200 }
  | { status: 'duplicate'; reference: string; httpStatus: 200 }
  | { status: 'invalid'; fields: string[]; httpStatus: 422 }
  | { status: 'not_configured'; httpStatus: 503 }
  | { status: 'delivery_failed'; httpStatus: 502; reason: DeliveryFailure; upstreamStatus?: number; cause?: ErrorCategory };

export interface WebsiteEnquiryDeps {
  resolveResidence: (slug: string) => ResolvedResidence | null;
  deliver: ((payload: WebsiteEnquiryPayload) => Promise<DeliveryResult>) | null;
  environment: string;
  now: () => Date;
  newId: () => string;
  seen: Map<string, { reference: string; until: number; accepted: boolean }>;
  /**
   * The enquiry ledger (lib/enquiry/ledger.ts), called before n8n. Absent or null: n8n only, as
   * before. Recorded: the ledger id is the n8n payload id and the visitor gets the ENQ- reference.
   * Success is still reported only when n8n accepted — the ledger adds durability, not a promise.
   */
  record?: LedgerRecorder | null;
  /**
   * BOLAGIO_ENQUIRY_NOTIFY_VIA (lib/enquiry/notify-via.ts). Default 'n8n'. With 'app' and a recorded
   * ledger row, n8n is not called: the application sender mails the guest and the team.
   */
  notifyVia?: EnquiryNotifyVia;
}

/* ── Sanitising ─────────────────────────────────────────────────────────── */

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** One line of text: control characters removed, whitespace collapsed, capped. */
export function line(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
}

/** Free text: line breaks kept (at most two in a row), other control characters removed, capped. */
export function text(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const s = v
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return s ? s.slice(0, max) : null;
}

/** A machine value from a fixed vocabulary (`long-term-residential`, `two_bedroom`, …). */
function token(v: unknown, max = 40): string | null {
  return typeof v === 'string' && /^[a-z0-9][a-z0-9_-]*$/.test(v) && v.length <= max ? v : null;
}

function isoDate(v: unknown): string | null {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v;
}

function int(v: unknown, min: number, max: number): number | null {
  const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max ? n : null;
}

/** Digits, spaces and + ( ) / . - only; anything else means it is not a phone number. */
function phone(v: unknown): string | null {
  const s = line(v, 40);
  return s && /^[0-9+()/.\s-]{5,40}$/.test(s) && /\d{4}/.test(s.replace(/\D/g, '')) ? s : null;
}

/* ── Normalising one submission ─────────────────────────────────────────── */

export type Normalised = { ok: true; value: Omit<WebsiteEnquiryPayload, 'schema' | 'id' | 'receivedAt' | 'environment' | 'test' | 'dedupeKey'> } | { ok: false; fields: string[] };

export function normalise(body: Record<string, unknown>, resolveResidence: WebsiteEnquiryDeps['resolveResidence']): Normalised {
  const fields: string[] = [];
  const kind = ENQUIRY_KINDS.find((k) => k === body.kind);
  if (!kind) fields.push('kind');

  // The forms put the person under `contact` or `guest`.
  const person = rec(body.contact) ?? rec(body.guest) ?? {};
  const first = line(person.firstName, 60);
  const last = line(person.lastName, 60);
  const name = line(person.name, 120) ?? line([first, last].filter(Boolean).join(' '), 120);
  if (!name || name.length < 2) fields.push('name');
  const emailRaw = line(person.email, 254);
  const email = emailRaw && EMAIL_PATTERN.test(emailRaw) ? emailRaw : null;
  if (!email) fields.push('email');
  const message = text(person.message, 4000);
  if (kind === 'message' && (!message || message.length < MIN_MESSAGE)) fields.push('message');
  const locale = person.locale === 'en' ? 'en' : 'de';

  if (fields.length || !kind || !name || !email) return { ok: false, fields };

  const unit = rec(body.apartment) ?? rec(body.unit);
  const slug = unit ? token(unit.slug, 80) : null;
  const residence = slug ? resolveResidence(slug) : null;

  const stayIn = rec(body.stay);
  const stay = stayIn
    ? {
        arrival: isoDate(stayIn.arrival),
        departure: isoDate(stayIn.departure),
        nights: int(stayIn.nights, 1, 365),
        guests: int(stayIn.guests, 1, 20),
        bedroomPackage: token(stayIn.bedroomPackage),
      }
    : null;
  // A departure on or before the arrival is not a stay: keep both out rather than mislead.
  if (stay && stay.arrival && stay.departure && stay.departure <= stay.arrival) {
    stay.arrival = null;
    stay.departure = null;
    stay.nights = null;
  }

  const t = rec(body.tenancy);
  const tenancy = t
    ? {
        interest: token(t.interest),
        partyType: token(t.partyType),
        company: line(t.company, 160),
        desiredStart: isoDate(t.desiredStart),
        timing: token(t.timing),
        expectedDuration: token(t.expectedDuration),
        request: token(t.request),
      }
    : null;

  const p = rec(body.payment);
  const payment = p ? { preferredMethod: token(p.preferredMethod, 30), captured: false as const } : null;

  return {
    ok: true,
    value: {
      kind,
      locale,
      contact: { name, email, phone: phone(person.phone), message },
      residence,
      stay,
      tenancy,
      payment,
      source: token(rec(body.meta)?.source, 60),
    },
  };
}

async function sha256(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Identical content from the same person on the same UTC day. */
/**
 * Same enquiry, same environment, same UTC day → same key. The environment is part of the key:
 * staging and production share the n8n workflow and its Data Table, and a staging test must
 * never make an identical production enquiry look like a duplicate (no e-mail, yet a
 * confirmation for the guest).
 */
export function dedupeKey(v: Extract<Normalised, { ok: true }>['value'], now: Date, environment: string): Promise<string> {
  return sha256(
    [
      environment,
      v.kind,
      v.contact.email.toLowerCase(),
      v.residence?.slug ?? '-',
      v.stay?.arrival ?? '-',
      v.stay?.departure ?? '-',
      v.tenancy?.request ?? '-',
      v.contact.message ?? '',
      now.toISOString().slice(0, 10),
    ].join('\u0000')
  );
}

/* ── The ledger record ──────────────────────────────────────────────────── */

type Value = Extract<Normalised, { ok: true }>['value'];

/** Normalised fields only — no HTML, no rendered text; the column holds data, not a message. */
export function ledgerInput(v: Value, key: string, environment: string, correlationId: string, notifyVia: EnquiryNotifyVia = 'n8n'): EnquiryRecordInput {
  const stay = v.stay;
  const t = v.tenancy;
  return {
    division: 'residences',
    kind: v.kind,
    name: v.contact.name,
    email: v.contact.email,
    locale: v.locale,
    phone: v.contact.phone,
    details: {
      environment,
      test: environment !== 'production',
      residence: v.residence ? { slug: v.residence.slug, name: v.residence.name, kind: v.residence.kind } : null,
      stay,
      tenancy: t ? { ...t, company: plain(t.company) } : null,
      payment: v.payment,
      source: v.source,
      message: plain(v.contact.message),
      // Read by bolagio_enquiry_record: 'n8n' records both deliveries skipped (n8n mails the team).
      notify_via: notifyVia,
    },
    summary: summaryLine([
      v.kind,
      v.residence?.name,
      stay?.arrival && stay.departure ? `${stay.arrival} → ${stay.departure}` : null,
      stay?.guests ? `${stay.guests} Gäste` : null,
      t?.request,
      plain(t?.company),
    ]),
    correlation_id: correlationId,
    // Same enquiry, same environment, same UTC day → same key (dedupeKey() includes both).
    dedupe_key: `residences:v1:${key}`,
  };
}

/* ── One enquiry ────────────────────────────────────────────────────────── */

export async function handleWebsiteEnquiry(body: Record<string, unknown>, deps: WebsiteEnquiryDeps): Promise<WebsiteEnquiryOutcome> {
  const n = normalise(body, deps.resolveResidence);
  if (!n.ok) return { status: 'invalid', fields: n.fields, httpStatus: 422 };

  const now = deps.now();
  const key = await dedupeKey(n.value, now, deps.environment);
  const t = now.getTime();
  deps.seen.forEach((v, k) => { if (v.until <= t) deps.seen.delete(k); });
  const earlier = deps.seen.get(key);
  // Already accepted (double click, back-and-resend): answer as before, send nothing.
  if (earlier?.accepted) return { status: 'duplicate', reference: earlier.reference, httpStatus: 200 };

  // Ledger first: the lead is durable before n8n is asked. Never throws (lib/enquiry/ledger.ts).
  let ledger: LedgerOutcome | null = null;
  if (deps.record) {
    try {
      ledger = await deps.record(ledgerInput(n.value, key, deps.environment, deps.newId(), deps.notifyVia ?? 'n8n'));
    } catch {
      ledger = { state: 'failed', code: 'other' };
    }
  }
  const recorded = ledger?.state === 'recorded' ? ledger : null;

  // notify via the application: the ledger holds the lead and its two queued deliveries, so
  // n8n is not called (no second staff email). Without a ledger row n8n remains the fallback.
  if (recorded && deps.notifyVia === 'app') {
    deps.seen.set(key, { reference: recorded.reference, until: t + DUPLICATE_WINDOW_MS, accepted: true });
    return { status: recorded.created ? 'delivered' : 'duplicate', reference: recorded.reference, httpStatus: 200 };
  }

  if (!deps.deliver) return { status: 'not_configured', httpStatus: 503 };

  // After a failure the same id is sent again, so the receiver can recognise a delivery
  // that did arrive but answered too late. With the ledger the id is the ledger's, stable
  // across server instances.
  const id = recorded?.enquiryId ?? (earlier && !earlier.reference.startsWith('ENQ-') ? earlier.reference : null) ?? deps.newId();
  const reference = recorded?.reference ?? earlier?.reference ?? id;

  const payload: WebsiteEnquiryPayload = {
    schema: WEBSITE_ENQUIRY_SCHEMA,
    id,
    receivedAt: now.toISOString(),
    environment: deps.environment,
    test: deps.environment !== 'production',
    dedupeKey: key,
    ...n.value,
  };

  let result: DeliveryResult;
  try {
    result = await deps.deliver(payload);
  } catch {
    result = { accepted: false, reason: 'network' };
  }
  if (!result.accepted) {
    deps.seen.set(key, { reference, until: t + DUPLICATE_WINDOW_MS, accepted: false });
    return {
      status: 'delivery_failed',
      httpStatus: 502,
      reason: result.reason,
      ...(result.httpStatus ? { upstreamStatus: result.httpStatus } : {}),
      ...(result.cause ? { cause: result.cause } : {}),
    };
  }
  deps.seen.set(key, { reference, until: t + DUPLICATE_WINDOW_MS, accepted: true });
  return { status: recorded && !recorded.created ? 'duplicate' : 'delivered', reference, httpStatus: 200 };
}
