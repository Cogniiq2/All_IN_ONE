/**
 * The fingerprint of a channel message: sha256 (hex) of its text with all
 * whitespace runs collapsed to one space and the ends trimmed — Beds24 and the
 * channel may re-wrap lines, so the comparison must not depend on them.
 *
 * The ledger stores this hash, never the text: the check-in message carries
 * the access code. Web Crypto, so it runs in the Worker and in Node alike.
 */
export function normalizeMessageText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export async function messageSha256(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(normalizeMessageText(text));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
