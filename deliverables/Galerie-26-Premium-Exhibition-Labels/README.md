# Galerie 26 — exhibition labels

Fifteen wall labels, one for each published work by Milan Marin, g26-001 … g26-015.
Finished size **120 × 50 mm**, identical for all fifteen.

**Print this:** `print/Galerie-26-Exhibition-Labels-A4.pdf`, three A4 pages with five labels each,
at **100 % / "Actual size"**.

## Contents

| Folder | What |
|---|---|
| `print/Galerie-26-Exhibition-Labels-A4.pdf` | the print file: A4 portrait, 3 pages × 5 labels, 6 mm apart, cut marks outside the trim, a 100 mm check bar |
| `labels/pdf/` | one vector PDF per label, page = trim (120 × 50 mm), for a print shop or a single reprint |
| `labels/svg/` | the same labels as editable SVG (live text, the fonts embedded as subsets) |
| `labels/png-600dpi/` | 2835 × 1182 px, rasterised from the PDFs, for screens and proofs (not for printing) |
| `previews/contact-sheet.png` | all fifteen together, on the gallery's wall colour |
| `previews/representative-labels-600dpi.png` | short title (Port 15), long title (Imaginary Landscape 89), incomplete metadata (The Birds 31) |
| `previews/detail-1200dpi-*.png` | magnified details: typography, QR modules, footer |
| `verification/` | report, manifest (JSON / CSV), QR source checksums, missing metadata |
| `source/` | the deterministic pipeline and the fonts (SIL OFL 1.1) |

File names carry the immutable artwork ID and the title, e.g. `g26-009_port-15.pdf`.

## The design

The label is the website's artwork label translated to paper, using the same typefaces, hierarchy and line.

- **Artist:** Archivo 500 in tracked capitals, the website's `.g-label`.
- **Title:** Newsreader italic, the website's `.g-title`, set at 17 pt with an optical size for print. It is the largest element on the label, and every title fits on one line.
- **Facts:** technique, dimensions (height × width) and year, each on its own line, in Archivo regular. The last line always sits on the QR code's bottom edge. A missing fact is left out; nothing stands in its place.
- **One hairline**, 0.1 mm, across the full width. It is the website's footer rule.
- **Footer:** the Galerie 26 wordmark (Newsreader italic *Galerie* with condensed Archivo **26**, as in the site header) and the permanent catalogue number G26-NNN.
- **One 8 mm margin all round**, measured to the printed ink rather than to text boxes, and verified at 1200 dpi:
  - every line starts on the same left edge;
  - the QR code and the catalogue number end on the same right edge;
  - the capitals of the artist line and the top of the QR code share the top edge.
- **Everything is 100 % black on unprinted white**, with no grey tints, rich black, gradients, shadows or borders. Hierarchy comes from typeface, size, weight, case and spacing. Fine grey type breaks into dots on most printers, while solid black stays sharp at 6.5 pt.
- **The background is the paper itself.** The warmth should come from the stock (see below), never from ink. A printed tint would make the QR code's pure-white quiet zone show as a pale box.

## QR codes

- The original vector files from `Galerie-26-QR-Assets-v2/svg/` are embedded byte for byte: their `<rect>` and module `<path>` are unchanged. The only changes are proportional scaling to 30 mm (quiet zone included) and placement.
- They are matched to labels by artwork ID only.
- After printing, the 45 × 45 module grid read back from the PDFs is identical, module for module, to each source file. See `verification/verification-report.md`.

## Printing

1. Open the A4 PDF in Acrobat or Preview and print at **Actual size / 100 %**. Turn off "Fit", "Shrink oversized pages" and toner saving, and choose the highest quality.
2. Check scale on the first sheet: the bar in the right margin must measure exactly **100 mm**.
3. The PDF is black on white only, in DeviceGray, so it prints on the black (K) channel alone. Black-and-white or greyscale mode is fine.
4. Stock: a **matt, uncoated, natural-white or warm-white** card, about 300–350 g/m². Never gloss, because glare defeats phone cameras.
   - For a rigid label, mount the print on 3–5 mm white foam board, or have a print shop print directly onto it.
   - The individual PDFs in `labels/pdf/` are made for that.
5. Cut with a ruler and scalpel or a guillotine, along the lines the cut marks define. The marks stop 2 mm short of the label, so no mark lands on it. The labels need no bleed because nothing is printed to their edges.
6. Hang each label to the right of its own painting at a comfortable height, not in shadow. The QR code needs light.

### Proof before the run (not yet done)

Print **one** A4 sheet on the final stock and printer. Then:

1. Scan every label with an iPhone (Camera app) and an Android phone (camera or Google Lens), at about 20 cm and 40 cm, straight on and at about 30°, under the gallery light.
2. Check that each scan opens the page of the work named on that label.
3. Only then print the run.

A physical print scan has not been performed here.

## Rebuilding

Run from the repository root; Python 3 needs fontTools, uharfbuzz, pypdf, Pillow, OpenCV and zxing-cpp:

```bash
python3 deliverables/Galerie-26-Premium-Exhibition-Labels/source/make_fonts.py
python3 deliverables/Galerie-26-Premium-Exhibition-Labels/source/build.py
node    deliverables/Galerie-26-Premium-Exhibition-Labels/source/render.cjs
python3 deliverables/Galerie-26-Premium-Exhibition-Labels/source/finish.py
python3 deliverables/Galerie-26-Premium-Exhibition-Labels/source/verify.py
python3 deliverables/Galerie-26-Premium-Exhibition-Labels/source/report.py
```

`build.py` reads `lib/gallery/data/artworks.json` and the QR package. It never writes to either, and it
refuses to run if a QR file's checksum differs from the v2 manifest. Once the owners add the missing year,
technique and dimensions to the catalogue (`verification/missing-metadata.md`), rerun the pipeline. The
QR codes stay the same.
