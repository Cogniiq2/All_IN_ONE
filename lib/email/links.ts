/**
 * Absolute links used in emails. One place, so a route rename is one edit.
 *
 * Every link is built from SITE_URL (lib/content/brand.ts): mail clients have
 * no base URL, and a relative link in an email goes nowhere. No tracking
 * parameters are ever appended.
 */
import { SITE_URL } from '@/lib/content/brand';
import { brandArt } from '@/lib/content/media';

export function absolute(path: string, base: string = SITE_URL): string {
  if (/^https:\/\//.test(path)) return path;
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

export const EMAIL_LINKS = {
  privacy: (base?: string) => absolute('/datenschutz', base),
  imprint: (base?: string) => absolute('/impressum', base),
  /** The white wordmark sits on the ink band (05 §5.2, option 1). */
  wordmark: (base?: string) => absolute(brandArt.wordmark.src, base),
  /** BoLaGio Control deep links — they require a login. */
  control: {
    enquiry: (reference: string, base?: string) => absolute(`/admin/enquiries/${encodeURIComponent(reference)}`, base),
    /** WP-C builds the Atelier order detail; until then the path is the contract. */
    atelierOrder: (orderNumber: string, base?: string) => absolute(`/admin/atelier/orders/${encodeURIComponent(orderNumber)}`, base),
    atelierEnquiries: (base?: string) => absolute('/admin/atelier/enquiries', base),
    atelierEdition: (editionId: string, base?: string) => absolute(`/admin/atelier/editions/${encodeURIComponent(editionId)}`, base),
    booking: (reference: string, base?: string) => absolute(`/admin/bookings/${encodeURIComponent(reference)}`, base),
    system: (base?: string) => absolute('/admin/system', base),
  },
} as const;
