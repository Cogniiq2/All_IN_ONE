# Galerie 26 — handover, state and release gates

Opening: **Saturday 12 December 2026, 14:00**. This document records what exists,
what was measured, what is still open and who has to decide it. Nothing here is
claimed without a check behind it; anything not verifiable from the development
environment is listed as such.

Related: [gallery.md](gallery.md) (architecture) · [gallery-import.md](gallery-import.md)
(adding the real works) · [gallery-enquiry.md](gallery-enquiry.md) (delivery, n8n).

---

## −2. Identity mapping and exhibition — state on 11 December 2026, evening (supersedes § −1)

The owners re-supplied the 15 photographs with their original filenames (camera photographs, 1536 × 2048,
canvas on the floor). Each named photograph was matched to the prepared Foto 1–15 by **image matching of
the same photograph**, not by style: SIFT features + RANSAC homography for all 225 pairs, then a visual
side-by-side check. Every named file matches exactly one Foto (359–2,466 geometric inliers; the next best
never exceeds 22), one-to-one and mutually best, rotation ≈ 0° — the prepared photographs keep the
camera's orientation. Evidence: `content/gallery/originals/named/identity-match.json`.

### −2.1 Definitive mapping

Dimensions height × width (cm); prices are the internal selling prices in EUR, shown publicly as
“Preis auf Anfrage”. Technique for all eleven: Fresko auf Leinwand / Fresco on canvas.

| Foto | Id | Source file | Title | cm | Year | EUR | Inliers best / next | Enlarged | State |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `g26-001` | `the Port 13 Gi.webp` | The Port 13 | 140 × 140 | 2026 | 4,900 | 933 / 22 | 1.55× | **published** |
| 2 | `g26-002` | `imaginary landscape 21.webp` | Imaginary Landscape 21 ᵖ ↻ | — | — | — | 1432 / 9 | 1.28× | **published** |
| 3 | `g26-003` | `Imaginary landscape 89.webp` | Imaginary Landscape 89 | 100 × 100 | 2023 | 3,200 | 749 / 10 | 1.8× | **published** |
| 4 | `g26-004` | `imaginary landscape 90.webp` | Imaginary Landscape 90 | 100 × 100 | 2023 | 3,200 | 781 / 18 | 1.63× | **published** |
| 5 | `g26-005` | `letter 2 B .webp` | Letter 2b | 50 × 50 | 2026 | 800 | 500 / 17 | 2.21× | **published** |
| 6 | `g26-006` | `letter 3t.webp` | Letter 37 ᵗ | — | — | — | 413 / 11 | 2.16× | **published** |
| 7 | `g26-007` | `letter 86.webp` | Letter 86 | 50 × 50 | 2023 | 800 | 388 / 10 | 2.54× | **published** |
| 8 | `g26-008` | `letter 88.webp` | Letter 88 ᵖ | — | — | — | 359 / 6 | 2.29× | **published** |
| 9 | `g26-009` | `port 15.webp` | Port 15 | 150 × 200 ↻ | 2026 | 7,200 | 1375 / 20 | 1.32× | **published** |
| 10 | `g26-010` | `Port 16 gi.webp` | Port 16 | 150 × 200 ↻ | 2026 | 7,200 | 1501 / 9 | 1.32× | **published** |
| 11 | `g26-011` | `the birds 16b.webp` | The Birds 16b | 100 × 100 | 2026 | 3,200 | 896 / 9 | 1.7× | **published** |
| 12 | `g26-012` | `The Birds 31.webp` | The Birds 31 ᵖ | — | — | — | 1248 / 8 | 1.29× | **published** |
| 13 | `g26-013` | `The birds 54.webp` | The Birds 054 | 50 × 50 | 2022 | 800 | 442 / 12 | 2.09× | **published** |
| 14 | `g26-014` | `the birds 71.webp` | The Birds 71 | 100 × 100 | 2024 | 3,200 | 2466 / 17 | 1.01× | **published** |
| 15 | `g26-015` | `The letter 18 git .webp` | Letter 18 | 50 × 50 | 2021 | 800 | 2452 / 15 | 1.02× | **published** |

