# Connecting bolagio-residences.de to the website

**Status: plan only — nothing below has been changed.** Every step needs the owners' explicit
approval. Inventory taken read-only on 7 December 2026 (public DNS via dns.google, HTTP GET).

Canonical origin (owners, 7 Dec 2026): **`https://bolagio-residences.de`** — apex, without www.
`www.bolagio-residences.de` must answer **301 → apex**, keeping path and query.
`bolagio.de` is **not** BoLaGio's domain and is used nowhere.

In the code the domain lives in one place: `SITE_URL` in `lib/content/brand.ts` (canonicals, hreflang,
sitemap, robots, JSON-LD, Open Graph, PayPal return URLs, e-mail links, QR codes). The application does
not redirect hosts itself; the www → apex redirect belongs at Cloudflare's edge (step 8).

---

## 1. What is there today

| | Today |
|---|---|
| Registrar / DNS | GoDaddy — nameservers `ns09.domaincontrol.com`, `ns10.domaincontrol.com` |
| Website | GoDaddy parking page: apex `A 3.33.130.190`, `A 15.197.148.33`; `www CNAME → apex` |
| E-mail | **Microsoft 365, bought through GoDaddy** (tenant `NETORGFT21196354`) — live, must not break |
| DNSSEC | **off** (no DS record at the .de registry) |
| CAA | none (any public CA may issue) |
| IPv6 | no AAAA |

### DNS records to preserve exactly (all DNS-only / grey cloud at Cloudflare)

| Type | Name | Value | Purpose |
|---|---|---|---|
| MX | `@` | `0 bolagioresidences-de01i.mail.protection.outlook.com` | inbound mail |
| TXT | `@` | `NETORGFT21196354.onmicrosoft.com` | Microsoft 365 domain verification |
| TXT | `@` | `v=spf1 include:secureserver.net -all` | SPF |
| TXT | `_dmarc` | `v=DMARC1; p=quarantine; adkim=r; aspf=r; rua=mailto:dmarc_rua@onsecureserver.net;` | DMARC |
| CNAME | `selector1._domainkey` | `selector1-bolagioresidences-de01i._domainkey.netorgft21196354.w-v1.dkim.mail.microsoft` | DKIM |
| CNAME | `selector2._domainkey` | `selector2-bolagioresidences-de01i._domainkey.netorgft21196354.w-v1.dkim.mail.microsoft` | DKIM |
| CNAME | `autodiscover` | `autodiscover.outlook.com` | Outlook setup |
| CNAME | `lyncdiscover` | `webdir.online.lync.com` | Teams / Skype |
| CNAME | `sip` | `sipdir.online.lync.com` | Teams / Skype |
| CNAME | `msoid` | `clientconfig.microsoftonline-p.net` | Microsoft sign-in |
| CNAME | `email` | `email.secureserver.net` | GoDaddy webmail link |
| SRV | `_sip._tls` | `100 1 443 sipdir.online.lync.com` | Teams / Skype |
| SRV | `_sipfederationtls._tcp` | `100 1 5061 sipfed.online.lync.com` | Teams / Skype federation |
| CNAME | `_domainconnect` | `_domainconnect.gd.domaincontrol.com` | GoDaddy Domain Connect (harmless; keep) |

Public DNS shows only names that were queried; before switching, also export the GoDaddy zone
(GoDaddy → Domain → DNS → ⋯ → Export zone file) and compare it line by line — it is the only complete list.

Records **not** to carry over: the two parking `A` records on `@` (replaced by the Worker in step 7).

---

## 2. Why a full Cloudflare zone

The website runs as the Cloudflare Worker `bolagio` (`wrangler.jsonc` → `env.production`). A Worker can
only be attached to a hostname whose DNS zone is on Cloudflare (Workers Custom Domains). A partial
(CNAME) setup that leaves DNS at GoDaddy needs Cloudflare's Business plan; pointing GoDaddy A records
at a Worker is not possible. So: **move DNS hosting (nameservers) to Cloudflare; keep the registration
and Microsoft 365 at GoDaddy.** No domain transfer.

The zone must be added in the **same Cloudflare account as the Worker `bolagio`** (the account the
staging and preview workers run in), or the custom domain cannot be attached.

---

## 3. Prerequisites (before step 1)

