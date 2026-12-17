/**
 * ══════════════════════════════════════════════════════════════════════════
 * GALERIE 26 — the purchase enquiry, server side.
 *
 * The browser sends only who is asking, what they wrote, and WHICH work (its
 * permanent id). Everything about the work — title, artist, availability,
 * price — is resolved here from the trusted catalogue; nothing the browser
 * says about a work is believed. The enquiry is never a purchase, payment or
 * reservation, and the payload says so.
 *
 * "Delivered" is reported only when the delivery endpoint explicitly accepted
 * THIS enquiry: HTTP 2xx with the JSON body {"accepted": true, "id": "<id>"}.
 * A bare 200 (e.g. an n8n webhook set to "respond immediately", before any
 * notification exists) is not acceptance. Preview (demonstration) enquiries
 * are validated and then deliberately not delivered, and the visitor is told
 * exactly that.
 *
 * Idempotency: every enquiry carries a unique `id`. If delivery fails and the
 * visitor sends the identical enquiry again, the SAME `id` is reused, so the
 * receiver can drop a repeat it already processed (a timed-out request may
 * have arrived). `dedupeKey` identifies identical enquiries across server
 * instances. The website itself never retries automatically.
 *
 * Pure apart from the injected `deliver`, so every path is testable without
 * a network. Isolated from accommodation booking and payments: it shares no
 * table, queue, route or state with them.
 * ══════════════════════════════════════════════════════════════════════════
 */

import type { EnquiryRecordInput } from '@/lib/platform/schema';
import { plain, summaryLine, type LedgerOutcome, type LedgerRecorder } from '@/lib/enquiry/ledger';
import type { EnquiryNotifyVia } from '@/lib/enquiry/notify-via';

export const ENQUIRY_SCHEMA = 'galerie-26.enquiry.v2';
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/;
const DUPLICATE_WINDOW_MS = 10 * 60_000;

export interface EnquiryInput {
  artworkId: string | null;
  name: string;
  email: string;
  phone: string | null;
  message: string | null;
  locale: 'de' | 'en';
  preview: boolean;
}

export interface ResolvedArtwork {
  id: string;
  title: string;
  artist: string | null;
  displayOrder: number;
  url: string;
  availability: 'available' | 'reserved' | 'sold' | 'not_for_sale';
  price: { display: 'shown' | 'on_request' | 'hidden'; cents: number | null; currency: string; note: string | null };
}

/** Why a delivery was not accepted — logged (no personal data), never shown to the visitor. */
export type DeliveryFailure = 'http_status' | 'redirect' | 'timeout' | 'network' | 'ack_missing' | 'ack_mismatch';
export type DeliveryResult = { accepted: true } | { accepted: false; reason: DeliveryFailure; httpStatus?: number; cause?: ErrorCategory };

/**
 * What kind of exception a failed delivery threw — a fixed vocabulary, so the log line can say why
 * without carrying a message that might contain a URL, a header or personal data.
 */
export type ErrorCategory =
  | 'abort'
  | 'unsupported_fetch_option'
  | 'dns'
  | 'tls'
  | 'connection'
  | 'type_error'
  | 'other';

export function errorCategory(e: unknown): ErrorCategory {
  const name = (e as { name?: unknown })?.name;
  const message = String((e as { message?: unknown })?.message ?? '');
  if (name === 'AbortError' || name === 'TimeoutError') return 'abort';
  // workerd rejects RequestInit fields it does not implement (`redirect: 'error'`, `cache` without the flag).
  if (/not implemented|Invalid redirect value|RequestInitializerDict/i.test(message)) return 'unsupported_fetch_option';
  if (/ENOTFOUND|EAI_AGAIN|DNS|resolve/i.test(message)) return 'dns';
  if (/certificate|TLS|SSL|handshake/i.test(message)) return 'tls';
  if (/ECONNREFUSED|ECONNRESET|refused|reset|socket|network connection lost|fetch failed/i.test(message)) return 'connection';
  if (name === 'TypeError') return 'type_error';
  return 'other';
}

