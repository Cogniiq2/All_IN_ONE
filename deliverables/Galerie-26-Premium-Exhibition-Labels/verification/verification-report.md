# Galerie 26 — exhibition labels · verification report

Result: **PASS** · run 2026-12-12T10:44:33+00:00 → 2026-12-12T10:45:46+00:00 (UTC)

Decoders: zbar 0.23.93 · zxing-cpp 3.2.2 · jsqr 1.4.0 · opencv 5.1.0 — four unrelated implementations.

> A physical print scan has **not** been performed and is not claimed here. Print one proof sheet on the final
> stock and printer, then scan every label with an iPhone and an Android phone before printing the run.

## Per artwork

| ID | Title | QR source file | Source SHA-256 | Decoded URL (from the label PDF) | A4 | Grid | Live | Metadata | Print |
|---|---|---|---|---|---|---|---|---|---|
| g26-001 | The Port 13 | `Galerie-26-QR-Assets-v2/svg/g26-001.svg` | `57e0cffdcf81d6f5…` | https://bolagio-residences.de/gallery/werke/g26-001 | ✓ p1/1 | ✓ | 200 · artwork page verified | verified | ready — pending your physical proof scan |
| g26-002 | Imaginary Landscape 21 | `Galerie-26-QR-Assets-v2/svg/g26-002.svg` | `3d635ec7d0b77ca5…` | https://bolagio-residences.de/gallery/werke/g26-002 | ✓ p1/2 | ✓ | 200 · artwork page verified | verified — published fields only; missing: technique, dimensions, year | ready — pending your physical proof scan |
| g26-003 | Imaginary Landscape 89 | `Galerie-26-QR-Assets-v2/svg/g26-003.svg` | `4f251a221b838ea1…` | https://bolagio-residences.de/gallery/werke/g26-003 | ✓ p1/3 | ✓ | 200 · artwork page verified | verified | ready — pending your physical proof scan |
| g26-004 | Imaginary Landscape 90 | `Galerie-26-QR-Assets-v2/svg/g26-004.svg` | `b41e82eb24d9373d…` | https://bolagio-residences.de/gallery/werke/g26-004 | ✓ p1/4 | ✓ | 200 · artwork page verified | verified | ready — pending your physical proof scan |
| g26-005 | Letter 2b | `Galerie-26-QR-Assets-v2/svg/g26-005.svg` | `6bade6c6852bdaa7…` | https://bolagio-residences.de/gallery/werke/g26-005 | ✓ p1/5 | ✓ | 200 · artwork page verified | verified | ready — pending your physical proof scan |
| g26-006 | Letter 3t | `Galerie-26-QR-Assets-v2/svg/g26-006.svg` | `f39b5fa6cbf07122…` | https://bolagio-residences.de/gallery/werke/g26-006 | ✓ p2/1 | ✓ | 200 · artwork page verified | verified — published fields only; missing: technique, dimensions, year | ready — pending your physical proof scan |
| g26-007 | Letter 86 | `Galerie-26-QR-Assets-v2/svg/g26-007.svg` | `2119c2ef8e8dae95…` | https://bolagio-residences.de/gallery/werke/g26-007 | ✓ p2/2 | ✓ | 200 · artwork page verified | verified | ready — pending your physical proof scan |
| g26-008 | Letter 88 | `Galerie-26-QR-Assets-v2/svg/g26-008.svg` | `bdc24b147f20947d…` | https://bolagio-residences.de/gallery/werke/g26-008 | ✓ p2/3 | ✓ | 200 · artwork page verified | verified — published fields only; missing: technique, dimensions, year | ready — pending your physical proof scan |
| g26-009 | Port 15 | `Galerie-26-QR-Assets-v2/svg/g26-009.svg` | `022352571154d65a…` | https://bolagio-residences.de/gallery/werke/g26-009 | ✓ p2/4 | ✓ | 200 · artwork page verified | verified | ready — pending your physical proof scan |
| g26-010 | Port 16 | `Galerie-26-QR-Assets-v2/svg/g26-010.svg` | `30d02114fee0945c…` | https://bolagio-residences.de/gallery/werke/g26-010 | ✓ p2/5 | ✓ | 200 · artwork page verified | verified | ready — pending your physical proof scan |
| g26-011 | The Birds 16b | `Galerie-26-QR-Assets-v2/svg/g26-011.svg` | `ec556356b60a2562…` | https://bolagio-residences.de/gallery/werke/g26-011 | ✓ p3/1 | ✓ | 200 · artwork page verified | verified | ready — pending your physical proof scan |
| g26-012 | The Birds 31 | `Galerie-26-QR-Assets-v2/svg/g26-012.svg` | `60282d0ff34d1132…` | https://bolagio-residences.de/gallery/werke/g26-012 | ✓ p3/2 | ✓ | 200 · artwork page verified | verified — published fields only; missing: technique, dimensions, year | ready — pending your physical proof scan |
| g26-013 | The Birds 054 | `Galerie-26-QR-Assets-v2/svg/g26-013.svg` | `b7f760e8a0171b34…` | https://bolagio-residences.de/gallery/werke/g26-013 | ✓ p3/3 | ✓ | 200 · artwork page verified | verified | ready — pending your physical proof scan |
| g26-014 | The Birds 71 | `Galerie-26-QR-Assets-v2/svg/g26-014.svg` | `7a8fa86a860995e0…` | https://bolagio-residences.de/gallery/werke/g26-014 | ✓ p3/4 | ✓ | 200 · artwork page verified | verified | ready — pending your physical proof scan |
| g26-015 | Letter 18 | `Galerie-26-QR-Assets-v2/svg/g26-015.svg` | `2468105b9acf9f5b…` | https://bolagio-residences.de/gallery/werke/g26-015 | ✓ p3/5 | ✓ | 200 · artwork page verified | verified | ready — pending your physical proof scan |