Published: 15. Empty: 5 (g26-016 … -020). Internal prices recorded for the eleven confirmed works (total
€ 35,300); none for the four marked ᵖ.

ᵖ **Owners' instruction, 12 Dec 2026:** all 15 photographed works are available and are published. The four
marked ᵖ carry the title derived from the source file name, **provisionally**, until the exact catalogue
title is confirmed. ᵗ: title confirmed by the owners on 12 Dec 2026 (g26-006, Letter 37 — the file was
named "letter 3t"); its year, dimensions, technique and price are still unconfirmed. Their year, dimensions, technique and price are not confirmed and stay empty; the
public pages omit those lines (no placeholder, no "pending" label). Publishing no longer requires technique
or dimensions (`publicationProblems` in `lib/gallery/schema.ts`); title, artist, photograph and approval
still are.
Port 15 / Port 16: the photographs were portrait (1500 × 2000), but the canvases were photographed on the
floor, so that did not settle orientation. **Owners' correction, 12 Dec 2026 (↻):** Port 15 and Port 16 are
turned 90° so the former left edge is the bottom — they hang landscape, **height 150 × width 200 cm**; The
Birds 71 (g26-014) is turned 90° so the former top edge is the right side. **Second correction, same day:**
Imaginary Landscape 21 (g26-002) is turned 90° counter-clockwise (former left edge is the bottom) — now a
landscape photograph; no dimensions are confirmed yet. The Birds 31 (g26-012) stays portrait, as photographed. Recorded as `rotate` in
`source/prep-log.json`; the importer rebuilt the images; the QR codes are unchanged.

### −2.2 Image fidelity

The prepared photographs were kept (identity and composition verified). Measured against the camera
photographs at the canvas's native resolution: normalised correlation 0.96–0.99, no invented or
missing forms on a detail inspection. They are, however, **enlarged 1.0–2.5×** from the camera
photographs with sharpened texture, and their tone differs (mostly 2–8 L* darker, slightly cooler).
For a sales gallery this is acceptable for the opening; professional photography of each canvas
(≥ 3000 px, colour-checked) should replace them — the import replaces images without touching ids.

### −2.3 Open facts (owners)

Items 1–3 are published under their provisional titles (ᵖ above); confirm the exact title, year, size and
technique, then change the row in the import sheet — the id, page and QR code stay the same.

1. `imaginary landscape 21` (g26-002, portrait 0.642): Traces 21 is **not** assumed. If it is Traces 21,
   the listed 135 × 210 must be read width × height (portrait), unlike the Ports.
2. `letter 3t` (g26-006): Letter 37 or Letter 3b? `letter 88` (g26-008): Letter 89?
3. `The Birds 31` (g26-012, 0.614): no catalogue entry.
4. Availability: the owners confirmed on 12 Dec 2026 that all 15 are available for purchase.
5. Public price wording (PAngV note) before any price is shown; until then “Preis auf Anfrage”.
6. Earlier note corrected: the painted “3B”-like mark on Foto 15 belongs to **Letter 18**, not to
   “letter 3t” — painted marks are not identifiers.

### −2.4 Persistence

Published images are committed under `public/images/gallery/<id>/` (JPEG + AVIF ladder, served as
static assets, not in the Worker bundle). The supplied photographs and the matching evidence are
committed under `content/gallery/originals/` (see its README), so the exhibition can be rebuilt after
any workspace reset.

### −2.4a Artwork pages on the Worker (fixed) — and the same defect outside the gallery

Staging served the new collection but **every** `/gallery/werke/<id>` page as 404. Cause:
`dynamicParams = false` — on the Cloudflare Worker (OpenNext, no incremental cache) prerendered pages
are not served from a cache, so with dynamic rendering switched off every path is a 404. Reproduced
and fixed on the local Worker runtime (`wrangler dev`): the flag is removed, the page's own
`notFound()` keeps drafts and unknown ids at 404 (tested).

