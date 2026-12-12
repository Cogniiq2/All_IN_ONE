# Galerie 26 — importing the real artworks

No frontend file is edited to add the works. You fill in one sheet, put the
photographs in one folder, run a dry run, read the report, then import.

## 1. The sheet

Copy `content/gallery/import/artworks.template.csv` (or `.json`) to
`content/gallery/import/artworks.csv`. It has twenty rows, `g26-001` …
`g26-020`, with id, display order and artist pre-filled. The filled-in sheet
stays out of git (it may hold unpublished prices).

`content/gallery/import/artworks.example.csv` (and `.json`) shows one
**fully filled, fictional** row (`BEISPIEL-001`, every text starts with
"FIKTIVES BEISPIEL"). It is a model to copy the format from — the importer
refuses it (unknown id, and its text is detected as demonstration content).

Opens correctly in Excel (German settings), LibreOffice and Numbers: UTF-8,
semicolon-separated. Keep the header row exactly as it is.

| Column | Meaning |
|---|---|
| `artwork_id` | permanent id — never change it, never reuse it |
| `display_order` | position in the exhibition (1–20, each once) |
| `title`, `title_translation_de/_en` | title as the artist gave it; optional translation |
| `artist_id` | `milan-marin` (other artists must first be added to `lib/gallery/content.ts`) |
| `year` | creation year, e.g. `2024` |
| `height_cm`, `width_cm`, `depth_cm` | centimetres, e.g. `120` or `80,5` |
| `technique_de/_en`, `medium_de/_en`, `materials_de/_en`, `style_de/_en`, `framing_de/_en` | as verified |
| `short_description_*`, `description_*`, `process_*`, `context_*`, `interpretation_*`, `provenance_*` | texts; German required, English optional |
| `quote_de/_en`, `quote_source` | optional quotation |
| `price` | the amount in the currency below: `12500` or `12500,00` — **no thousands separator, no currency sign** (the old column name `price_eur` is still accepted) |
| `currency` | ISO code; empty = `EUR`. Only currencies listed in `CURRENCIES` (`lib/gallery/schema.ts`) are accepted — currently `EUR` |
| `price_display` | `shown` · `on_request` · `hidden` |
| `price_note_de/_en` | the verified price statement (e.g. VAT wording) — **required for `shown`**, from the tax adviser |
| `availability` | `available` · `reserved` · `sold` · `not_for_sale` |
| `publication` | `draft` · `published` · `archived` |
| `published_at` | optional, e.g. `2026-12-12T14:00:00+01:00` (set automatically when publishing) |
| `content_review` | `approved` once the owners have checked every fact on the row |
| `image_original`, `image_alt_de/_en`, `image_caption_de/_en` | `g26-001-original.jpg` and its description |
| `detail_images`, `detail_alts_de/_en` | `g26-001-detail-01.jpg\|g26-001-detail-02.jpg`, alt texts in the same order, `\|`-separated |
| `seo_title` (≤ 70), `seo_description` (≤ 170) | optional |
| `notes` | ignored — for your own remarks |

Rules: an **empty cell keeps** what is already stored; write `__CLEAR__` to
erase a value. Leave anything unverified empty — the page simply omits it.

**Verified content is protected.** Once a work's `content_review` is
`approved`, a later sheet that changes its facts or texts (title, year,
dimensions, technique, descriptions, price, images …) is refused unless that
row says `approved` (or `pending`) in `content_review` again — so an old or
half-filled sheet can never overwrite checked content by accident. Routine
changes (availability, price display, publication, order) do not need it.

## 2. The photographs

