# Galerie 26 — handover, state and release gates

Opening: **Saturday 12 December 2026, 14:00**. This document records what exists,
what was measured, what is still open and who has to decide it. Nothing here is
claimed without a check behind it; anything not verifiable from the development
environment is listed as such.

Related: [gallery.md](gallery.md) (architecture) · [gallery-import.md](gallery-import.md)
(adding the real works) · [gallery-enquiry.md](gallery-enquiry.md) (delivery, n8n).

---

## 1. Verdicts

| Decision | Verdict | Why |
|---|---|---|
| **Private staging demonstration (Stage A)** | **GO**, once the staging worker serves this commit (§ 13) | Twenty demonstration works, every screen, viewer, enquiry (test mode), access control, QA below — all verified on a production build. |
| **Production publication (Stage C)** | **NO-GO** | No real artwork content yet (all twenty records are drafts); enquiry delivery not configured; price/VAT wording not approved; privacy notice additions pending; bolagio-residences.de does not yet serve the website (GoDaddy parking — see `docs/domain-bolagio-residences.md`); indexing/navigation not decided. |
| **Final QR label printing** | **NO-GO** | Package v2 (bolagio-residences.de) is generated and independently decoded (40/40 files), but the domain does not serve the website yet (live check 7 Dec 2026: 0/20 — parking page), the works are drafts, and no physical print scan test has taken place. 0/20 approved. **Version 1 (bolagio.de) is withdrawn — never print it.** |

Nothing was merged or deployed to production. No DNS, production secret, Supabase
object or n8n workflow was changed.

---

## 2. Website — URLs

| | |
|---|---|
| Pre-exhibition page (staging) | https://bolagio-staging.popovic-lazar0603.workers.dev/gallery |
| Private demonstration (staging) | https://bolagio-staging.popovic-lazar0603.workers.dev/admin/galerie-vorschau → sign in to BoLaGio Control → forwarded to `/gallery/vorschau` |
| Demonstration works | `/gallery/vorschau/werke/demo-01` … `/gallery/vorschau/werke/demo-20` (twenty links, same host; all 404 without the preview cookie) |
| Permanent artwork URLs (production, once published) | `https://bolagio-residences.de/gallery/werke/g26-001` … `g26-020` |

The preview cookie is valid for eight hours and only for `/gallery/vorschau`.
Without it every preview URL is a plain 404 that reveals nothing.

Demonstration set (all varied on purpose): portrait, landscape, square,
panorama (demo-05 is a tall narrow work), small and large formats; available,
reserved, sold and not-for-sale; price shown, on request and hidden; works with
and without long texts, quotes and detail images. Every demo carries the id
`demo-NN`, the artist "Demonstration", a watermark in every image and a fixed
"Private preview · demonstration works, not by Milan Marin · not public" ribbon.

---

## 3. Requirements matrix

Status: **Done** (implemented and verified) · **Partial** · **Open** (not implemented) ·
**Unverified** (implemented, not verifiable here) · **Blocker** (prevents production).

