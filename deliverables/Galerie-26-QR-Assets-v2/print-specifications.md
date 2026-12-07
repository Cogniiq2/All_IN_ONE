# Galerie 26 — print specifications for the wall labels

These are production rules for whoever lays out and prints the labels. They do not change the label
design. **Nothing may be printed for the exhibition until the README's status table shows
"approved for final printing" 20 / 20.**

## Label

| | |
|---|---|
| Format | 120 × 80 mm, landscape |
| Stock | matte (uncoated or matte-laminated) — no gloss: glare defeats phone cameras |
| Colour | the QR code always pure black (K 100 %, #000000) on white; never inverted, never tinted |
| Content | from `label-data.csv` / `.json` — title, artist, year, technique, style, dimensions, artwork ID |
| Price | **none** — prices are never printed on the label (they change; the page behind the code shows them) |
| ID | print the artwork ID (e.g. G26-001) small on the label, so a proof can be checked against the file name |

## QR code on the label

| | |
|---|---|
| Source file | `svg/g26-NNN.svg` (vector) — the PNG only for screen proofs |
| Printed size | 35–40 mm square **including** the white quiet zone, which is part of the file |
| Module size | 0.778 mm at 35 mm · 0.889 mm at 40 mm |
| Symbol | QR Model 2, version 5, error correction Q, 45 modules across incl. quiet zone |
| Scaling | proportional only; raster output nearest-neighbour, never smoothed |
| Clear space | nothing — no text, rule, frame or label edge — inside the quiet zone |
| Never | recolour, round the modules, add a logo or text inside, distort, crop the quiet zone |
| Placement | at a comfortable phone height, not in a recess that shadows it; the label beside its own painting |
| Scan distance | ≈ 35–40 cm comfortable maximum (10 : 1 rule) |

Every code encodes exactly `https://bolagio-residences.de/gallery/werke/<id>` — the apex domain, no www, no
parameter. If a decoded proof shows anything else, stop: it is not from this package.

## Proof and approval (in this order)

1. The domain serves the website and all twenty pages answer at their permanent URLs
   (README status: production destination verified 20 / 20).
2. Print proofs on the final stock and printer at the final size.
3. Check under a loupe: square modules, no bleed, quiet zone intact.
4. Scan each with a current iPhone (Camera app) and a current Android phone (camera / Google Lens),
   at 20 cm and 50 cm, straight and at about 30°, under the gallery's actual lighting.
5. Each scan must open the page of **that** painting — compare the ID on the label, the file name
   and the opened page.
6. Record per code (date, phones, result); only then approve for final printing.

## Superseded

Version 1 (galerie-26-qr-package) — withdrawn: it encoded a domain BoLaGio does not own. Never print it.
