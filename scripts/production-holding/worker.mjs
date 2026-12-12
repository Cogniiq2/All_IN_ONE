/**
 * Holding version for the production Worker `bolagio` — deployed ONCE, before the first real
 * release, only so Cloudflare unlocks the Worker's variable/secret settings (a Worker without
 * a version cannot be configured). It serves nothing: no domain, no workers.dev address, 503
 * with noindex for any request that might still reach it.
 *
 * Never deploy this again once the site is live — it would replace the site.
 * The real release: bash scripts/deploy-production.sh <commit> (docs/release/2026-12-12-production-launch.md).
 */
export default {
  async fetch() {
    return new Response('BoLaGio — in Vorbereitung.\n', {
      status: 503,
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        'retry-after': '3600',
        'x-robots-tag': 'noindex, nofollow',
      },
    });
  },
};
