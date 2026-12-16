#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════════
# Read-only smoke check of a deployed site for the Atelier rollout.
#
#   ./scripts/atelier-staging-check.sh https://bolagio-staging.popovic-lazar0603.workers.dev
#
# Sends only GETs and requests that must be REFUSED (unsigned webhook,
# unauthenticated cron, checkout while sales are closed). Creates nothing,
# charges nothing, emails nobody. Exit 1 on the first broken expectation.
# Optional: ATELIER_EXPECT_SALES=open when a test window has opened sales.
#           ATELIER_EXPECT_PREVIEW=1 when the staging PREVIEW is on (ATELIER_PREVIEW):
#           demonstration evenings, banner, homepage Chapter III, writes refused.
# ════════════════════════════════════════════════════════════════════════════
set -uo pipefail
BASE="${1:?usage: $0 <base-url>}"
BASE="${BASE%/}"
FAIL=0
pass() { printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s\n' "$1"; FAIL=1; }

status() { curl -s -o /dev/null -w '%{http_code}' --max-time 30 "$@"; }
expect() { # name, expected-regex, curl args…
  local name="$1" want="$2"; shift 2
  local got; got="$(status "$@")"
  if [[ "$got" =~ ^($want)$ ]]; then pass "$name ($got)"; else fail "$name: got $got, want $want"; fi
}

echo "Accommodation and gallery (must be unchanged)"
for p in / /apartments /about /contact /faq /gallery /impressum /datenschutz /agb /book-direct; do
  expect "GET $p" 200 "$BASE$p"
done
expect "GET /opengraph-image.png" 200 "$BASE/opengraph-image.png"
ct="$(curl -s -o /dev/null -w '%{content_type}' "$BASE/opengraph-image.png")"
[[ "$ct" == image/png* ]] && pass "share image is image/png" || fail "share image content-type: $ct"

echo "Atelier public pages (reachable, not indexed, not in the sitemap)"
for p in /atelier /atelier/events /atelier/faq /atelier/private-events /atelier/gutscheine; do
  expect "GET $p" 200 "$BASE$p"
  if curl -s --max-time 30 "$BASE$p" | grep -qiE '<meta name="robots" content="[^"]*noindex'; then pass "$p is noindex"; else fail "$p is NOT noindex"; fi
done
expect "unknown evening is 404" 404 "$BASE/atelier/checkout/does-not-exist"
if curl -s --max-time 30 "$BASE/sitemap.xml" | grep -q '/atelier'; then fail "sitemap lists /atelier before the announcement"; else pass "sitemap has no /atelier"; fi
if [ "${ATELIER_EXPECT_PREVIEW:-0}" = "1" ]; then
  home="$(curl -s --max-time 30 "$BASE/")"
  grep -q 'href="/atelier' <<<"$home" && pass "preview homepage shows Chapter III with a link to /atelier" || fail "preview homepage lacks Chapter III"
  [ "$(curl -s -D - -o /dev/null --max-time 30 "$BASE/" | grep -ci '^x-robots-tag: noindex')" -ge 1 ] && pass "preview homepage is noindex" || fail "preview homepage is NOT noindex"
  page="$(curl -s --max-time 30 "$BASE/atelier")"
  grep -q 'data-atelier-preview' <<<"$page" && pass "/atelier carries the preview banner" || fail "/atelier has no preview banner"
  grep -q 'Vorschau' <<<"$page" && pass "/atelier labels its evenings Vorschau" || fail "/atelier evenings are not labelled"
  for p in /atelier/events/atelier-session-vorschau /atelier/events/atelier-after-dark-vorschau /atelier/checkout/atelier-session-vorschau "/atelier/checkout/success?preview=paid&edition=atelier-session-vorschau&quantity=2"; do
    expect "GET $p" 200 "$BASE$p"
  done
  expect "preview waitlist write refused" 503 -X POST -H 'content-type: application/json' -d '{"name":"Smoke","email":"smoke@example.com","quantity":1,"locale":"de","consent":true}' "$BASE/api/atelier/waitlist"
  expect "preview enquiry write refused" 503 -X POST -H 'content-type: application/json' -d '{"kind":"private_atelier","groupSize":8,"name":"Smoke","email":"smoke@example.com","locale":"de","consent":true}' "$BASE/api/atelier/enquiry"
  pbody='{"edition":"atelier-session-vorschau","quantity":1,"firstName":"Smoke","lastName":"Check","email":"smoke@example.com","locale":"de","acceptTerms":true}'
  expect "preview checkout of a demo evening refused" '403|503' -X POST -H 'content-type: application/json' -d "$pbody" "$BASE/api/atelier/checkout"
else
  if curl -s --max-time 30 "$BASE/" | grep -q 'href="/atelier'; then fail "homepage links to /atelier before the announcement"; else pass "homepage does not link /atelier"; fi
  expect "no preview homepage" 404 "$BASE/staging-preview-home"
fi

echo "Atelier endpoints refuse what they must"
expect "unsigned Stripe webhook refused" '400|503' -X POST -H 'content-type: application/json' -d '{"id":"evt_x","type":"checkout.session.completed"}' "$BASE/api/atelier/webhooks/stripe"
expect "forged signature refused" '400|503' -X POST -H 'content-type: application/json' -H 'stripe-signature: t=1,v1=00' -d '{"id":"evt_x"}' "$BASE/api/atelier/webhooks/stripe"
expect "cron without secret refused" 401 -X POST "$BASE/api/atelier/cron/outbox"
expect "cron with a wrong secret refused" 401 -X POST -H 'authorization: Bearer wrong' "$BASE/api/atelier/cron/reminders"
body='{"edition":"does-not-exist","quantity":1,"firstName":"Smoke","lastName":"Check","email":"smoke@example.com","locale":"de","acceptTerms":true}'
if [ "${ATELIER_EXPECT_SALES:-closed}" = "open" ]; then
  expect "checkout for an unknown evening refused" 404 -X POST -H 'content-type: application/json' -d "$body" "$BASE/api/atelier/checkout"
else
  expect "checkout refused while sales are closed" '403|503' -X POST -H 'content-type: application/json' -d "$body" "$BASE/api/atelier/checkout"
fi
expect "price tampering refused" '403|422|503' -X POST -H 'content-type: application/json' \
  -d '{"edition":"x","quantity":1,"firstName":"A","lastName":"B","email":"a@example.com","locale":"de","acceptTerms":true,"unitPriceCents":1,"currency":"usd"}' "$BASE/api/atelier/checkout"

echo "Control stays closed"
expect "GET /admin/atelier redirects to login" '307|308' "$BASE/admin/atelier"
expect "CSV export without a session refused" '307|308|401' "$BASE/admin/atelier/editions/00000000-0000-0000-0000-000000000000/export?kind=guests"

if [ "$FAIL" -ne 0 ]; then echo "atelier staging check: FAILED"; exit 1; fi
echo "atelier staging check: all passed"
