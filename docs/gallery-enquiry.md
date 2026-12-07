# Galerie 26 — purchase enquiries

## What exists

| | |
|---|---|
| Endpoint | `POST /api/gallery/enquiry` (`app/api/gallery/enquiry/route.ts`, core `lib/gallery/enquiry.ts`) |
| Request (browser → website) | `{ artworkId: "g26-003" \| null, name, email, phone?, message?, locale: "de"\|"en", website: "" (honeypot), preview?: boolean }` |
| Trusted resolution | title, artist, order, availability, price and URL come from the server catalogue; anything else the browser sends is ignored |
| Validation | name 2–120, email ≤ 254 and well-formed, phone ≤ 40 (digits and `+()./-`), message ≤ 2000, id `g26-NNN` / `demo-NN` |
| Abuse protection | 5 enquiries / 10 min / client (in-memory, per worker isolate), honeypot (silently dropped), 10-minute duplicate suppression |
| Isolation | no shared table, queue, route or state with accommodation booking or payments; its own env variables |
| Delivery | HTTPS POST to `GALLERY_ENQUIRY_WEBHOOK_URL`, 8 s timeout, success = 2xx only |
| Authentication | optional HMAC: `x-bolagio-timestamp`, `x-bolagio-signature: v1=<hex HMAC-SHA256 of "v1:<ts>:<raw body>">` with `GALLERY_ENQUIRY_WEBHOOK_SECRET` (same scheme as the booking webhooks, `lib/n8n/signing.ts`) |
| Retry | none server-side; on failure the visitor is told so (502) and can resend; a failed attempt is not recorded as a duplicate |
| Customer confirmation | none is sent by the website; the visitor sees "received" only after the endpoint answered 2xx |
| Logging | one JSON line per enquiry: outcome, artwork id, duration — no name, email, phone, message or IP |
| Preview | demonstration enquiries are validated and **never delivered** (`status: "test"`) |

### Responses

| HTTP | `status` | Visitor sees |
|---|---|---|
| 200 | `delivered` (+ `reference`) | thank you — received |
| 200 | `duplicate` (+ `reference`) | already received, not sent twice |
| 200 | `test` | preview: checked, deliberately not delivered |
| 200 | `ignored` | (honeypot) error message — never success |
| 422 | `invalid`, `fields[]` | field errors |
| 404 | `unknown_artwork` | error |
| 429 | `rate_limited` | try again in a few minutes |
| 503 | `not_configured` | not possible right now — write directly (WhatsApp link) |
| 502 | `delivery_failed` | could not be sent — try again or write directly |

## Production blocker — delivery is not configured

`GALLERY_ENQUIRY_WEBHOOK_URL` is set on **no** environment. Until it is, the
form honestly answers "not possible right now". The previous build posted
from the browser to the accommodation enquiry webhook with client-supplied
titles; that path is removed.

The existing Cogniiq n8n instance and its workflows were **not** touched.

## Configuring delivery (manual, needs the owners)

Recommended: a dedicated workflow on BoLaGio's own n8n
(`n8n/runbooks/`), not the Cogniiq instance.

1. **n8n — new workflow "Galerie 26 enquiry"**
   - Webhook node: `POST`, path e.g. `galerie-26-enquiry`, respond "When last node finishes".
   - Code node — verify the signature (reject when invalid or older than 5 min):
     ```js
     const crypto = require('crypto');
     const ts = $json.headers['x-bolagio-timestamp'];
     const sig = $json.headers['x-bolagio-signature'];
     const raw = JSON.stringify($json.body); // enable "Raw body" on the webhook and use it here if available
     const expected = 'v1=' + crypto.createHmac('sha256', $env.GALLERY_ENQUIRY_WEBHOOK_SECRET).update(`v1:${ts}:${raw}`).digest('hex');
     if (!ts || Math.abs(Date.now() / 1000 - Number(ts)) > 300 || sig !== expected) throw new Error('bad signature');
     return $input.all();
     ```
     (Use the webhook's raw body for the HMAC; re-serialised JSON can differ.)
   - IF `body.environment` ≠ `production` → send only to the test inbox.
   - Email node → the gallery's inbox: subject
     `Galerie 26 — Anfrage {{ $json.body.artwork?.id ?? 'allgemein' }} — {{ $json.body.enquirer.name }}`,
     reply-to = `body.enquirer.email`. Body: artwork id, title, URL,
     availability, intent, message, phone, locale, reference (`body.id`).
   - Respond 200 only after the email node succeeded.
2. **Cloudflare (staging first):**
   `npx wrangler secret put GALLERY_ENQUIRY_WEBHOOK_URL --env staging`
   `npx wrangler secret put GALLERY_ENQUIRY_WEBHOOK_SECRET --env staging`
   (production: the same with `--env production`, after the staging test).
3. **Verify (staging):** send one enquiry from a published test work (or with
   `artworkId: null`) — expect `delivered`, the email in the test inbox, a
   matching `reference`; send it again — expect `duplicate`, no second email;
   stop the workflow — expect `delivery_failed` and the honest message.

## Payload (`galerie-26.enquiry.v1`)

```json
{
  "schema": "galerie-26.enquiry.v1",
  "id": "6f1d3c1e-7c43-4bb4-9a50-1f0c1b7a2f10",
  "type": "gallery-artwork-enquiry",
  "intent": "purchase",
  "receivedAt": "2026-12-12T14:32:05.120Z",
  "environment": "production",
  "nonBinding": true,
  "gallery": "Galerie 26",
  "artwork": {
    "id": "g26-003",
    "title": "<from the catalogue>",
    "artist": "Milan Marin",
    "displayOrder": 3,
    "url": "https://bolagio-residences.de/gallery/werke/g26-003",
    "availability": "available",
    "price": { "display": "on_request", "cents": null, "currency": "EUR", "note": null }
  },
  "enquirer": { "name": "Anna Beispiel", "email": "anna@example.de", "phone": null, "message": "Wann kann ich das Werk sehen?", "locale": "de" }
}
```

`intent`: `purchase` (available), `interest` (reserved), `question` (sold /
not for sale), `general` (no work; then `type` is `gallery-enquiry` and
`artwork` is `null`). `nonBinding` is always `true`: an enquiry is never a
purchase, reservation or payment obligation.

## Privacy

Personal data: name, email, optional phone and message, the artwork concerned.
Not stored by the website; forwarded once to the configured endpoint. See the
handover § Privacy notice for the additions the notice needs.