export type EnquiryOutcome =
  | { status: 'delivered'; reference: string; httpStatus: 200 }
  | { status: 'duplicate'; reference: string; httpStatus: 200 }
  | { status: 'test'; httpStatus: 200 }
  | { status: 'ignored'; httpStatus: 200 }
  | { status: 'invalid'; fields: string[]; httpStatus: 422 }
  | { status: 'unknown_artwork'; httpStatus: 404 }
  | { status: 'not_configured'; httpStatus: 503 }
  | { status: 'delivery_failed'; httpStatus: 502; reason: DeliveryFailure; upstreamStatus?: number; cause?: ErrorCategory };

export interface EnquiryDeps {
  resolve: (id: string, preview: boolean) => ResolvedArtwork | null;
  /** POSTs the payload; accepted only on an explicit acknowledgement. Absent: delivery is not configured. */
  deliver: ((payload: EnquiryPayload) => Promise<DeliveryResult>) | null;
  environment: string;
  now: () => Date;
  newId: () => string;
  /**
   * Recent enquiries by fingerprint: the id they were given, whether the receiver accepted them, and
   * until when they count as repeats. Accepted → a repeat is answered "duplicate" and not sent again.
   * Not accepted → a repeat is sent again under the SAME id (idempotency key for the receiver).
   */
  seen: Map<string, { reference: string; until: number; accepted: boolean }>;
  /**
   * The enquiry ledger (lib/enquiry/ledger.ts), called before delivery — never for a preview.
   * Absent or null: delivery only, as before. Recorded: the ledger id is the payload id and the
   * visitor gets the ENQ- reference. "Received" still means the receiver accepted it.
   */
  record?: LedgerRecorder | null;
  /**
   * BOLAGIO_ENQUIRY_NOTIFY_VIA (lib/enquiry/notify-via.ts). Default 'n8n'. With 'app' and a recorded
   * ledger row, the receiver is not called: the application sender mails the enquirer and the team.
   */
  notifyVia?: EnquiryNotifyVia;
}

export interface EnquiryPayload {
  schema: typeof ENQUIRY_SCHEMA;
  id: string;
  type: 'gallery-artwork-enquiry' | 'gallery-enquiry';
  intent: 'purchase' | 'interest' | 'question' | 'general';
  receivedAt: string;
  environment: string;
  /** true everywhere but production: the receiver must not notify the enquirer or treat it as real. */
  test: boolean;
  /** Same value for the same enquirer, work and message — lets the receiver drop repeats across server instances. */
  dedupeKey: string;
  nonBinding: true;
  gallery: 'Galerie 26';
  artwork: ResolvedArtwork | null;
  enquirer: { name: string; email: string; phone: string | null; message: string | null; locale: 'de' | 'en' };
}

function str(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  return t.length === 0 ? null : t.slice(0, max);
}

/** Shape and plausibility only. Returns the fields that are wrong. */
export function parseEnquiry(body: Record<string, unknown>): { ok: true; value: EnquiryInput } | { ok: false; fields: string[]; spam?: boolean } {
  // The honeypot: a field no person sees. Anything in it is a bot.
  if (typeof body.website === 'string' && body.website.trim() !== '') return { ok: false, fields: [], spam: true };
  const fields: string[] = [];
  const name = str(body.name, 120);
  const email = str(body.email, 254);
  const phone = str(body.phone, 40);
  const message = typeof body.message === 'string' ? body.message.trim().slice(0, 2000) || null : null;
  const artworkId = body.artworkId === null || body.artworkId === undefined ? null : str(body.artworkId, 20);
  if (!name || name.length < 2) fields.push('name');
  if (!email || !EMAIL.test(email)) fields.push('email');
  if (phone && !/^[+()0-9\s./-]{5,40}$/.test(phone)) fields.push('phone');
  if (body.artworkId !== undefined && body.artworkId !== null && (!artworkId || !/^(g26-\d{3}|demo-\d{2})$/.test(artworkId))) fields.push('artworkId');
  if (fields.length > 0) return { ok: false, fields };
  return {
    ok: true,
    value: { artworkId, name: name!, email: email!.toLowerCase(), phone, message, locale: body.locale === 'en' ? 'en' : 'de', preview: body.preview === true },
  };
}

