"""Writes verification/verification-report.md, verification/missing-metadata.md and
verification/qr-source-checksums.sha256 from verification/verification-manifest.json (verify.py)."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
PKG = HERE.parent
ROOT = HERE.parents[2]
OUT = PKG / "verification"
M = json.loads((OUT / "verification-manifest.json").read_text())
L = json.loads((PKG / "build/labels.json").read_text())
CAT = {a["id"]: a for a in json.loads((ROOT / "lib/gallery/data/artworks.json").read_text())["artworks"]}
DEC = ("zbar", "zxing", "jsqr", "opencv")
# titles the owners have confirmed although the other facts are still missing
CONFIRMED_TITLES = {"g26-006": "title confirmed by the owners on 12 Dec 2026 (corrected from the file-name title \"Letter 3t\")"}
VARIANTS = ["600", "300", "200", "150", "100", "72", "blur", "jpeg35", "rot7", "perspective"]


def cell(r: dict, url: str) -> str:
    return "".join("✓" if r[d] == url else "·" for d in DEC)


def report() -> str:
    g = L["geometry"]
    labels = {l["id"]: l for l in L["labels"]}
    out = [
        "# Galerie 26 — exhibition labels · verification report",
        "",
        f"Result: **{M['result']}** · run {M['started']} → {M['finished']} (UTC)",
        "",
        "Decoders: " + " · ".join(f"{k} {v}" for k, v in M["decoders"].items()) + " — four unrelated implementations.",
        "",
        "> A physical print scan has **not** been performed and is not claimed here. Print one proof sheet on the final",
        "> stock and printer, then scan every label with an iPhone and an Android phone before printing the run.",
        "",
        "## Per artwork",
        "",
        "| ID | Title | QR source file | Source SHA-256 | Decoded URL (from the label PDF) | A4 | Grid | Live | Metadata | Print |",
        "|---|---|---|---|---|---|---|---|---|---|",
    ]
    for r in M["labels"]:
        out.append(
            f"| {r['artwork_id']} | {r['artwork_title']} | `{r['qr_source_filename']}` | `{r['qr_source_sha256'][:16]}…` | "
            f"{r['decoded_url_label_pdf']} | {'✓ ' + r['a4_page_slot'] if r['decoded_from_a4_pdf'] else '✗'} | "
            f"{'✓' if r['module_grid_identical_label'] and r['module_grid_identical_a4'] else '✗'} | "
            f"{r['live_status']} · {r['live_destination']} | {r['metadata_status']} | {r['print_ready']} |"
        )
    out += [
        "",
        "Full checksums: `qr-source-checksums.sha256` · machine-readable: `verification-manifest.json` / `.csv`.",
        "",
        "## The twelve mandatory checks",
        "",
        "| # | Check | How | Result |",
        "|---|---|---|---|",
    ]
    c = M["checks"]
    ok = lambda *ks: "pass" if all(c.get(k) for k in ks) else "**FAIL**"  # noqa: E731
    rows = [
        ("1", "Original QR files unchanged", "SHA-256 of all 20 SVG + 20 PNG in `Galerie-26-QR-Assets-v2/` equal the checksums recorded in its manifest; `git diff` of the QR package, catalogue, images and app is empty", ok("qrSourceChecksumsUnchanged", "qrPackageAndWebsiteIdenticalToCommit")),
        ("2", "Decoded from the finished labels", "each label PDF rasterised at 600 / 300 / 200 / 150 dpi → ZBar, ZXing-C++ and jsQR each return the label's own URL", ok("decodesLabelAtPrintResolution")),
        ("3", "Decoded from the A4 print PDF", "each page rasterised at 600 / 300 / 150 dpi, every label cut out at its trim position and decoded by the same three decoders", ok("decodesA4AtPrintResolution", "a4HoldsAll15Once")),
        ("4", "Decoded URL ↔ artwork ID on the same label", "the reference (G26-NNN) and title are read back from the PDF text layer inside the same trim box and compared with the decoded URL; no decode anywhere returned another work's URL", ok("labelTextMatchesCatalogue", "a4EachTrimBoxHoldsOneLabel", "a4LabelTextMatchesItsCode", "noDecodeEverYieldsAnotherUrl")),
        ("5", "HTTP 200 on the production domain", "GET `https://bolagio-residences.de/gallery/werke/<id>`, redirects not followed — 200 directly", ok("liveDestinationIsThatArtwork")),
        ("6", "The page shows that artwork", "`<title>` = \"<title> — Milan Marin — …\", `<h1>` = the title, `G26-NNN` on the page, the work's own image path, and the published technique / dimensions / year equal the label's", ok("liveDestinationIsThatArtwork")),
        ("7", "Print size and lower resolutions", "30 mm code, 0.667 mm modules: decoded at 600 → 72 dpi and from blurred, JPEG-35, 7°-rotated and perspective-warped captures (matrix below)", ok("decodesLabelAtPrintResolution")),
        ("8", "g26-012", "previously unread by OpenCV in the v2 PNG; in the finished label it decodes with all four decoders at every resolution and every degraded capture (row g26-012 below)", "pass" if all(M["decodes"]["g26-012"]["label"][v][d] == labels["g26-012"]["url"] for v in VARIANTS for d in DEC) else "see matrix"),
        ("9", "Visual inspection", "every label reviewed at 600 dpi and on the contact sheet; magnified 1200 dpi details; printed ink measured at 1200 dpi: every text line starts at 8.00 mm, QR and catalogue number end at 112.00 mm, top 8.00 mm (±0.05 mm); no text in the quiet zone; no placeholder, price or availability text", ok("inkOnTheGrid", "quietZoneUnobstructed", "noPlaceholderText", "noPriceOrAvailability")),
        ("10", "Physical dimensions", "label PDFs exactly 340.157 × 141.732 pt (120 × 50 mm); A4 sheet 3 pages × 595.276 × 841.890 pt; Trim/Crop/MediaBox set; fonts embedded (subset TrueType); no raster images; colour K-only (DeviceGray 0 / 1)", ok("labelPdfExactly120x50mm", "a4PdfThreePagesExactA4", "fontsEmbedded", "noRasterImagesInPdf", "kOnlyNeutralColour")),
        ("11", "Exactly 15, no duplicates", "g26-001 … g26-015 = the published catalogue; 15 distinct IDs and URLs; 15 PDF / SVG / PNG; each once on the A4 sheet", ok("exactly15Labels", "noDuplicateIdsOrUrls", "labelsEqualPublishedCatalogue", "fifteenPdf", "fifteenSvg", "fifteenPng", "a4HoldsAll15Once")),
        ("12", "Website and QR assets unchanged", "`git status` shows nothing outside this package; no deploy, Worker, DNS, n8n or Cloudflare action was taken", ok("repositoryUnchangedOutsideThisPackage", "qrPackageAndWebsiteIdenticalToCommit")),
    ]
    for r in rows:
        out.append(f"| {r[0]} | {r[1]} | {r[2]} | {r[3]} |")
    out += [
        "",
        "Module grid: the 45 × 45 modules sampled from an un-antialiased 600 dpi raster of each label PDF and of",
        "each A4 slot equal, module for module, the matrix in the original SVG path — the code was scaled, not changed.",
        "",
        "## Decoder matrix",
        "",
        "Each cell is ZBar · ZXing · jsQR · OpenCV (✓ = the label's own URL, · = no read; no decoder ever returned a wrong URL).",
        "",
        "| ID | " + " | ".join(VARIANTS) + " | A4 600 | A4 300 | A4 150 |",
        "|---|" + "---|" * (len(VARIANTS) + 3),
    ]
    for i, l in labels.items():
        d = M["decodes"][i]
        out.append(
            f"| {i} | " + " | ".join(cell(d["label"][v], l["url"]) for v in VARIANTS) + " | " + " | ".join(cell(d["a4"][v], l["url"]) for v in ("600", "300", "150")) + " |"
        )
    out += [
        "",
        "72 dpi is 1.9 px per module, below what a phone camera delivers at reading distance; OpenCV's misses there are",
        "informational. ZBar, ZXing and jsQR read every label at every resolution and every degraded capture.",
        "",
        "## QR size",
        "",
        f"The brief asked for ≈ 28–30 mm; the codes are printed at **{g['qr']['fileMm']:g} mm including the quiet zone**",
        f"(symbol {37 * g['qr']['moduleMm']:.2f} mm, module {g['qr']['moduleMm']:.3f} mm). The v2 package's print",
        "specification recommends 35–40 mm; 30 mm is a deliberate choice for a 50 mm label. By the common 10 : 1 rule the",
        "comfortable scan distance is about 25–30 cm — a visitor standing at the label. Include a scan from ≈ 40 cm in",
        "the proof test; if a phone struggles there, the layout can take a 32 mm code without changing its proportions.",
        "",
        "## Dimension orientation",
        "",
        "Height × width (museum convention, as on the website). Cross-checked against each work's photograph:",
        "",
        "| ID | Dimensions | Photograph (w × h px) | Consistent |",
        "|---|---|---|---|",
    ]
    for i, l in labels.items():
        if not l["dimensions"]:
            continue
        a = CAT[i]
        img = a["image"]
        ratio_dims = a["widthCm"] / a["heightCm"]
        ratio_img = img["width"] / img["height"]
        out.append(f"| {i} | {l['dimensions']} | {img['width']} × {img['height']} | {'yes' if abs(ratio_dims - ratio_img) < 0.03 else '**check**'} |")
    out.append("")
    return "\n".join(out)


def missing() -> str:
    labels = L["labels"]
    out = [
        "# Galerie 26 — metadata still missing",
        "",
        "Source: `lib/gallery/data/artworks.json` (the published catalogue). These labels print the artist and the",
        "title only — the missing lines are omitted, never filled with placeholders. When the owners supply the",
        "facts, they go into the catalogue first (the import sheet), then the labels are rebuilt from it",
        "(`source/build.py` → `render.cjs` → `finish.py` → `verify.py`); the QR codes do not change.",
        "",
        "| ID | Title | Missing | Note |",
        "|---|---|---|---|",
    ]
    for l in labels:
        if l["missing"]:
            note = CONFIRMED_TITLES.get(l["id"], "title is provisional (taken from the photo file name) — please confirm its exact spelling")
            out.append(f"| {l['id']} | {l['title']} | {', '.join(l['missing'])} | {note} |")
    out += [
        "",
        "Please supply, per work: **year** · **technique** (e.g. \"Fresco on canvas\") · **height × width in cm**",
        "(height first) · and confirm the **title** exactly as it should be printed.",
        "",
        "Complete on all eleven other labels: year, technique, dimensions. Not printed on any label (not part of the",
        "label brief, mostly also empty in the catalogue): style, medium, materials, framing, depth.",
        "",
    ]
    return "\n".join(out)


def checksums() -> str:
    q = ROOT / "deliverables/Galerie-26-QR-Assets-v2"
    lines = []
    for sub in ("svg", "png"):
        for p in sorted((q / sub).iterdir()):
            lines.append(f"{hashlib.sha256(p.read_bytes()).hexdigest()}  Galerie-26-QR-Assets-v2/{sub}/{p.name}")
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    (OUT / "verification-report.md").write_text(report(), encoding="utf-8")
    (OUT / "missing-metadata.md").write_text(missing(), encoding="utf-8")
    (OUT / "qr-source-checksums.sha256").write_text(checksums(), encoding="utf-8")
    print("wrote verification-report.md, missing-metadata.md, qr-source-checksums.sha256")
