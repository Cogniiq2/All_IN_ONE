# Galerie 26 — importing the real artworks

No frontend file is edited to add the works. You fill in one sheet, put the
photographs in one folder, run a dry run, read the report, then import.

## 1. The sheet

Copy `content/gallery/import/artworks.template.csv` (or `.json`) to
`content/gallery/import/artworks.csv`. It has twenty rows, `g26-001` …
`g26-020`, with id, display order and artist pre-filled. The filled-in sheet
stays out of git (it may hold unpublished prices).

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
| `price_eur` | euros: `12500` or `12500,00` — **no thousands separator** |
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

## 2. The photographs

Into `content/gallery/originals/` (not committed — keep the masters in the
owners' archive):

    g26-001-original.jpg       the whole painting (required to publish)
    g26-001-detail-01.jpg      optional details, 01, 02, …

JPEG, PNG or TIFF. Photograph the whole painting, straight on, colour-managed
(embedded profile). Any perspective correction or cropping to the canvas edge
is done by the photographer **before** this step and documented — the
pipeline itself never crops.

## 3. Dry run

    npx vite-node scripts/gallery/import.ts

Reports, per row: unknown or duplicate ids, missing fields, invalid
dimensions/prices/states, missing images, images named for another work,
missing alt texts, characters the gallery fonts lack, orphan files — and
which fields would change. Nothing is written. Fix and repeat until it ends
with `0 error(s)`.

A row set to `published` that is incomplete (no approved review, title,
technique, dimensions, image; a shown price without a verified note; a sold
work showing a price) is an error, and **then nothing at all is imported**.

## 4. Import

    npx vite-node scripts/gallery/import.ts --apply

1. Builds web images into `content/gallery/derivatives/<id>/`: widths 480,
   800, 1280, 1920, 2560 (never larger than the original) and a viewing-room
   file up to 3600 px on the long edge. Camera orientation applied; colour
   converted from the photograph's profile to sRGB and tagged; all other
   metadata (camera, GPS, owner) removed; never cropped, upscaled, retouched
   or filtered; JPEG quality 88, 4:4:4 (no colour subsampling). Each output is
   checked for unchanged proportions and absent metadata.
2. Writes `lib/gallery/data/artworks.json`.
3. Copies images of **published/archived** works to
   `public/images/gallery/<id>/` and removes those of drafts — an unpublished
   painting is never reachable by URL.
4. Regenerates the QR package and its manifest, and proves the QR codes did
   not change.

Then: `npm run typecheck && npm test && npm run build`, review locally,
commit, deploy.

## Wide-gamut photographs

Display-P3 or Adobe RGB photographs are converted to sRGB, the colour space
every browser renders reliably. Colours outside sRGB are mapped into it. If
the owners want wide-gamut delivery for specific works, that is a deliberate
change to `scripts/gallery/import.ts` (keep the embedded profile) — not a
default.
