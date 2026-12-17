import { NextResponse } from 'next/server';
import { appEnvironment } from '@/lib/config/environment';
import { clientKey, rateLimit, readJson } from '@/lib/booking/http';
import { sign } from '@/lib/n8n/signing';
import { artworkUrl, findArtist, findPublicArtwork } from '@/lib/gallery/catalogue';
import { findDemoArtwork, DEMO_ARTIST } from '@/lib/gallery/demo';
import { errorCategory, handleEnquiry, readAcknowledgement, type DeliveryResult, type EnquiryPayload, type ResolvedArtwork } from '@/lib/gallery/enquiry';
import type { Artwork } from '@/lib/gallery/schema';
import { previewDeliver } from '@/lib/enquiry/preview';
import { enquiryLedger } from '@/lib/enquiry/ledger';
import { enquiryNotifyVia } from '@/lib/enquiry/notify-via';
import { isSupabaseConfigured, supabaseAdmin } from '@/lib/supabase/server';
import { TURNSTILE_ACTIONS, turnstileGate } from '@/lib/security/turnstile';

/**
 * POST /api/gallery/enquiry — Galerie 26 purchase and general enquiries.
 *
 *   { artworkId?: "g26-001", name, email, phone?, message?, locale, website (honeypot), preview? }
 *
 * Delivery (server to server only — the browser never sees the URL or a credential):
 * POST of the `galerie-26.enquiry.v2` payload to GALLERY_ENQUIRY_WEBHOOK_URL (HTTPS), authenticated by
 *   GALLERY_ENQUIRY_WEBHOOK_TOKEN   → `authorization: Bearer <token>` (n8n "Header Auth"), and/or
 *   GALLERY_ENQUIRY_WEBHOOK_SECRET  → `x-bolagio-timestamp`, `x-bolagio-signature: v1=<hmac-sha256 of "v1:<ts>:<body>">`.
 * At least one is required: a URL without a credential counts as not configured. Accepted only on
 * 2xx + {"accepted": true, "id": "<enquiry id>"}; 8 s timeout; never retried automatically.
 * Without a usable configuration the endpoint answers 503 `not_configured` — it never pretends.
 * Contract: docs/gallery-enquiry.md.
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const seen = new Map<string, { reference: string; until: number; accepted: boolean }>();
const TIMEOUT_MS = 8_000;

function resolved(a: Artwork, artistName: string | null, url: string): ResolvedArtwork {
  return {
    id: a.id,
    title: a.title ?? a.id,
    artist: artistName,
    displayOrder: a.displayOrder,
    url,
    availability: a.availability,
    price: { display: a.priceDisplay, cents: a.priceCents, currency: a.currency, note: a.priceNote?.de ?? null },
  };
}

/** The delivery configuration, or why there is none. Read per request: secrets can change without a deploy. */
function deliveryConfig(): { url: string; token: string | null; secret: string | null } | { missing: 'url' | 'https' | 'credential' } {
  const url = process.env.GALLERY_ENQUIRY_WEBHOOK_URL?.trim();
  if (!url) return { missing: 'url' };
  // HTTPS only — except a receiver on this machine during local development (scripts/gallery/enquiry-mock-receiver.mjs).
  const local = ['local', 'test'].includes(appEnvironment()) && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url);
  if (!url.startsWith('https://') && !local) return { missing: 'https' };
  const token = process.env.GALLERY_ENQUIRY_WEBHOOK_TOKEN?.trim() || null;
  const secret = process.env.GALLERY_ENQUIRY_WEBHOOK_SECRET?.trim() || null;
  if (!token && !secret) return { missing: 'credential' };
  return { url, token, secret };
}

