# Galerie 26 — metadata still missing

Source: `lib/gallery/data/artworks.json` (the published catalogue). These labels print the artist and the
title only — the missing lines are omitted, never filled with placeholders. When the owners supply the
facts, they go into the catalogue first (the import sheet), then the labels are rebuilt from it
(`source/build.py` → `render.cjs` → `finish.py` → `verify.py`); the QR codes do not change.

| ID | Title | Missing | Note |
|---|---|---|---|
| g26-002 | Imaginary Landscape 21 | technique, dimensions, year | title is provisional (taken from the photo file name) — please confirm its exact spelling |
| g26-006 | Letter 37 | technique, dimensions, year | title confirmed by the owners on 12 Dec 2026 (corrected from the file-name title "Letter 3t") |
| g26-008 | Letter 88 | technique, dimensions, year | title is provisional (taken from the photo file name) — please confirm its exact spelling |
| g26-012 | The Birds 31 | technique, dimensions, year | title is provisional (taken from the photo file name) — please confirm its exact spelling |

Please supply, per work: **year** · **technique** (e.g. "Fresco on canvas") · **height × width in cm**
(height first) · and confirm the **title** exactly as it should be printed.

Complete on all eleven other labels: year, technique, dimensions. Not printed on any label (not part of the
label brief, mostly also empty in the catalogue): style, medium, materials, framing, depth.