**Outside this task's scope, not changed:** `app/(site)/thank-you/[kind]/page.tsx` has the same
`dynamicParams = false`, and all seven confirmation pages (`/thank-you/stay-enquiry`,
`/booking-request`, `/rental-enquiry`, `/business-enquiry`, `/appointment-request`, `/waitlist`,
`/message`) answer **404 on staging** and on the local Worker — a guest who sends an enquiry is
taken to a 404 after a successful submission. Same one-line fix (the page already calls `notFound()`
for unknown kinds); needs the owners' go-ahead as accommodation code.

### −2.5 Verdicts

| Decision | Verdict |
|---|---|
| All 15 paintings identified | **GO** (11 confirmed + 4 identified by filename, metadata unresolved) |
| Artwork integration | **GO** for the 11 |
| Staging exhibition | **GO** |
| Production gallery publication | **NO-GO** until the owners approve production and the domain serves the Worker |
| QR label printing | **NO-GO** — 0/20 live destinations on bolagio-residences.de (checked 11 Dec 21:28 UTC); physical scan test outstanding |

---

## −1. Artwork integration — state on 11 December 2026 (supersedes § 0 where they differ)

Fifteen photographs of works by Milan Marin (Akademischer Künstler und Kunsthistoriker) were
supplied on 11 December 2026 together with a list of eleven confirmed works and four unresolved
filenames.

### −1.1 What was done

- **Images prepared and imported as drafts.** All 15 photographs were already perspective-corrected
  and cropped to the canvas edge (2000 px on the long side, sRGB WebP). They were converted
  losslessly to PNG masters (`content/gallery/originals/g26-0NN-original.png`; the importer accepts
  JPEG/PNG/TIFF only). The only change is the removal of transparent side padding on four photographs
  (pixel-identical inside the crop). No redraw, no enhancement, no upscaling. The importer then built
  JPEG + AVIF derivatives and verified the QR package byte-identical.
- **Identity.** g26-001 … g26-015 = Foto 1 … Foto 15 on the contact sheet
  ([galerie-26-contact-sheet-2026-12-11.jpg](galerie-26-contact-sheet-2026-12-11.jpg)). Each id now
  belongs to the physical painting in that photograph and must never be reassigned. g26-016 … 020
  stay empty drafts.
- **Nothing is public.** All 20 records are `draft` / `pending`; title, year, technique, dimensions,
  price and description are empty. No image is in `public/` (a test guards this).
- **Design refinement** (gallery only): hero with the lead painting once works are published;
  scale-based hanging by verified dimensions (`lib/gallery/hang.ts`); museum wall labels with
  dimensions and price line; “Mehr zu entdecken.” section; the artist's profession; the venue
  address and opening date; refined motion (all neutralised under `prefers-reduced-motion`).

### −1.2 Why the eleven works were not published

The upload renamed the files to `1.webp … 15.webp`; **the original filenames did not reach the
development environment.** Identifying an abstract painting from its appearance alone is exactly
what the brief forbids, so no photograph was given a title. Painted inscriptions on the canvases
are not readable reliably enough to serve as identifiers.

Observable facts, for the owners' convenience only (not identifications):

| Foto | Pixel size | Aspect (W/H) | Consistent with |
|---|---|---|---|
| 2 | 1284 × 2000 | 0.642 | a 135 × 210 cm portrait canvas (the “imaginary landscape 21” / Traces 21 candidate) |
| 9, 10 | 1500 × 2000 | 0.750 | the two 200 × 150 cm canvases (Port 15, Port 16), order unknown |
| 12 | 1227 × 2000 | 0.614 | none of the listed sizes (possibly The Birds 31) |
| all others | 2000 × 2000 | 1.000 | the square works (50×50, 100×100, 140×140) |

**Dimension convention is ambiguous.** The Ports (“200×150”) photograph as portrait, so the list is
height × width there; Traces 21 (“135×210”) would then be landscape, yet the only matching
photograph (Foto 2) is portrait. Either the list mixes conventions or Foto 2 is not Traces 21.
The owners must confirm before any dimension is entered.

