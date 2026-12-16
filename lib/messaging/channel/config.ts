/**
 * Channel guest messaging — configuration, read from the environment.
 *
 *   CHANNEL_MESSAGING_ENABLED          'true' to run at all. Anything else: off.
 *   CHANNEL_MESSAGING_SOURCES          comma list of reservation sources to message.
 *                                      Default 'airbnb'. Allowed: airbnb, booking_com.
 *   CHANNEL_MESSAGING_TEST_BOOKING_IDS comma list of Beds24 booking ids. On any
 *                                      environment other than production, ONLY these
 *                                      bookings are messaged; every other claimed row is
 *                                      settled as `skipped` (never sent to a real guest).
 *   CHANNEL_ACCESS_INSTRUCTIONS        Worker SECRET. JSON:
 *                                      { "<unit-slug>": { "de": "…", "en": "…" } }
 *                                      The key-box position and code for the check-in
 *                                      message. Never logged, never stored in the database.
 *   CHANNEL_PARKING_INSTRUCTIONS       Optional JSON, same shape, owner-verified text.
 *
 * Every parse is defensive: a malformed value means "not configured", which
 * makes the affected message fail safe (not sent) instead of sending garbage.
 */

import type { Bilingual } from '@/lib/messaging/channel/templates';

export type ChannelSource = 'airbnb' | 'booking_com';
const ALLOWED_SOURCES: readonly ChannelSource[] = ['airbnb', 'booking_com'];

type Env = Readonly<Record<string, string | undefined>>;

export function channelMessagingEnabled(env: Env = process.env): boolean {
  return env.CHANNEL_MESSAGING_ENABLED === 'true';
}

export function channelMessagingSources(env: Env = process.env): ChannelSource[] {
  const raw = (env.CHANNEL_MESSAGING_SOURCES ?? 'airbnb').split(',').map((s) => s.trim()).filter(Boolean);
  const out = raw.filter((s): s is ChannelSource => (ALLOWED_SOURCES as readonly string[]).includes(s));
  return Array.from(new Set(out));
}

export function channelTestBookingIds(env: Env = process.env): Set<string> {
  return new Set((env.CHANNEL_MESSAGING_TEST_BOOKING_IDS ?? '').split(',').map((s) => s.trim()).filter((s) => /^\d{1,12}$/.test(s)));
}

function parseBilingualMap(raw: string | undefined): Record<string, Bilingual> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, Bilingual> = {};
    for (const [slug, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!/^[a-z0-9-]{2,64}$/.test(slug) || !value || typeof value !== 'object') continue;
      const v = value as Record<string, unknown>;
      if (typeof v.de === 'string' && typeof v.en === 'string' && v.de.trim() && v.en.trim()) {
        out[slug] = { de: v.de.trim().slice(0, 1500), en: v.en.trim().slice(0, 1500) };
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function accessInstructionsFor(slug: string, env: Env = process.env): Bilingual | undefined {
  return parseBilingualMap(env.CHANNEL_ACCESS_INSTRUCTIONS)[slug];
}

export function parkingInstructionsFor(slug: string, env: Env = process.env): Bilingual | undefined {
  return parseBilingualMap(env.CHANNEL_PARKING_INSTRUCTIONS)[slug];
}