| § | Requirement | Status | Evidence / note |
|---|---|---|---|
| 1 | Protect accommodation, booking, payments, SEO, infra | Done | 0 SEO differences on 18 accommodation routes vs `87e7442`; robots/sitemap byte-identical; accommodation pages load no gallery CSS/JS/fonts; booking/payment code untouched (diff below). |
| 1 | Minimal, documented shared-file changes | Done | § 11 lists every modified existing file with the reason. |
| 2 | Audit + requirements matrix | Done | This table. |
| 3 | Preserve creative direction | Done | Same components, palette, typography, motion; font subset is pixel-equivalent (0.01–0.33 % anti-aliasing difference). |
| 4 | Private, access-controlled 20-work demo | Done | Signed cookie (own audience, 8 h, path-scoped, HttpOnly, SameSite=Lax, Secure on https), issued only to signed-in operators, off on production; 9 access-control tests; curl/browser checks. |
| 4 | Never in production builds or indexes | Done | `APP_ENV=production` → preview routes and cookie issuance 404; noindex/nofollow/noimageindex with access; not in sitemap. |
| 5 | Homepage with 20 works; pre-exhibition state kept | Done | `/gallery/vorschau` shows 20; `/gallery` keeps the pre-exhibition state until a real work is published. |
| 6 | 20 real records `g26-001…020`, drafts, no invented facts | Done | `lib/gallery/data/artworks.json`; every unverified field empty; schema-validated at build. |
| 6 | Real content (titles, specs, photos, prices) | **Blocker** | Owners must supply and approve (Stage B). |
| 7 | One typed model | Done | `lib/gallery/schema.ts` (zod); view models shared by real and demo works. |
| 8 | Permanent URL, sold stays, unknown → 404, drafts private | Done | `dynamicParams=false`; tests; `g26-999` and drafts 404. |
| 8 | Production route `bolagio-residences.de/gallery/werke/…` | **Unverified / Blocker** | Production is not deployed from here; verify after Stage C deployment. |
| 9–10 | Artwork page and viewer | Done | Browser journey (§ 6): zoom to 600 %, keyboard/drag/wheel pan, focus return, reduced motion. |
| 11–15 | 20 static QR codes, Model 2, ECC Q, 4-module quiet zone, black on white, deterministic | Done | `--check` reproduces byte-identical files. |
| 11–15 | SVG + PNG ≥ 1200 px, manifests, label data, print specifications, verification, README, ZIP | Done | `deliverables/Galerie-26-QR-Assets-v2/` + `.zip` (not under `public/`, never served). v1 withdrawn. |
| 11–15 | Independent decoding | Done | jsQR and ZBar on PNGs and on Chromium rasterisations (413 px, 945 px, 104 px smoothed); cross-checked from the ZIP with OpenCV + ZBar. |
| 11–15 | Six separate states, nothing approved prematurely | Done | 20 generated · 20 decoded · 20 destination configured · **0** production verified · **0** print-scanned · **0** approved. |
| 11–15 | Physical print scan | **Open / Blocker for printing** | Protocol in § 7; needs printed proofs and phones. |
| 16 | No label design | Done | Only print rules for whoever designs the label. |
| 17–18 | Import templates, naming, dry run, validation | Done | 17 import tests; sandbox end-to-end run with every error class. |
| 17–18 | Image pipeline: originals kept, derivatives, metadata stripped, colour, no AI, no crop | Done | Verified in sandbox: EXIF orientation applied, EXIF/GPS removed, sRGB ICC, 4:4:4, proportions unchanged. |
| 19 | Secure enquiry: server-side resolution, rate limit, dedupe, isolation | Done | 15 tests incl. route level; browser test-mode submission. Limits are per worker isolate (§ 9). |
| 19 | End-to-end delivery | **Blocker** | `GALLERY_ENQUIRY_WEBHOOK_URL` set nowhere; form says "not possible right now" until it is. Not production-ready. |
| 20 | Configurable price presentation, no guessed VAT | Done | `shown` requires an owner-supplied price note; `on_request`/`hidden`; sold works never show a price. |
| 20 | VAT / margin scheme / PAngV wording | **Blocker** | Tax adviser (§ 10). |
| 20 | Privacy notice additions | **Blocker** | Drafted points in § 10; legal text by the owners. |
| 21 | Accommodation SEO baseline = final | Done | § 6. |
| 21 | Gallery SEO prepared, not active | Done | `GALLERY.indexable=false`; sitemap entries empty; JSON-LD ready for published works. |
| 21 | Nav link prepared, not applied | Done | § 12. |
| 22 | Reduce gallery fonts, accommodation fonts untouched | Done | 369 KB → 240 KB (−33 %). |
| 22 | LCP/CLS/INP targets, measured separately | Done (demo) / Unverified (real photos) | § 6; re-measure in Stage B with real photographs. |
| 23 | Automated tests | Done | 6 new files, 87 tests; no existing test changed. |
| 24 | Browser QA at all widths, full journey, direct URL, keyboard, reduced motion | Done | § 6. Manual screen-reader test: **not possible here** (no VoiceOver/TalkBack/NVDA). |
| 25 | Four refinement passes | Done | § 8. |
| 26 | Regression, CI | Done locally; CI: see § 13 | 1303/1303 tests. |
| 27 | Release stages A/B/C | Done | § 5. |
| 28 | Deliverables | Done | This document, the QR ZIP, screenshots (sent with the report). |

---

## 4. Production blockers and owner decisions

