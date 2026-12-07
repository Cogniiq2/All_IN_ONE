import { NextResponse } from 'next/server';
import { appEnvironment } from '@/lib/config/environment';
import { clientKey, rateLimit, readJson } from '@/lib/booking/http';
import { sign } from '@/lib/n8n/signing';
import { artworkUrl, findArtist, findPublicArtwork } from '@/lib/gallery/catalogue';
import { findDemoArtwork, DEMO_ARTIST } from '@/lib/gallery/demo';
import { handleEnquiry, type EnquiryPayload, type ResolvedArtwork } from '@/lib/gallery/enquiry';
import type { Artwork } from '@/lib/gallery/schema';

/**
 * POST /api/gallery/enquiry — Galerie 26 purchase and general enquiries.
 *
 *   { artworkId?: "g26-001", name, email, phone?, message?, locale, website (honeypot), preview? }
 *
 * Delivery: POST of the `galerie-26.enquiry.v1` payload to
 * GALLERY_ENQUIRY_WEBHOOK_URL (HTTPS), signed with
 * GALLERY_ENQUIRY_WEBHOOK_SECRET when set (headers x-bolagio-timestamp and
 * x-bolagio-signature: v1=<hmac-sha256 of "v1:<ts>:<body>">). Without a URL
 * the endpoint answers 503 `not_configured` — it never pretends to deliver.
 * See docs/gallery-enquiry.md.
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const seen = new Map<string, { reference: string; until: number }>();

function resolved(a: Artwork, artistName: string | null, url: string): ResolvedArtwork {
  return {
    id: a.id,
    title: a.title ?? a.id,
    artist: artistName,
    displayOrder: a.displayOrder,
    url,
    availability: a.availability,
    price: { display: a.priceDisplay, cents: a.priceCents, currency: 'EUR', note: a.priceNote?.de ?? null },
  };
}

async function deliver(payload: EnquiryPayload): Promise<boolean> {
  const url = process.env.GALLERY_ENQUIRY_WEBHOOK_URL?.trim();
  if (!url || !url.startsWith('https://')) return false;
  const body = JSON.stringify(payload);
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-galerie-26-schema': payload.schema };
  const secret = process.env.GALLERY_ENQUIRY_WEBHOOK_SECRET?.trim();
  if (secret) {
    const ts = String(Math.floor(Date.now() / 1000));
    headers['x-bolagio-timestamp'] = ts;
    headers['x-bolagio-signature'] = `v1=${await sign(secret, ts, body)}`;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const res = await fetch(url, { method: 'POST', headers, body, signal: controller.signal, cache: 'no-store' });
    return res.ok;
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

  const configured = Boolean(process.env.GALLERY_ENQUIRY_WEBHOOK_URL?.trim().startsWith('https://'));
  const outcome = await handleEnquiry(body, {
    resolve: (id, preview) => {
      if (preview) {
        const d = findDemoArtwork(id);
        return d ? resolved(d, DEMO_ARTIST.name, `/gallery/vorschau/werke/${d.id}`) : null;
      }
      const a = findPublicArtwork(id);
      return a ? resolved(a, findArtist(a.artistId)?.name ?? null, artworkUrl(a.id)) : null;
    },
    deliver: configured ? deliver : null,
    environment: appEnvironment(),
    now: () => new Date(),
    newId: () => crypto.randomUUID(),
    seen,
  });

  // One line per enquiry, no personal data.
  console.info(JSON.stringify({ scope: 'gallery', event: 'enquiry', outcome: outcome.status, artworkId: typeof body.artworkId === 'string' ? body.artworkId.slice(0, 20) : null, durationMs: Date.now() - started }));

  const { httpStatus, ...json } = outcome;
  return NextResponse.json(json, { status: httpStatus, headers: { 'Cache-Control': 'no-store' } });
}
