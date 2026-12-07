# Galerie 26 — the gallery's digital exhibition

`/gallery` and `/gallery/werke/<id>` (e.g. `/gallery/werke/g26-001`). A route
group of its own (`app/(gallery)/gallery/`), isolated from the accommodation
website: own layout, stylesheet (`gallery.css`, every rule under `.g26`) and
fonts. The accommodation pages load none of its CSS, fonts or scripts
(verified per release, see the handover). Not linked from the website, not in
the sitemap, and `noindex` until `GALLERY.indexable` is set (owners' launch
decision).

Related: [gallery-import.md](gallery-import.md) (adding the real works) ·
[gallery-enquiry.md](gallery-enquiry.md) (enquiry delivery, n8n) ·
[galerie-26-handover.md](galerie-26-handover.md) (state, verdicts, release).

## Architecture

```
lib/gallery/
  schema.ts            the artwork record (zod) — one source of truth; publication guard; price line
  data/artworks.json   the twenty real records g26-001 … g26-020 (all drafts until imported)
  catalogue.ts         server-only loader: validates at build, refuses an invalid published record
  content.ts           gallery settings, exhibition, artist registry (GALLERY.indexable)
  view.ts              view models — the real exhibition and the preview share every component
  demo.ts              twenty demonstration works for the private preview (never real, never Milan Marin)
  preview.ts           preview access control (signed cookie, own audience, 8 h, off on production)
  enquiry.ts           enquiry core: validation, server-side resolution, dedupe, honest outcomes
  import.ts            content import core (CSV/JSON → catalogue), unit-tested
  sitemap.ts           gallery sitemap entries — empty until indexable
  copy.ts / format.ts  bilingual UI strings, number/dimension/price formatting
app/(gallery)/gallery/
  page.tsx, home-client.tsx          /gallery — pre-exhibition state until a work is published
  werke/[id]/                        permanent artwork page (static, dynamicParams=false)
  vorschau/                          private preview (404 without access, 404 on production)
  fonts/                             subsetted OFL fonts (scripts/gallery/fonts.py) + licences
app/api/gallery/enquiry/route.ts     POST — enquiry delivery
app/(admin)/admin/(control)/galerie-vorschau/route.ts   issues the preview cookie to signed-in operators
components/gallery/                  header, footer, viewer, enquiry panel, availability, primitives
scripts/gallery/qr.mjs               QR generation + independent verification + package
scripts/gallery/import.ts            content import CLI (dry run by default) + image pipeline
scripts/gallery/fonts.py             reproducible font subsetting
deliverables/Galerie-26-QR-Assets-v2/ the QR package v2 (+ .zip) — not served by the website
content/gallery/                     import templates; originals/ and derivatives/ stay out of git
```

## Permanent identity

Every artwork has an immutable id `g26-NNN`. It is the key everywhere: the
route, the QR code, the enquiry, the manifest, the image folder. It never
depends on title, price, artist, photograph, order, availability or
exhibition, and is never reused. The permanent URL is

    https://bolagio-residences.de/gallery/werke/g26-001

built from `SITE_URL` in `lib/content/brand.ts` (the verified canonical
origin) and the id — nothing else. Consequences:

| Change | URL / QR code |
|---|---|
| title, texts, price, photograph, display order | unchanged |
| reserved / sold | unchanged — the page stays, without a price |
| exhibition ends (`archived`) | unchanged — the page stays, marked as no longer exhibited, off the overview |
| unknown id (`g26-999`) or a draft | 404 (static params; `dynamicParams = false`) |

Three independent axes on every record: `publication` (draft · published ·
archived), `availability` (available · reserved · sold · not_for_sale) and
`priceDisplay` (shown · on_request · hidden), plus `contentReview` (pending ·
approved). `publicationProblems()` lists what a record lacks before it may go
public; the import and the build both enforce it.

## Private preview — real access control

`/gallery/vorschau` shows the twenty demonstration works with the production
components. Access:

1. Sign in to BoLaGio Control (`/admin/login`).
2. Open `/admin/galerie-vorschau` — it issues `g26_preview`: an HMAC-signed
   token (`ADMIN_SESSION_SECRET`, audience `gallery-preview`), HttpOnly,
   Secure, SameSite=Lax, path `/gallery/vorschau`, eight hours.
