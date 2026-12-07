# Galerie 26 — Wednesday content import (9 December 2026)

The exhibition opens on **Saturday 12 December 2026, 14:00**. Everything that
does not depend on the owners' content is finished (see
`docs/galerie-26-handover.md`). On Wednesday the remaining steps are: receive
content → import → review on staging → external configuration → approvals →
production. Each step below says **who** does it and **how you know it worked**.

Related: [import reference](docs/gallery-import.md) ·
[enquiry contract](docs/gallery-enquiry.md) ·
[privacy draft and owner decisions](docs/legal/gallery-privacy-draft.md) ·
[QR package](deliverables/Galerie-26-QR-Assets-v2/README.md)

---

## 1. Files to provide

| What | Format | Required |
|---|---|---|
| The filled-in sheet | `artworks.template.csv` (Excel/Numbers/LibreOffice, UTF-8, `;`) **or** `artworks.template.json` from `content/gallery/import/` | yes |
| One main photograph per work | JPEG, TIFF or PNG; whole painting, straight on, colour profile embedded; ≥ 2560 px on the long edge recommended (1000 px minimum) | yes, for every work to be published |
| Detail photographs | same format, optional | no |
| The official logo | SVG (preferred) or transparent PNG ≥ 200 px tall | no — the typographic wordmark stays until it arrives |
| Photographer and artist permission | written: web publication, share previews, labels | yes, before publishing (see § 11) |

Deliver everything in **one ZIP or one shared folder**, not as e-mail
attachments of single files (mail clients recompress photographs). Do **not**
send HEIC (iPhone default) — export as JPEG or TIFF. Do not crop, filter or
"enhance" for the web — the pipeline makes every size; it never alters colour
or composition.

## 2. Photo naming

```
g26-001-original.jpg        the whole work (required to publish)
g26-001-detail-01.jpg       optional details: 01, 02, 03 …
g26-001-detail-02.jpg
g26-002-original.tif
```

The prefix is the **permanent artwork ID** — the one printed in the QR code.
A photo named for one ID but listed on another row is refused. The file
content is checked, not just the name (a PNG called `.jpg` is refused).

## 3. Required information (per work to be published)

| Column | Example |
|---|---|
| `artwork_id` | `g26-001` — pre-filled, never change |
| `display_order` | `1` … `20`, each once — pre-filled, may be rearranged |
| `title` | as the artist gave it |
| `year` | `2024` |
| `height_cm`, `width_cm` | `120`, `80,5` |
| `technique_de` | `Öl auf Leinwand` |
| `availability` | `available` · `reserved` · `sold` · `not_for_sale` |
| `price_display` | `shown` · `on_request` · `hidden` |
| `price` + `price_note_de` | only for `shown`: `4800` (no thousands separator, no €) and the verified price wording from the tax adviser, e.g. "inkl. 7 % MwSt." |
| `image_original` + `image_alt_de` | `g26-001-original.jpg` and a factual description of what is visible (for blind visitors and search engines) |
| `short_description_de` | one or two sentences |
| `content_review` | `approved` — the owners confirm every fact on the row |
| `publication` | `published` (or `draft` to keep it hidden) |

**Without a verified price note, use `on_request`.** A sold work stays
`published` with `availability: sold` — its page and QR code keep working, the
price disappears.

## 4. Optional information

English versions of every text (`*_en`; German is shown when English is
empty) · `depth_cm` · `medium_*`, `materials_*`, `style_*`, `framing_*` ·
`description_*`, `process_*`, `context_*`, `interpretation_*` · `quote_*`
with `quote_source` · `provenance_*` · detail photographs with their alt texts
· `seo_title` (≤ 70) / `seo_description` (≤ 170) · `notes` (never imported).
Anything left empty is simply not shown — no placeholder, no gap.

A complete fictional row to copy the format from:
`content/gallery/import/artworks.example.csv` (it is marked "FIKTIVES BEISPIEL"
and the importer refuses it).

## 5. How to supply the logo

