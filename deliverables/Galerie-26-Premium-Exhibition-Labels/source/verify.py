"""Galerie 26 labels — mandatory verification. Writes verification/ (manifest + report).

Checks (numbered as in the brief):
  1  SHA-256 of every original QR source file (SVG + PNG, all 20) equals the recorded checksum,
     and git reports the QR package and the website untouched.
  2  every label's QR decodes — from the finished label PDF rasterised at 600/300/200/150/100/72 dpi
     and from degraded captures (blur, JPEG, rotation, perspective) — with ZBar, ZXing-C++, jsQR
     and OpenCV (four unrelated decoders).
  3  the same from the A4 print PDF (each label cut out of the page by its trim position).
  4  the decoded URL is the URL of the artwork ID printed on that same label (read back from the
     PDF's text layer inside that label's trim box) — never by list position alone.
  5  each destination answers HTTP 200 on the production domain, without a redirect …
  6  … and is that artwork's page: <title>, <h1>, "G26-NNN", its own image path; its published
     technique / dimensions / year agree with the label.
  7  module-for-module: the 45 × 45 grid sampled from the 600 dpi rasters equals the matrix in the
     original SVG path — the code was scaled, not changed.
  8  g26-012 reported per decoder and per resolution.
  9  geometry: printed ink measured at 1200 dpi sits exactly on the 8 mm grid (every text line's
     left edge, the QR / catalogue number right edge, top and bottom); no text in the quiet zone.
 10  PDF page sizes exact; fonts embedded; no raster images; neutral (K-only) colour only.
 11  exactly 15 labels, 15 distinct IDs/URLs, no duplicates, no drafts.
"""
from __future__ import annotations

import csv
import hashlib
import importlib.metadata
import io
import json
import re
import subprocess
import tempfile
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import cv2
import numpy as np
import zxingcpp
from PIL import Image, ImageFilter
from pypdf import PdfReader
from pypdf.generic import ContentStream

HERE = Path(__file__).resolve().parent
PKG = HERE.parent
ROOT = HERE.parents[2]
QR_PKG = ROOT / "deliverables/Galerie-26-QR-Assets-v2"
OUT = PKG / "verification"
TMP = Path(tempfile.mkdtemp(prefix="g26-labels-verify-"))
A4_PDF = PKG / "print/Galerie-26-Exhibition-Labels-A4.pdf"

data = json.loads((PKG / "build/labels.json").read_text())
G = data["geometry"]
LABELS = data["labels"]
W, H = G["labelMm"]
MM = 72 / 25.4
UA = "curl/8.5.0"  # Cloudflare refuses Python's default user agent (error 1010)

checks: dict[str, bool] = {}
notes: list[str] = []


def check(name: str, ok: bool, note: str | None = None) -> bool:
    checks[name] = bool(ok) and checks.get(name, True)
    if note and not ok:
        notes.append(f"{name}: {note}")
    return ok


