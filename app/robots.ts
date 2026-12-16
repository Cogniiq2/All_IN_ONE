import { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/content/brand';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        // Nothing is disallowed here any more, deliberately.
        //
        // /admin and /coming-soon/ were both listed previously. Both are now
        // removed from the application and return 404, and a Disallow rule
        // would stop crawlers from ever seeing that 404 and dropping the URLs
        // from the index. Listing /admin also advertised the path.
        //
        // robots.txt is not access control. The admin surface is gone from
        // this application; the database permissions are the real control and
        // are handled in supabase/migrations/.
        //
        // The two entries below are about crawl budget and nothing else. The
        // booking API answers only POSTs and authenticated reads, and
        // /booking/return is a transactional page carrying a reservation
        // reference in its query string — it also sends `noindex` in its own
        // metadata, which is what actually keeps it out of an index.
        //
        // /atelier/tickets/ is the same case as /booking/return: each URL
        // carries a signed per-order token. The page sends noindex (meta and
        // X-Robots-Tag) itself; the Disallow keeps crawlers from fetching
        // token URLs at all if one ever leaks into a public place.
        disallow: ['/api/', '/booking/return', '/atelier/tickets/'],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
