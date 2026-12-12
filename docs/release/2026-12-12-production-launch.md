# Production launch — 12 December 2026

The ordered owner procedure for taking `bolagio-residences.de` live on the production Worker
`bolagio`. Everything that could be done from the development environment is done and
verified on staging. What remains needs Cloudflare dashboard access, the n8n admin UI or an
owner's machine. Each step names where, what, the kind of value, and how to verify it.

Out of scope today, deliberately: direct paid bookings (stay off: `DIRECT_BOOKING_ENABLED=false`,
units not bookable), PayPal/Stripe, Beds24 writes, the Outbox Event Pump, scheduler migration.

## Owner steps, in order

### 1. n8n — website enquiry workflow (≈10 min)
`https://n8n-bolagio.cogniiq.co`, BoLaGio project. Full procedure: `docs/website-enquiry.md` §5.

1. *Data tables* → create `bolagio_website_enquiries`, columns (all **String**):
   `enquiry_id`, `dedupe_key`, `kind`, `environment`, `received_at`.
2. *Workflows* → *Import from file* → `n8n/website-enquiry/bolagio-website-enquiry.json`.
3. Node *Website enquiry* → Header Auth → new credential: Name `Authorization`,
   Value `Bearer <token>`. Token: `openssl rand -hex 32` in Terminal; store it in the password manager.
4. Node *Send via Microsoft Graph* → same Authentication / Credential Type / credential as the
   Galerie 26 workflow's Graph node. If that node posts to `/me/sendMail`, set
   `mailbox: 'me'` in the `const CONFIG` line of *Validate & render*.
5. Nodes *Find earlier* and *Record enquiry* → select the data table.
6. Publish (activate).

*Verify:* `curl -s -o /dev/null -w '%{http_code}\n' -X POST https://n8n-bolagio.cogniiq.co/webhook/bolagio-website-enquiry`
→ `401` or `403` (exists, auth enforced). `404` means not active.

### 2. Cloudflare — staging secret (1 min)
*Workers & Pages* → `bolagio-staging` → *Settings* → *Variables and Secrets* → *Add* →
type **Secret**, name `ENQUIRY_WEBHOOK_TOKEN`, value = the token from step 1.3 (without
`Bearer `). (`ENQUIRY_WEBHOOK_URL` is already set on staging.)

*Verify:* on `https://bolagio-staging.popovic-lazar0603.workers.dev/contact` send a message →
`/thank-you/message`, and one `[TEST] Nachricht · …` e-mail arrives in info@bolagio-residences.de.
Then report back so the remaining six kinds are run on staging (see "Verification" below).

### 3. Deploy production from a Mac (≈10 min)
Prerequisites: Node 20+, git access to `cogniiq2/All_IN_ONE`, a Cloudflare login with access
to the BoLaGio account.

```bash
git clone https://github.com/cogniiq2/All_IN_ONE.git bolagio-deploy   # or: cd into an existing clone
cd bolagio-deploy
bash scripts/deploy-production.sh <commit sha from the handover>
```

The script checks out exactly that commit, runs typecheck and tests, builds, opens the
Cloudflare login in the browser if needed, deploys `--env production`, then asks (hidden
input) for the two tokens that are not yet set:

| Secret on `bolagio` | Value type | Value |
|---|---|---|
| `ENQUIRY_WEBHOOK_URL` | set automatically | `https://n8n-bolagio.cogniiq.co/webhook/bolagio-website-enquiry` |
| `ENQUIRY_WEBHOOK_TOKEN` | typed, hidden | the token from step 1.3 |
| `GALLERY_ENQUIRY_WEBHOOK_URL` | set automatically | `https://n8n-bolagio.cogniiq.co/webhook/galerie-26-enquiry` |
| `GALLERY_ENQUIRY_WEBHOOK_TOKEN` | typed, hidden | the same Galerie 26 token as on `bolagio-staging` |

Production variables come from `wrangler.jsonc`: `APP_ENV=production`, `BEDS24_MODE=live`,
`DIRECT_BOOKING_ENABLED=false`. No payment, Supabase or Beds24 secret is needed for the public
site; `/admin` stays closed (no `ADMIN_SESSION_SECRET`) until the owners decide otherwise.
Never copy staging payment keys to production.