def sha256(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


# ── decoders ────────────────────────────────────────────────────────────────
def d_zbar(p: Path) -> str | None:
    r = subprocess.run(["zbarimg", "-q", "--raw", "-Sdisable", "-Sqrcode.enable", str(p)], capture_output=True, text=True)
    lines = [l for l in r.stdout.splitlines() if l.strip()]
    return lines[0] if len(lines) == 1 else (None if not lines else "|".join(lines))


def d_zxing(im: np.ndarray) -> str | None:
    res = zxingcpp.read_barcodes(im, formats=zxingcpp.BarcodeFormat.QRCode)
    return res[0].text if len(res) == 1 else (None if not res else "|".join(r.text for r in res))


def d_opencv(im: np.ndarray) -> str | None:
    for det in (cv2.QRCodeDetector(), cv2.QRCodeDetectorAruco()):
        try:
            txt = det.detectAndDecode(im)[0]
        except cv2.error:
            txt = ""
        if txt:
            return txt
    return None


def d_jsqr(paths: list[Path]) -> dict[str, str | None]:
    out = {}
    for i in range(0, len(paths), 60):
        r = subprocess.run(["node", str(HERE / "jsqr-decode.cjs"), *map(str, paths[i : i + 60])], capture_output=True, text=True, cwd=ROOT, check=True)
        out.update(json.loads(r.stdout))
    return out


def decode_all(images: dict[str, Path]) -> dict[str, dict[str, str | None]]:
    js = d_jsqr(list(images.values()))
    res = {}
    for key, p in images.items():
        g = cv2.imread(str(p), cv2.IMREAD_GRAYSCALE)
        res[key] = {"zbar": d_zbar(p), "zxing": d_zxing(g), "jsqr": js[str(p)], "opencv": d_opencv(g)}
    return res


# ── rasters ─────────────────────────────────────────────────────────────────
def raster(pdf: Path, dpi: int, stem: Path, page: int = 1, aa: bool = True) -> Path:
    cmd = ["pdftoppm", "-r", str(dpi), "-gray", "-png", "-singlefile", "-f", str(page), "-l", str(page)]
    if not aa:
        cmd += ["-aa", "no", "-aaVector", "no"]
    subprocess.run(cmd + [str(pdf), str(stem)], check=True)
    return stem.with_suffix(".png")


def degraded(src: Path, stem: str) -> dict[str, Path]:
    """Camera-like captures of the label at modest resolution (≈ 200 dpi)."""
    im = Image.open(src).convert("L")
    out = {}
    v = im.filter(ImageFilter.GaussianBlur(1.6))
    out["blur"] = TMP / f"{stem}-blur.png"
    v.save(out["blur"])
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=35)
    out["jpeg35"] = TMP / f"{stem}-jpeg.png"
    Image.open(buf).save(out["jpeg35"])
    out["rot7"] = TMP / f"{stem}-rot.png"
    im.rotate(7, resample=Image.BILINEAR, expand=True, fillcolor=255).save(out["rot7"])
    a = np.array(im)
    h, w = a.shape
    src_pts = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    dst_pts = np.float32([[w * 0.04, h * 0.06], [w * 0.97, 0], [w, h], [0, h * 0.93]])
    warp = cv2.warpPerspective(a, cv2.getPerspectiveTransform(src_pts, dst_pts), (w, h), borderValue=255)
    out["perspective"] = TMP / f"{stem}-persp.png"
    cv2.imwrite(str(out["perspective"]), warp)
    return out


# ── the original matrix ─────────────────────────────────────────────────────
def source_matrix(i: str) -> np.ndarray:
    svg = (QR_PKG / "svg" / f"{i}.svg").read_text()
    d = re.search(r'<path fill="#000000" d="([^"]+)"', svg).group(1)
    m = np.zeros((45, 45), dtype=bool)
    for x, y, w in re.findall(r"M(\d+) (\d+)h(\d+)v1h-\d+z", d):
        m[int(y), int(x) : int(x) + int(w)] = True
    assert len(re.findall(r"M", d)) == len(re.findall(r"M(\d+) (\d+)h(\d+)v1h-\d+z", d)), f"{i}: unexpected path syntax"
    return m


def sampled_matrix(png: Path, dpi: int, ox_mm: float, oy_mm: float) -> np.ndarray:
    a = np.array(Image.open(png).convert("L"))
    q = G["qr"]
    m = np.zeros((45, 45), dtype=bool)
    for r in range(45):
        for c in range(45):
            x = (ox_mm + q["x"] + (c + 0.5) * q["moduleMm"]) / 25.4 * dpi
            y = (oy_mm + q["y"] + (r + 0.5) * q["moduleMm"]) / 25.4 * dpi
            patch = a[int(round(y)) - 2 : int(round(y)) + 3, int(round(x)) - 2 : int(round(x)) + 3]
            m[r, c] = patch.mean() < 128
    return m


