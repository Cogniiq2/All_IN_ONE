import { SITE_URL } from '@/lib/content/brand';

/** The permanent URL of a work — what its QR code encodes. Never derived from the title. */
export function artworkUrl(id: string): string {
  return `${SITE_URL}/gallery/werke/${id}`;
}
