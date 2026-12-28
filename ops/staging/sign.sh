#!/usr/bin/env bash
# Sign a GET to the internal API the way the application verifies it (HMAC v2,
# docs/n8n-booking-contract.md §2). Source it; it prints curl header arguments.
#
#   mapfile -t H < <(signed_get_headers /api/internal/health)
#   curl "${H[@]}" "$BASE/api/internal/health"
#
# Needs N8N_INTERNAL_SECRET, node. The secret reaches node through the
# environment, never through a command line another user could read.
signed_get_headers() {
  N8N_INTERNAL_SECRET="$N8N_INTERNAL_SECRET" node -e '
    const c = require("crypto");
    const ts = String(Math.floor(Date.now() / 1000));
    const nonce = c.randomBytes(18).toString("base64url");
    const body = c.createHash("sha256").update("").digest("hex");
    const sig = c.createHmac("sha256", process.env.N8N_INTERNAL_SECRET).update(["v2", ts, nonce, "GET", process.argv[1], body].join(":")).digest("hex");
    for (const h of ["x-bolagio-timestamp: " + ts, "x-bolagio-nonce: " + nonce, "x-bolagio-signature: v2=" + sig]) console.log("-H\n" + h);
  ' "$1"
}