async function deliver(payload: EnquiryPayload): Promise<DeliveryResult> {
  const config = deliveryConfig();
  if ('missing' in config) return { accepted: false, reason: 'network' };
  const body = JSON.stringify(payload);
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json',
    'x-galerie-26-schema': payload.schema,
    'x-galerie-26-enquiry-id': payload.id,
  };
  if (config.token) headers.authorization = `Bearer ${config.token}`;
  if (config.secret) {
    const ts = String(Math.floor(Date.now() / 1000));
    headers['x-bolagio-timestamp'] = ts;
    headers['x-bolagio-signature'] = `v1=${await sign(config.secret, ts, body)}`;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    // Only options the Cloudflare Workers runtime implements: workerd throws on `redirect: 'error'`
    // (TypeError before any I/O — the 11 Dec 2026 staging failure) and on `cache` (OpenNext strips it).
    // `manual` never follows a redirect; readAcknowledgement() rejects any 3xx, so the credential
    // cannot be forwarded to another host. A POST is never cached, so no cache option is needed.
    const res = await fetch(config.url, { method: 'POST', headers, body, signal: controller.signal, redirect: 'manual' });
    return await readAcknowledgement(res, payload.id);
  } catch (e) {
    const cause = errorCategory(e);
    return controller.signal.aborted || cause === 'abort' ? { accepted: false, reason: 'timeout', cause } : { accepted: false, reason: 'network', cause };
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(request: Request) {
  const started = Date.now();
  try {
    rateLimit(clientKey(request, 'gallery-enquiry'), 5, 10 * 60_000);
  } catch {
    return NextResponse.json({ status: 'rate_limited' }, { status: 429, headers: { 'Cache-Control': 'no-store' } });
  }
  let body: Record<string, unknown>;
  try {
    body = await readJson(request);
  } catch {
    return NextResponse.json({ status: 'invalid', fields: ['body'] }, { status: 400 });
  }

  // Turnstile only where TURNSTILE_SECRET_KEY is set; then fail closed (lib/security/turnstile.ts).
  const challenge = await turnstileGate(body.turnstile, { action: TURNSTILE_ACTIONS.gallery, request });
  delete body.turnstile;
  if (!challenge.ok) {
    console.info(JSON.stringify({ scope: 'gallery', event: 'enquiry', outcome: 'challenge_failed', reason: challenge.reason, durationMs: Date.now() - started }));
    return NextResponse.json({ status: 'challenge_failed' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }

  // The preview Worker never delivers or records a Galerie enquiry, whatever the body says
  // (a real artwork id included): it answers as the demonstration does ('test').
  const onPreviewWorker = appEnvironment() === 'preview';
  const config = deliveryConfig();
  const outcome = await handleEnquiry(body, {
    resolve: (id, preview) => {
      if (preview) {
        const d = findDemoArtwork(id);
        return d ? resolved(d, DEMO_ARTIST.name, `/gallery/vorschau/werke/${d.id}`) : null;
      }
      const a = findPublicArtwork(id);
      return a ? resolved(a, findArtist(a.artistId)?.name ?? null, artworkUrl(a.id)) : null;
    },
    deliver: onPreviewWorker ? previewDeliver : 'missing' in config ? null : deliver,
    environment: appEnvironment(),
    now: () => new Date(),
    newId: () => crypto.randomUUID(),
    seen: onPreviewWorker ? new Map() : seen,
    record: onPreviewWorker ? null : enquiryLedger(isSupabaseConfigured() ? supabaseAdmin() : null),
    notifyVia: enquiryNotifyVia(),
  });
  if (onPreviewWorker && (outcome.status === 'delivered' || outcome.status === 'duplicate')) {
    console.info(JSON.stringify({ scope: 'gallery', event: 'enquiry', outcome: 'preview_not_sent', durationMs: Date.now() - started }));
    return NextResponse.json({ status: 'test' }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  }

  // One line per enquiry, no personal data: outcome, work, why a delivery failed, how long it took.
  console.info(
    JSON.stringify({
      scope: 'gallery',
      event: 'enquiry',
      outcome: outcome.status,
      artworkId: typeof body.artworkId === 'string' ? body.artworkId.slice(0, 20) : null,
      ...(outcome.status === 'delivered' || outcome.status === 'duplicate' ? { reference: outcome.reference } : {}),
      ...(outcome.status === 'delivery_failed' ? { reason: outcome.reason, cause: outcome.cause ?? null, upstreamStatus: outcome.upstreamStatus ?? null } : {}),
      ...(outcome.status === 'not_configured' && 'missing' in config ? { missing: config.missing } : {}),
      durationMs: Date.now() - started,
    })
  );

  // The visitor learns the outcome, never the delivery internals.
  const json =
    outcome.status === 'delivered' || outcome.status === 'duplicate'
      ? { status: outcome.status, reference: outcome.reference }
      : outcome.status === 'invalid'
        ? { status: outcome.status, fields: outcome.fields }
        : { status: outcome.status };
  return NextResponse.json(json, { status: outcome.httpStatus, headers: { 'Cache-Control': 'no-store' } });
}