1. File: `galerie-26.svg` (or `galerie-26.png`, transparent, ≥ 200 px tall), dark on transparent.
2. Placed at `public/images/gallery-brand/`.
3. In `lib/gallery/content.ts` set
   `logo: { src: '/images/gallery-brand/galerie-26.svg', width: <viewBox width>, height: <viewBox height> }`.
4. It replaces the small wordmark in the **header and footer** only. It is not
   placed on artwork photographs, in the full-screen viewer, or on share images
   (those show the work itself). The large typographic "Galerie 26" in the
   exhibition opening is part of the page design and stays unless the owners
   decide otherwise.
5. If it looks too large or small: one CSS variable, `--g-logo-h` (default
   `1.25em` of the wordmark size) in `app/(gallery)/gallery/gallery.css`.

Verified with a stand-in test mark (not committed): header 95 × 24 px, footer
75 × 19 px, no overflow at 390 and 1440 px.

## 6. Record → QR mapping

| Artwork ID | Permanent URL = QR content | QR files |
|---|---|---|
| `g26-001` | `https://bolagio-residences.de/gallery/werke/g26-001` | `svg/g26-001.svg`, `png/g26-001.png` |
| … | … | … |
| `g26-020` | `https://bolagio-residences.de/gallery/werke/g26-020` | `svg/g26-020.svg`, `png/g26-020.png` |

Rule: **the ID never changes and is never reused.** Whatever painting is
entered on row `g26-007` is the painting whose label carries QR `g26-007`.
Titles, prices, order and status can change any time — the code stays valid.
The QR images are generated only from the domain and the ID; every import
proves they are byte-identical to the committed package.

## 7. The import

Done by the operator of the repository (a developer or a Claude Code session).

```bash
# 1. place the sheet and the photographs (neither is committed to git)
cp <delivery>/artworks.csv  content/gallery/import/artworks.csv
cp <delivery>/photos/*       content/gallery/originals/

# 2. dry run — writes nothing; repeat until it ends with "0 error(s)"
npx vite-node scripts/gallery/import.ts

# 3. apply — derivatives (JPEG + AVIF), catalogue (with backup), public images, QR/label data
npx vite-node scripts/gallery/import.ts --apply

# 4. checks
npm run typecheck && npm run lint && npm test && npm run build
npm run cf:build && npx wrangler deploy --dry-run --env staging   # Worker must stay < 3,072 KiB gzip
```

Measured on 7 Dec with test photographs: 5 works in **1 min 30 s** including
QR verification; the dry run caught every planted error class (wrong format,
disguised HEIC/AVIF, too small, photo of another work, demo text, USD, invalid
dimension, unknown availability, missing file, duplicate row, incomplete
publish). Twenty works: expect ~5 minutes. The `--apply` summary prints the
catalogue's size in the Worker; above 90 KiB it tells you to confirm the
Worker size (today: 2,842.7 KiB of 3,072 KiB; twenty fully written works are
estimated at +60–90 KiB).

Then commit (catalogue, sitemap index, `public/images/gallery/`, QR package)
and push to `claude/bolagio-success-screens` → staging deploys automatically.

## 8. Staging review

`https://bolagio-staging.popovic-lazar0603.workers.dev/gallery` — the real,
public view (only published works). For every work:

- [ ] photograph: complete, not cropped, colour as the original (check on a calibrated screen and a phone)
- [ ] title, year, technique, dimensions, texts exactly as approved
- [ ] availability and price (or "Preis auf Anfrage") correct; sold works show no price
- [ ] "Werk vergrößern": full-screen viewer, zoom, the detail is sharp
- [ ] `…/gallery/werke/g26-0NN` opens directly (this is what the QR code opens)
- [ ] drafts answer 404
- [ ] a test enquiry (after § 10) arrives, marked as test

The private demonstration preview stays available for comparison:
`/admin/galerie-vorschau` (sign in to BoLaGio Control).

## 9. Label data export

