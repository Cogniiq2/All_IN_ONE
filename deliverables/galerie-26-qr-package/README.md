# Galerie 26 — QR code package

Twenty static QR codes, one per permanent artwork ID, each pointing directly at its permanent artwork page:

    https://bolagio.de/gallery/werke/g26-001  …  https://bolagio.de/gallery/werke/g26-020

No shortener, redirect service, tracking parameter or dynamic-QR provider is involved. The codes never change
when a title, price, photograph, order or sale status changes — only the page behind the URL does.

## Contents

| Folder | |
|---|---|
| `svg/g26-NNN.svg` | **Primary print asset.** Vector, black (#000000) on opaque white (#FFFFFF), 4-module quiet zone included, square modules on an integer grid. Nominal size 40 mm — scale freely, proportionally. |
| `png/g26-NNN.png` | 1230 × 1230 px, 30 px per module, pure black/white, no anti-aliasing. For screens and proofs. |
| `manifests/artwork-manifest.csv` | ID → title, artist, specs, URL and file names (UTF-8 with BOM, semicolon-separated). Empty cells mean "not yet supplied", never "none". |
| `manifests/artwork-manifest.json` | The same, machine-readable. |
| `verification/qr-verification-report.md / .json` | Independent decoding results and all checks. |

## Symbol

QR Code Model 2 · version 4 · error correction level Q · 41 modules across including the quiet zone.
At 35 mm: 0.854 mm per module · at 40 mm: 0.976 mm per module.

## Rules for the label design

1. Do not recolour, round, distort, add a logo to, or place anything inside the code.
2. Keep the white quiet zone (it is part of the file). Nothing may intrude into it — no frame, text or edge.
3. Print dark on light only. Never invert. Matte stock avoids glare.
4. Scale proportionally; for raster output use nearest-neighbour, never smoothing.
5. Keep each code beside its own painting: the ID is in the file name and printed nowhere inside the code.
   Check the label's printed ID against the file name on every proof.
6. Printed size 35–40 mm including the quiet zone.

## Status — read before printing

| State | Count |
|---|---|
| generated | 20 / 20 |
| decode verified | 20 / 20 |
| destination configured | 20 / 20 |
| production destination verified | 0 / 20 |
| physical print scan verified | 0 / 20 |
| approved for final printing | 0 / 20 |

**Not approved for final printing.** Outstanding:

- production_destination_verified: the twenty artwork pages are drafts (404 by design) and bolagio.de routing to the gallery is not verified from this environment.
- physical_print_scan_verified: requires a printed proof at final size, scanned with current iOS and Android camera apps.
- approved_for_final_printing: only after both of the above, and after the label design is final.

## Regenerating

`node scripts/gallery/qr.mjs` regenerates this package; output is byte-for-byte identical for the same domain and IDs.
`node scripts/gallery/qr.mjs --check` proves the committed codes equal a fresh generation.