1. **Production worker ready.** I could not see from here whether `bolagio` exists or is configured:
   production has never been deployed from this branch. Before the domain points at it, the owners
   approve a production deployment (`npm run cf:build && npx wrangler deploy --env production`) with its
   secrets (`ADMIN_SESSION_SECRET`, Supabase, Beds24, PayPal live, n8n — see `docs/production-readiness.md`)
   and check it at its `bolagio.<account>.workers.dev` address. `DIRECT_BOOKING_ENABLED` stays `false`.
2. **GoDaddy zone exported** (above) and kept.
3. A quiet time window; the owners can reach GoDaddy (login, 2FA) and Cloudflare.

---

## 4. Step by step

Each step says whether it is visible to the public. Nothing before step 5 changes anything outside Cloudflare.

**Step 1 — add the zone (invisible).** Cloudflare dashboard → *Add a domain* → `bolagio-residences.de`
→ plan **Free** → *Quick scan for DNS records* → continue. Cloudflare shows two assigned nameservers
(`<name>.ns.cloudflare.com`). **Do not change nameservers yet.**

**Step 2 — complete and correct the records (invisible).** In *DNS → Records*:
- add every record from the table in § 1 that the scan missed (DKIM, SRV, `msoid` and
  `_domainconnect` are often missed);
- set **every** mail/Microsoft record to **DNS only (grey cloud)** — a proxied MX target or
  autodiscover breaks mail;
- keep the two parking `A` records on `@` for now, **DNS only** — so the apex keeps answering exactly
  as today during the nameserver change;
- `www`: CNAME → `bolagio-residences.de`, **Proxied (orange)** — needed for the redirect in step 8.

**Step 3 — compare (invisible).** Against the exported GoDaddy zone, record by record. Optionally query
Cloudflare's assigned nameservers directly — they normally answer for a pending zone:
```
dig +short MX bolagio-residences.de @<first>.ns.cloudflare.com
dig +short TXT bolagio-residences.de @<first>.ns.cloudflare.com
dig +short CNAME selector1._domainkey.bolagio-residences.de @<first>.ns.cloudflare.com
dig +short SRV _sip._tls.bolagio-residences.de @<first>.ns.cloudflare.com
```
Each must equal § 1. If anything differs, fix it before step 5.

**Step 4 — SSL settings (invisible).** *SSL/TLS → Overview*: **Full (strict)**. *Edge Certificates*:
*Always Use HTTPS* on · *Minimum TLS* 1.2 · *Automatic HTTPS Rewrites* on · **HSTS off for now**.
*Speed*: *Rocket Loader* off (it rewrites Next.js scripts). *Security*: leave *Bot Fight Mode* off —
it can block PayPal and Beds24 webhooks.

**Step 5 — switch nameservers (public; the only step that can affect e-mail).** GoDaddy → *My Products*
→ `bolagio-residences.de` → *DNS* → *Nameservers* → *Change nameservers* → *I'll use my own
nameservers* → enter the two Cloudflare nameservers → save; accept GoDaddy's warning about its own DNS
no longer being used. DNSSEC is off, so there is no DS record to remove first.
- Do **not** delete or edit the GoDaddy zone afterwards: it is the rollback.
- Propagation: minutes to 24 h (the .de delegation TTL). During that time some resolvers ask GoDaddy,
  some Cloudflare — both hold identical records, so mail and the parking page keep working.

**Step 6 — wait for "Active" (invisible).** Cloudflare e-mails and shows the zone as *Active*.
Check: `dig +short NS bolagio-residences.de` → the two Cloudflare names.
Send a test mail to and from a `@bolagio-residences.de` mailbox; Microsoft 365 admin centre →
*Settings → Domains → bolagio-residences.de* → *Check health*.

**Step 7 — attach the website (public; replaces the parking page).**
1. *DNS → Records*: delete the two parking `A` records on `@` (a custom domain cannot be added while
   another record holds the hostname).
2. *Workers & Pages* → `bolagio` → *Settings → Domains & Routes* → *Add* → *Custom domain* →
   `bolagio-residences.de` → *Add*. Cloudflare creates the DNS record and the certificate (usually
   under 15 minutes). Between 1 and 2 the apex is briefly unresolvable — it shows only a parking page
   today, so there is no real outage.

