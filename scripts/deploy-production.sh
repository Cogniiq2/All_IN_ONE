#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════
# Deploy ONE reviewed commit to the production Worker `bolagio`.
#
#   bash scripts/deploy-production.sh <full-commit-sha>
#
# Run on an owner's machine (macOS/Linux, Node 20+), from a clone of the
# repository. It never deploys "whatever is checked out": it detaches onto the
# exact commit given, refuses a dirty tree, runs the checks, builds with
# OpenNext and deploys with `wrangler deploy --env production`
# (APP_ENV=production, BEDS24_MODE=live, DIRECT_BOOKING_ENABLED=false — from
# wrangler.jsonc). Then it asks for any missing enquiry secret (input hidden,
# never echoed or written to disk) and checks the live Worker.
#
# It replaces the one-time holding version (scripts/production-holding/) and keeps the
# secrets already set in the dashboard. It does not touch bolagio-staging, DNS, domains,
# payments or Beds24.
# ══════════════════════════════════════════════════════════════════════════
set -euo pipefail

COMMIT="${1:-}"
if [[ ! "$COMMIT" =~ ^[0-9a-f]{40}$ ]]; then
  echo "usage: bash scripts/deploy-production.sh <full 40-character commit sha>" >&2
  exit 2
fi

cd "$(git rev-parse --show-toplevel)"
say() { printf '\n\033[1m▸ %s\033[0m\n' "$*"; }

say "Checking out $COMMIT"
if [[ -n "$(git status --porcelain)" ]]; then
  echo "The working tree has local changes — commit or stash them first." >&2
  exit 1
fi
git fetch --quiet origin claude/bolagio-success-screens
git cat-file -e "$COMMIT^{commit}" 2>/dev/null || { echo "Commit $COMMIT not found after fetch." >&2; exit 1; }
git -c advice.detachedHead=false checkout --quiet --detach "$COMMIT"

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if (( NODE_MAJOR < 20 )); then echo "Node 20 or newer is required (found $(node -v))." >&2; exit 1; fi

say "Installing dependencies (npm ci)"
npm ci --no-audit --no-fund

say "Typecheck and unit tests"
npm run typecheck
npx vitest run --reporter=dot

say "Building the Worker (OpenNext)"
npm run cf:build

say "Cloudflare login"
if ! npx wrangler whoami >/dev/null 2>&1; then npx wrangler login; fi
npx wrangler whoami | grep -iE 'account|email' || true

say "Deploying to the production Worker \`bolagio\`"
npx wrangler deploy --env production

say "Secrets on \`bolagio\` (values are never shown)"
EXISTING="$(npx wrangler secret list --env production 2>/dev/null || echo '[]')"
has() { grep -q "\"name\": *\"$1\"" <<<"$EXISTING"; }
put_known() { # name value — a non-sensitive value fixed by the release
  if has "$1"; then echo "  ✓ $1 already set"; else printf '%s' "$2" | npx wrangler secret put "$1" --env production >/dev/null && echo "  + $1 set"; fi
}
put_hidden() { # name prompt — typed by the owner, never echoed
  if has "$1"; then echo "  ✓ $1 already set"; return; fi
  local value=''
  read -r -s -p "  $2: " value; echo
  if [[ -z "$value" ]]; then echo "  ! $1 skipped — the matching form will answer 'not configured' until it is set"; return; fi
  printf '%s' "$value" | npx wrangler secret put "$1" --env production >/dev/null && echo "  + $1 set"
  value=''
}
put_known  ENQUIRY_WEBHOOK_URL          'https://n8n-bolagio.cogniiq.co/webhook/bolagio-website-enquiry'
put_hidden ENQUIRY_WEBHOOK_TOKEN        'Website-enquiry token (the same value as in n8n Header Auth, without "Bearer ")'
put_known  GALLERY_ENQUIRY_WEBHOOK_URL  'https://n8n-bolagio.cogniiq.co/webhook/galerie-26-enquiry'
put_hidden GALLERY_ENQUIRY_WEBHOOK_TOKEN 'Galerie 26 token (the same value as on bolagio-staging)'

say "Checking the live Worker"
# wrangler.jsonc sets workers_dev:false on production (C-03): the Worker answers only on its
# custom domain. Override BOLAGIO_CHECK_BASE only for a deliberate one-off check.
BASE="${BOLAGIO_CHECK_BASE:-https://bolagio-residences.de}"
if [[ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/robots.txt")" == "000" ]]; then
  echo "  ! $BASE does not answer — is the custom domain attached to 'bolagio' (Settings → Domains & Routes)?"
fi
for path in / /apartments /gallery /contact /thank-you/message /robots.txt /sitemap.xml; do
  printf '  %-22s %s\n' "$path" "$(curl -s -o /dev/null -w '%{http_code}' "$BASE$path")"
done
echo
echo "Deployed commit $COMMIT to bolagio. Report the lines above back for verification."
