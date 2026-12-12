"""Galerie 26 labels — print finishing, PNG export and previews (after build.py and render.cjs).

1. PDF finishing (every label PDF and the A4 sheet):
   - exact page geometry: Chromium rounds the page box to whole CSS pixels (≈ 0.1 mm off); the
     content is drawn at true scale from the top-left corner, so the MediaBox is corrected to
     exactly 120 × 50 mm / 210 × 297 mm, anchored top-left. TrimBox = CropBox = MediaBox.
   - K-only black: every colour in these files is neutral (black ink, white paper). The RGB
     operators are rewritten to DeviceGray, so a print RIP puts black on the K plate only —
     no rich black at 6–8 pt, no registration fringes. Any non-neutral colour aborts the run.
   - document metadata (title, subject, keywords with the destination URL).
2. labels/png-600dpi/<name>.png — rasterised from the finished PDF (pdftoppm, 600 dpi).
3. previews/ — short / long / incomplete labels at 600 dpi, and 1200 dpi magnified details.
"""
from __future__ import annotations

import json
import subprocess
import tempfile
from decimal import Decimal
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from pypdf import PdfReader, PdfWriter
from pypdf.generic import ContentStream, FloatObject, NameObject, RectangleObject

HERE = Path(__file__).resolve().parent
PKG = HERE.parent
BUILD = PKG / "build"
MM = 72 / 25.4
A4_PDF = PKG / "print/Galerie-26-Exhibition-Labels-A4.pdf"

data = json.loads((BUILD / "labels.json").read_text())
LABELS = data["labels"]
W, H = data["geometry"]["labelMm"]


def to_gray(page, writer) -> None:
    content = ContentStream(page.get_contents(), writer)
    ops = []
    for operands, op in content.operations:
        if op in (b"rg", b"RG"):
            vals = [Decimal(str(v)) for v in operands]
            if not (vals[0] == vals[1] == vals[2]):
                raise SystemExit(f"non-neutral colour {vals} — the labels must be black on white only")
            ops.append(([FloatObject(vals[0])], b"g" if op == b"rg" else b"G"))
        elif op in (b"k", b"K", b"sc", b"scn", b"SC", b"SCN", b"cs", b"CS"):
            raise SystemExit(f"unexpected colour operator {op!r}")
        else:
            ops.append((operands, op))
    content.operations = ops
    page.replace_contents(content)


def finish_pdf(path: Path, w_mm: float, h_mm: float, title: str, subject: str, keywords: str) -> None:
    reader = PdfReader(path)
    writer = PdfWriter()
    for page in reader.pages:
        top = float(page.mediabox.top)
        box = RectangleObject([0, top - h_mm * MM, w_mm * MM, top])
        writer.add_page(page)
        p = writer.pages[-1]
        to_gray(p, writer)
        p.compress_content_streams()
        p.mediabox = box
        p.cropbox = box
        p[NameObject("/TrimBox")] = box
        p[NameObject("/BleedBox")] = box
    writer.add_metadata(
        {
            "/Title": title,
            "/Author": "Galerie 26, Bayreuth",
            "/Subject": subject,
            "/Keywords": keywords,
            "/Creator": "Galerie 26 label pipeline (source/build.py, render.cjs, finish.py)",
        }
    )
    writer.compress_identical_objects()
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, suffix=".pdf") as tmp:
        writer.write(tmp)
    Path(tmp.name).replace(path)


def raster(pdf: Path, dpi: int, out_stem: Path, gray: bool = False, crop_mm=None) -> Path:
    cmd = ["pdftoppm", "-r", str(dpi), "-png", "-singlefile"]
    if gray:
        cmd.append("-gray")
    if crop_mm:
        x, y, w, h = crop_mm
        px = lambda v: str(round(v / 25.4 * dpi))  # noqa: E731
        cmd += ["-x", px(x), "-y", px(y), "-W", px(w), "-H", px(h)]
    subprocess.run(cmd + [str(pdf), str(out_stem)], check=True)
    return out_stem.with_suffix(".png")


def set_dpi(path: Path, dpi: int) -> None:
    im = Image.open(path)
    im.load()
    im.save(path, dpi=(dpi, dpi), optimize=True)


def font(name: str, px: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(HERE / "fonts" / f"{name}.ttf"), px)


WALL = (231, 228, 221)  # --g-paper-deep, the wall behind a single work
INK = (19, 20, 22)


def representative() -> None:
    picks = [
        ("g26-009", "Short title"),
        ("g26-003", "Long title"),
        ("g26-012", "Incomplete metadata — technique, dimensions and year omitted"),
    ]
    by = {l["id"]: l for l in LABELS}
    ims = [Image.open(PKG / "labels/png-600dpi" / f"{by[i]['name']}.png").convert("RGB") for i, _ in picks]
    lw, lh = ims[0].size
    pad, cap = 260, 150
    canvas = Image.new("RGB", (lw + 2 * pad, pad + len(ims) * (lh + cap) + (len(ims) - 1) * 120 + pad - 40), WALL)
    d = ImageDraw.Draw(canvas)
    f_caps = font("G26LabelCaps", 44)
    y = pad
    for (i, caption), im in zip(picks, ims):
        d.text((pad, y), f"{i.upper()}  ·  {caption.upper()}", font=f_caps, fill=INK)
        y += cap
        canvas.paste(im, (pad, y))
        y += lh + 120
    out = PKG / "previews/representative-labels-600dpi.png"
    canvas.save(out, dpi=(600, 600), optimize=True)


def details() -> None:
    by = {l["id"]: l for l in LABELS}
    pdf = PKG / "labels/pdf" / f"{by['g26-003']['name']}.pdf"
    raster(pdf, 1200, PKG / "previews/detail-1200dpi-g26-003-typography", crop_mm=(5, 5, 60, 40))
    set_dpi(PKG / "previews/detail-1200dpi-g26-003-typography.png", 1200)
    pdf = PKG / "labels/pdf" / f"{by['g26-012']['name']}.pdf"
    raster(pdf, 1200, PKG / "previews/detail-1200dpi-g26-012-qr-and-footer", crop_mm=(80, 3, 40, 44))
    set_dpi(PKG / "previews/detail-1200dpi-g26-012-qr-and-footer.png", 1200)


def main() -> None:
    for l in LABELS:
        finish_pdf(
            PKG / "labels/pdf" / f"{l['name']}.pdf",
            W,
            H,
            f"Galerie 26 — {l['reference']} — {l['title']} — exhibition label",
            f"Wall label {W:g} × {H:g} mm, Milan Marin, {l['title']}. Print at 100 %.",
            f"{l['reference']}; {l['url']}",
        )
    finish_pdf(
        A4_PDF,
        210,
        297,
        "Galerie 26 — exhibition labels — A4 print sheet",
        "15 wall labels, 120 × 50 mm, 5 per A4 page, cut marks outside the trim. Print at 100 % (Actual size).",
        "; ".join(l["reference"] for l in LABELS),
    )
    out = PKG / "labels/png-600dpi"
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("*.png"):
        old.unlink()
    for l in LABELS:
        p = raster(PKG / "labels/pdf" / f"{l['name']}.pdf", 600, out / l["name"])
        set_dpi(p, 600)
    representative()
    details()
    print("finished: PDFs (exact size, K-only), 600 dpi PNGs, previews")


if __name__ == "__main__":
    main()
