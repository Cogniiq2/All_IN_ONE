/**
 * GET /api/health/live — liveness, for anyone.
 *
 * Answers `{ ok: true, version }` when the Worker can run a route at all. It
 * reads nothing: no database, no provider, no environment value. `version` is
 * the deployed version tag (or the first 8 characters of Cloudflare's version
 * id) from the `CF_VERSION_METADATA` binding, or `unknown` where there is none
 * (I-08). Readiness — whether the dependencies are healthy — is the separate,
 * signed `/api/internal/health`.
 */

import { versionLabel } from '@/lib/ops/version';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function GET() {
  return Response.json(
    { ok: true, version: versionLabel() },
    { headers: { 'cache-control': 'no-store, max-age=0', 'x-robots-tag': 'noindex' } },
  );
}