async function fingerprint(input: EnquiryInput): Promise<string> {
  const data = new TextEncoder().encode([input.email, input.artworkId ?? '-', input.message ?? ''].join('\u0000'));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The ledger's key: the fingerprint plus environment and UTC day. The ledger keeps keys for ever,
 * so the same question asked again on another day is a new enquiry, and a staging test never
 * makes a production enquiry look like a repeat.
 */
async function ledgerKey(input: EnquiryInput, environment: string, now: Date): Promise<string> {
  const data = new TextEncoder().encode([environment, now.toISOString().slice(0, 10), input.email, input.artworkId ?? '-', input.message ?? ''].join('\u0000'));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return `galerie:v1:${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** Normalised fields only, no HTML. `kind` is the payload type, as lib/email/templates/enquiry.ts expects. */
export async function galleryLedgerInput(
  input: EnquiryInput,
  artwork: ResolvedArtwork | null,
  type: EnquiryPayload['type'],
  intent: EnquiryPayload['intent'],
  environment: string,
  now: Date,
  correlationId: string,
  notifyVia: EnquiryNotifyVia = 'n8n',
): Promise<EnquiryRecordInput> {
  return {
    division: 'galerie',
    kind: type,
    name: input.name,
    email: input.email,
    locale: input.locale,
    phone: input.phone,
    details: {
      environment,
      test: environment !== 'production',
      intent,
      nonBinding: true,
      artwork: artwork ? { id: artwork.id, title: plain(artwork.title), artist: plain(artwork.artist), availability: artwork.availability } : null,
      message: plain(input.message),
      // Read by bolagio_enquiry_record: 'n8n' records both deliveries skipped (n8n mails the team).
      notify_via: notifyVia,
    },
    summary: summaryLine([type, intent, artwork ? plain(artwork.title) : null, artwork ? plain(artwork.artist) : null]),
    artwork_slug: artwork?.id ?? null,
    correlation_id: correlationId,
    dedupe_key: await ledgerKey(input, environment, now),
  };
}

export async function handleEnquiry(body: Record<string, unknown>, deps: EnquiryDeps): Promise<EnquiryOutcome> {
  const parsed = parseEnquiry(body);
  if (!parsed.ok) return parsed.spam ? { status: 'ignored', httpStatus: 200 } : { status: 'invalid', fields: parsed.fields, httpStatus: 422 };
  const input = parsed.value;

  let artwork: ResolvedArtwork | null = null;
  if (input.artworkId) {
    // A demonstration id is only ever valid in preview mode, a real one only outside it.
    if (input.preview !== input.artworkId.startsWith('demo-')) return { status: 'unknown_artwork', httpStatus: 404 };
    artwork = deps.resolve(input.artworkId, input.preview);
    if (!artwork) return { status: 'unknown_artwork', httpStatus: 404 };
  }

  // The preview never delivers anything to anyone.
  if (input.preview) return { status: 'test', httpStatus: 200 };

  const now = deps.now().getTime();
  deps.seen.forEach((v, k) => {
    if (v.until <= now) deps.seen.delete(k);
  });
  const key = await fingerprint(input);
  const earlier = deps.seen.get(key);
  if (earlier?.accepted) return { status: 'duplicate', reference: earlier.reference, httpStatus: 200 };

  const intent: EnquiryPayload['intent'] = !artwork
    ? 'general'
    : artwork.availability === 'available'
      ? 'purchase'
      : artwork.availability === 'reserved'
        ? 'interest'
        : 'question';
  const type: EnquiryPayload['type'] = artwork ? 'gallery-artwork-enquiry' : 'gallery-enquiry';

  // Ledger first: the lead is durable before the receiver is asked. Never throws (lib/enquiry/ledger.ts).
  let ledger: LedgerOutcome | null = null;
  if (deps.record) {
    try {
      ledger = await deps.record(await galleryLedgerInput(input, artwork, type, intent, deps.environment, deps.now(), deps.newId(), deps.notifyVia ?? 'n8n'));
    } catch {
      ledger = { state: 'failed', code: 'other' };
    }
  }
  const recorded = ledger?.state === 'recorded' ? ledger : null;

  // notify via the application: the ledger holds the lead and its two queued deliveries, so the
  // receiver is not called (no second staff email). Without a ledger row it remains the fallback.
  if (recorded && deps.notifyVia === 'app') {
    deps.seen.set(key, { reference: recorded.reference, until: now + DUPLICATE_WINDOW_MS, accepted: true });
    return { status: recorded.created ? 'delivered' : 'duplicate', reference: recorded.reference, httpStatus: 200 };
  }

  if (!deps.deliver) return { status: 'not_configured', httpStatus: 503 };

  // A resend of an enquiry whose delivery failed keeps its id: if the first attempt did reach the
  // receiver (e.g. it answered after our timeout), the receiver recognises the repeat by `id`.
  // With the ledger the id is the ledger's, stable across server instances.
  const id = recorded?.enquiryId ?? (earlier && !earlier.reference.startsWith('ENQ-') ? earlier.reference : null) ?? deps.newId();
  const reference = recorded?.reference ?? earlier?.reference ?? id;
  const payload: EnquiryPayload = {
    schema: ENQUIRY_SCHEMA,
    id,
    type,
    intent,
    receivedAt: deps.now().toISOString(),
    environment: deps.environment,
    test: deps.environment !== 'production',
    dedupeKey: key,
    nonBinding: true,
    gallery: 'Galerie 26',
    artwork,
    enquirer: { name: input.name, email: input.email, phone: input.phone, message: input.message, locale: input.locale },
  };

  let result: DeliveryResult;
  try {
    result = await deps.deliver(payload);
  } catch (e) {
    result = { accepted: false, reason: 'network', cause: errorCategory(e) };
  }
  if (!result.accepted) {
    deps.seen.set(key, { reference, until: now + DUPLICATE_WINDOW_MS, accepted: false });
    return {
      status: 'delivery_failed',
      httpStatus: 502,
      reason: result.reason,
      ...(result.httpStatus ? { upstreamStatus: result.httpStatus } : {}),
      ...(result.cause ? { cause: result.cause } : {}),
    };
  }
  deps.seen.set(key, { reference, until: now + DUPLICATE_WINDOW_MS, accepted: true });
  return { status: recorded && !recorded.created ? 'duplicate' : 'delivered', reference, httpStatus: 200 };
}

/**
 * Did the receiver accept THIS enquiry? 2xx and a JSON body {"accepted": true, "id": <the enquiry id>}.
 * Anything else is not acceptance — the visitor is never told "received" on a guess.
 */
export async function readAcknowledgement(res: Response, id: string): Promise<DeliveryResult> {
  // Redirects are never followed (they could carry the credential to another host): a 3xx is a failure.
  if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) return { accepted: false, reason: 'redirect', httpStatus: res.status || undefined };
  if (!res.ok) return { accepted: false, reason: 'http_status', httpStatus: res.status };
  let body: unknown;
  try {
    body = JSON.parse(await res.text());
  } catch {
    return { accepted: false, reason: 'ack_missing', httpStatus: res.status };
  }
  if (!body || typeof body !== 'object' || (body as { accepted?: unknown }).accepted !== true) return { accepted: false, reason: 'ack_missing', httpStatus: res.status };
  if ((body as { id?: unknown }).id !== id) return { accepted: false, reason: 'ack_mismatch', httpStatus: res.status };
  return { accepted: true };
}
