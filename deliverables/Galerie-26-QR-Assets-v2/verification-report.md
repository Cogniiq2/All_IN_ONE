# Galerie 26 — QR verification report (package v2)

Result: **PASS** · verified 2026-12-07T10:19:40.195Z

Canonical origin: `https://bolagio-residences.de` (from lib/content/brand.ts → SITE_URL)
Encoder: qrcode@1.5.4 · decoders: jsqr@1.4.0 · zbar 0.23.93 · chromium (playwright) SVG rasterisation

> Version 1 (galerie-26-qr-package) — withdrawn: it encoded a domain BoLaGio does not own. Never print it.

## Two different questions

| | Question | Result |
|---|---|---|
| **Encoding** | Does each file contain exactly its own permanent URL? | 20 / 20 codes (all 40 SVG + PNG files) decoded by two independent decoders and matched |
| **Destination** | Does that URL, on the live domain, answer with the artwork's page? | 0 / 20 (checked 2026-12-07T10:19:40.194Z) |

A code can be perfectly encoded and still lead nowhere: encoding is proven here, the destination only
once the domain serves the website and the work is published.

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
| noWwwHost | pass |
| noWithdrawnDomain | pass |
| confirmedProductionHost | pass |
| svgAndPngSameDestination | pass |
| fortyAssetsDecodedByTwoDecoders | pass |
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
| noForbiddenHostInAnyFile | pass |

## Symbol

QR Code Model 2 · version 5 · error correction Q (≈25 % recovery) ·
37 × 37 modules + 4-module quiet zone = 45 modules across.

## Print size

| Printed size (incl. quiet zone) | Module size | Symbol without quiet zone | Rule-of-thumb max. scan distance |
|---|---|---|---|
| 35 mm | 0.778 mm | 28.78 mm | ≈ 35 cm |
| 40 mm | 0.889 mm | 32.89 mm | ≈ 40 cm |

Scan distance follows the common 10 : 1 rule (distance ≈ 10 × code width). Module size stays well above
the ≈ 0.4–0.5 mm commonly treated as the practical minimum for phone cameras. A physical proof is still required.

## Status per code

| ID | URL | Decode verified | SVG = PNG | Live answer | Production destination verified | Print scan verified | Approved for printing |
|---|---|---|---|---|---|---|---|
| g26-001 | https://bolagio-residences.de/gallery/werke/g26-001 | yes | yes | HTTP 200, but not the artwork page | **no** | **no** | **no** |
| g26-002 | https://bolagio-residences.de/gallery/werke/g26-002 | yes | yes | HTTP 200, but not the artwork page | **no** | **no** | **no** |
| g26-003 | https://bolagio-residences.de/gallery/werke/g26-003 | yes | yes | HTTP 200, but not the artwork page | **no** | **no** | **no** |
| g26-004 | https://bolagio-residences.de/gallery/werke/g26-004 | yes | yes | HTTP 200, but not the artwork page | **no** | **no** | **no** |
| g26-005 | https://bolagio-residences.de/gallery/werke/g26-005 | yes | yes | HTTP 200, but not the artwork page | **no** | **no** | **no** |
| g26-006 | https://bolagio-residences.de/gallery/werke/g26-006 | yes | yes | HTTP 200, but not the artwork page | **no** | **no** | **no** |
| g26-007 | https://bolagio-residences.de/gallery/werke/g26-007 | yes | yes | HTTP 200, but not the artwork page | **no** | **no** | **no** |
| g26-008 | https://bolagio-residences.de/gallery/werke/g26-008 | yes | yes | HTTP 200, but not the artwork page | **no** | **no** | **no** |
| g26-009 | https://bolagio-residences.de/gallery/werke/g26-009 | yes | yes | HTTP 200, but not the artwork page | **no** | **no** | **no** |
| g26-010 | https://bolagio-residences.de/gallery/werke/g26-010 | yes | yes | HTTP 200, but not the artwork page | **no** | **no** | **no** |
| g26-011 | https://bolagio-residences.de/gallery/werke/g26-011 | yes | yes | HTTP 200, but not the artwork page | **no** | **no** | **no** |
| g26-012 | https://bolagio-residences.de/gallery/werke/g26-012 | yes | yes | HTTP 200, but not the artwork page | **no** | **no** | **no** |
| g26-013 | https://bolagio-residences.de/gallery/werke/g26-013 | yes | yes | HTTP 200, but not the artwork page | **no** | **no** | **no** |
| g26-014 | https://bolagio-residences.de/gallery/werke/g26-014 | yes | yes | HTTP 200, but not the artwork page | **no** | **no** | **no** |
| g26-015 | https://bolagio-residences.de/gallery/werke/g26-015 | yes | yes | HTTP 200, but not the artwork page | **no** | **no** | **no** |
| g26-016 | https://bolagio-residences.de/gallery/werke/g26-016 | yes | yes | HTTP 200, but not the artwork page | **no** | **no** | **no** |
| g26-017 | https://bolagio-residences.de/gallery/werke/g26-017 | yes | yes | HTTP 200, but not the artwork page | **no** | **no** | **no** |
| g26-018 | https://bolagio-residences.de/gallery/werke/g26-018 | yes | yes | HTTP 200, but not the artwork page | **no** | **no** | **no** |
| g26-019 | https://bolagio-residences.de/gallery/werke/g26-019 | yes | yes | HTTP 200, but not the artwork page | **no** | **no** | **no** |
| g26-020 | https://bolagio-residences.de/gallery/werke/g26-020 | yes | yes | HTTP 200, but not the artwork page | **no** | **no** | **no** |

www host: `https://www.bolagio-residences.de/gallery/werke/g26-001?redirect-check=1` → HTTP 200, but not the artwork page · permanent redirect to the apex, path and query kept: **no**

## Not yet verified

- production_destination_verified: 0/20 permanent URLs answered 200 with their own page at 2026-12-07T10:19:40.194Z. Not verified, e.g. g26-001: HTTP 200, but not the artwork page. The twenty artwork pages are also drafts (404 by design) until the real works are imported and published.
- physical_print_scan_verified: requires a printed proof at final size, on the final label stock, scanned with current iOS and Android camera apps.
- approved_for_final_printing: only after both of the above.

## How each code was decoded

- PNG → jsQR (pure JavaScript decoder, independent of the encoder)
- PNG → ZBar (`zbarimg`, a second, unrelated C decoder)
- SVG → rendered by Chromium at 413 px (35 mm @ 300 dpi), 945 px (40 mm @ 600 dpi) and 103 px with smoothing
  (2.3 px per module, a deliberately poor camera-like capture) → decoded by jsQR and ZBar
- Each decoded string compared byte-for-byte with the URL assigned to that ID, and with no other;
  the SVG and PNG of each ID must decode to the identical string.
- Every file of the package (SVG titles, manifests, label data, reports, README) is scanned for the
  withdrawn domain, a www host and staging hosts; every URL in it must be on the canonical origin.