| # | Item | Owner | What is needed |
|---|---|---|---|
| 1 | Real artwork content | Owners / artist | Titles, year, technique, medium, dimensions, texts, photographs, `content_review: approved` per work — via the import sheet. |
| 2 | Prices and availability | Owners | Per work: price, `price_display`, availability. |
| 3 | VAT / price wording | Tax adviser | Whether sales are by BoLaGio GmbH, commission or on the artist's behalf; standard rate, the reduced rate for works of art (§ 12 (2) Nr. 13 UStG — only for certain sellers) or the margin scheme (§ 25a UStG); the exact price note (PAngV: final price incl. VAT where applicable). Until then: `on_request`. |
| 4 | Enquiry delivery | Owners | Dedicated n8n workflow + Cloudflare secrets ([gallery-enquiry.md](gallery-enquiry.md)); staging test with a real inbox. |
| 5 | Privacy notice | Owners / legal | Additions in § 10. |
| 6 | Production deployment and routing | Owners | Explicit approval; then verify `https://bolagio-residences.de/gallery/werke/g26-0NN` for every published work. |
| 7 | Physical QR test | Owners / printer | § 7, on the real label stock, after 6. |
| 8 | Indexing and navigation | Owners | Set `GALLERY.indexable` and apply § 12 — only after real works are published. |
| 9 | Seller identity on the page | Owners | Who is the contracting party for a sale (BoLaGio GmbH? the artist?) — affects § 3 and the enquiry copy. |

---

## 5. Release stages

**Stage A — private staging demonstration** (ready). Review the twenty
demonstration works on staging; send test enquiries (validated, never delivered).

**Stage B — authentic exhibition on staging.**
1. Fill `content/gallery/import/artworks.csv`, place photographs in `content/gallery/originals/`.
2. `npx vite-node scripts/gallery/import.ts` (dry run) until `0 error(s)`; then `--apply`.
3. Configure staging enquiry delivery; send one real enquiry; confirm the email and `delivered`.
4. Review every work on staging (photography colour, facts, prices); re-measure performance.
5. `npm run typecheck && npm test && npm run build`; commit; staging deploy.

**Stage C — production** (only with explicit owner approval). Requirements:
verified canonical domain · authentic approved content · correct permanent URLs ·
correct prices/availability · verified enquiry delivery on production · approved
privacy and pricing configuration · accommodation regression (`npm test`, SEO
comparison) · SEO configuration decided · no demonstration content (enforced:
preview 404 on production) · each published `https://bolagio-residences.de/gallery/werke/g26-0NN`
answering 200 · QR decode verified (already) · physical scan test (§ 7) · only then
mark `production_destination_verified` / `physical_print_scan_verified` /
`approved_for_final_printing` per code.

---

## 6. Quality assurance — measured results

All browser checks ran in Chromium (Playwright) against a **production build**
(`next build && next start`, `APP_ENV=local`), with a preview cookie minted from
the same secret as an operator session would be.

### Automated tests

| | Start (`87e7442`) | Final |
|---|---|---|
| Test files | 74 | 80 |
| Tests | 1216 passed | 1303 passed |
| Failures | 0 | 0 |

New: `gallery-catalogue` (16), `gallery-preview` (9), `gallery-enquiry` (15),
`gallery-import` (17), `gallery-qr` (24), `gallery-seo` (5) = 87 tests. No
existing test file was modified. `tsc --noEmit` clean, `next lint` clean,
`next build` exit 0. Real-Postgres scripts (`scripts/db-test.sh`) were not run:
no database is touched by this work and no Postgres is available here.

### Visitor journey (§ 24), desktop 1440 × 900 — all passed

| Step | Result |
|---|---|
| 1 Open | `/gallery/vorschau` 200, 20 works |
| 2–3 Browse, select | work 08 opened from the wall |
| 4 Recognise | image fully in the first screen (150–822 px of 900), title and number at the top of the label |
| 5 Specs | Technik · Material · Maße · Werk-Nr. |
| 6 Viewer | opens as modal; focus on "Schließen" |
| 7 Zoom/pan | `+`×2 → 256 %; arrow keys and drag pan; wheel to 600 % (maximum); `0` resets to 100 % |
| 8 Close | Escape closes; focus returns to the artwork button |
| 9 Extended info | texts render; one visible "Über das Werk" heading (a duplicate hidden heading was removed) |
| 10–11 Enquiry, validation | empty submit → name and e-mail errors; malformed e-mail → e-mail error |
| 12 Submit | `POST /api/gallery/enquiry` → 200 `{"status":"test"}`; body contains only id, visitor fields, locale, honeypot, `preview:true` — no title, price or artist from the browser |
| 13 Feedback | "Testanfrage geprüft", focus moved to the heading |
| 14–15 Back, scroll | the header back link restores the exact scroll position (3500 → 3500, 6181 → 6181, 12178 → 12178 px) |
| Language | EN switch: `<html lang="en">`, all copy English |
| Console | 0 errors, desktop and mobile |

