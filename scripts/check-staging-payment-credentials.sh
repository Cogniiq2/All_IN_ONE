#!/usr/bin/env bash
# ══════════════════════════════════════════════════════════════════════════
# Prove the bolagio-staging payment credentials authenticate — read-only.
#
#   bash scripts/check-staging-payment-credentials.sh
#
# Run on an owner's machine (macOS/Linux, Node 20+, logged in to Cloudflare
# with `npx wrangler login`), from a clean clone of the repository.
#
# What it does:
#   1. Builds the commit staging already runs (4ac40b3, migration #15 code)
#      PLUS ONLY the read-only credential check (e9c2c46), in a temporary
#      worktree. It does NOT deploy the M3.1 code, which needs migration #16.
#   2. Deploys that build to bolagio-staging (vars from wrangler.jsonc; the
#      existing secrets are kept).
#   3. Sets a random, temporary OPS_CHECK_TOKEN secret, calls
#      GET /api/internal/payment-credentials once, prints the verdicts, and
#      DELETES the token again (also on error / Ctrl-C).
#
# The check performs: PayPal OAuth token grant + a READ of the registered
# webhook; a Stripe READ of a non-existent PaymentIntent. It creates no
# order, payment, webhook, app or key, rotates nothing, and touches no
# database row and no Beds24 inventory. No secret value is printed.
# It never touches the production Worker `bolagio`.
# ══════════════════════════════════════════════════════════════════════════
set -euo pipefail

BASE_COMMIT=4ac40b3a89249d67d3f45e30cc067bdb65a7016e    # what bolagio-staging runs
CHECK_COMMIT=9791319643e7d2734a564b322bc5aa041af7eaac   # ops(payments): read-only payment credential check
STAGING='https://bolagio-staging.popovic-lazar0603.workers.dev'
EXPECTED_PAYPAL_WEBHOOK_ID='4UX42701S6729963H'

say() { printf '\n\033[1m▸ %s\033[0m\n' "$*"; }
ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

say "Fetching the reviewed commits"
git fetch --quiet origin claude/bolagio-success-screens
for c in "$BASE_COMMIT" "$CHECK_COMMIT"; do
  git cat-file -e "$c^{commit}" 2>/dev/null || { echo "Commit $c not found after fetch." >&2; exit 1; }
done

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if (( NODE_MAJOR < 20 )); then echo "Node 20 or newer is required (found $(node -v))." >&2; exit 1; fi

WT="$(mktemp -d "${TMPDIR:-/tmp}/bolagio-check.XXXXXX")"
TOKEN=''
cleanup() {
  if [[ -n "$TOKEN" ]]; then
    echo; echo "▸ Removing the temporary OPS_CHECK_TOKEN from bolagio-staging"
    (cd "$WT" && printf 'y\n' | npx wrangler secret delete OPS_CHECK_TOKEN --env staging >/dev/null 2>&1) \
      && echo "  ✓ removed" || echo "  ! could not remove it — run: npx wrangler secret delete OPS_CHECK_TOKEN --env staging"
  fi
  TOKEN=''
  cd "$ROOT"; git worktree remove --force "$WT" >/dev/null 2>&1 || rm -rf "$WT"; git worktree prune
}
trap cleanup EXIT INT TERM

say "Preparing $BASE_COMMIT + the credential check in a temporary worktree"
git worktree add --quiet --detach "$WT" "$BASE_COMMIT"
cd "$WT"
git -c user.name=check -c user.email=check@localhost cherry-pick --no-commit "$CHECK_COMMIT"
git diff --cached --stat

say "Installing dependencies, typecheck, the check's own tests"
npm ci --no-audit --no-fund
npm run typecheck
npx vitest run tests/payment-credential-check.test.ts --reporter=dot

say "Building the Worker (OpenNext)"
npm run cf:build

say "Cloudflare login"
if ! npx wrangler whoami >/dev/null 2>&1; then npx wrangler login; fi

say "Deploying to bolagio-staging (NOT production)"
npx wrangler deploy --env staging

say "Setting a temporary OPS_CHECK_TOKEN (random, never shown)"
TOKEN="$(openssl rand -hex 32)"
printf '%s' "$TOKEN" | npx wrangler secret put OPS_CHECK_TOKEN --env staging >/dev/null
sleep 8

say "Running the read-only credential check"
STATUS="$(curl -s --max-time 40 -o "$WT/report.json" -w '%{http_code}' \
  -H "Authorization: Bearer $TOKEN" \
  "$STAGING/api/internal/payment-credentials?expectPaypalWebhookId=$EXPECTED_PAYPAL_WEBHOOK_ID")"
echo "HTTP $STATUS"
python3 -m json.tool "$WT/report.json" || cat "$WT/report.json"
echo
echo "Paste the report above back for review. It contains verdicts only, no secrets."
