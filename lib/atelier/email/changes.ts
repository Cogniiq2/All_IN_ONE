/**
 * ══════════════════════════════════════════════════════════════════════════
 * Schedule changes — what changed, and the dedupe fingerprint (fixes A-19).
 *
 * Today's dedupe key is `schedule_change:<order>:<new start>`, so a change
 * of the doors time alone — same start — collides with the previous key and
 * is silently dropped. The fingerprint covers EVERY guest-relevant field,
 * before and after, so any real change gets its own outbox row and an
 * identical re-submit still deduplicates.
 *
 * Integration (WP-A owns lib/atelier/admin-actions.ts):
 *
 *   const changes = scheduleChanges(before, after);
 *   if (changes.length && payers > 0) {
 *     dedupe_key: `schedule_change:${order.id}:${changeFingerprint(before, after)}`,
 *     note: encodeScheduleChangeNote({ message, changes }),
 *   }
 *
 * and read `title_de, title_en, theme_de, theme_en` in the `before` select.
 * Pure; import-safe anywhere.
 * ══════════════════════════════════════════════════════════════════════════
 */

export const GUEST_RELEVANT_FIELDS = ['starts_at', 'doors_at', 'ends_at', 'title_de', 'title_en', 'theme_de', 'theme_en'] as const;
export type GuestRelevantField = (typeof GUEST_RELEVANT_FIELDS)[number];
export type EditionSnapshot = Partial<Record<GuestRelevantField, string | null>>;

const TIME_FIELDS: readonly GuestRelevantField[] = ['starts_at', 'doors_at', 'ends_at'];

function norm(field: GuestRelevantField, value: string | null | undefined): string {
  if (value == null) return '';
  if (TIME_FIELDS.includes(field)) {
    const t = Date.parse(value);
    return Number.isNaN(t) ? value.trim() : new Date(t).toISOString();
  }
  return value.trim();
}

export interface ScheduleChange {
  field: GuestRelevantField;
  before: string | null;
  after: string | null;
}

/** Every guest-relevant field whose value differs (times compared as instants). */
export function scheduleChanges(before: EditionSnapshot, after: EditionSnapshot): ScheduleChange[] {
  return GUEST_RELEVANT_FIELDS.filter((f) => norm(f, before[f]) !== norm(f, after[f])).map((f) => ({
    field: f,
    before: before[f] == null || norm(f, before[f]) === '' ? null : norm(f, before[f]),
    after: after[f] == null || norm(f, after[f]) === '' ? null : norm(f, after[f]),
  }));
}

/** FNV-1a, 32 bit, hex — short and stable; not a security boundary. */
function fnv1a(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * Fingerprint of a change: both states over every guest-relevant field.
 * Two different changes never share it in practice; the same change
 * re-submitted always does.
 */
export function changeFingerprint(before: EditionSnapshot, after: EditionSnapshot): string {
  const a = GUEST_RELEVANT_FIELDS.map((f) => `${f}=${norm(f, before[f])}`).join('\u0001');
  const b = GUEST_RELEVANT_FIELDS.map((f) => `${f}=${norm(f, after[f])}`).join('\u0001');
  return `${fnv1a(`${a}\u0002${b}`)}${fnv1a(`${b}\u0002${a}`)}`;
}

/* ── The outbox note ─────────────────────────────────────────────────────── */

export interface ScheduleChangeNote {
  /** The operator's message to guests (free text, may be empty). */
  message: string;
  changes: ScheduleChange[];
}

export function encodeScheduleChangeNote(note: ScheduleChangeNote): string {
  return JSON.stringify({ v: 1, message: note.message, changes: note.changes });
}

/** Parses the structured note; a legacy plain-text note becomes `{ message, changes: [] }`. */
export function parseScheduleChangeNote(raw: string | null | undefined): ScheduleChangeNote {
  const text = (raw ?? '').trim();
  if (text.startsWith('{')) {
    try {
      const v = JSON.parse(text) as { v?: unknown; message?: unknown; changes?: unknown };
      if (v.v === 1 && Array.isArray(v.changes)) {
        const changes = v.changes
          .filter((c): c is ScheduleChange => {
            const x = c as Partial<ScheduleChange>;
            return typeof x === 'object' && x !== null && (GUEST_RELEVANT_FIELDS as readonly string[]).includes(x.field as string);
          })
          .map((c) => ({ field: c.field, before: typeof c.before === 'string' ? c.before : null, after: typeof c.after === 'string' ? c.after : null }));
        return { message: typeof v.message === 'string' ? v.message : '', changes };
      }
    } catch {
      /* not JSON — a legacy note */
    }
  }
  return { message: text, changes: [] };
}