The import regenerates `deliverables/Galerie-26-QR-Assets-v2/label-data.csv`
/ `.json` (title, artist, year, technique, style, dimensions, ID, URL, QR file
names) and the `.zip`. The QR images inside do not change. Hand
`label-data.csv` + the `svg/` files to the label designer.
`print-specifications.md` has the size, stock and proof rules. Labels carry
**no price**.

## 10. Webhook configuration

Full contract: `docs/gallery-enquiry.md` → "How to connect the owner-provided
n8n webhook". In short:

1. n8n workflow: Webhook node (POST, Header Auth `Authorization: Bearer <token>`,
   respond via "Respond to Webhook"), your processing, then **Respond to Webhook**
   with `{"accepted": true, "id": "{{ $('Webhook').item.json.body.id }}"}` —
   within 8 seconds. For `test: true` never write to the enquirer.
2. `npx wrangler secret put GALLERY_ENQUIRY_WEBHOOK_URL --env staging` and
   `… GALLERY_ENQUIRY_WEBHOOK_TOKEN --env staging`.
3. Staging test (curl in the contract § C): `delivered` → repeat gives
   `duplicate` → workflow off gives `delivery_failed`.
4. Production: the same two secrets with `--env production`, after approval.

## 11. Approvals still required (owners)

| Approval | Needed for |
|---|---|
| Content of each work (`content_review: approved`) | publishing that work |
| Artist's and photographer's permission (web, share preview, labels) | publishing |
| Seller of record and VAT treatment → price wording | any `price_display: shown` |
| Privacy notice additions (`docs/legal/gallery-privacy-draft.md`) | production enquiries |
| Indexing (`GALLERY.indexable`) and the accommodation-site footer link (`GALLERY_SITE_LINK`) | search engines / navigation — may stay off for the opening |
| Production deployment | § 12 |
| Label printing | § 13 |

## 12. Production release

Only with the owners' explicit authorisation. Order:

1. Domain: `bolagio-residences.de` on Cloudflare, served by the `bolagio` Worker (owners; `docs/domain-bolagio-residences.md`).
2. Production secrets (§ 10.4).
3. Deploy the reviewed commit to production (`npm run cf:build && npx wrangler deploy --env production`, or the owners' pipeline).
4. Smoke test: `/`, `/apartments`, `/gallery`, every published `/gallery/werke/g26-0NN` → 200; drafts 404; `/gallery/vorschau` → 404; one real enquiry → `delivered`, `test: false`.
5. Accommodation regression: home, an apartment page, the enquiry form, `robots.txt`, `sitemap.xml`.

The full checklist with what is done in code and what is external:
`docs/galerie-26-handover.md` § "Production release checklist".

## 13. Live QR verification

After production serves the domain:

```bash
node scripts/gallery/qr.mjs --live    # requests all 20 permanent URLs, records the answers in the verification report
```

Expected: every **published** work → 200 on `https://bolagio-residences.de/gallery/werke/g26-0NN`;
unpublished IDs → 404 until published. Then print **one proof label** on the
real stock and scan it with at least one iPhone and one Android phone at
arm's length and in the gallery's light (protocol: handover § 7). Only when all
labels to be hung pass is printing approved. **Until then: NO-GO for printing.**

## 14. Rollback

| What went wrong | Undo |
|---|---|
| Wrong content, before commit | `git checkout -- lib/gallery/data public/images/gallery deliverables/Galerie-26-QR-Assets-v2*` — or copy the newest `content/gallery/backups/artworks-*.json` back and re-run `--apply` |
| Wrong content, after deploy | fix the sheet and re-import (fastest), or `git revert <import commit>` and redeploy |
| One work must disappear now | set `publication` to `draft`, re-import, deploy (its QR then shows "not found" — prefer `archived` or `not_for_sale` for hung works) |
| Enquiry delivery misbehaves | `npx wrangler secret delete GALLERY_ENQUIRY_WEBHOOK_URL --env production` → the form says "not possible right now — write directly" |
| Production deploy broke something | `npx wrangler rollback --env production` (previous Worker version) |

Printed QR codes survive every rollback: they only need
`https://bolagio-residences.de/gallery/werke/<id>` to be served.
