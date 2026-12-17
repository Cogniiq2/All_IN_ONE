#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════════
# Deploy the FREE review Worker `bolagio-preview` — demonstration data only.
#
#   ./scripts/deploy-preview.sh            preflight → build → size check → deploy → smoke test
#   ./scripts/deploy-preview.sh --check    preflight + build + size check, no deploy
#
# Run on the owner's Mac, logged in with `npx wrangler login`. It never touches
# `bolagio` (production) or `bolagio-staging`, never changes DNS, never reads a
# secret value (only secret NAMES), and refuses to deploy when anything on the
# preview Worker could reach a real system. docs/platform-audit/08-review-and-infrastructure.md
# ════════════════════════════════════════════════════════════════════════════
set -euo pipefail
cd "$(dirname "$0")/.."

ENV_NAME=preview
WORKER=bolagio-preview
GZIP_BUDGET_KIB=3072      # Workers Free plan limit (gzip)
MODE="${1:-deploy}"
fail() { echo "  ✗ $*" >&2; exit 1; }
ok() { echo "  ✓ $*"; }
say() { printf '\n── %s ──\n' "$*"; }

say "1. Repository"
[[ -z "$(git status --porcelain)" ]] || fail "uncommitted changes — commit or stash first"
ok "clean tree at $(git rev-parse --short HEAD) ($(git rev-parse --abbrev-ref HEAD))"

say "2. Worker configuration (wrangler.jsonc, env.$ENV_NAME)"
node - <<'NODE' || fail "wrangler.jsonc preview block is not the sealed demonstration configuration"
const fs = require('fs');
const src = fs.readFileSync('wrangler.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1');
const cfg = JSON.parse(src);
const p = cfg.env.preview;
const want = { APP_ENV: 'preview', BEDS24_MODE: 'mock', DIRECT_BOOKING_ENABLED: 'false', ATELIER_PREVIEW: 'true' };
let bad = false;
if (p.name !== 'bolagio-preview') { console.error('  name is', p.name); bad = true; }
for (const [k, v] of Object.entries(want)) if ((p.vars || {})[k] !== v) { console.error(`  ${k} must be "${v}", is ${JSON.stringify((p.vars || {})[k])}`); bad = true; }
for (const k of Object.keys(p.vars || {})) if (!(k in want)) { console.error(`  unexpected var ${k}`); bad = true; }
if (p.triggers || cfg.triggers) { console.error('  a cron trigger is configured'); bad = true; }
if (p.routes || p.route) { console.error('  a custom route/domain is configured'); bad = true; }
process.exit(bad ? 1 : 0);
NODE
ok "APP_ENV=preview, BEDS24_MODE=mock, DIRECT_BOOKING_ENABLED=false, ATELIER_PREVIEW=true, no cron, no routes"

say "3. Secrets on $WORKER (names only — values are never read)"
ALLOWED='ADMIN_PREVIEW_DEMO ADMIN_PREVIEW_EMAIL ADMIN_PREVIEW_PASSWORD'
NAMES="$(npx wrangler secret list --env "$ENV_NAME" --format json 2>/dev/null | node -e '
  let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
    try { const j = JSON.parse(s.slice(s.indexOf("["))); console.log(j.map(x => x.name).sort().join(" ")); }
    catch { process.exit(2); }
  });')" || fail "could not list the Worker's secrets — run 'npx wrangler login' first"
EXTRA=''
for n in $NAMES; do [[ " $ALLOWED " == *" $n "* ]] || EXTRA="$EXTRA $n"; done
if [[ -n "$EXTRA" ]]; then
  echo "  The preview Worker holds secrets that could reach real systems:$EXTRA" >&2
  echo "  Remove each one (this deletes the value from the PREVIEW Worker only):" >&2
  for n in $EXTRA; do echo "    npx wrangler secret delete $n --env $ENV_NAME" >&2; done
  fail "refusing to deploy until only the three ADMIN_PREVIEW_* secrets remain"
