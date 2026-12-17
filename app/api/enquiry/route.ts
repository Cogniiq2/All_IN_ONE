import { NextResponse } from 'next/server';
import { appEnvironment } from '@/lib/config/environment';
import { clientKey, rateLimit } from '@/lib/booking/http';
import { getRentalUnit } from '@/lib/content/apartments';
import { errorCategory, readAcknowledgement, type DeliveryResult } from '@/lib/gallery/enquiry';
import { handleWebsiteEnquiry, type ResolvedResidence, type WebsiteEnquiryPayload } from '@/lib/enquiry/website';
import { enquiryLedger } from '@/lib/enquiry/ledger';
import { PREVIEW_ENQUIRY_REFERENCE, previewDeliver } from '@/lib/enquiry/preview';
import { enquiryNotifyVia } from '@/lib/enquiry/notify-via';
import { isSupabaseConfigured, supabaseAdmin } from '@/lib/supabase/server';
import { TURNSTILE_ACTIONS, turnstileGate } from '@/lib/security/turnstile';

/**
 * POST /api/enquiry — the seven public accommodation and contact enquiries.
 *
 * The forms post their existing body plus `kind` (lib/enquiry/website.ts). Delivery is
 * server to server only: the `bolagio.website-enquiry.v1` payload goes to
 * ENQUIRY_WEBHOOK_URL (HTTPS) with `authorization: Bearer ENQUIRY_WEBHOOK_TOKEN` (n8n Header
 * Auth). Accepted only on 2xx + {"accepted": true, "id": "<enquiry id>"}; 8 s timeout;
 * redirects are never followed; never retried automatically. Without both secrets the
 * endpoint answers 503 `not_configured` — the form shows its error, never a confirmation.
 * Contract and n8n workflow: docs/website-enquiry.md, n8n/website-enquiry/.
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const seen = new Map<string, { reference: string; until: number; accepted: boolean }>();
const TIMEOUT_MS = 8_000;
const MAX_BODY_BYTES = 32 * 1024;
const NO_STORE = { 'Cache-Control': 'no-store' };

function deliveryConfig(): { url: string; token: string } | { missing: 'url' | 'https' | 'token' } {
  const url = process.env.ENQUIRY_WEBHOOK_URL?.trim();
  if (!url) return { missing: 'url' };
  const local = ['local', 'test'].includes(appEnvironment()) && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url);
  if (!url.startsWith('https://') && !local) return { missing: 'https' };
  const token = process.env.ENQUIRY_WEBHOOK_TOKEN?.trim();
  if (!token) return { missing: 'token' };
  return { url, token };
}

function residence(slug: string): ResolvedResidence | null {
  const u = getRentalUnit(slug);
  return u ? { slug: u.slug, name: u.name.de, nameEn: u.name.en, kind: u.kind === 'commercial' ? 'commercial' : 'apartment', status: u.status } : null;
}

async function deliver(payload: WebsiteEnquiryPayload): Promise<DeliveryResult> {
  const config = deliveryConfig();
  if ('missing' in config) return { accepted: false, reason: 'network' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    // Workers runtime: no `redirect: 'error'` (throws before any I/O) and no `cache` option.
    // `manual` never follows a redirect; readAcknowledgement() rejects any 3xx, so the token
    // cannot be forwarded to another host.
    const res = await fetch(config.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization: `Bearer ${config.token}`,
        'x-bolagio-schema': payload.schema,
        'x-bolagio-enquiry-id': payload.id,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
      redirect: 'manual',
    });
    return await readAcknowledgement(res, payload.id);
  } catch (e) {
    const cause = errorCategory(e);
    return controller.signal.aborted || cause === 'abort' ? { accepted: false, reason: 'timeout', cause } : { accepted: false, reason: 'network', cause };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Only this site's own pages may post here (browsers always send Origin on a POST).
 * Compared with the Host the browser addressed: behind OpenNext on Workers `request.url`
 * is not reliably the public host, the Host header is (Cloudflare sets it to the hostname
 * the visitor requested). A browser cannot forge Host and Origin to match another site.
 */
function sameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    const from = new URL(origin).host;
    const hosts = [request.headers.get('host'), request.headers.get('x-forwarded-host'), new URL(request.url).host];
    return hosts.some((h) => h?.trim().toLowerCase() === from.toLowerCase());
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  const started = Date.now();
  if (!sameOrigin(request)) return NextResponse.json({ status: 'forbidden' }, { status: 403, headers: NO_STORE });
  try {
    rateLimit(clientKey(request, 'website-enquiry'), 6, 10 * 60_000);
  } catch {
    return NextResponse.json({ status: 'rate_limited' }, { status: 429, headers: NO_STORE });
  }

  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return NextResponse.json({ status: 'too_large' }, { status: 413, headers: NO_STORE });
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ status: 'invalid', fields: ['body'] }, { status: 400, headers: NO_STORE });
  }

  // Turnstile only where TURNSTILE_SECRET_KEY is set; then fail closed (lib/security/turnstile.ts).
  const challenge = await turnstileGate(body.turnstile, { action: TURNSTILE_ACTIONS.enquiry, request });
  delete body.turnstile;
  if (!challenge.ok) {
    console.info(JSON.stringify({ scope: 'website-enquiry', outcome: 'challenge_failed', reason: challenge.reason, durationMs: Date.now() - started }));
    return NextResponse.json({ status: 'challenge_failed' }, { status: 403, headers: NO_STORE });
  }

  // The preview Worker validates the form like the real one but never delivers or records
  // anything (no n8n, no ledger, no email); the guest is told it was a preview. The network
  // itself is closed on that Worker too (lib/platform/preview-sandbox.ts).
  if (appEnvironment() === 'preview') {
    const trial = await handleWebsiteEnquiry(body, {
      resolveResidence: residence,
      deliver: previewDeliver,
      environment: 'preview',
      now: () => new Date(),
      newId: () => crypto.randomUUID(),
      seen: new Map(),
      record: null,
    });
    console.info(JSON.stringify({ scope: 'website-enquiry', outcome: trial.status === 'delivered' ? 'preview_not_sent' : trial.status, durationMs: Date.now() - started }));
    if (trial.status === 'delivered' || trial.status === 'duplicate') {
      return NextResponse.json({ status: 'preview', reference: PREVIEW_ENQUIRY_REFERENCE }, { status: 200, headers: NO_STORE });
    }
    return NextResponse.json(trial.status === 'invalid' ? { status: trial.status, fields: trial.fields } : { status: trial.status }, { status: trial.httpStatus, headers: NO_STORE });
  }

  const config = deliveryConfig();
  const outcome = await handleWebsiteEnquiry(body, {
    resolveResidence: residence,
    deliver: 'missing' in config ? null : deliver,
    environment: appEnvironment(),
    now: () => new Date(),
    newId: () => crypto.randomUUID(),
    seen,
    record: enquiryLedger(isSupabaseConfigured() ? supabaseAdmin() : null),
    notifyVia: enquiryNotifyVia(),
  });

  // One line per enquiry, no personal data.
  console.info(
    JSON.stringify({
      scope: 'website-enquiry',
      outcome: outcome.status,
      kind: typeof body.kind === 'string' ? body.kind.slice(0, 24) : null,
      ...(outcome.status === 'delivered' || outcome.status === 'duplicate' ? { reference: outcome.reference } : {}),
      ...(outcome.status === 'invalid' ? { fields: outcome.fields } : {}),
      ...(outcome.status === 'delivery_failed' ? { reason: outcome.reason, cause: outcome.cause ?? null, upstreamStatus: outcome.upstreamStatus ?? null } : {}),
      ...(outcome.status === 'not_configured' && 'missing' in config ? { missing: config.missing } : {}),
      durationMs: Date.now() - started,
    })
  );

  const json =
    outcome.status === 'delivered' || outcome.status === 'duplicate'
      ? { status: outcome.status, reference: outcome.reference }
      : outcome.status === 'invalid'
        ? { status: outcome.status, fields: outcome.fields }
        : { status: outcome.status };
  return NextResponse.json(json, { status: outcome.httpStatus, headers: NO_STORE });
}