**Step 8 — www → apex, 301 (public).** *Rules → Redirect Rules → Create rule*:
- name: `www to apex`
- *Custom filter expression*: `(http.host eq "www.bolagio-residences.de")`
- *Then*: type **Dynamic**, expression `concat("https://bolagio-residences.de", http.request.uri.path)`,
  status **301**, **Preserve query string: on** → *Deploy*.

**Step 9 — verify (read-only).**
```
curl -sI https://bolagio-residences.de/                      # 200, served by the Worker
curl -sI "https://www.bolagio-residences.de/apartments?x=1"  # 301, location: https://bolagio-residences.de/apartments?x=1
curl -sI http://bolagio-residences.de/                       # 301 → https
curl -s  https://bolagio-residences.de/robots.txt            # Sitemap: https://bolagio-residences.de/sitemap.xml
curl -s  https://bolagio-residences.de/sitemap.xml | head    # only bolagio-residences.de URLs
dig +short MX bolagio-residences.de                          # unchanged
node scripts/gallery/qr.mjs --live                           # QR destinations: answers recorded per code
```
Then mail test again (send and receive).

**Step 10 — external systems that must learn the new domain** (each a separate owner approval; none
was changed):

| System | Setting | New value |
|---|---|---|
| PayPal (live app) | webhook URL | `https://bolagio-residences.de/api/webhooks/paypal` (only if the website, not the Edge Function, receives PayPal events — exactly one) |
| Beds24 | booking webhook | `https://bolagio-residences.de/api/webhooks/beds24?token=…` (see `docs/beds24-webhook.md`) |
| n8n (production workflows) | `BOLAGIO_SITE_URL` | `https://bolagio-residences.de` |
| Supabase vault (production) | the production counterpart of the `bolagio_staging_url` secret used by the scheduled jobs | `https://bolagio-residences.de` |
| PayPal return / cancel URLs | — | automatic: built from `SITE_URL` |
| Google Search Console / Bing | add domain property (DNS TXT) and submit `/sitemap.xml` | — |

No CORS allow-list, auth callback or origin allow-list in the code depends on the domain.

**Step 11 — after one stable week (optional, recommended).**
- **DNSSEC:** Cloudflare *DNS → Settings → Enable DNSSEC* → copy the DS values → GoDaddy → *Domain →
  DNSSEC* → add DS (key tag, algorithm 13, digest type 2, digest). Verify with
  `dig +short DS bolagio-residences.de`.
- **HSTS:** `max-age=15552000`, without *preload*; `includeSubDomains` only after checking every
  subdomain is HTTPS-capable.
- **CAA** (if wanted): allow the CAs Cloudflare uses (`letsencrypt.org`, `pki.goog`, `ssl.com`,
  `digicert.com`) — otherwise certificate renewal fails.

---

## 5. Interruptions

| Service | Expected interruption |
|---|---|
| Website | None that matters — today it is a parking page. Minutes of no answer at step 7. |
| E-mail / Microsoft 365 | **None, if § 1 is complete at Cloudflare before step 5.** The single real risk is a missing or proxied mail record — hence steps 2–3. |
| Booking / payments | None — direct booking stays off; webhooks keep their current targets until step 10. |

## 6. Rollback

- **Before step 5:** delete the zone at Cloudflare. Nothing public changed.
- **After step 5 (DNSSEC off):** GoDaddy → *Nameservers* → *GoDaddy default nameservers*. The untouched
  GoDaddy zone answers again (parking page + mail) within minutes to 24 h.
- **After step 11 (DNSSEC on):** first remove the DS record at GoDaddy and wait 24 h, *then* switch
  nameservers back — otherwise validating resolvers reject the domain (mail included).
- **Website only:** remove the custom domain from the Worker (or roll the Worker back:
  `npx wrangler rollback --env production`). DNS and mail are unaffected.

## 7. QR labels

The Galerie 26 codes (`deliverables/Galerie-26-QR-Assets-v2/`) encode
`https://bolagio-residences.de/gallery/werke/g26-001 … g26-020`. **No label may be printed** until
step 9 shows each published work answering 200 at its URL (`--live` → production destination verified)
and the physical scan test has passed (`print-specifications.md`).