fi
for n in $ALLOWED; do
  [[ " $NAMES " == *" $n "* ]] || fail "missing $n — set it with: npx wrangler secret put $n --env $ENV_NAME"
done
ok "only $ALLOWED"

say "4. Build-time public variables (inlined into the browser bundle)"
for v in NEXT_PUBLIC_TURNSTILE_SITE_KEY NEXT_PUBLIC_SUPABASE_URL; do
  [[ -z "${!v:-}" ]] || fail "$v is set in this shell — unset it for the preview build"
  for f in .env .env.local .env.production .env.production.local; do
    [[ -f "$f" ]] && grep -qE "^\s*$v\s*=" "$f" && fail "$v is set in $f — the preview build would inline it; move the file aside for this build"
  done
done
ok "no Turnstile site key or Supabase URL will be inlined"

say "5. Build"
npx opennextjs-cloudflare build >/tmp/bolagio-preview-build.log 2>&1 || { tail -30 /tmp/bolagio-preview-build.log; fail "build failed"; }
ok "OpenNext build complete"

say "6. Bundle size (Workers Free plan: $GZIP_BUDGET_KIB KiB gzip)"
SIZE_LINE="$(npx wrangler deploy --dry-run --env "$ENV_NAME" 2>&1 | grep -m1 'Total Upload' || true)"
[[ -n "$SIZE_LINE" ]] || fail "could not measure the bundle"
GZIP_KIB="$(sed -E 's/.*gzip: ([0-9.]+) KiB.*/\1/' <<<"$SIZE_LINE")"
echo "  $SIZE_LINE"
node -e "process.exit(Number('$GZIP_KIB') < $GZIP_BUDGET_KIB ? 0 : 1)" || fail "over the free-plan limit"
ok "$(node -e "console.log((100 - Number('$GZIP_KIB') / $GZIP_BUDGET_KIB * 100).toFixed(1))") % headroom"

[[ "$MODE" == "--check" ]] && { echo; echo "Preflight passed (no deploy: --check)."; exit 0; }

say "7. Deploy $WORKER"
npx wrangler deploy --env "$ENV_NAME"

say "8. Smoke test"
BASE="${BOLAGIO_PREVIEW_BASE:-}"
if [[ -z "$BASE" ]]; then
  read -r -p "  Preview URL printed above (https://bolagio-preview.<account>.workers.dev): " BASE
fi
BASE="${BASE%/}"
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
[[ "$(code "$BASE/")" == 200 ]] && ok "/ 200" || fail "/ did not answer 200"
[[ "$(code "$BASE/admin/login")" == 200 ]] && ok "/admin/login 200" || fail "/admin/login did not answer 200"
ROBOTS="$(curl -s -D - -o /dev/null "$BASE/atelier/tickets/demo" | tr -d '\r' | grep -i '^x-robots-tag' || true)"
[[ "$ROBOTS" == *noindex* ]] && ok "ticket demo is noindex" || fail "ticket demo lacks X-Robots-Tag: noindex"
ANSWER="$(curl -s -X POST "$BASE/api/enquiry" -H "Origin: $BASE" -H 'Content-Type: application/json' \
  --data '{"kind":"message","contact":{"name":"Preview Check","email":"review@example.invalid","message":"Preview isolation smoke test - nothing should be sent.","locale":"en"}}')"
[[ "$ANSWER" == *'"status":"preview"'* ]] || fail "enquiry endpoint answered: $ANSWER"
[[ "$ANSWER" != *'"status":"delivered"'* ]] || fail "enquiry endpoint claims delivery on the preview Worker"
ok "enquiry endpoint answers without sending ($(sed -E 's/.*"status":"([a-z_]+)".*/\1/' <<<"$ANSWER"))"
echo
echo "Done. Sign in at $BASE/admin/login with ADMIN_PREVIEW_EMAIL / ADMIN_PREVIEW_PASSWORD."