3. You are forwarded to `/gallery/vorschau`.

Without a valid token every preview route — pages and generated images — is a
plain 404 whose head reveals nothing. An admin session token is not accepted
in its place. On production (`APP_ENV=production`, or unset) the preview does
not exist at all. Demonstration enquiries are validated by the server and
never delivered. Demo works carry ids `demo-NN` (never `g26-`), the artist
"Demonstration", and a watermark in every image.

## QR codes

`node scripts/gallery/qr.mjs` → `deliverables/Galerie-26-QR-Assets-v2/` and
`.zip`. Static, Model 2, version 5, error correction Q, 4-module quiet zone,
45 modules across (0.78 mm/module at 35 mm, 0.89 mm at 40 mm). Verified with
two independent decoders (jsQR, ZBar) on the PNGs and on Chromium
rasterisations of the SVGs (print resolution and a deliberately poor
2.3 px-per-module capture). The generator refuses any SITE_URL that is not
`https://bolagio-residences.de` exactly (no www, never the withdrawn
bolagio.de) and fails if any active file names another host. `--live` records
what each permanent URL answers. Version 1 (bolagio.de) is withdrawn —
`deliverables/Galerie-26-QR-Assets-v1-OBSOLETE.md`. `--check` proves the committed codes equal a fresh, deterministic
generation. Status per code is kept in six separate states — see the
package README; **none is approved for printing yet**.

## Enquiries

`POST /api/gallery/enquiry`. The browser sends only the artwork id and the
visitor's details; the server resolves the work from the catalogue,
validates, rate-limits (5 / 10 min / client), drops honeypot submissions,
de-duplicates (10 min) and delivers to `GALLERY_ENQUIRY_WEBHOOK_URL`. The
visitor sees "received" only after a 2xx from that endpoint; otherwise
"not possible right now — write to us directly". Details:
[gallery-enquiry.md](gallery-enquiry.md).

## SEO (prepared, not active)

- `GALLERY.indexable = false` → every gallery page `noindex`, gallery sitemap
  entries empty (`lib/gallery/sitemap.ts`, wired into `app/sitemap.ts`).
- Switching it on: only after the works are published and the owners approve.
  Then `/gallery` and every *published* work enter the sitemap; artwork pages
  carry `VisualArtwork` JSON-LD with the permanent URL as `@id`.
- Never indexable: drafts (404), the preview (404 without access; noindex,
  nofollow with it), demonstration works, archived works (not in the sitemap).
- Navigation link for approval (not applied): see the handover, § Navigation.

## Fonts

Newsreader (roman + italic) and Archivo, OFL 1.1, self-hosted from
`app/(gallery)/gallery/fonts/`, built by `scripts/gallery/fonts.py`: axes
restricted to what the gallery uses (measured in the rendered pages —
Newsreader wght 300–400, opsz 16–72; Archivo wght 300–700, wdth 62–100) and
the Latin/German character set. 240 KB instead of 369 KB; rendering is
pixel-equivalent. The accommodation font system is untouched. The importer
warns if a real text needs characters outside the fonts (e.g. Latin
Extended-A); rebuild the fonts then (instructions in `fonts.py`).

## Creative direction

Unchanged from the approved first build: the wall-label thesis, warm paper
palette, Newsreader/Archivo typography, restrained motion (`--g-*` tokens in
`gallery.css`), reduced-motion support, the FLIP viewing room with zoom
1–6×, no colour alteration of artworks.

## Tests

`npm test` includes `tests/gallery-*.test.ts` (catalogue, preview access,
enquiry, import, QR package, SEO). The QR suite decodes all twenty committed
PNGs and compares every SVG module with a fresh encoding.

## Open points (NEEDS CONFIRMATION)

See the handover for the full list with owners. In short: the real works
(facts, photographs, approval), price presentation and tax treatment per
work (tax adviser), the enquiry delivery endpoint, privacy-notice additions,
connecting bolagio-residences.de to the website (docs/domain-bolagio-residences.md), a physical QR print test, and the
indexing/navigation decision.
