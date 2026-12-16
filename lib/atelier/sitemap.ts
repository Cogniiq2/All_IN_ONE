import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/content/brand';
import { ATELIER_SITE } from './content';

/**
 * Atelier sitemap entries — empty until ATELIER_SITE.announced. Edition URLs
 * are not listed here (they change with the calendar; the events page links
 * them and carries their Event markup). Checkout, success, cancelled and the
 * disabled vouchers page are never listed.
 */
export function atelierSitemapEntries(): MetadataRoute.Sitemap {
  if (!ATELIER_SITE.announced) return [];
  return [
    { url: `${SITE_URL}/atelier`, changeFrequency: 'weekly', priority: 0.8 },
    { url: `${SITE_URL}/atelier/events`, changeFrequency: 'daily', priority: 0.7 },
    { url: `${SITE_URL}/atelier/private-events`, changeFrequency: 'monthly', priority: 0.6 },
    { url: `${SITE_URL}/atelier/faq`, changeFrequency: 'monthly', priority: 0.5 },
  ];
}