### −1.3 Source fingerprints

Re-uploading the same files *with their names* (e.g. as a ZIP) lets the mapping be done
mechanically: the SHA-256 of each file identifies its Foto number.

| Foto | SHA-256 of the uploaded WebP |
|---|---|
| 1 | `fc505080a3ee1adb3326e26a8e0c8d5db611e571a325acf2f7e65f9ba3e1b64c` |
| 2 | `943ffecd66eedca205dcdc600943ec4cc45e1ed78ccbcae506a14dfad1b27175` |
| 3 | `5fe9f0e37d0d6b2bd555c76dfa2a356b9f188f7302c6358734cee42f6415253c` |
| 4 | `f5f6a34a93e157b570a589b32c6e5359d1432fb87146dfd52a46a7ff7db59e21` |
| 5 | `8bf3cf6c354108c6f7edb18337ed09ec59f493c8ec6a6bb83492888dfdd65519` |
| 6 | `5b40c2d3c018bd47861b5d562c17d226a5701c03838e573cb7ecb59ff0cf9622` |
| 7 | `a08374d44d40e279a0655e386b15c5bf121a2d8a020bd4f755cc3e00f17fe81d` |
| 8 | `a01a15ee36f12fe277da7fcd0d82a2ee7a58a44b6df52f57596ca6c38f2a8bf2` |
| 9 | `3b2a05763133ef9d4d834e5653bd8dcdda535bbc48cd62cd0cd24c593d801d87` |
| 10 | `7f9340f8d653ec1dcc82360ed476a043fef2595319adc68e93085c6204653b49` |
| 11 | `15f963d6f3fdcf519ff7cec07ea925fbe03d24a23c1cb3471a056165017c663e` |
| 12 | `e5c41ebd9ca9eb5d4d8875f316d79e297ff5573d789c53f9cead35963355ba45` |
| 13 | `b97c746774dad6d312b4924e0d9dd5e7b46b0a975de7c1965e492f171bbf89ab` |
| 14 | `45df891c454702ae09ec827578af2df545522c3781c32040366e96a179192c76` |
| 15 | `d6c2738b3491bc5cc618bf4eda38fee0d972bf474434bc381c1fcabb3f9689eb` |

The originals and derivatives are git-ignored and live only in the development container. If it has
been reclaimed, re-run the preparation from the re-uploaded files: same crop (opaque pixels only),
PNG master, then the importer.

### −1.4 To publish the eleven confirmed works

1. Owners: “Foto N = filename / title” for all 15 (or re-upload with filenames), confirm H × W,
   confirm the four unresolved works, approve publication and the price display.