Full checksums: `qr-source-checksums.sha256` · machine-readable: `verification-manifest.json` / `.csv`.

## The twelve mandatory checks

| # | Check | How | Result |
|---|---|---|---|
| 1 | Original QR files unchanged | SHA-256 of all 20 SVG + 20 PNG in `Galerie-26-QR-Assets-v2/` equal the checksums recorded in its manifest; `git diff` of the QR package, catalogue, images and app is empty | pass |
| 2 | Decoded from the finished labels | each label PDF rasterised at 600 / 300 / 200 / 150 dpi → ZBar, ZXing-C++ and jsQR each return the label's own URL | pass |
| 3 | Decoded from the A4 print PDF | each page rasterised at 600 / 300 / 150 dpi, every label cut out at its trim position and decoded by the same three decoders | pass |
| 4 | Decoded URL ↔ artwork ID on the same label | the reference (G26-NNN) and title are read back from the PDF text layer inside the same trim box and compared with the decoded URL; no decode anywhere returned another work's URL | pass |
| 5 | HTTP 200 on the production domain | GET `https://bolagio-residences.de/gallery/werke/<id>`, redirects not followed — 200 directly | pass |
| 6 | The page shows that artwork | `<title>` = "<title> — Milan Marin — …", `<h1>` = the title, `G26-NNN` on the page, the work's own image path, and the published technique / dimensions / year equal the label's | pass |
| 7 | Print size and lower resolutions | 30 mm code, 0.667 mm modules: decoded at 600 → 72 dpi and from blurred, JPEG-35, 7°-rotated and perspective-warped captures (matrix below) | pass |
| 8 | g26-012 | previously unread by OpenCV in the v2 PNG; in the finished label it decodes with all four decoders at every resolution and every degraded capture (row g26-012 below) | pass |
| 9 | Visual inspection | every label reviewed at 600 dpi and on the contact sheet; magnified 1200 dpi details; printed ink measured at 1200 dpi: every text line starts at 8.00 mm, QR and catalogue number end at 112.00 mm, top 8.00 mm (±0.05 mm); no text in the quiet zone; no placeholder, price or availability text | pass |
| 10 | Physical dimensions | label PDFs exactly 340.157 × 141.732 pt (120 × 50 mm); A4 sheet 3 pages × 595.276 × 841.890 pt; Trim/Crop/MediaBox set; fonts embedded (subset TrueType); no raster images; colour K-only (DeviceGray 0 / 1) | pass |
| 11 | Exactly 15, no duplicates | g26-001 … g26-015 = the published catalogue; 15 distinct IDs and URLs; 15 PDF / SVG / PNG; each once on the A4 sheet | pass |
| 12 | Website and QR assets unchanged | `git status` shows nothing outside this package; no deploy, Worker, DNS, n8n or Cloudflare action was taken | pass |

Module grid: the 45 × 45 modules sampled from an un-antialiased 600 dpi raster of each label PDF and of
each A4 slot equal, module for module, the matrix in the original SVG path — the code was scaled, not changed.

## Decoder matrix

Each cell is ZBar · ZXing · jsQR · OpenCV (✓ = the label's own URL, · = no read; no decoder ever returned a wrong URL).

| ID | 600 | 300 | 200 | 150 | 100 | 72 | blur | jpeg35 | rot7 | perspective | A4 600 | A4 300 | A4 150 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| g26-001 | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ |
| g26-002 | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓· | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ |
| g26-003 | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓· | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ |
| g26-004 | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓· | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ |
| g26-005 | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ |
| g26-006 | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ |
| g26-007 | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓· | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ |
| g26-008 | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓· | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ |
| g26-009 | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓· | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ |
| g26-010 | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓· | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ |
| g26-011 | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓· | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ |
| g26-012 | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ |
| g26-013 | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓· | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ |
| g26-014 | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓· | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ |
| g26-015 | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ | ✓✓✓✓ |

72 dpi is 1.9 px per module, below what a phone camera delivers at reading distance; OpenCV's misses there are
informational. ZBar, ZXing and jsQR read every label at every resolution and every degraded capture.

## QR size

The brief asked for ≈ 28–30 mm; the codes are printed at **30 mm including the quiet zone**
(symbol 24.67 mm, module 0.667 mm). The v2 package's print
specification recommends 35–40 mm; 30 mm is a deliberate choice for a 50 mm label. By the common 10 : 1 rule the
comfortable scan distance is about 25–30 cm — a visitor standing at the label. Include a scan from ≈ 40 cm in
the proof test; if a phone struggles there, the layout can take a 32 mm code without changing its proportions.

## Dimension orientation

Height × width (museum convention, as on the website). Cross-checked against each work's photograph:

| ID | Dimensions | Photograph (w × h px) | Consistent |
|---|---|---|---|
| g26-001 | 140 × 140 cm | 2000 × 2000 | yes |
| g26-003 | 100 × 100 cm | 2000 × 2000 | yes |
| g26-004 | 100 × 100 cm | 2000 × 2000 | yes |
| g26-005 | 50 × 50 cm | 2000 × 2000 | yes |
| g26-007 | 50 × 50 cm | 2000 × 2000 | yes |
| g26-009 | 150 × 200 cm | 2000 × 1500 | yes |
| g26-010 | 150 × 200 cm | 2000 × 1500 | yes |
| g26-011 | 100 × 100 cm | 2000 × 2000 | yes |
| g26-013 | 50 × 50 cm | 2000 × 2000 | yes |
| g26-014 | 100 × 100 cm | 2000 × 2000 | yes |
| g26-015 | 50 × 50 cm | 2000 × 2000 | yes |