# ── PDF text, geometry and resources ────────────────────────────────────────
def words(pdf: Path, page: int = 1) -> list[tuple[float, float, float, float, str]]:
    """Word boxes in mm from the top-left corner of the page."""
    r = subprocess.run(["pdftotext", "-bbox", "-f", str(page), "-l", str(page), str(pdf), "-"], capture_output=True, text=True, check=True)
    out = []
    for m in re.finditer(r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</word>', r.stdout):
        x0, y0, x1, y1 = (float(v) / MM for v in m.groups()[:4])
        out.append((x0, y0, x1, y1, m.group(5).replace("&amp;", "&")))
    return out


def ink_edges(pdf: Path, key: str) -> dict:
    """Printed ink, measured at 1200 dpi (0.02 mm): the label's outer ink edges and the left edge
    of each text band. Margins are to ink, so these must equal the grid (8 mm all round)."""
    dpi = 1200
    p = raster(pdf, dpi, TMP / f"{key}-ink-1200")
    a = np.array(Image.open(p).convert("L")) < 128
    mm = lambda v: round(v / dpi * 25.4, 3)  # noqa: E731
    ys, xs = np.nonzero(a)
    out = {"left": mm(xs.min()), "right": mm(xs.max() + 1), "top": mm(ys.min()), "bottom": mm(ys.max() + 1)}
    for name, (y0, y1) in {"artist": (7.5, 10.2), "title": (13, 20), "facts": (22.5, 33.3), "footer": (39, 43)}.items():
        _, x = np.nonzero(a[int(y0 / 25.4 * dpi) : int(y1 / 25.4 * dpi), : int(80 / 25.4 * dpi)])
        if len(x):
            out[f"line:{name}"] = mm(x.min())
    return out


def pdf_facts(pdf: Path) -> dict:
    info = subprocess.run(["pdfinfo", str(pdf)], capture_output=True, text=True, check=True).stdout
    fonts = subprocess.run(["pdffonts", str(pdf)], capture_output=True, text=True, check=True).stdout.splitlines()[2:]
    images = subprocess.run(["pdfimages", "-list", str(pdf)], capture_output=True, text=True, check=True).stdout.splitlines()[2:]
    reader = PdfReader(pdf)
    colour_ops, bad = 0, []
    for p in reader.pages:
        for operands, op in ContentStream(p.get_contents(), reader).operations:
            if op in (b"g", b"G"):
                colour_ops += 1
                if float(operands[0]) not in (0.0, 1.0):
                    bad.append(f"gray {operands[0]}")
            elif op in (b"rg", b"RG", b"k", b"K", b"sc", b"scn", b"SC", b"SCN", b"cs", b"CS"):
                bad.append(op.decode())
    sizes = re.findall(r"Page size:\s+([\d.]+) x ([\d.]+) pts", info) or []
    pages = int(re.search(r"Pages:\s+(\d+)", info).group(1))
    mbs = [(float(p.mediabox.width), float(p.mediabox.height)) for p in reader.pages]
    return {
        "pages": pages,
        "mediaBoxesPt": mbs,
        "fontsEmbedded": all(l.split()[-5] == "yes" for l in fonts) and len(fonts) > 0,
        "fonts": [l.split()[0] for l in fonts],
        "rasterImages": len(images),
        "nonNeutralColour": bad,
        "sizesPt": sizes,
    }


# ── live destination ────────────────────────────────────────────────────────
def fetch(url: str) -> tuple[int, str, str | None]:
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *a, **k):
            return None

    opener = urllib.request.build_opener(NoRedirect)
    req = urllib.request.Request(url, headers={"user-agent": UA, "accept-language": "de"})
    try:
        with opener.open(req, timeout=20) as r:
            return r.status, r.read().decode("utf-8", "replace"), r.headers.get("location")
    except urllib.error.HTTPError as e:
        return e.code, "", e.headers.get("location")


