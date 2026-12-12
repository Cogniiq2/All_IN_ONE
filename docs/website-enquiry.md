# Website enquiries — `/api/enquiry` → n8n (BoLaGio instance)

All seven public accommodation and contact enquiries go through one server route and one
n8n workflow on the dedicated BoLaGio instance `https://n8n-bolagio.cogniiq.co`.
Galerie 26 keeps its own endpoint, schema and workflow (`docs/gallery-enquiry.md`). The two
payloads are never mixed.

```
form (browser) ──POST /api/enquiry (same origin)──▶ Worker: validate, normalise, dedupe
      ▲                                                 │ bolagio.website-enquiry.v1
      │ {status:'delivered'|'duplicate', reference}      ▼ Authorization: Bearer <token>
      └──── only after n8n answered {accepted:true,id} ◀── n8n: validate → dedupe (Data Table)
                                                          → Microsoft Graph sendMail → record
```

The browser never sees the webhook URL, the token, the upstream status or the reason.
A confirmation page (`/thank-you/<kind>`) is shown **only** after n8n has accepted the
enquiry and the notification email was accepted by Microsoft Graph. There is no fallback
"success".

## 1. The seven kinds

| `kind` | Form | Payload `type` | E-mail label |
|---|---|---|---|
| `booking-request` | booking modal, bookable unit | `booking-request` | Buchungsanfrage |
| `waitlist` | booking modal, unit in preparation | `booking-request` | Vormerkung |
| `stay-enquiry` | short-term form | `availability-enquiry` | Verfügbarkeitsanfrage |
| `rental-enquiry` | long-term form | `long-term-rental-enquiry` | Mietanfrage |
| `business-enquiry` | long-term form, company / commercial | `long-term-rental-enquiry` | Gewerbliche Anfrage |
| `appointment-request` | viewing-appointment modal | `long-term-rental-enquiry` | Terminanfrage |
| `message` | contact form | `general-question` | Nachricht |

