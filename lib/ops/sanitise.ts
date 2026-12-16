/**
 * ══════════════════════════════════════════════════════════════════════════
 * ERROR TEXT SANITISER — the only door error text passes through on its way
 * into an operational event, an incident, a heartbeat or an n8n payload.
 *
 * Operational events are kept for 180 days, read in Control, summarised in
 * digests and (as aggregates) handed to n8n. None of those places is a home
 * for a guest's email address, an IBAN, a card number or a key. Provider
 * SDK errors routinely contain all of them ("No such customer: jane@…",
 * "Invalid API Key provided: sk_live_…", a request URL with `?token=`).
 *
 * So every free-text error is reduced here, at write time, to something an
 * operator can act on and nothing else:
 *
 *   e-mail addresses                 → [email]
 *   JWTs (three base64url segments)  → [jwt]
 *   Bearer / Basic credentials       → Bearer [redacted]
 *   provider keys and secrets        → [secret]   sk_ rk_ pk_ whsec_ re_ …
 *   URL query strings and fragments  → ?[query]   (the path is kept)
 *   IBAN-shaped strings              → [iban]
 *   card-shaped digit runs (13–19)   → [number]
 *   long digit runs (≥ 9)            → [number]   phone numbers, account ids
 *   control characters               → space
 *
 * then collapsed and capped at 500 characters. Pure, no imports — safe in
 * the edge middleware, the Worker's scheduled handler and a test.
 *
 * It is deliberately greedy. Losing a useful digit from an error message
 * costs an operator a click into the provider dashboard; keeping a card
 * number costs a reportable incident.
 * ══════════════════════════════════════════════════════════════════════════
 */

export const MAX_ERROR_DETAIL = 500;

type Replacement = string | ((match: string, ...groups: string[]) => string);

/** A digit run is personal-data-shaped when it carries ≥ 9 digits and is not a date or a time. */
function longNumber(match: string): string {
  const digits = match.replace(/\D/g, '').length;
  if (digits < 9) return match;
  // A date, optionally followed by an hour (the digit run stops at the ':' of "12:00").
  if (/^\d{4}-\d{2}-\d{2}([ T]\d{2}([:.]\d{2})?)?$/.test(match.trim())) return match;
  return '[number]';
}

const RULES: ReadonlyArray<readonly [RegExp, Replacement]> = [
  // JWTs first: they contain dots and would otherwise be half-eaten by the URL rule.
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, '[jwt]'],
  // Authorization header values, wherever they appear.
  [/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '$1 [redacted]'],
  // Provider keys: Stripe (sk_, rk_, pk_, whsec_, acct_ is an id and kept), Resend (re_), generic api keys.
  [/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{6,}/g, '[secret]'],
  [/\bwhsec_[A-Za-z0-9+/=]{6,}/g, '[secret]'],
  [/\bre_[A-Za-z0-9_]{8,}/g, '[secret]'],
  [/\b(?:api[_-]?key|secret|password|passwd|token)\s*[=:]\s*["']?[^\s"'&,;]{4,}/gi, '[secret]'],
  // URLs: keep scheme, host and path; drop the query string and fragment.
  [/(\bhttps?:\/\/[^\s?#"'<>]*)[?#][^\s"'<>]*/gi, '$1?[query]'],
  // E-mail addresses.
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]'],
  // IBAN: two letters, two check digits, 11–30 alphanumerics, optionally grouped by spaces.
  [/\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b/g, '[iban]'],
  // Card-shaped: 13–19 digits, optionally grouped by spaces or dashes.
  [/\b\d(?:[ -]?\d){12,18}\b/g, '[number]'],
  // Any other long digit run: phone numbers, bank account numbers.
  [/\+?\d[\d ./-]{7,}\d/g, longNumber],
];

/**
 * Reduce any thrown value or message to a safe, bounded string.
 *
 * Accepts what a `catch` gives you: an Error (its name and message are
 * used, never its stack), a string, a provider error object with a
 * `message` or `code`, or anything else (JSON-serialised, then reduced).
 */
export function sanitiseError(value: unknown, max: number = MAX_ERROR_DETAIL): string {
  let text = describe(value);
  for (const [pattern, replacement] of RULES) {
    text = typeof replacement === 'string' ? text.replace(pattern, replacement) : text.replace(pattern, replacement);
  }
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is being removed.
  text = text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (text.length > max) text = `${text.slice(0, Math.max(0, max - 1))}…`;
  return text;
}

function describe(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.message ? `${value.name}: ${value.message}` : value.name;
  if (typeof value === 'object') {
    const v = value as { message?: unknown; code?: unknown; name?: unknown };
    if (typeof v.message === 'string') {
      const prefix = typeof v.code === 'string' ? `${v.code}: ` : typeof v.name === 'string' ? `${v.name}: ` : '';
      return prefix + v.message;
    }
    try {
      return JSON.stringify(value);
    } catch {
      return Object.prototype.toString.call(value);
    }
  }
  return String(value);
}

/**
 * A stable, machine-readable error code: upper snake case, ≤ 64 chars.
 * Anything that does not already look like one becomes `ERROR`.
 */
export function errorCode(value: unknown, fallback = 'ERROR'): string {
  const raw =
    typeof value === 'string'
      ? value
      : value && typeof value === 'object' && typeof (value as { code?: unknown }).code === 'string'
        ? (value as { code: string }).code
        : value instanceof Error
          ? value.name
          : '';
  const code = raw.trim().replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase().slice(0, 64);
  return /^[A-Z][A-Z0-9_]{1,63}$/.test(code) ? code : fallback;
}