2. Fill `content/gallery/import/artworks.csv` for the confirmed ids: `title` (exactly as given,
   never translated), `year`, `technique_de` “Fresko auf Leinwand”, `technique_en` “Fresco on
   canvas”, `height_cm`, `width_cm`, `price` (euros), `price_display` (`on_request` unless a verified
   `price_note_de` exists; the schema refuses `shown` without one), `content_review` `approved`
   (only with the owners' approval), `publication` `published`.
3. `npx vite-node scripts/gallery/import.ts` (dry run), then the same with `--apply`; commit the catalogue and
   `public/images/gallery/<id>/`; staging redeploys from the branch.
4. Unresolved works stay `draft` / `pending` with empty metadata.

Confirmed list as supplied (total € 35,300): Imaginary Landscape 89 & 90 (100×100, 2023, € 3,200 each) ·
Letter 2b (50×50, 2026, € 800) · Letter 86 (50×50, 2023, € 800) · Port 15 & Port 16 (200×150, 2026,
€ 7,200 each) · The Birds 16b (100×100, 2026, € 3,200) · The Birds 054 (50×50, 2022, € 800) ·
The Birds 71 (100×100, 2024, € 3,200) · Letter 18 (50×50, 2021, € 800) · The Port 13 (140×140,
2026, € 4,900).

### −1.5 Verdicts (11 December)

| Decision | Verdict |
|---|---|
| Visual refinement | **GO** — verified with a local QA catalogue (provisional labels, never committed) at 375–1440 px |
| Artwork integration — images | **GO** (drafts, not public) |
| Artwork integration — metadata | **NO-GO** — filenames lost on upload |
| All 15 correctly identified | **NO-GO** |
| Staging exhibition | **NO-GO** until mapped and approved |
| Production gallery publication | **NO-GO** |
| QR label printing | **NO-GO** — domain and physical scan checks still outstanding |

---

## 0. Pre-content completion — state on 7 December 2026 (supersedes § 1 and § 3 where they differ)

Commit `f4b604d` (+ documentation) on `claude/bolagio-success-screens`. Wednesday's
procedure: [GALERIE-26-WEDNESDAY-CONTENT-IMPORT.md](../GALERIE-26-WEDNESDAY-CONTENT-IMPORT.md).

### 0.1 Verdicts

| Decision | Verdict | Why |
|---|---|---|
| 1. Private demonstration | **GO** | Twenty demo works, every state, viewer, enquiry (test mode) verified on a production build today (§ 0.4). Staging serves it behind BoLaGio Control sign-in; the signed-in view could not be opened from here (no operator credentials). |
| 2. Content ingestion | **GO** | Import, validation, image pipeline (JPEG + AVIF), backup, rollback and label export verified end to end with test photographs; waits only for the owners' files. |
| 3. Webhook integration | **GO (website side)** / **NO-GO (end to end)** | Contract implemented and tested against a reference receiver in every failure mode; the owners' n8n workflow and the two Worker secrets do not exist yet. |
| 4. Production | **NO-GO** | No published content; delivery not configured; price/VAT wording, seller of record and privacy additions not approved; the domain does not serve the website; no production authorisation. |
| 5. QR label printing | **NO-GO** | Codes are final and decode 40/40, but 0/20 destinations are live and no physical scan test has happened. |

### 0.2 Requirements matrix (request of 7 Dec, § 3)

Categories: **IV** implemented + verified · **IU** implemented, unverified · **P** partial ·
**M** missing · **OC** blocked by owner content · **EC** blocked by external configuration.

| § | Requirement | State | Evidence |
|---|---|---|---|
| 1 | Owner/engineering split respected — no n8n workflow, no DNS, no labels | IV | No workflow, JSON or n8n change; no DNS or production change; label rules only |
| 2 | Accommodation, booking, payments, Beds24, admin, DB untouched | IV | Diff touches gallery files plus 2 shared lines (site footer flag, off; `.env.example`); SEO snapshot of 48 routes: 0 accommodation differences |
| 4 | Both enquiry types, server-side artwork data, unique id | IV | `galerie-26.enquiry.v2`; 24 route/core tests; live run against the mock receiver |
| 4 | Never success without an explicit acknowledgement | IV | 6 negative tests + live: bare 200 → `ack_missing`, wrong id → `ack_mismatch`, 500 → `http_status`, 10 s → `timeout` (8.0 s) |
| 4 | Idempotency, no unsafe automatic retry | IV | Resend after failure reuses the id (seen in receiver log); `duplicate` after acceptance; no automatic retry |
| 4 | URL/credentials server-only, auth required, HTTPS only | IV | URL without credential → 503; non-HTTPS refused; browser response stripped; tests assert no leak |
| 4 | No PII in logs, test enquiries flagged | IV | Website and receiver logs grep-checked: 0 occurrences of name/e-mail; `test: true` outside production |
| 4 | Real n8n delivery | **EC** | Owners' workflow + `GALLERY_ENQUIRY_WEBHOOK_URL`/`_TOKEN` |
| 5 | 20 immutable records, currency, optional fields vanish, single source | IV | Schema + catalogue tests; `currency` EUR default; one catalogue feeds pages, enquiry, JSON-LD, sitemap index, label export |
| 5 | The real content | **OC** | All 20 records are drafts |
| 6 | Template, fictional example, dry run, apply, publish, rollback | IV | 23 import tests; sandbox run with every error class (handover § 0.4) |
| 6 | Never overwrite verified content unintentionally | IV | Changing an approved record requires the row to re-confirm `content_review` (test) |
| 7 | Fidelity pipeline, originals untouched, AVIF, nothing in the Worker | IV | Orientation, sRGB ICC, metadata stripped, proportions checked, 4:4:4; AVIF ≈ 60 % smaller; 0 image files in the Worker bundle |
| 7 | Real photographs (colour, weight, LCP) | **OC** | Re-measure on Wednesday |
| 8 | Logo slot (header, footer), SVG/PNG, not repeated | IV (with stand-in) | Browser-checked with a test mark; real file **OC** |
| 9 | Premium experience review of the demo | IV | Journey, 9 widths, viewer, enquiry states, reduced motion — no regressions (§ 0.4) |
| 10 | Staging preview | IU | Unauthenticated behaviour verified; signed-in view needs an operator login |
| 11 | Canonical domain, QR mapping unchanged | IV | `qr.mjs --check`: byte-identical after every import; ZIP not regenerated in this commit |
| 11 | Live QR destinations | **EC** | Domain not yet served by the Worker |
| 12 | Unique metadata, canonical, OG/Twitter, JSON-LD, alt, sitemap only published | IV | Gallery Twitter card no longer inherits the accommodation title (fixed); sitemap index test; drafts/demo never listed |
| 12 | Indexing, footer link | **OC** (decision) | `GALLERY.indexable=false`, `GALLERY_SITE_LINK=false` |
| 13 | Legal decisions identified, privacy draft | IV (drafted) | `docs/legal/gallery-privacy-draft.md` — **not** legally verified |
| 13 | Approved legal wording | **OC** | Counsel / tax adviser |
| 14 | Worker size with headroom, images outside the Worker | IV | 2,842.7 KiB gzip (was 2,871.6 / 2,863.0); catalogue bundled once instead of twice |
| 15 | WCAG 2.2 AA checks | IV (automated + scripted) / IU (manual SR) | axe: 0 violations on 14 states; keyboard, focus trap/return, Escape, 44 px controls; no screen reader here |
| 16 | CI failures investigated read-only | IV | § 0.5 |
| 17 | Release checklist | IV (written) | § 0.6 |
| 19 | Wednesday guide | IV | `GALERIE-26-WEDNESDAY-CONTENT-IMPORT.md` |

### 0.3 What changed in this round

| File | Change |
|---|---|
| `lib/gallery/enquiry.ts`, `app/api/gallery/enquiry/route.ts` | v2 payload, explicit acknowledgement, idempotent resend, token and/or HMAC auth, HTTPS rule, PII-free logs |
| `scripts/gallery/enquiry-mock-receiver.mjs` | new — local reference receiver |
| `lib/gallery/schema.ts`, `format.ts`, `view.ts` | currency; AVIF variant |
| `lib/gallery/import.ts`, `scripts/gallery/import.ts` | price/currency columns, demo-text and format checks, approved-record guard, AVIF, backup, sitemap index, size report |
| `components/gallery/primitives.tsx`, `home-client.tsx`, `artwork-client.tsx`, `gallery.css` | `<picture>` with AVIF; logo mark |
| `components/gallery/header.tsx`, `footer.tsx`, `lib/gallery/content.ts` | logo slot, `shareImage`, `GALLERY_SITE_LINK` |
| `lib/gallery/seo.ts`, `app/(gallery)/gallery/layout.tsx`, `page.tsx`, `werke/[id]/page.tsx` | gallery-own OG/Twitter cards, share image |
| `lib/gallery/sitemap-index.ts`, `data/sitemap-index.json`, `urls.ts`, `sitemap.ts`, `catalogue.ts` | sitemap no longer bundles the catalogue |
| `components/layout/footer.tsx` | one conditional gallery link, **off** |
| `.env.example` | three gallery variables, empty |
| `content/gallery/import/*` | templates regenerated (price/currency), fictional example |
| docs | `gallery-enquiry.md` (rewritten), `gallery-import.md`, `legal/gallery-privacy-draft.md`, this section, the Wednesday guide |
| tests | `gallery-enquiry`, `gallery-import`, `gallery-catalogue` extended; `gallery-seo` +1; `gallery-share` new |

Not touched: booking, payments, Beds24, finance, admin, Supabase,
migrations, `wrangler.jsonc`, DNS, secrets, n8n, the QR images and ZIP.

### 0.4 Measured today (production builds, Chromium)

| Check | Result |
|---|---|
| Unit tests | 1,325 / 1,325 (81 files); typecheck clean; `npm run lint` clean |
| `next build`, `cf:build` | success; gallery first-load JS 111–114 kB (earlier build: 111–113 kB; the preview artwork page +1 kB for the `<picture>`/logo code) |
| Worker (`wrangler deploy --dry-run --env staging`) | **2,842.71 KiB gzip** / 12,800 KiB raw; Free-plan limit 3,072 KiB → 229 KiB headroom; 0 image files in the bundle; catalogue present once |
| Enquiry end to end (website build ↔ mock receiver, all 5 modes) | delivered + duplicate; `ack_missing`; `http_status 500`; `ack_mismatch`; `timeout` at 8.0 s — token and HMAC verified; no PII in either log |
| Real-content path (5 imported test works, separate copy) | `<picture>` with AVIF served (`image/avif`); sold → no price; reserved/available states; draft → 404; JSON-LD and canonical on bolagio-residences.de; sitemap still without gallery URLs (`indexable=false`) |
| Import sandbox | every planted error class reported precisely; clean apply 1 min 30 s for 5 works; backup written; QR images byte-identical |
| Demo journey 1440 px | 20 works; viewer zoom 600 %, keyboard/drag/wheel pan, focus trap and return; enquiry validation, test submission (`status: test`); language switch; 0 console errors |
| Widths 320–2560 px (9 widths) | 0 horizontal overflow, 0 overlaps, 20 works at every width |
| axe-core (14 states, desktop + mobile, incl. viewer and enquiry with errors) | 0 violations |
| Reduced motion | 0 hidden reveal elements, 0 animated elements; viewer opens immediately |
| Scroll restoration (back to the exhibition) | exact: 3500 → 3500, 6181 → 6181, page end → page end, at 1440 and 390 px |
| Lab performance (Pixel 5, Slow 4G, 4× CPU; 3 runs) | `/gallery`: LCP 0.94–0.98 s, CLS 0.007 · preview exhibition: LCP 1.61–1.66 s, CLS 0.0005, INP ≤ 104 ms · artwork page: LCP 1.60–1.75 s, CLS 0, INP ≤ 152 ms · accommodation home (reference) LCP 4.48–4.54 s — **demo SVGs; repeat with the real photographs** |
| SEO snapshot, 48 routes | accommodation: 0 differences; gallery: only the intended OG/Twitter fixes; sitemap: only the build-time `lastmod` |

### 0.5 Existing CI failures — read-only investigation

None of these is caused by gallery code, and none of them was modified or skipped.

| Check | Root cause (evidence) | Since | Production impact |
|---|---|---|---|
| Real Postgres — `inside a 120-day horizon it is derived` | Test-order data: `tests/sql/bedroom-package.sql:16-21` deletes `bolagio_units` and re-creates only `schulstrasse-i`, so `channel-turnovers.sql` derives zero turnovers. Fix: upsert both units at the top of `channel-turnovers.sql` | `07c1ffd` (6 Nov) | none — the database code is correct; the test fixture is not |
| E2E G01 (guest booking) | Outdated assertion: expects the text `Referenz · BLG-…`; since `9f3bc66` (27 Sep) confirmation lives on `/booking/confirmed`, where label and number are separate elements (`success-experience.tsx:470-479`) | 27 Sep | none while direct booking is shut — but the later steps of G01 (payment capture, outbox, turnover) have **not run since** |
| E2E G16 | Outdated helper: `pickDates` (`e2e/support.ts:208`) clicks days labelled "— frei"; since `a441799` (20 Oct) the label is "— wählbar, Verfügbarkeit auf Anfrage" | 20 Oct | none |
| E2E F01, F02 (finance) | Headings renamed in `b0893cc` (19 Oct) ("Money", "All entries", nav "Money sections"); `e2e/finance.spec.ts:13-19` not updated | 19 Oct | none for the gallery; finance UI renders |
| E2E F07 | Same rename; earlier (13 Oct, `75cdc1e`) a real mobile overflow on `/admin/finance/profit-loss` (438 > 390 px) — **whether it still exists is unknown** because the test stops earlier | 13 Oct | internal admin page only |

**Assessment.** No application defect is evidenced. But CI has been red since at
least 12 October, so G01, F02 and F07 have not verified their later steps for
7–10 weeks. That does **not** block the gallery or the accommodation site while
`DIRECT_BOOKING_ENABLED=false`; it **does** block enabling direct booking:
fix these four test files (no application change needed for G01/G16/F01/F02)
and get CI green first. Separate, unverified risk: `tests/sql/finance-pipeline.sql:29`
books `current_date + 200`, which will start colliding with the fixed 2027
bookings in `concurrency.sql` as the calendar advances.

### 0.6 Production release checklist

✅ done in code · ⬜ external / owner · 🔒 needs explicit authorisation

| Item | State | Notes |
|---|---|---|
| Gallery code, tests, docs | ✅ | this branch |
| Canonical domain in code (`SITE_URL`, QR, JSON-LD, sitemap) | ✅ | `https://bolagio-residences.de`, apex |
| Production Worker `bolagio` exists in `wrangler.jsonc` (`APP_ENV=production`, `DIRECT_BOOKING_ENABLED=false`) | ✅ | unchanged |
| Domain on Cloudflare, Worker route/custom domain, SSL, www → apex redirect | ⬜🔒 | `docs/domain-bolagio-residences.md`; owners |
| M365 e-mail records (MX, SPF, DKIM, DMARC, autodiscover) preserved when nameservers move | ⬜🔒 | owners — copy every existing record before switching |
| Production env/secrets for the accommodation site (Supabase, Beds24, PayPal, admin session, n8n booking) | ⬜🔒 | as per `docs/production-readiness.md`; not changed here |
| Gallery enquiry secrets `GALLERY_ENQUIRY_WEBHOOK_URL` + `_TOKEN` (and optional `_SECRET`) | ⬜🔒 | after the staging test |
| n8n workflow and its auth, acknowledgement, `test` handling | ⬜ | owners; contract `docs/gallery-enquiry.md` |
| PayPal return URLs and webhook on the new domain | ⬜🔒 | only relevant when direct booking opens; must point at `bolagio-residences.de` |
| Beds24 webhook URL on the new domain | ⬜🔒 | owners |
| Supabase: no gallery dependency | ✅ | the gallery uses no table |
| Privacy notice additions approved and published | ⬜ | draft for counsel |
| Prices, VAT wording, availability per work | ⬜ | in the import sheet |
| Publication (`publication: published`, `content_review: approved`) | ⬜ | import |
| Sitemap/indexing (`GALLERY.indexable`), footer link (`GALLERY_SITE_LINK`) | ⬜ | owner decision; may stay off at opening |
| Accommodation regression | ✅ (today) / ⬜ (on the release commit) | `npm test`, SEO snapshot, smoke test |
| Smoke tests on production | ⬜🔒 | Wednesday guide § 12 |
| QR destinations live (`qr.mjs --live`) | ⬜ | after the domain serves the Worker |
| Physical scan test, then print approval | ⬜ | Wednesday guide § 13 |
| Rollback path | ✅ | `wrangler rollback --env production`; secret delete disables delivery instantly |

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
