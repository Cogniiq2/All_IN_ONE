#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════════
# The whole website on this computer, for review. Nothing is published.
#
#   ./scripts/local-preview.sh               build, then serve http://127.0.0.1:8787
#   ./scripts/local-preview.sh --no-build    serve the last build again
#
# It runs the real Worker with the sealed `env.preview` block of wrangler.jsonc:
# mock Beds24, demonstration data, direct booking off, and an outbound guard that
# refuses every host but localhost (lib/platform/preview-sandbox.ts). It needs no
# account, key or database, and it does not read .dev.vars.
# ════════════════════════════════════════════════════════════════════════════
set -euo pipefail
cd "$(dirname "$0")/.."
PORT="${PORT:-8787}"
fail() { echo "  ✗ $*" >&2; exit 1; }

[[ -d node_modules ]] || fail "run 'npm ci' first"
for v in NEXT_PUBLIC_TURNSTILE_SITE_KEY NEXT_PUBLIC_SUPABASE_URL; do
  [[ -z "${!v:-}" ]] || fail "$v is set in this shell; unset it, the build would inline it"
done
for f in .env .env.local .env.production .env.production.local; do
  [[ ! -f "$f" ]] || fail "$f exists; move it aside, a preview build must not read real settings"
done

if [[ "${1:-}" != "--no-build" ]]; then
  echo "Building (about two minutes) …"
  LOG="$(mktemp)"
  NEXT_TELEMETRY_DISABLED=1 npx opennextjs-cloudflare build >"$LOG" 2>&1 || { tail -30 "$LOG"; fail "build failed ($LOG)"; }
fi
[[ -f .open-next/worker.js ]] || fail "nothing built yet; run without --no-build"

VARS="$(mktemp)"
trap 'rm -f "$VARS"' EXIT
PASSWORD="review-$(node -p 'require("crypto").randomBytes(8).toString("hex")')"
cat >"$VARS" <<EOF
ADMIN_PREVIEW_DEMO=true
ADMIN_PREVIEW_EMAIL=review@example.invalid
ADMIN_PREVIEW_PASSWORD=$PASSWORD
EOF

B="http://127.0.0.1:$PORT"
cat <<EOF

  Homepage               $B/
  Schulstraße flight     $B/schulstrasse
  Apartments             $B/apartments/schulstrasse-i   $B/apartments/schulstrasse-ii
  Galerie 26             $B/gallery
  Milan Marin, archive   $B/gallery/milan-marin   $B/gallery/milan-marin/archiv
  Atelier                $B/atelier
  Control                $B/admin
      sign in with       review@example.invalid   $PASSWORD

  Stop with Ctrl-C.

EOF
WRANGLER_SEND_METRICS=false npx wrangler dev --env preview --local --ip 127.0.0.1 --port "$PORT" --env-file "$VARS"