Code: `lib/enquiry/website.ts` (pure: validation, normalisation, dedupe key, outcome),
`app/api/enquiry/route.ts` (I/O), `lib/enquiry/submit.ts` (the forms' one client call).

## 2. The website route

| Answer | When |
|---|---|
| `200 {status:'delivered', reference}` | n8n answered 2xx with `{accepted:true, id:<this id>}` |
| `200 {status:'duplicate', reference}` | the same enquiry was accepted in the last 10 min (same isolate) |
| `400` / `413` / `403` | bad JSON / body > 32 KB / an `Origin` from another host |
| `422 invalid` | missing name, invalid e-mail, message < 10 characters (contact form), unknown kind |
| `429` | more than 6 enquiries per client per 10 min |
| `502 delivery_failed` | n8n unreachable, timeout (8 s), non-2xx, 3xx, no/foreign acknowledgement |
| `503 not_configured` | `ENQUIRY_WEBHOOK_URL` or `ENQUIRY_WEBHOOK_TOKEN` missing, or the URL is not HTTPS |

- Redirects are never followed (`redirect:'manual'`; every 3xx is a failure), so the
  bearer token can never be forwarded to another host. No `cache` option (workerd).
- The residence name and status are resolved **server-side** from `lib/content/apartments.ts`
  by slug; the client cannot inject them. Every free-text field is trimmed, capped and
  stripped of control characters before it leaves the Worker.
- `environment` comes from `APP_ENV`; `test` is `true` everywhere except `production`.
- One sanitized log line per request (`scope: website-enquiry`): outcome, kind, reference,
  the *names* of the fields present, reason, error category, upstream status, duration.
  Never the URL, token, headers, body, name, e-mail, phone or message.

### Secrets (Cloudflare Worker → Settings → Variables and Secrets, type **Secret**)

| Name | Value |
|---|---|
| `ENQUIRY_WEBHOOK_URL` | `https://n8n-bolagio.cogniiq.co/webhook/bolagio-website-enquiry` |
| `ENQUIRY_WEBHOOK_TOKEN` | the random token from step 3 below — the same value on `bolagio-staging` and `bolagio` |

## 3. The payload — `bolagio.website-enquiry.v1`

```jsonc
{
  "schema": "bolagio.website-enquiry.v1",
  "id": "<uuid>",                       // the reference shown to the guest; n8n echoes it
  "kind": "stay-enquiry",
  "type": "availability-enquiry",
  "receivedAt": "2026-12-12T09:29:00.000Z",
  "environment": "staging",             // local | preview | staging | production
  "test": true,                         // false only on production
  "dedupeKey": "<sha256 hex>",          // environment + kind + e-mail + residence + dates + request + message + UTC day
  "locale": "de",                       // de | en — the guest's language
  "source": "apartment-page",
  "contact": { "name": "…", "email": "…", "phone": "…", "message": "…", "company": "…" },
  "residence": { "slug": "schulstrasse-i", "name": "Schulstraße I", "nameEn": "Schulstrasse I", "kind": "apartment", "status": "available" },
  "stay": { "arrival": "2027-01-10", "departure": "2027-01-14", "nights": 4, "guests": 2, "bedroomPackage": "…" },
  "tenancy": { "interest": "…", "partyType": "…", "expectedDuration": "…", "request": "…", "timing": "…" },
  "payment": { "preferredMethod": "…", "captured": false }
}
```

Optional groups are omitted when empty. No price is ever sent or shown.

## 4. The n8n workflow

File: [`n8n/website-enquiry/bolagio-website-enquiry.json`](../n8n/website-enquiry/bolagio-website-enquiry.json),
generated by `node n8n/website-enquiry/build.mjs` from `render.mjs` (the Code node's logic,
unit-tested in `tests/website-enquiry-n8n.test.ts`). Never edit the JSON by hand.

```
Webhook (POST, Header Auth, respond via node)
 → Validate & render (Code)       schema, uuid, kind, name, e-mail; escapes everything; builds
                                  subject, HTML e-mail, Graph request, Data Table row
 → Valid? ── no ──▶ Respond 422 {accepted:false}
 → Find earlier (Data Table: enquiry_id = id OR dedupe_key = dedupeKey)
 → Already processed? ── yes ──▶ Respond 200 {accepted:true, id, duplicate:true}   (no second e-mail)
 → Send via Microsoft Graph (HTTP Request, POST …/sendMail) ── error ──▶ Respond 502 {accepted:false}
 → Record enquiry (Data Table insert: ids + kind + environment + time — no personal data)
 → Respond 200 {accepted:true, id}
```

- **Subject:** `[TEST] Verfügbarkeitsanfrage · Schulstraße I · 10.01.2027–14.01.2027 · Ada Lovelace · EN`
  — `[TEST]` on every non-production enquiry (and on production if `test` is not `false`),
  the kind's label, residence, dates, name, and `EN` when the guest wrote in English.
- **E-mail:** a calm, table-based HTML message in the BoLaGio palette (works in Outlook),
  German labels, the guest's message verbatim, a reply-to set to the guest — answering the
  e-mail answers the guest. Sent to `info@bolagio-residences.de` only. **No e-mail ever goes
  to the guest automatically.**
- **Duplicates:** persistent across Worker isolates and restarts via the Data Table; the
  same `id` (a retry) or the same `dedupeKey` (the same enquiry submitted twice the same day)
  is answered `accepted` without a second e-mail. The environment is part of the key, so a staging
  test can never suppress an identical production enquiry (both share one Data Table).
- **Mail failure:** the row is not recorded, n8n answers 502, the website shows its error,
  the guest can retry. A failure of the *record* step after a successful send still answers
  200 (the e-mail went out; at worst a later retry sends one extra e-mail).
- **Executions:** successful executions are not stored (`saveDataSuccessExecution: none`);
  failed ones are kept for diagnosis and contain the enquiry — keep n8n's execution pruning on
  (e.g. 14 days) so personal data in failed runs is not retained indefinitely.

## 5. Activation (owner, ~10 minutes)

On `https://n8n-bolagio.cogniiq.co`, in the BoLaGio project:

1. **Data Table** → *Data tables* → *Create* → name `bolagio_website_enquiries`, five
   columns, all type **String**: `enquiry_id`, `dedupe_key`, `kind`, `environment`, `received_at`.
2. **Import** → *Workflows* → *Import from file* → `bolagio-website-enquiry.json`.
   It arrives inactive, named **BoLaGio · Website Enquiry**. It does not touch any existing
   workflow.
3. **Webhook auth** → open node *Website enquiry* → *Credential for Header Auth* → *Create new*:
   - **Name** `Authorization`
   - **Value** `Bearer ` followed by a new random token. Generate it in Terminal with
     `openssl rand -hex 32`. Keep the token in your password manager; it is entered again,
     without `Bearer `, as `ENQUIRY_WEBHOOK_TOKEN` in step 7.
4. **Graph credential** → open node *Send via Microsoft Graph* and compare it with the Graph
   HTTP node of the working **Galerie 26** workflow:
   - set *Authentication* and *Credential Type* to the same values it uses, then select the
     same existing credential (do not create a new Microsoft connection);
   - if that node posts to `…/v1.0/me/sendMail`, open *Validate & render* and change
     `mailbox: 'info@bolagio-residences.de'` to `mailbox: 'me'` (the `const CONFIG` line at the top). If it posts to
     `…/users/info@bolagio-residences.de/sendMail`, leave it.
5. **Data Table nodes** → in *Find earlier* and *Record enquiry*, choose
   `bolagio_website_enquiries` in the *Data table* list (and in *Record enquiry* check the
   five columns are mapped).
6. **Publish / activate** the workflow. The production URL is
   `https://n8n-bolagio.cogniiq.co/webhook/bolagio-website-enquiry` (never `/webhook-test/`).
7. **Cloudflare** → *Workers & Pages* → `bolagio-staging` → *Settings* → *Variables and
   Secrets* → add both secrets from §2 as type **Secret**. Repeat on `bolagio` once
   production is deployed. Saving a secret redeploys the Worker's current version; no build
   is needed.

## 6. Verification

| Check | Expected |
|---|---|
| `curl -sS -X POST <url> -H 'content-type: application/json' -d '{}'` (no auth) | 401 or 403 from n8n — auth enforced |
| staging form, each of the seven kinds | `/thank-you/<kind>`; one `[TEST] …` e-mail per enquiry in info@bolagio-residences.de |
| submit the same staging enquiry twice | second answer is also a confirmation, **no second e-mail** |
| deactivate the workflow, submit on staging | the form shows "could not be sent"; no confirmation page |
| Worker log (`wrangler tail` / Observability) | `scope: website-enquiry`, `outcome: delivered`, no personal data |
| production, one real-looking enquiry | subject without `[TEST]`; delete the e-mail afterwards |

Automated: `npx vitest run tests/website-enquiry.test.ts tests/website-enquiry-n8n.test.ts`
covers every kind end to end against a stubbed n8n (headers, no redirects, acknowledgement
rules, failures, duplicates) and runs the generated Code node itself.
`e2e/support.ts → stubEnquiryEndpoint` stubs `/api/enquiry` for the browser suites.

## 7. Legal note

The enquiry is personal data processed to answer a pre-contractual request (Art. 6(1)(b)
GDPR). The privacy notice (`/datenschutz`) must name the processing path: website hosting
(Cloudflare), the workflow server (self-hosted n8n on Hetzner — confirm the server location and the processor
agreement) and Microsoft 365 as mail provider. This is a **wording check for the owners /
their adviser**, not something the code can settle.