**Direct URL entry (QR journey), iPhone 13 emulation:** `/gallery/vorschau/werke/demo-05`
opens with the whole work, catalogue number "05", title and year in the first
screen (title at 600 px of 664 after refinement, § 8); viewer opens and closes by
tap; the purchase bar appears once the inline button has been scrolled past;
0 horizontal overflow.

**Keyboard:** logical tab order (back · wordmark · DE · EN · artwork · enquiry ·
previous · next · footer); visible 1 px focus ring on every stop; in the viewer
focus cycles only inside the dialog (plus the browser's own UI stop).

**Reduced motion:** 0 elements animate or transition; no content is hidden
waiting for a reveal; the viewer opens instantly.

### Widths

320, 375, 390, 430, 768, 1024, 1440, 1920, 2560 px × {pre-exhibition page,
20-work exhibition, artwork page, tall panorama work}: **20 works · 0 overlaps ·
0 px horizontal overflow · 0 console errors** at every width. The preview ribbon
was clipped at 320 px and is fixed (fits at 320–1440, verified).

### Accessibility (axe-core 4, WCAG 2.0/2.1/2.2 A+AA + best practice)

14 scans (desktop and mobile × pre-exhibition page, exhibition, two artwork
pages, a 404 artwork, viewer open, enquiry with errors): **0 violations**.
"Needs review" items resolved: `aria-label` on plain spans (coordinates, "05 / 20")
replaced by visually hidden text; contrast checked by hand — graphite text on paper
6.22 : 1, ink on paper 16.0 : 1 (AA). Touch targets on a phone: all controls ≥ 44 × 44 px except DE/EN (32 × 44),
the header back link (26 px tall, 296 px wide) and the footer text links (20 px tall,
spaced apart) — all meet WCAG 2.2 AA 2.5.8 (24 px or sufficient spacing).
**Not done:** manual screen-reader testing (no assistive technology available here) —
recommend one VoiceOver (iPhone) pass on an artwork page before Stage C.

### Performance — measured, not targets

Conditions: Pixel 5 emulation, Slow 4G (150 ms RTT, 1.6 Mbit/s down), 4× CPU
slowdown, cache disabled, local production server (no CDN), 3 runs each. Demo
images are generated SVGs — **real photographs will be heavier; re-measure in Stage B.**

| Page | LCP (ms) | CLS | INP proxy (ms) | Transfer |
|---|---|---|---|---|
| `/gallery` (pre-exhibition) | 1032 – 1648 | 0.0005 – 0.0062 | — | 586 KB |
| `/gallery/vorschau` (20 works; language switch) | 1628 – 1684 | 0.0005 | 160 – 184 | 488 KB |
| QR entry `/werke/demo-05` (open/close viewer) | 1648 – 1824 | 0 | 96 – 136 | 567 KB |
| `/werke/demo-12` (open enquiry) | 1664 – 1796 | 0 | 128 – 176 | 630 KB |
| *Reference: `/` accommodation home* | *4672 – 4684* | *0* | — | *706 KB* |

Targets: LCP ≤ 2500 ms, CLS ≤ 0.1, INP ≤ 200 ms → met for every gallery page
under these conditions. INP is the longest event-timing duration of the scripted
interactions (lab proxy, not field INP). The accommodation home's LCP is
pre-existing and unchanged by this work (its LCP element is the hero `h1`, gated
by the display font); noted, not touched.

Gallery fonts: 245,836 bytes served vs 369,004 before. Gallery pages also load
the root layout's Inter/Playfair (≈ 87 KB) — removing that would mean changing the
shared root layout, deliberately not done.

### SEO comparison (start `87e7442` vs final, both production builds)

Compared per route: status, title, description, robots, Open Graph/Twitter,
canonical and hreflang links, JSON-LD (hashed), internal links, `h1` count, redirects.

| Routes | Differences |
|---|---|
| `/`, `/apartments`, three apartment pages, `/apartments/does-not-exist`, `/about`, `/contact`, `/book-direct`, `/bayreuth-2026`, `/faq`, `/journal`, a journal article, `/impressum`, `/datenschutz`, `/agb`, `/mieten`, unknown URL (404) | **0** |
| `/robots.txt`, `/sitemap.xml` (16 URLs) | byte-identical |
| `/gallery` | title "Galerie 26 — Kunstgalerie in Bayreuth" (intended) |
| `/gallery/werke/g26-001`, `g26-999` | none (404 before and after) |
| `/gallery/vorschau…` without access | was the site 404 (index, follow); now the gallery 404 (`noindex`), identical to any other unknown gallery URL — reveals nothing about the preview |

### Accommodation isolation

On all twelve public accommodation routes the browser loads 2 stylesheets,
28–29 scripts and exactly two fonts (Inter `e4af272c…`, Playfair `eaead17c…`).
None contains gallery code or styles; none of the three gallery fonts is
requested.

---

## 7. QR codes

Package **v2**: `deliverables/Galerie-26-QR-Assets-v2/` and `deliverables/Galerie-26-QR-Assets-v2.zip`
— `svg/`, `png/`, `manifest.csv/.json` (every field of the brief and every status),
`label-data.csv/.json` (the label fields), `print-specifications.md`,
`verification-report.md/.json`, `README.md`. Encodes
`https://bolagio-residences.de/gallery/werke/g26-NNN` (apex, no www). The longer domain needs QR
version 5 (45 modules incl. quiet zone): 0.78 mm/module at 35 mm, 0.89 mm at 40 mm — 40 mm preferred.

**Version 1 (`galerie-26-qr-package`, bolagio.de) is withdrawn and invalid** — see
`deliverables/Galerie-26-QR-Assets-v1-OBSOLETE.md`.

Encoding vs destination are reported separately: `node scripts/gallery/qr.mjs --live` requests each
permanent URL (read-only GET) and records the answer; a destination counts as verified only on a direct
200 whose page names its own URL.

Regenerate: `node scripts/gallery/qr.mjs` · prove unchanged: `node scripts/gallery/qr.mjs --check`.
The import (`--apply`) runs both automatically.

### Physical print test protocol (required before `approved_for_final_printing`)

1. Only after the twenty production URLs answer 200 (Stage C).
2. Print **proofs on the final label stock and printer**, at the final size
   (35–40 mm including the white quiet zone), from the SVG, unscaled except
   proportionally. Check under a loupe: square modules, no bleed, quiet zone intact.
3. Scan each code with at least one current iPhone (Camera app) and one current
   Android phone (Google Lens / camera), at 20 cm and 50 cm, straight and at ~30°,
   under the gallery's actual lighting (watch for glare on glossy stock).
4. Each scan must open `https://bolagio-residences.de/gallery/werke/g26-0NN` for **that**
   painting — compare the ID on the label, the file name and the opened page.
5. Record per code (date, phones, result) and set `physical_print_scan_verified`;
   only then `approved_for_final_printing`.

---

## 8. Refinement passes (this round)

1. **Curatorial composition** — panorama works span the wall correctly
   (grid rule); varied formats keep their rhythm; no change otherwise.
2. **Interaction** — viewer, enquiry and focus handling verified; the duplicate
   hidden "Über das Werk" heading removed; the enquiry panel of a sold or
   not-for-sale work now asks "Fragen zu diesem Werk?" instead of "Interesse an
   diesem Werk?", matching its button (checked on all twenty demo works).
3. **Mobile QR experience** — on arrival the purchase bar covered the work's
   number and title; it now appears only after the visitor scrolls past the
   label's own button, and the wall image is capped at 60 % of the screen height,
   so image, number, title and year are visible at once.
4. **Art direction** — preview ribbon reduced to one short line on phones and
   fixed at 320 px; screen-reader texts for coordinates and position made bilingual.

No component was redesigned for its own sake.

---

## 9. Security assessment

| Area | Assessment |
|---|---|
| Preview access | HMAC-SHA256 token, own audience `gallery-preview` (an admin session token is rejected), issued only to a signed-in operator, 8 h server-enforced, cookie HttpOnly + SameSite=Lax + Secure on https + path `/gallery/vorschau`. Without it: 404 for pages and images. Off entirely on production. |
| Drafts | Never routable (static params) and never copied to `public/` — an unpublished photograph has no URL. |
| Enquiry input | Browser supplies only the id and the visitor's fields; title, price, availability and URL resolved server-side. Strict validation and length limits; honeypot. |
| Abuse | 5 per 10 min per client and 10-min duplicate suppression — **in memory per worker isolate**, so not a global limit on Cloudflare. Recommended before Stage C: a Cloudflare WAF rate-limiting rule for `POST /api/gallery/enquiry` (owners' Cloudflare account). |
| Delivery | https-only webhook URL, optional HMAC signature (`v1:<ts>:<body>`), 8 s timeout, success only on 2xx; no retries that could duplicate. |
| Logging | One line per enquiry without name, e-mail, phone, message or IP. |
| Files | Demo image route accepts only `demo-NN-<width>.svg` names (path traversal tested). QR package not under `public/`. |
| Secrets | None in the repository; webhook URL/secret are Cloudflare secrets. |
| Isolation | No shared table, route, queue or state with booking or payments. |

---

## 10. Pricing, tax and privacy — for the owners and advisers

**Price presentation** (per work, `price_display`): `shown` (needs a verified
`price_note` — its exact wording, including any VAT statement, comes from the
tax adviser), `on_request` (default), `hidden`.
Sold works never show a price. Enquiries are explicitly non-binding.

**Questions for the tax adviser:** seller of record (BoLaGio GmbH, commission, or
the artist) · applicable VAT rate or margin scheme per work · whether prices must
be shown as final prices (PAngV) when displayed · invoicing and documentation.

**Privacy notice additions** (`/datenschutz`, legal text by the owners):
- Galerie 26 is operated by BoLaGio GmbH (controller) — confirm.
- Artwork enquiries: data processed (name, e-mail, optional phone and message,
  the artwork concerned), purpose (answering pre-contractual enquiries),
  legal basis Art. 6 (1) (b) GDPR, recipients (the e-mail/n8n provider; whether the
  artist receives enquiries), retention period.
- The gallery stores two technical `sessionStorage` entries (`g26-entered`,
  `g26-scroll:*`) for the intro and scroll position — assess under § 25 (2) TDDDG
  (strictly necessary; no consent expected, but confirm).
- The preview cookie concerns operators only (not visitors).

---

## 11. Changed existing files (outside the new gallery modules)

| File | Change | Why |
|---|---|---|
| `package.json`, `package-lock.json` | +3 **dev** dependencies: `qrcode 1.5.4`, `jsqr 1.4.0`, `pngjs 7.0.0` (and their transitive deps) | QR generation and independent decoding; never bundled into the site. |
| `app/sitemap.ts` | +3 lines: import and spread `gallerySitemapEntries()` | Gallery sitemap prepared; returns nothing until `GALLERY.indexable`. Output verified identical. |
| `app/(admin)/admin/(control)/galerie-vorschau/route.ts` | new route inside the admin area | Issues the preview cookie to signed-in operators. No other admin file touched. |
| `docs/gallery.md` | rewritten | Documentation of the final architecture. |

Everything else is inside the gallery's own folders (`app/(gallery)/`,
`app/api/gallery/`, `components/gallery/`, `lib/gallery/`, `scripts/gallery/`,
`content/gallery/`, `deliverables/`, `tests/gallery-*`, `docs/gallery-*`).
The previous `werke/[slug]` route was replaced by `werke/[id]`; it never served a
public page (no work was published), so no redirect is needed.

Not touched: booking, payments, Beds24, Supabase (no migration, no query), n8n,
middleware, root layout, accommodation components, translations, `next.config.js`,
`wrangler.jsonc`, environment configuration.

---

## 12. Navigation link — prepared, NOT applied

Apply only after real works are published and the owners approve. Discreet: one
entry in the footer's "BoLaGio" column of `components/layout/footer.tsx`:

```ts
{ href: '/gallery', label: 'Galerie 26' },
```

(after the `/journal` entry). Together with setting `GALLERY.indexable = true`
in `lib/gallery/content.ts`, which adds `/gallery` and the published works to the
sitemap and switches the gallery to `index, follow`.

---

## 13. Commits, CI, staging, rollback

- Start: `87e7442` · Gallery work: `01264d7`, `3eabe61` (+ this documentation
  update) on `claude/bolagio-success-screens`. Not merged; no pull request.

### CI on `3eabe61` / `00ee010`

| Check | Result | vs. start `87e7442` |
|---|---|---|
| Typecheck, lint, unit tests | success | same |
| Next build and OpenNext (Cloudflare) build | success | same |
| Integration — real code against the local stack | success | same |
| Real Postgres | failure: `inside a 120-day horizon it is derived` (cleaning turnover) | **pre-existing** — identical failure on `87e7442` and the six commits before it |
| End-to-end (Playwright) | 32 passed, 5 failed: G16, G01 (guest booking), F01, F02, F07 (finance) | **pre-existing** — the identical five fail on `87e7442`; no gallery test involved |
| Workers Builds: bolagio-staging | success (deployed) | same |
| Workers Builds: bolagio-preview | failure on `3eabe61`, **success on `00ee010`** (same code + docs) | transient Cloudflare build failure; both workers build and deploy the final code |

The pre-existing failures are in booking and finance flows this work does not
touch; they were not changed or skipped.

### Domain correction — CI on `ae4c19c` (canonical domain bolagio-residences.de, QR package v2)

| Check | Result |
|---|---|
| Typecheck, lint, unit tests | success (1,305 tests locally) |
| Next build and OpenNext (Cloudflare) build | failure on the first run — `next/font` could not parse the Google Fonts response for `app/layout.tsx` (file and dependencies unchanged); **success on the one re-run** → transient external failure |
| Integration | success |
| Real Postgres | the same **pre-existing** failure (`inside a 120-day horizon it is derived`) |
| End-to-end | the same **pre-existing** 5 failures (G16, G01, F01, F02, F07); 32 passed |
| Workers Builds: bolagio-staging / bolagio-preview | success / success |

Staging after `ae4c19c`: `robots.txt` and the sitemap name only `https://bolagio-residences.de`
(16 URLs, 0 old-domain hits); canonical, `og:url` and JSON-LD on `/`, `/apartments`, `/gallery` use the
new origin; preview routes 404 without the cookie; `/admin/galerie-vorschau` → sign-in; enquiry probe 422.
Worker: 2,871.6 KiB gzip (Free-plan limit 3,072 KiB).
SEO regression (48 routes, production build): identical before/after except the domain (and the
sitemap's build-time `lastmod`).

### Worker size

`wrangler deploy --dry-run`: 12,926 KiB raw / **2,866 KiB gzip**. Like-for-like
`worker.js`: 2,230 → 2,306 KiB gzip (**+76 KiB** for the gallery); build-only
code (import, QR libraries) is not in the worker. The rest is pre-existing,
including ≈ 560 KiB gzip of `next/og` wasm for `/opengraph-image`. **Risk:** on
the Workers Free plan the limit is 3 MiB gzip — about 200 KiB headroom. Confirm
the account's plan; on Paid (10 MiB) this is not a concern.

### Staging (`bolagio-staging`, deployed from `3eabe61`, checked without signing in)

| Request | Result |
|---|---|
| `/gallery` | 200, new build, `noindex, follow` |
| `/gallery/vorschau`, `/gallery/vorschau/werke/demo-01`, demo image | 404 (no cookie) |
| `/gallery/werke/g26-001` (draft), `g26-999` | 404 |
| `/admin/galerie-vorschau` | 307 → `/admin/login?next=…` |
| `/`, `/apartments`, `/robots.txt`, `/sitemap.xml` | 200; sitemap 16 URLs, none under `/gallery` |
| `POST /api/gallery/enquiry` with invalid fields | 422 `invalid` (nothing delivered) |

The signed-in preview on staging was not opened from here (it needs an
operator's credentials) — first owner check for Stage A.
- **Rollback (staging):** `git revert <final commit>` on the branch and redeploy,
  or redeploy `87e7442`. The gallery is isolated: reverting removes only gallery
  files, the three dev dependencies and the three sitemap lines; no data migration
  to undo. The QR codes do not change with a rollback (same URLs, same IDs).
- **Rollback (production, later):** redeploy the previous worker version
  (`npx wrangler rollback --env production` or the Cloudflare dashboard).
  Printed QR codes keep working whatever is deployed, as long as `bolagio-residences.de/gallery/werke/<id>`
  is served.

## 14. Not testable from this environment

Real phone-camera scans of printed codes · real e-mail delivery through n8n ·
the production domain and its routing · manual screen-reader testing · real
artwork photographs (colour, weight, LCP) · Safari/WebKit and Firefox engines
(Chromium only; WebKit emulation via device profile, not the real engine).