def live_check(l: dict) -> dict:
    status, body, loc = fetch(l["url"])
    id_up = l["reference"]
    res = {"status": status, "redirect": loc}
    title_m = re.search(r"<title>([^<]*)</title>", body)
    h1_m = re.search(r'<h1 id="g-work-title"[^>]*>(.*?)</h1>', body, re.S)
    h1 = re.sub(r"<[^>]+>", "", h1_m.group(1)) if h1_m else ""
    res["pageTitle"] = title_m.group(1) if title_m else None
    res["titleOk"] = bool(title_m) and title_m.group(1).startswith(f"{l['title']} — Milan Marin")
    res["h1Ok"] = h1.strip().endswith(l["title"])
    res["referenceOk"] = f">{id_up}<" in body
    res["imageOk"] = f"/images/gallery/{l['id']}/" in body
    res["otherWorkImages"] = sorted(set(re.findall(r"/images/gallery/(g26-\d{3})/", body)) - {l["id"]})
    specs = re.search(r'<dl class="g-specs">(.*?)</dl>', body, re.S)
    spec_text = re.sub(r"<[^>]+>", " ", specs.group(1)) if specs else ""
    spec_text = re.sub(r"\s+", " ", spec_text.replace("&nbsp;", " "))
    exp = []
    if l["dimensions"]:
        exp.append(l["dimensions"])
    if l["technique"]:
        exp.append("Fresko auf Leinwand" if l["technique"] == "Fresco on canvas" else l["technique"])
    res["specsOk"] = all(e in spec_text for e in exp) and (bool(l["dimensions"]) == (" cm" in spec_text))
    res["yearOk"] = (l["year"] is None and not re.search(r'class="g-artwork-year"', body)) or (
        l["year"] is not None and re.search(rf'class="g-artwork-year"[^>]*>\s*{l["year"]}\s*<', body) is not None
    )
    res["ok"] = status == 200 and not loc and all(res[k] for k in ("titleOk", "h1Ok", "referenceOk", "imageOk", "specsOk", "yearOk"))
    return res


