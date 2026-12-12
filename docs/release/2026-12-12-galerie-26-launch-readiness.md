# Galerie 26 launch readiness and platform status — 11 December 2026

The exhibition opens on Saturday 12 December 2026 at 14:00. Branch
`claude/bolagio-success-screens`. Everything marked *verified* was executed and its
result was observed. Everything else is labelled as unverified or as an owner action.

---

## A. Executive summary

- **The gallery enquiry is fixed and delivered end to end on staging** (website → n8n →
  Microsoft Graph). n8n acknowledged two `[TEST]` enquiries with their ids. The owner still
  has to confirm that the emails arrived in the inbox.
- **All seven `/thank-you/*` confirmation pages now return 200 on the deployed staging
  Worker.** Each one used to be a 404, so every successful accommodation enquiry ended on
  "page not found".
- **The catalogue now exhibits all 15 photographed works** (owners' instruction, 12 Dec 2026).
  - 15 works are published, all "Verfügbar", all "Preis auf Anfrage", noindex, and no amount
    in the HTML or the RSC payload.
  - g26-002, 006, 008, 012 carry provisional, filename-derived titles; their year, size and
    technique are omitted until confirmed. 5 slots (g26-016 – 020) stay empty and unpublished.
- **The production domain is not live.**
  - `bolagio-residences.de` is delegated to Cloudflare.
  - The apex and www still serve the GoDaddy parking page (`/lander`), and www intermittently
    returns Cloudflare 525.
  - The production Worker `bolagio` answers error 1042 on workers.dev.
  - Connecting the domain needs Cloudflare dashboard access, which this session does not have.
- **P1 and P2 (n8n booking automation, PayPal E2E, Beds24 writes, Stripe) were not started in
  this session.** The gallery launch does not depend on them, and none of them can be finished
  responsibly before the opening.

## B. Root causes

| Symptom | Root cause | Fix (commit) | Proof |
|---|---|---|---|
| `POST /api/gallery/enquiry` → 502 `delivery_failed`, `reason: network`, `durationMs: 0`, while a direct n8n call returned 200 | `fetch(..., { redirect: 'error' })`. The Workers runtime (workerd) throws `TypeError: Invalid redirect value, must be one of "follow" or "manual"` **before any network I/O**. Node.js accepts the value, so unit tests and `next start` passed. `cache: 'no-store'` was **not** the cause in the deployed Worker, because OpenNext's fetch shim deletes `init.cache`. | `redirect: 'manual'`, and every 3xx is rejected as `redirect`, so the bearer token is never forwarded. Failed deliveries now log a sanitized `cause` category (`e3ce541`). | A probe Worker with the same compatibility settings reproduced the TypeError. `wrangler dev` failed before the fix and delivered after it. Staging delivered through the real n8n (§ D). |
| All seven `/thank-you/<kind>` pages → 404 on the Worker | `export const dynamicParams = false`. Without an OpenNext incremental cache, the Worker answers 404 for **every** path of such a route, including prerendered ones. This is the same defect fixed earlier on `/gallery/werke/[id]` (`0d2f403`). | Flag removed; the page already calls `notFound()` for unknown kinds. A regression test keeps the flag out (`0cb21c6`). | Staging: 7 × 200 with noindex, unknown kind → 404. Browser journey: 200 from the endpoint → confirmation page; 500 or network abort → error shown, no redirect. |

**App-wide audit:**
- No other route uses `dynamicParams`.
- No other server fetch uses a workerd-unsupported option (`redirect: 'error'`, `keepalive`,
  `mode`, `credentials`, `integrity`, `referrerPolicy`).
- The remaining `cache: 'no-store'` uses (Supabase, Beds24, PayPal) are stripped by the
  OpenNext shim. They are harmless and were left unchanged. Changing them is not required, and
  no global compatibility date or flag was changed.

## C. Deployment status

| Target | State (11 Dec, ~22:10 UTC) |
|---|---|
| `bolagio-staging` (Workers Builds from this branch) | Serves `0cb21c6`. Verified: 16/16 sitemap URLs 200, legal pages 200, 11 artwork pages 200, drafts and unknown 404, 7 thank-you pages 200. |
| `bolagio` (production Worker) | `bolagio.popovic-lazar0603.workers.dev` → Cloudflare error **1042** on every path. Either workers.dev is disabled for it or it has no deployment. **Unverified which one**: this needs the dashboard. |
| `bolagio-residences.de` DNS | NS `bingo/clyde.ns.cloudflare.com`, **active** (public resolvers answer from Cloudflare). |
| Apex | A `3.33.130.190`, `15.197.148.33`: the GoDaddy parking/forwarding origin, not the Worker. It serves a JS redirect to `/lander`. |
| www | Proxied through Cloudflare to the same parking origin; intermittent **525** (TLS to the origin fails). |
| M365 mail records | Present and intact: MX `…mail.protection.outlook.com`, autodiscover, DKIM `selector1/2` CNAMEs, DMARC `p=quarantine`, `NETORGFT…onmicrosoft.com` verification TXT. |
| **SPF — defect** | `v=spf1 include:secureserver.net -all` does **not** authorise Microsoft 365. Mail sent by M365 (including Graph `sendMail` from n8n) **fails SPF with a hard fail**. It still passes DMARC only if M365 DKIM signing is enabled for the domain. **Owner action F-3.** |

## D. Gallery matrix

### Enquiry delivery

| Case | Where | Result |
|---|---|---|
| Artwork enquiry, DE, with phone | Worker runtime + mock | 200 `delivered`; receiver saw a valid token and `test: true` |
| General enquiry, EN, optional fields omitted | Worker runtime + mock | 200 `delivered` |
| Artwork enquiry, DE (`[TEST]`, `info@bolagio-residences.de`) | **staging → real n8n** | 200 `delivered`, ack id matched, 1.7 s |
| General enquiry, EN (`[TEST]`) | **staging → real n8n** | 200 `delivered`, ack id matched, 1.4 s |
| Identical resubmission | Worker runtime | 200 `duplicate`, same reference, receiver not called |
| Identical resubmission | staging | 200 `delivered` with a **new** id: another isolate answered (per-isolate memory, as documented). The same `dedupeKey` was sent, so n8n must drop it. **The owner must confirm it arrived as 2 emails, not 3.** |
| Invalid email | Worker runtime | 422 `{fields:[…]}` |
| Unknown `g26-999` / unused `g26-016` | Worker runtime + staging | 404 `unknown_artwork` |
| Honeypot filled | Worker runtime | 200 `ignored`, nothing sent |
| Receiver 500 | Worker runtime | 502, `reason: http_status`, upstream 500 |
| Wrong token (receiver 401) | Worker runtime | 502, `http_status`, upstream 401 |
| Ack with the wrong id | Worker runtime | 502, `ack_mismatch` |
| 200 without an ack | Worker runtime | 502, `ack_missing` |
| Receiver slower than 8 s | Worker runtime | 502, `timeout`, cause `abort` (8.0 s) |
| Receiver down | Worker runtime | 502, `network`, cause `connection` |
| 3xx from the receiver | unit test | 502, `redirect`; fetch called once, never followed |
| Retry after a failure | Worker runtime | the same id is re-sent, so n8n can recognise it |
| False success | all | none: success only on 2xx plus `{accepted:true,id}` |
| Price leak | staging HTML + RSC | none: `price:{kind:"on_request"}` only |

**Dedupe in n8n (Check Duplicate → … → Graph → Record Enquiry) — review.**
The check is non-atomic, so two situations can send a second email:

1. A retry arrives while the first run is still between *Check* and *Record*. Realistically
   this is a visitor retrying after the website's 8 s timeout while Graph is slow.
2. Graph succeeds, *Record* then fails, n8n answers 500, and the website (correctly) reports a
   failure, so the visitor retries.

The failure mode is a **duplicate internal email, not a lost enquiry**. That is the right side
to fail on. **Proportionate fix (owner/n8n, ~10 minutes):**

- (a) Set *Record Enquiry* to **On Error → Continue**, so that a ledger write failing after a
  successful send still returns `{accepted:true,id}`.
- (b) Have *Check Duplicate* match `enquiry_id` **or** `dedupe_key` within 10 minutes.

A claim-first insert does not make it atomic either: n8n Data Tables have no unique
constraint. Delivery is **at-least-once**; this is not and cannot be exactly-once.

### QR verification

Every PNG was decoded independently with jsqr and OpenCV.

| ID | Title | Encoded destination | Staging HTTP (same path) | Correct artwork | Print status |
|---|---|---|---|---|---|
| g26-001 | The Port 13 | `https://bolagio-residences.de/gallery/werke/g26-001` | 200 | ✓ | **NO-GO** until F-1/F-6 |
| g26-003 | Imaginary Landscape 89 | …/g26-003 | 200 | ✓ | NO-GO until F-1/F-6 |
| g26-004 | Imaginary Landscape 90 | …/g26-004 | 200 | ✓ | NO-GO until F-1/F-6 |
| g26-005 | Letter 2b | …/g26-005 | 200 | ✓ | NO-GO until F-1/F-6 |
| g26-007 | Letter 86 | …/g26-007 | 200 | ✓ | NO-GO until F-1/F-6 |
| g26-009 | Port 15 | …/g26-009 | 200 | ✓ | NO-GO until F-1/F-6 |
| g26-010 | Port 16 | …/g26-010 | 200 | ✓ | NO-GO until F-1/F-6 |
| g26-011 | The Birds 16b | …/g26-011 | 200 | ✓ | NO-GO until F-1/F-6 |
| g26-013 | The Birds 054 | …/g26-013 | 200 | ✓ | NO-GO until F-1/F-6 |
| g26-014 | The Birds 71 | …/g26-014 | 200 | ✓ | NO-GO until F-1/F-6 |
| g26-015 | Letter 18 | …/g26-015 | 200 | ✓ | NO-GO until F-1/F-6 |
| g26-002 | Imaginary Landscape 21 (provisional) | …/g26-002 | 200 once deployed | ✓ | NO-GO until F-1/F-6 |
| g26-006 | Letter 37 (title confirmed by the owners, 12 Dec) | …/g26-006 | 200 once deployed | ✓ | NO-GO until F-1/F-6 |
| g26-008 | Letter 88 (provisional) | …/g26-008 | 200 once deployed | ✓ | NO-GO until F-1/F-6 |
| g26-012 | The Birds 31 (provisional) | …/g26-012 | 200 once deployed | ✓ | NO-GO until F-1/F-6. Decodes with jsqr but **not** with OpenCV: **scan the printed proof with two phones before printing the run.** |
| g26-016 – 020 | empty slots | …/g26-0NN | 404 | — | **Do not print** |

The production destination answers 200 today, but with the GoDaddy parking page. A 200 is
therefore **not** proof that the destination is correct; check the page content after F-1.

### Owner clarification table

| ID | Open question |
|---|---|
| All 15 published works | **Availability** confirmed by the owners on 12 Dec 2026: all available. If a work sells, mark it `sold` (a one-field data change). |
| g26-002, 006, 008, 012 | Published with provisional titles. Confirm exact title, year, technique and dimensions; the page then shows them, id and QR unchanged. |
| g26-016 – 020 | Do these works exist? There is no photograph and no data. |
| g26-009, g26-010 (Port 15/16) | Turned landscape by the owners on 12 Dec 2026, so now height 150 × width 200 cm. Confirm that the wall labels print 150 × 200. |
| All | "Preis auf Anfrage" stays. Internal prices are stored and never rendered. Publishing an amount needs explicit authorisation. |

## E. Booking / payment matrix

| Area | Status | Evidence / note |
|---|---|---|
| Accommodation enquiry forms (5) → `/thank-you/*` | **Fixed and verified on staging** | All five redirect only on `response.ok`; 500 and network errors show the error state. |
| Delivery of accommodation enquiries to `n8n.cogniiq.co/webhook/contact-allinone` | **Unverified** | That host is not reachable from this session. Needs an owner test, F-5. Note that it is the Cogniiq instance, not the dedicated BoLaGio one. |
| Direct booking engine | Shut on production (`DIRECT_BOOKING_ENABLED=false`, `is_bookable=false`) | Unchanged. |
| Scheduler secret name | `BOOKING_SYNC_SECRET` (code) | The 8 Dec handover said `SCHEDULER_SECRET`; corrected in this commit. |
| n8n booking automation (P1-8) | **Not started this session** | The 6 staging workflows were not inspected or changed; the Outbox Event Pump was not activated. |
| PayPal Sandbox E2E (P1-9) | **Not run this session** | — |
| Beds24 verification (P1-10) | **Not run this session** | No live writes (none were authorised). |
| Admin / finance (P1-11) | **Not re-verified this session** | — |
| Stripe (P2-12/13) | **Not implemented** | No Stripe code exists in `lib/` or `app/`. A provider adapter, Payment Element and `/api/webhooks/stripe` are a multi-day change with its own review. Do not attempt it before the opening. |
| Production credentials / cutover (P2-14) | **Not started** | No staging key was copied anywhere. |
| `STRIPE_MODE` on staging | **Risk** | It is not in the `wrangler.jsonc` staging vars. If it was entered as a plaintext dashboard *variable* rather than a *secret*, a wrangler deploy can remove it. Add it to the staging vars, or re-enter it as a secret. |

## F. Owner actions (exact)

**F-1. Connect the production domain** (Cloudflare dashboard, account that owns the
`bolagio-residences.de` zone). Do this only once the production Worker is deployed (F-2).

1. Workers & Pages → **bolagio** → Settings → Domains & Routes → Add → **Custom domain** →
   `bolagio-residences.de`. Cloudflare replaces the apex A records `3.33.130.190` /
   `15.197.148.33`; if it reports a conflict, delete **only** those two A records.
2. www: DNS → `www` → keep it proxied (it already is). Rules → **Redirect Rules** → "www to
   apex":
   - when `http.host eq "www.bolagio-residences.de"`,
   - dynamic redirect to `concat("https://bolagio-residences.de", http.request.uri.path)`,
   - **Preserve query string** on, status 301.
3. **Do not touch** MX, `autodiscover`, `selector1/2._domainkey`, `_dmarc`, or the `NETORGFT…`
   / SPF TXT records, apart from F-3. **Never** add the domain to `bolagio-staging`.
4. Verify:
   - `curl -I https://bolagio-residences.de/gallery/werke/g26-001` returns 200 and the title
     "The Port 13";
   - `curl -I "https://www.bolagio-residences.de/gallery?x=1"` returns 301 to
     `https://bolagio-residences.de/gallery?x=1`.

**F-2. Deploy the production Worker.**
- Merge to the branch that Workers Builds deploys to `bolagio`, or run
  `npm run cf:build && npx wrangler deploy --env production`.
- Production secrets needed for the gallery: `GALLERY_ENQUIRY_WEBHOOK_URL` and
  `GALLERY_ENQUIRY_WEBHOOK_TOKEN`. Production sends `test: false`, so the n8n workflow must
  route `test:false` to the real inbox and drop the `[TEST]` prefix.

**F-3. Fix SPF.** Replace the TXT record `v=spf1 include:secureserver.net -all` with
`v=spf1 include:spf.protection.outlook.com -all`. Keep `include:secureserver.net` only if
something at GoDaddy still sends mail as this domain. Also confirm that DKIM signing is
**enabled** in the M365 Defender portal for `bolagio-residences.de`.

**F-4. Check the inbox** behind the n8n Graph node. Expected:

- the `[TEST]` artwork enquiry about "Port 15" (DE);
- the `[TEST]` general enquiry (EN);
- **not** a third copy of the artwork enquiry. If there is a third copy, apply the dedupe fix
  in § D.

Also confirm that no email went to the enquirer address for `test: true`.

**F-5. Test one accommodation enquiry** on staging (`/contact`) and confirm that it reaches the
Cogniiq n8n workflow, `contact-allinone`.

**F-6. Before printing any QR label:**
- confirm availability (§ D table);
- complete F-1;
- scan each printed label with two phones (iOS camera and Android) and check that each lands on
  its own artwork page.

## G. GO / NO-GO

| # | Item | Verdict |
|---|---|---|
| 1 | Gallery enquiry delivery (staging) | **GO**: delivered through the real n8n; owner inbox confirmation pending (F-4) |
| 2 | Thank-you confirmation pages | **GO**: 7 × 200 on staging, failure paths verified |
| 3 | Catalogue (15 published, 5 empty slots not) | **GO**: availability confirmed by the owners; 4 provisional titles (§ D) |
| 4 | Production domain | **NO-GO**: parking page; F-1/F-2 |
| 5 | Public website (staging) | **GO**: 16/16 sitemap URLs, legal pages, 404 handling |
| 6 | QR destinations | Codes **GO** (20/20 decode to the right path); print **NO-GO** until F-1/F-6 |
| 7 | Gallery production release | **NO-GO until F-1, F-2, F-4.** Staging is ready; production needs the owners' dashboard actions. |
| 8 | n8n booking automation | **NO-GO**: not done |
| 9 | PayPal Sandbox E2E | **NO-GO**: not run this session |
| 10 | Beds24 | **NO-GO**: not verified this session; no writes authorised |
| 11 | Stripe | **NO-GO**: not implemented |

**Fallback if F-1 cannot happen before 14:00:**
- The working pages exist at `https://bolagio-staging.popovic-lazar0603.workers.dev/gallery/werke/g26-0NN`,
  but staging sends `test: true` (enquiries marked `[TEST]`) and labels the booking terms as
  test.
- Do **not** print QR codes for the staging URL. Defer printing rather than print a URL that
  will change.

## H. Rollback

| Change | Rollback |
|---|---|
| `e3ce541` gallery enquiry | `git revert e3ce541`. This restores the broken `redirect: 'error'`, so the gallery enquiry fails again. Not recommended. |
| `0cb21c6` thank-you | `git revert 0cb21c6`. This restores the 404s. Not recommended. |
| Staging deploy | Workers & Pages → bolagio-staging → Deployments → roll back to the previous version (secrets are kept). |
| F-1 custom domain | Remove the custom domain from `bolagio` and re-create the two apex A records (`3.33.130.190`, `15.197.148.33`); mail records are untouched by both steps. |
| F-3 SPF | Restore the previous TXT value. |

No DNS, nameserver, secret, Supabase, Beds24, PayPal, production or n8n change was made by
this session.
