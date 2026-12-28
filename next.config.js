/** @type {import('next').NextConfig} */

/**
 * Route migration.
 *
 * Every destination below is a live 200 page, so no redirect points at another
 * redirect (no chains) and none points back at its own source (no loops).
 * Nothing is dumped generically on the homepage: each old URL goes to the
 * closest page that still serves the same intent.
 *
 * The five journal articles were restored at their original slugs, so those
 * URLs are served directly and are NOT redirected.
 */
const nextConfig = {
  eslint: {
    ignoreDuringBuilds: true,
  },
  experimental: {
    // Left as a runtime import for the OpenNext bundler, which resolves it
    // with the `workerd` export condition — Stripe's Worker build (fetch +
    // Web Crypto). Bundled by webpack instead, the Node build is chosen and
    // pulls in node:http / child_process, which a Worker does not have.
    //
    // `@supabase/supabase-js` is external for size: bundled by webpack it is
    // compiled once per server layer (React Server Components and SSR/route
    // handlers), i.e. twice — about 110 KiB gzip of duplicate code in a
    // Worker that must stay under the 3 MiB free-plan limit. External, the
    // OpenNext bundler includes it once.
    serverComponentsExternalPackages: ['stripe', '@supabase/supabase-js'],
    // File tracing follows the Node resolution and would copy only Stripe's
    // Node build; the Worker build must be present for the bundler to pick.
    outputFileTracingIncludes: {
      '/**': ['./node_modules/stripe/esm/**/*', './node_modules/stripe/package.json'],
    },
  },
  async redirects() {
    return [
      // NOTE: the former /admin redirect is gone. It pointed at a compiled
      // admin application that was served publicly out of public/admin. Both
      // the redirect and the compiled app have been removed, so /admin and
      // every /admin/* asset path now 404. The source is archived under
      // archive/admin-app/ and is not built or served.

      // ── Inventory ────────────────────────────────────────────────────
      // The five invented apartments have no real counterpart, so they go to
      // the apartment overview rather than being mapped onto a real unit —
      // claiming "Maison Sternplatz is now Schulstraße I" would be a new
      // false statement. The one exception is the Opernstraße unit, where the
      // street genuinely matches.
      { source: '/residences', destination: '/apartments', permanent: true },
      {
        source: '/residences/atelier-opernstrasse',
        // Points straight at the numbered slug, not at the redirect below —
        // this map stays chain-free.
        destination: '/apartments/opernstrasse-i',
        permanent: true,
      },
      { source: '/residences/:slug', destination: '/apartments', permanent: true },

      // The Opernstraße flat was carried without a numeral while it was the
      // only one on that street. It is now Opernstraße I, alongside II and III.
      {
        source: '/apartments/opernstrasse',
        destination: '/apartments/opernstrasse-i',
        permanent: true,
      },
      { source: '/collections/:path*', destination: '/apartments', permanent: true },

      // ── Audience landing pages ───────────────────────────────────────
      // Both covered the same subject as the restored business-travel article,
      // which is a closer match than the apartment list.
      {
        source: '/business-stays',
        destination: '/journal/serviced-apartments-bayreuth-geschaftsreisen',
        permanent: true,
      },
      {
        source: '/long-stay',
        destination: '/journal/serviced-apartments-bayreuth-geschaftsreisen',
        permanent: true,
      },

      // ── Reviews ──────────────────────────────────────────────────────
      // The page contained only invented guest reviews. Visitors arriving from
      // it are looking for reassurance about who we are, so About is the
      // closest honest destination.
      { source: '/reviews', destination: '/about', permanent: true },

      // ── Interim slug ─────────────────────────────────────────────────
      // A replacement article briefly existed at this slug between the rebuild
      // and the restoration of the originals. It was never deployed, but the
      // redirect costs nothing and prevents a dead link.
      {
        source: '/journal/bayreuth-und-die-festspiele',
        destination: '/journal/bayreuth-festspiele-unterkunft-guide',
        permanent: true,
      },
    ];
  },
  /**
   * Security headers for the public site.
   *
   * Deliberately no Content-Security-Policy here yet: the booking flow loads
   * the PayPal JS SDK, which in turn loads from several PayPal origins, and a
   * wrong policy breaks payment silently for some guests. A CSP for the
   * public site is a follow-up with a report-only phase first. The admin has
   * its own strict policy in the middleware.
   */
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
      {
        // Browsers ignore this over plain http, so local work is unaffected. No
        // includeSubDomains and no preload: the apex speaks for itself only.
        source: '/:path*',
        headers: [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }],
      },
      ...['/booking/:path*', '/thank-you/:path*', '/guest/:path*'].map((source) => ({
        // One guest's page: never stored by a cache, never indexed, and its
        // reference never handed to another site.
        source,
        headers: [
          { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'Referrer-Policy', value: 'same-origin' },
        ],
      })),
      {
        // Booking and internal answers are per-guest and per-moment.
        source: '/api/:path*',
        headers: [{ key: 'Cache-Control', value: 'no-store, max-age=0' }],
      },
    ];
  },
  images: {
    // NOTE: left unchanged deliberately. Enabling Next.js image optimization
    // needs to be verified against the live Netlify deployment first, and
    // deployment is out of scope for this pass. All images are now local, so
    // no remote patterns are required.
    unoptimized: true,
  },
};

module.exports = nextConfig;
