/**
 * The ticket conditions a guest accepts at checkout must be readable from
 * the checkbox. Their address is the `sales.terms_url` setting in the
 * Atelier database; without a valid one, sales stay closed (the website
 * never renders placeholder legal text).
 *
 * Accepted: a site path ("/atelier/ticketbedingungen") or an https URL.
 * Refused: protocol-relative ("//host"), any other scheme, userinfo, blanks.
 */
export function termsHref(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value || value.length > 300 || /\s/.test(value)) return null;
  if (value.startsWith('/')) return value.startsWith('//') || value.startsWith('/\\') ? null : value;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}
