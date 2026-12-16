import 'server-only';
import { NextResponse } from 'next/server';
import { SITE_URL } from '@/lib/content/brand';
import { AtelierError, type AtelierErrorCode } from './types';
import { atelierConfig } from './config';

/**
 * HTTP helpers for /api/atelier/*. Deliberately the Atelier's own (not
 * lib/booking/http.ts): the two areas share no code path.
 *
 * Rate limiting is per isolate and best-effort — not the security boundary.
 * The boundaries are the SQL rules (capacity lock, server-side price) and
 * Cloudflare WAF rules in front of /api/atelier/* (docs/atelier/operations.md).
 */
const buckets = new Map<string, { count: number; resetAt: number }>();

export function atelierRateLimit(request: Request, scope: string, limit: number, windowMs: number): void {
  const ip = request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
  const key = `${scope}:${ip}`;
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    if (buckets.size > 5_000) buckets.forEach((v, k) => { if (v.resetAt <= now) buckets.delete(k); });
    return;
  }
  b.count += 1;
  if (b.count > limit) throw new AtelierError('rate_limited');
}

const STATUS: Record<AtelierErrorCode, number> = {
  sales_closed: 403,
  not_on_sale: 409,
  edition_not_found: 404,
  quantity_limit: 422,
  invalid_quantity: 422,
  capacity: 409,
  vat_not_configured: 409,
  price_not_configured: 409,
  terms_not_configured: 409,
  invalid_input: 422,
  rate_limited: 429,
  payment_unavailable: 503,
  unavailable: 503,
  challenge_failed: 403,
};

export function atelierJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

export function atelierErrorResponse(cause: unknown, scope: string): NextResponse {
  if (cause instanceof AtelierError) {
    return atelierJson({ error: cause.code, ...(cause.remaining !== undefined ? { remaining: cause.remaining } : {}) }, STATUS[cause.code]);
  }
  // Never echo the cause: it may carry database or provider detail.
  console.error(`[atelier] ${scope} failed`, cause instanceof Error ? cause.name : 'unknown');
  return atelierJson({ error: 'unavailable' }, 503);
}

/**
 * The origin used for Stripe's success/cancel URLs. Production: the canonical
 * site. Elsewhere: this request's own origin, so a staging checkout returns
 * to staging — but only an https origin (or localhost under APP_ENV=local).
 */
export function publicBaseUrl(request: Request): string {
  const env = atelierConfig().environment;
  if (env === 'production') return SITE_URL;
  const origin = new URL(request.url).origin;
  if (origin.startsWith('https://')) return origin;
  if (env === 'local' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  return SITE_URL;
}

export async function readJsonBody(request: Request, maxBytes = 8_000): Promise<Record<string, unknown>> {
  const raw = await request.text();
  if (raw.length > maxBytes) throw new AtelierError('invalid_input');
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    return parsed as Record<string, unknown>;
  } catch {
    throw new AtelierError('invalid_input');
  }
}