Into `content/gallery/originals/` (not committed — keep the masters in the
owners' archive):

    g26-001-original.jpg       the whole painting (required to publish)
    g26-001-detail-01.jpg      optional details, 01, 02, …

JPEG, PNG or TIFF — checked by content, not by file name: an iPhone HEIC or
an AVIF renamed `.jpg` is refused with the reason. At least 1000 px on the long
edge (error below that); under 2560 px, without an embedded colour profile, or
CMYK produce a warning. Photograph the whole painting, straight on,
colour-managed (embedded profile). Any perspective correction or cropping to the canvas edge
is done by the photographer **before** this step and documented — the
pipeline itself never crops.

## 3. Dry run

    npx vite-node scripts/gallery/import.ts

Reports, per row: unknown or duplicate ids, missing fields, invalid
dimensions/prices/states, unconfigured currencies, missing or unreadable
images, wrong file formats, images named for another work, missing alt texts,
demonstration or placeholder text (e.g. "Lorem ipsum", "FIKTIVES BEISPIEL",
`demo-07`), changes to approved content, characters the gallery fonts lack,
orphan files — and which fields would change. Nothing is written. Fix and repeat until it ends
with `0 error(s)`.

A row set to `published` that is incomplete (no approved review, title or
image; a shown price without a verified note; a sold work showing a price) is
an error, and **then nothing at all is imported**. Year, technique and
dimensions are optional: shown when filled, omitted from the page when not.

## 4. Import

    npx vite-node scripts/gallery/import.ts --apply

1. Builds web images into `content/gallery/derivatives/<id>/`: widths 480,
   800, 1280, 1920, 2560 (never larger than the original) and a viewing-room
   file up to 3600 px on the long edge. Camera orientation applied; colour
   converted from the photograph's profile to sRGB and tagged; all other
   metadata (camera, GPS, owner) removed; never cropped, upscaled, retouched
   or filtered; JPEG quality 88, 4:4:4 (no colour subsampling), plus an AVIF
   (quality 70, 4:4:4) of every ladder width, which supporting browsers load
   instead (≈ 60 % smaller, same pixels and colour; measured on test photos).
   WebP is deliberately not produced (lossy WebP is always 4:2:0). Each output
   is checked for unchanged proportions and absent metadata.
2. Backs up the current catalogue to
   `content/gallery/backups/artworks-<timestamp>.json` (not committed), then
   writes `lib/gallery/data/artworks.json`.
3. Copies images of **published/archived** works to
   `public/images/gallery/<id>/` and removes those of drafts — an unpublished
   painting is never reachable by URL.
4. Regenerates the QR package and its manifest, and proves the QR codes did
   not change.

Then: `npm run typecheck && npm test && npm run build`, review locally,
commit, deploy to staging, review there, and only then production.

The images are static assets served by Cloudflare next to the Worker — they
are **not** in the Worker bundle and do not count against its size limit.
Expect roughly 4 MB of web images per work (JPEG + AVIF, all sizes; ≈ 85 MB
for twenty works, measured on 24-MP test photos). Cloudflare's limits are
25 MiB per file and 20 000 files; twenty works produce about 600 files.

## 5. Publishing and unpublishing

Change `publication` in the sheet (`draft` → `published`) and re-run with
`--apply`. A published work needs an approved review, title and the main
photograph; a shown price needs a verified price note. Year, technique and
dimensions appear once confirmed and are simply left out until then.
To withdraw a work, set `draft` (page and images disappear; its QR code then
leads to "not found" — avoid for labelled works) or `archived` (page stays,
marked as no longer exhibited). A **sold** work stays `published` with
`availability: sold`: its page and QR destination remain.

## 6. Rollback

- **Before commit:** `git checkout -- lib/gallery/data/artworks.json public/images/gallery`
  (or copy the newest file from `content/gallery/backups/` back to
  `lib/gallery/data/artworks.json` and re-run `--apply` with the previous sheet).
- **After deploy:** revert the import commit (`git revert <sha>`), build and
  deploy; the previous catalogue and images return together.
- The originals are never modified by the importer; derivatives can always be
  rebuilt from them.

## Wide-gamut photographs

Display-P3 or Adobe RGB photographs are converted to sRGB, the colour space
every browser renders reliably. Colours outside sRGB are mapped into it. If
the owners want wide-gamut delivery for specific works, that is a deliberate
change to `scripts/gallery/import.ts` (keep the embedded profile) — not a
default.
