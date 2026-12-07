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
 * "Delivered" is reported only when the delivery endpoint answered 2xx.
 * Preview (demonstration) enquiries are validated and then deliberately not
 * delivered, and the visitor is told exactly that.
 *
 * Pure apart from the injected `deliver`, so every path is testable without
 * a network. Isolated from accommodation booking and payments: it shares no
 * table, queue, route or state with them.
 * ══════════════════════════════════════════════════════════════════════════
 */

export const ENQUIRY_SCHEMA = 'galerie-26.enquiry.v1';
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
  price: { display: 'shown' | 'on_request' | 'hidden'; cents: number | null; currency: 'EUR'; note: string | null };
}

export type EnquiryOutcome =
  | { status: 'delivered'; reference: string; httpStatus: 200 }
  | { status: 'duplicate'; reference: string; httpStatus: 200 }
  | { status: 'test'; httpStatus: 200 }
  | { status: 'ignored'; httpStatus: 200 }
  | { status: 'invalid'; fields: string[]; httpStatus: 422 }
  | { status: 'unknown_artwork'; httpStatus: 404 }
  | { status: 'not_configured'; httpStatus: 503 }
  | { status: 'delivery_failed'; httpStatus: 502 };

export interface EnquiryDeps {
  resolve: (id: string, preview: boolean) => ResolvedArtwork | null;
  /** POSTs the payload; true only for a 2xx answer. Absent: delivery is not configured. */
  deliver: ((payload: EnquiryPayload) => Promise<boolean>) | null;
  environment: string;
  now: () => Date;
  newId: () => string;
  /** Recently delivered enquiries (key → reference, expiry), to refuse sending the same one twice. */
  seen: Map<string, { reference: string; until: number }>;
}

export interface EnquiryPayload {
  schema: typeof ENQUIRY_SCHEMA;
  id: string;
  type: 'gallery-artwork-enquiry' | 'gallery-enquiry';
  intent: 'purchase' | 'interest' | 'question' | 'general';
  receivedAt: string;
  environment: string;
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
  if (earlier) return { status: 'duplicate', reference: earlier.reference, httpStatus: 200 };

  if (!deps.deliver) return { status: 'not_configured', httpStatus: 503 };

  const reference = deps.newId();
  const intent: EnquiryPayload['intent'] = !artwork
    ? 'general'
    : artwork.availability === 'available'
      ? 'purchase'
      : artwork.availability === 'reserved'
        ? 'interest'
        : 'question';
  const payload: EnquiryPayload = {
    schema: ENQUIRY_SCHEMA,
    id: reference,
    type: artwork ? 'gallery-artwork-enquiry' : 'gallery-enquiry',
    intent,
    receivedAt: deps.now().toISOString(),
    environment: deps.environment,
    nonBinding: true,
    gallery: 'Galerie 26',
    artwork,
    enquirer: { name: input.name, email: input.email, phone: input.phone, message: input.message, locale: input.locale },
  };

  let ok = false;
  try {
    ok = await deps.deliver(payload);
  } catch {
    ok = false;
  }
  if (!ok) return { status: 'delivery_failed', httpStatus: 502 };
  deps.seen.set(key, { reference, until: now + DUPLICATE_WINDOW_MS });
  return { status: 'delivered', reference, httpStatus: 200 };
}