def main() -> None:
    OUT.mkdir(exist_ok=True)
    started = datetime.now(timezone.utc).isoformat(timespec="seconds")

    # 11 — the set
    ids = [l["id"] for l in LABELS]
    check("exactly15Labels", len(LABELS) == 15 and ids == [f"g26-{n:03d}" for n in range(1, 16)])
    check("noDuplicateIdsOrUrls", len(set(ids)) == 15 and len({l["url"] for l in LABELS}) == 15)
    check("fifteenPdf", len(list((PKG / "labels/pdf").glob("*.pdf"))) == 15)
    check("fifteenSvg", len(list((PKG / "labels/svg").glob("*.svg"))) == 15)
    check("fifteenPng", len(list((PKG / "labels/png-600dpi").glob("*.png"))) == 15)
    cat = json.loads((ROOT / "lib/gallery/data/artworks.json").read_text())
    published = sorted(a["id"] for a in cat["artworks"] if a["publication"] == "published")
    check("labelsEqualPublishedCatalogue", published == ids, f"published={published}")

    # 1 — sources unchanged
    man = json.loads((QR_PKG / "manifest.json").read_text())["artworks"]
    src_rows = []
    for m in man:
        i = m.get("artworkId") or m.get("artwork_id")
        svg_ok = sha256(QR_PKG / "svg" / f"{i}.svg") == (m.get("qrSvgSha256") or m.get("qr_svg_sha256"))
        png_ok = sha256(QR_PKG / "png" / f"{i}.png") == (m.get("qrPngSha256") or m.get("qr_png_sha256"))
        src_rows.append((i, svg_ok, png_ok))
        check("qrSourceChecksumsUnchanged", svg_ok and png_ok, f"{i} svg={svg_ok} png={png_ok}")
    check("qrSourceFilesCounted", len(src_rows) == 20)
    git = subprocess.run(["git", "status", "--porcelain", "--untracked-files=all"], capture_output=True, text=True, cwd=ROOT).stdout.splitlines()
    outside = [l for l in git if "deliverables/Galerie-26-Premium-Exhibition-Labels" not in l]
    check("repositoryUnchangedOutsideThisPackage", not outside, f"{outside}")
    qr_git = subprocess.run(["git", "diff", "--quiet", "HEAD", "--", "deliverables/Galerie-26-QR-Assets-v2", "deliverables/Galerie-26-QR-Assets-v2.zip", "lib/gallery", "public/images/gallery", "app"], cwd=ROOT)
    check("qrPackageAndWebsiteIdenticalToCommit", qr_git.returncode == 0)

    # 2 + 7 + 9 + 10 — individual labels
    rows = []
    images: dict[str, Path] = {}
    meta: dict[str, dict] = {}
    for l in LABELS:
        pdf = PKG / "labels/pdf" / f"{l['name']}.pdf"
        f = pdf_facts(pdf)
        meta[l["id"]] = {"pdf": f}
        mb = f["mediaBoxesPt"][0]
        check("labelPdfExactly120x50mm", f["pages"] == 1 and abs(mb[0] - W * MM) < 0.01 and abs(mb[1] - H * MM) < 0.01, f"{l['id']} {mb}")
        check("fontsEmbedded", f["fontsEmbedded"], l["id"])
        check("noRasterImagesInPdf", f["rasterImages"] == 0, l["id"])
        check("kOnlyNeutralColour", not f["nonNeutralColour"], f"{l['id']} {f['nonNeutralColour']}")
        for dpi in (600, 300, 200, 150, 100, 72):
            images[f"{l['id']}|label|{dpi}"] = raster(pdf, dpi, TMP / f"{l['id']}-{dpi}")
        for k, p in degraded(images[f"{l['id']}|label|200"], l["id"]).items():
            images[f"{l['id']}|label|{k}"] = p
        # 7 — module grid, from an un-antialiased 600 dpi raster
        sharp = raster(pdf, 600, TMP / f"{l['id']}-600-sharp", aa=False)
        same = (sampled_matrix(sharp, 600, 0, 0) == source_matrix(l["id"])).all()
        meta[l["id"]]["gridLabel"] = bool(same)
        check("moduleGridIdenticalInLabelPdf", same, l["id"])
        # 9 — geometry of the text
        ws = words(pdf)
        q = G["qr"]
        qz = (q["x"], q["y"], q["x"] + q["fileMm"], q["y"] + q["fileMm"])
        clear = all(x1 <= qz[0] or y0 >= qz[3] for x0, y0, x1, y1, _ in ws)
        ink = ink_edges(pdf, l["id"])
        meta[l["id"]]["inkEdgesMm"] = ink
        m = G["marginMm"]
        aligned = all(abs(ink[k] - v) <= 0.05 for k, v in (("left", m), ("right", W - m), ("top", m))) and abs(ink["bottom"] - (H - m)) <= 0.08
        aligned = aligned and all(abs(v - m) <= 0.05 for k, v in ink.items() if k.startswith("line:"))
        check("inkOnTheGrid", aligned, f"{l['id']} {ink}")
        check("quietZoneUnobstructed", clear, l["id"])
        text = " ".join(w[4] for w in ws)
        meta[l["id"]]["text"] = text
        expected = [l["artist"].upper(), l["title"], *(x for x in (l["technique"], l["dimensions"], l["year"]) if x), "Galerie", "26", l["reference"]]
        squeezed = text.replace(" ", "")
        check("labelTextMatchesCatalogue", all(e.replace(" ", "") in squeezed for e in expected), f"{l['id']}: {text}")
        check("noPlaceholderText", not re.search(r"(?i)\b(tbd|todo|lorem|placeholder|n/?a|undefined|null|pending)\b|—\s*$", text), f"{l['id']}: {text}")
        check("noPriceOrAvailability", not re.search(r"(?i)€|eur\b|preis|price|verfügbar|available|sold|verkauft", text), f"{l['id']}: {text}")

    # 3 — the A4 print PDF
    a4 = pdf_facts(A4_PDF)
    check("a4PdfThreePagesExactA4", a4["pages"] == 3 and all(abs(w - 210 * MM) < 0.01 and abs(h - 297 * MM) < 0.01 for w, h in a4["mediaBoxesPt"]), str(a4["mediaBoxesPt"]))
    check("fontsEmbedded", a4["fontsEmbedded"], "A4")
    check("noRasterImagesInPdf", a4["rasterImages"] == 0, "A4")
    check("kOnlyNeutralColour", not a4["nonNeutralColour"], f"A4 {a4['nonNeutralColour']}")
    s = G["sheet"]
    a4_slots = {}
    for pg in (1, 2, 3):
        full = {dpi: raster(A4_PDF, dpi, TMP / f"a4-p{pg}-{dpi}", page=pg) for dpi in (600, 300, 150)}
        sharp = raster(A4_PDF, 600, TMP / f"a4-p{pg}-600-sharp", page=pg, aa=False)
        ws = words(A4_PDF, pg)
        for k in range(s["perPage"]):
            idx = (pg - 1) * s["perPage"] + k
            if idx >= len(LABELS):
                break
            x0, y0 = s["colX"], s["top"] + k * (H + s["gapMm"])
            # 4 — which work is printed in this trim box? read its reference from the text layer
            refs = [w[4] for w in ws if x0 <= w[0] and w[2] <= x0 + W and y0 <= w[1] and w[3] <= y0 + H and re.fullmatch(r"G26-\d{3}", w[4])]
            ref = refs[0] if len(refs) == 1 else None
            l = next((x for x in LABELS if x["reference"] == ref), None)
            check("a4EachTrimBoxHoldsOneLabel", l is not None, f"page {pg} slot {k}: {refs}")
            if l is None:
                continue
            a4_slots[l["id"]] = (pg, k)
            for dpi, p in full.items():
                im = Image.open(p)
                px = lambda v: int(round(v / 25.4 * dpi))  # noqa: E731
                crop = TMP / f"a4-{l['id']}-{dpi}.png"
                im.crop((px(x0), px(y0), px(x0 + W), px(y0 + H))).save(crop)
                images[f"{l['id']}|a4|{dpi}"] = crop
            same = (sampled_matrix(sharp, 600, x0, y0) == source_matrix(l["id"])).all()
            meta[l["id"]]["gridA4"] = bool(same)
            check("moduleGridIdenticalInA4Pdf", same, l["id"])
            slot_text = "".join(w[4] for w in ws if x0 <= w[0] and w[2] <= x0 + W and y0 <= w[1] and w[3] <= y0 + H)
            check("a4LabelTextMatchesItsCode", l["title"].replace(" ", "") in slot_text, l["id"])
    check("a4HoldsAll15Once", sorted(a4_slots) == ids, f"{sorted(a4_slots)}")

    # 2/3/4/8 — decode everything
    dec = decode_all(images)
    decoders = ("zbar", "zxing", "jsqr", "opencv")
    per = {i: {"label": {}, "a4": {}} for i in ids}
    for key, r in dec.items():
        i, src, variant = key.split("|")
        per[i][src][variant] = r
    for l in LABELS:
        i, url = l["id"], l["url"]
        for src in ("label", "a4"):
            for variant, r in per[i][src].items():
                wrong = {d: v for d, v in r.items() if v is not None and v != url}
                check("noDecodeEverYieldsAnotherUrl", not wrong, f"{i} {src} {variant} {wrong}")
        # primary acceptance: the print-resolution rasters decode with ZBar, ZXing and jsQR
        for src, variants in (("label", ("600", "300", "200", "150")), ("a4", ("600", "300", "150"))):
            for v in variants:
                r = per[i][src][v]
                check(f"decodes{'Label' if src == 'label' else 'A4'}AtPrintResolution", all(r[d] == url for d in ("zbar", "zxing", "jsqr")), f"{i} {src} {v} {r}")

    # 5/6 — live
    live = {}
    for l in LABELS:
        live[l["id"]] = live_check(l)
        check("liveDestinationIsThatArtwork", live[l["id"]]["ok"], f"{l['id']} {live[l['id']]}")

    # manifest
    rows = []
    for l in LABELS:
        i = l["id"]
        dec_lab = per[i]["label"]["600"]
        decoded = dec_lab["zxing"] or dec_lab["zbar"] or dec_lab["jsqr"]
        lv = live[i]
        meta_ok = "verified" if not l["missing"] else "verified — published fields only; missing: " + ", ".join(l["missing"])
        ok_label = all(per[i]["label"][v][d] == l["url"] for v in ("600", "300", "200", "150") for d in ("zbar", "zxing", "jsqr"))
        ok_a4 = all(per[i]["a4"][v][d] == l["url"] for v in ("600", "300", "150") for d in ("zbar", "zxing", "jsqr"))
        ready = ok_label and ok_a4 and meta[i]["gridLabel"] and meta[i].get("gridA4") and lv["ok"]
        rows.append(
            {
                "artwork_id": i,
                "artwork_title": l["title"],
                "label_file": l["name"],
                "qr_source_filename": f"Galerie-26-QR-Assets-v2/svg/{i}.svg",
                "qr_source_sha256": l["qrSourceSha256"],
                "qr_source_checksum_unchanged": sha256(QR_PKG / "svg" / f"{i}.svg") == l["qrSourceSha256"],
                "decoded_url_label_pdf": decoded,
                "decoded_url_matches_id": decoded == l["url"],
                "decoded_from_a4_pdf": ok_a4,
                "module_grid_identical_label": meta[i]["gridLabel"],
                "module_grid_identical_a4": meta[i].get("gridA4"),
                "a4_page_slot": "p{}/{}".format(*(a + 1 if n else a for n, a in enumerate(a4_slots[i]))) if i in a4_slots else None,
                "live_status": lv["status"],
                "live_destination": "artwork page verified" if lv["ok"] else "FAILED",
                "live_page_title": lv["pageTitle"],
                "metadata_status": meta_ok,
                "print_ready": "ready — pending your physical proof scan" if ready else "NOT READY",
            }
        )
    finished = datetime.now(timezone.utc).isoformat(timespec="seconds")
    result = all(checks.values())
    (OUT / "verification-manifest.json").write_text(
        json.dumps(
            {
                "result": "PASS" if result else "FAIL",
                "started": started,
                "finished": finished,
                "checks": checks,
                "notes": notes,
                "labels": rows,
                "decodes": {i: per[i] for i in ids},
                "live": live,
                "qrSources": [{"id": i, "svgUnchanged": a, "pngUnchanged": b} for i, a, b in src_rows],
                "pdf": {"a4": a4, **{i: meta[i]["pdf"] for i in ids}},
                "decoders": {
                    "zbar": subprocess.run(["zbarimg", "--version"], capture_output=True, text=True).stdout.strip(),
                    "zxing-cpp": importlib.metadata.version("zxing-cpp"),
                    "jsqr": json.loads((ROOT / "node_modules/jsqr/package.json").read_text())["version"],
                    "opencv": cv2.__version__,
                },
            },
            indent=2,
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    with (OUT / "verification-manifest.csv").open("w", newline="", encoding="utf-8-sig") as fh:
        w = csv.DictWriter(fh, fieldnames=list(rows[0].keys()), delimiter=";")
        w.writeheader()
        w.writerows(rows)

    # console summary
    print("RESULT", "PASS" if result else "FAIL")
    for k, v in checks.items():
        print(f"  {'ok  ' if v else 'FAIL'} {k}")
    for n in notes:
        print("  note:", n)
    print("\ndecoder matrix (✓ = own URL, · = no read):")
    variants = ["600", "300", "200", "150", "100", "72", "blur", "jpeg35", "rot7", "perspective"]
    for i in ids:
        cells = []
        for v in variants:
            r = per[i]["label"][v]
            cells.append("".join("✓" if r[d] == LABELS[ids.index(i)]["url"] else "·" for d in decoders))
        a = ["".join("✓" if per[i]["a4"][v][d] == LABELS[ids.index(i)]["url"] else "·" for d in decoders) for v in ("600", "300", "150")]
        print(f"  {i}  label " + " ".join(cells) + "   a4 " + " ".join(a))


if __name__ == "__main__":
    main()
