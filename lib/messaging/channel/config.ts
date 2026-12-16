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
 *   CHANNEL_MESSAGING_ENABLED_SINCE    ISO timestamp of the moment messaging was switched
 *                                      on. Required: without it nothing runs. It stops a
 *                                      first enablement from sending a backlog of welcomes
 *                                      and thank-yous (bolagio_plan_channel_messages).
 *   CHANNEL_ACCESS_INSTRUCTIONS        Worker SECRET. JSON keyed by the Beds24 ROOM id:
 *                                      { "731147": { "de": "…", "en": "…" }, "731146": {…} }
 *                                      The key-box position and code for the check-in
 *                                      message. Keyed by room id — the identity that is
 *                                      verified against Beds24 before sending — never by a
 *                                      slug or name, and with no fallback: a room without
 *                                      its own entry gets NO access message and an urgent
 *                                      alert. Never logged, never stored in the database.
 *   CHANNEL_PARKING_INSTRUCTIONS       Optional JSON, same shape, owner-verified text.
 *
 * Every parse is defensive: a malformed value means "not configured", which
 * makes the affected message fail safe (not sent) instead of sending garbage.
 */

import type { Bilingual } from '@/lib/messaging/channel/templates';
import { PORTFOLIO } from '@/lib/booking/property-config';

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

/** ISO timestamp, or null when unset or unparseable (→ messaging does not run). */
export function channelMessagingEnabledSince(env: Env = process.env): string | null {
  const raw = env.CHANNEL_MESSAGING_ENABLED_SINCE?.trim();
  if (!raw || !/^\d{4}-\d{2}-\d{2}T/.test(raw)) return null;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

const ROOM_ID = /^\d{1,12}$/;

function parseBilingualMap(raw: string | undefined): Record<string, Bilingual> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, Bilingual> = {};
    for (const [roomId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!ROOM_ID.test(roomId) || !value || typeof value !== 'object') continue;
      const v = value as Record<string, unknown>;
      if (typeof v.de === 'string' && typeof v.en === 'string' && v.de.trim() && v.en.trim()) {
        out[roomId] = { de: v.de.trim().slice(0, 1500), en: v.en.trim().slice(0, 1500) };
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** Exact Beds24 room id lookup. No fallback, no default, no other room. */
export function accessInstructionsFor(roomId: string, env: Env = process.env): Bilingual | undefined {
  if (!ROOM_ID.test(roomId)) return undefined;
  const map = parseBilingualMap(env.CHANNEL_ACCESS_INSTRUCTIONS);
  return Object.prototype.hasOwnProperty.call(map, roomId) ? map[roomId] : undefined;
}

export function parkingInstructionsFor(roomId: string, env: Env = process.env): Bilingual | undefined {
  if (!ROOM_ID.test(roomId)) return undefined;
  const map = parseBilingualMap(env.CHANNEL_PARKING_INSTRUCTIONS);
  return Object.prototype.hasOwnProperty.call(map, roomId) ? map[roomId] : undefined;
}

/**
 * Which configured Beds24 rooms have access instructions — ids only, never
 * the text. For the readiness check and the System page.
 */
export function accessInstructionRooms(env: Env = process.env): string[] {
  return Object.keys(parseBilingualMap(env.CHANNEL_ACCESS_INSTRUCTIONS)).sort();
}

/**
 * The Beds24 rooms channel messages may EVER be sent for, room id → property id.
 *
 * Beds24 cannot restrict an API token to properties, so the restriction lives
 * here. The base is the verified mapping in lib/booking/property-config.ts
 * (active units only). CHANNEL_MESSAGING_ROOMS ("354659:731147,354658:731146")
 * can only NARROW it — a pair that is not in the verified mapping is ignored,
 * and an empty or malformed value leaves the verified set unchanged.
 */
export function channelMessagingRoomAllowlist(env: Env = process.env): Map<string, string> {
  const verified = new Map<string, string>();
  for (const p of PORTFOLIO) {
    if (p.status === 'active' && p.beds24) verified.set(p.beds24.roomId, p.beds24.propertyId);
  }
  const raw = (env.CHANNEL_MESSAGING_ROOMS ?? '').trim();
  if (!raw) return verified;
  const narrowed = new Map<string, string>();
  for (const pair of raw.split(',')) {
    const [prop, room] = pair.trim().split(':');
    if (room && prop && verified.get(room) === prop) narrowed.set(room, prop);
  }
  return narrowed;
}
