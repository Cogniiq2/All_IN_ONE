# Galerie 26 — QR verification report

Result: **PASS** · verified 2026-12-07T08:21:56.454Z

Canonical origin: `https://bolagio.de` (from lib/content/brand.ts → SITE_URL)
Encoder: qrcode@1.5.4 · decoders: jsqr@1.4.0 · zbar 0.23.93 · chromium (playwright) SVG rasterisation

## Global checks

| Check | Result |
|---|---|
| exactlyTwentyIds | pass |
| exactlyTwentyUniqueUrls | pass |
| exactlyTwentySvg | pass |
| exactlyTwentyPng | pass |
| allDecode | pass |
| decodedUrlMatchesAssignedArtwork | pass |
| noStagingDomains | pass |
| noDuplicateDestinations | pass |
| noQueryParameters | pass |
| noRedirectRuleForGalleryRoutes | pass |
| quietZonesAdequate | pass |
| fileNamingCorrect | pass |
| svgStructureValid | pass |
| rasterCrisp | pass |
| pngAtLeast1200px | pass |
| svgRasterisedAndDecoded | pass |
| secondDecoderZbar | pass |

## Symbol

QR Code Model 2 · version 4 · error correction Q (≈25 % recovery) ·
33 × 33 modules + 4-module quiet zone = 41 modules across.

## Print size

| Printed size (incl. quiet zone) | Module size | Symbol without quiet zone | Rule-of-thumb max. scan distance |
|---|---|---|---|
| 35 mm | 0.854 mm | 28.17 mm | ≈ 35 cm |
| 40 mm | 0.976 mm | 32.2 mm | ≈ 40 cm |

Scan distance follows the common 10 : 1 rule (distance ≈ 10 × code width). Module size stays well above
the ≈ 0.4–0.5 mm commonly treated as the practical minimum for phone cameras. A physical proof is still required.

## Status per code

| ID | URL | Generated | Decode verified | Destination configured | Production destination verified | Print scan verified | Approved for printing |
|---|---|---|---|---|---|---|---|
| g26-001 | https://bolagio.de/gallery/werke/g26-001 | yes | yes | yes | **no** | **no** | **no** |
| g26-002 | https://bolagio.de/gallery/werke/g26-002 | yes | yes | yes | **no** | **no** | **no** |
| g26-003 | https://bolagio.de/gallery/werke/g26-003 | yes | yes | yes | **no** | **no** | **no** |
| g26-004 | https://bolagio.de/gallery/werke/g26-004 | yes | yes | yes | **no** | **no** | **no** |
| g26-005 | https://bolagio.de/gallery/werke/g26-005 | yes | yes | yes | **no** | **no** | **no** |
| g26-006 | https://bolagio.de/gallery/werke/g26-006 | yes | yes | yes | **no** | **no** | **no** |
| g26-007 | https://bolagio.de/gallery/werke/g26-007 | yes | yes | yes | **no** | **no** | **no** |
| g26-008 | https://bolagio.de/gallery/werke/g26-008 | yes | yes | yes | **no** | **no** | **no** |
| g26-009 | https://bolagio.de/gallery/werke/g26-009 | yes | yes | yes | **no** | **no** | **no** |
| g26-010 | https://bolagio.de/gallery/werke/g26-010 | yes | yes | yes | **no** | **no** | **no** |
| g26-011 | https://bolagio.de/gallery/werke/g26-011 | yes | yes | yes | **no** | **no** | **no** |
| g26-012 | https://bolagio.de/gallery/werke/g26-012 | yes | yes | yes | **no** | **no** | **no** |
| g26-013 | https://bolagio.de/gallery/werke/g26-013 | yes | yes | yes | **no** | **no** | **no** |
| g26-014 | https://bolagio.de/gallery/werke/g26-014 | yes | yes | yes | **no** | **no** | **no** |
| g26-015 | https://bolagio.de/gallery/werke/g26-015 | yes | yes | yes | **no** | **no** | **no** |
| g26-016 | https://bolagio.de/gallery/werke/g26-016 | yes | yes | yes | **no** | **no** | **no** |
| g26-017 | https://bolagio.de/gallery/werke/g26-017 | yes | yes | yes | **no** | **no** | **no** |
| g26-018 | https://bolagio.de/gallery/werke/g26-018 | yes | yes | yes | **no** | **no** | **no** |
| g26-019 | https://bolagio.de/gallery/werke/g26-019 | yes | yes | yes | **no** | **no** | **no** |
| g26-020 | https://bolagio.de/gallery/werke/g26-020 | yes | yes | yes | **no** | **no** | **no** |

## Not yet verified

- production_destination_verified: the twenty artwork pages are drafts (404 by design) and bolagio.de routing to the gallery is not verified from this environment.
- physical_print_scan_verified: requires a printed proof at final size, scanned with current iOS and Android camera apps.
- approved_for_final_printing: only after both of the above, and after the label design is final.

## How each code was decoded

- PNG → jsQR (pure JavaScript decoder, independent of the encoder)
- PNG → ZBar (`zbarimg`, a second, unrelated C decoder)
- SVG → rendered by Chromium at 413 px (35 mm @ 300 dpi), 945 px (40 mm @ 600 dpi) and 96 px with smoothing
  (≈ 2.3 px per module, a deliberately poor camera-like capture) → decoded by jsQR and ZBar
- Each decoded string compared byte-for-byte with the URL assigned to that ID, and with no other.