*Verify:* the script prints status codes for `/`, `/apartments`, `/gallery`, `/contact`,
`/thank-you/message`, `/robots.txt`, `/sitemap.xml` on
`https://bolagio.popovic-lazar0603.workers.dev` — all `200`.

### 4. Domain — attach the apex to `bolagio` (≈5 min, DNS change)
Cloudflare → zone `bolagio-residences.de` → *DNS* → *Records*:

1. Delete exactly the two **A** records of `bolagio-residences.de` pointing to
   `3.33.130.190` and `15.197.148.33` (the GoDaddy parking page), and the **A/CNAME** record
   of `www` (parking). **Do not touch** MX, TXT (SPF, `NETORGFT…`), `_dmarc`,
   `selector1/2._domainkey`, `autodiscover` or any other record.
2. *Workers & Pages* → `bolagio` → *Settings* → *Domains & Routes* → *Add* → *Custom domain* →
   `bolagio-residences.de` → *Add domain*. Repeat for `www.bolagio-residences.de`.
   Cloudflare creates the DNS records and the certificate (a few minutes).
3. Never attach either hostname to `bolagio-staging`.

*Verify:* `curl -sI https://bolagio-residences.de/ | head -1` → `HTTP/2 200`;
`curl -sI 'https://www.bolagio-residences.de/gallery?src=qr' | grep -iE '^(HTTP|location)'` →
`301` and `location: https://bolagio-residences.de/gallery?src=qr`.

### 5. www redirect for static files too (optional, 2 min)
The Worker already answers every page request on `www` with a 301 to the apex, path and query
preserved. Static files (`/_next/static/…`) do not pass through it. For a complete redirect:
zone → *Rules* → *Redirect Rules* → *Create rule* → template **Redirect from WWW to root** →
status 301, *Preserve query string* on → *Deploy*.

### 6. Production enquiry check (5 min)
On `https://bolagio-residences.de/contact` send one message with the owners' own address.
*Verify:* `/thank-you/message`, and an e-mail **without** `[TEST]` in info@bolagio-residences.de.
Repeat on one artwork (`/gallery/werke/g26-001` → purchase enquiry). Delete both e-mails.

### 7. QR print release
After step 4, check the 15 printed destinations (no regeneration needed — the codes are final):

```bash
for n in $(seq -w 1 15); do printf 'g26-0%s %s\n' $n "$(curl -s -o /dev/null -w '%{http_code}' https://bolagio-residences.de/gallery/werke/g26-0$n)"; done
```

All 15 must answer `200`. Print only
`g26-001` … `g26-015`; scan the printed proof of `g26-012` with a phone before the full run.
Never print `g26-016` … `g26-020`.

## E-mail DNS — current state (read from public DNS on 12 Dec 2026)

| Record | Value | Status |
|---|---|---|
| MX | `0 bolagioresidences-de01i.mail.protection.outlook.com` | correct for Microsoft 365 |
| SPF (TXT, one record) | `v=spf1 include:spf.protection.outlook.com -all` | correct — authorises Microsoft 365, no duplicate |
| DKIM | `selector1/2._domainkey` CNAME → Microsoft; both keys resolve | published |
| DMARC | `p=quarantine; adkim=r; aspf=r; rua=mailto:dmarc_rua@onsecureserver.net` | valid; reports go to GoDaddy's collector |

No DNS correction is required. Two owner checks, no DNS edit needed:
- *Microsoft Defender portal* → *Email & collaboration* → *Policies* → *Threat policies* →
  *Email authentication settings* → *DKIM* → `bolagio-residences.de` → status **Enabled**
  ("Sign messages for this domain with DKIM signatures"). Published keys alone do not prove
  signing is on.
- Send a mail from info@bolagio-residences.de to an external mailbox → *Show original* →
  `spf=pass`, `dkim=pass header.d=bolagio-residences.de`, `dmarc=pass`.
- Optional: if nobody reads GoDaddy's DMARC reports, change `rua` to a mailbox the owners read
  (a DNS change — owner decision).
