"""Galerie 26 — exhibition wall labels, 120 × 50 mm.

Deterministic, programmatic layout. Reads (never writes):
  lib/gallery/data/artworks.json                      the published catalogue (single source of truth)
  deliverables/Galerie-26-QR-Assets-v2/svg/<id>.svg   the original, verified QR codes
  deliverables/Galerie-26-QR-Assets-v2/manifest.json  their recorded SHA-256 checksums

Writes, inside deliverables/Galerie-26-Premium-Exhibition-Labels/:
  labels/svg/<id>_<title>.svg   editable vector label (live text, subset fonts embedded)
  build/…                       HTML handed to Chromium for the PDF / PNG output (render.mjs)
  build/labels.json             the label records, for render.mjs and verify.py

Every label is mapped by its immutable artwork ID — never by list position or file order.
Text is shaped with HarfBuzz (the shaper Chromium uses) so every line can be placed by its
actual ink, not its advance box: the artist line, title, facts and wordmark start on one
optical left edge, and the catalogue number ends exactly on the QR symbol's right edge.

Run from the repository root:
  python3 deliverables/Galerie-26-Premium-Exhibition-Labels/source/build.py
"""
from __future__ import annotations

import base64
import hashlib
import html
import io
import json
import re
import unicodedata
from dataclasses import dataclass
from pathlib import Path

import uharfbuzz as hb
from fontTools import subset as ftsubset
from fontTools.pens.boundsPen import BoundsPen
from fontTools.ttLib import TTFont

HERE = Path(__file__).resolve().parent
PKG = HERE.parent
ROOT = HERE.parents[2]
CATALOGUE = ROOT / "lib/gallery/data/artworks.json"
QR_PKG = ROOT / "deliverables/Galerie-26-QR-Assets-v2"
FONTS = HERE / "fonts"
BUILD = PKG / "build"

ORIGIN = "https://bolagio-residences.de"
IDS = [f"g26-{n:03d}" for n in range(1, 16)]  # the 15 published works — explicit, not derived
ARTIST = "Milan Marin"

# ── The grid (millimetres) ────────────────────────────────────────────────────
PT = 25.4 / 72  # 1 pt in mm
W, H = 120.0, 50.0  # finished label
M = 8.0  # margin: left, right, top, bottom — to ink, not to boxes

QR_FILE = 30.0  # the QR file incl. its 4-module quiet zone, scaled proportionally
QR_MODULES = 45  # 37 symbol + 2 × 4 quiet zone (QR version 5)
MOD = QR_FILE / QR_MODULES  # 0.667 mm
QZ = 4 * MOD
QR_X = W - M + QZ - QR_FILE  # the visible symbol ends on the right margin
QR_Y = M - QZ  # … and starts on the top margin
SYM_TOP = M
SYM_BOTTOM = M + 37 * MOD  # 32.667 — the last fact sits on this line
SYM_LEFT = QR_X + QZ
SYM_RIGHT = W - M

RULE_Y = 37.0  # the one architectural line
RULE_W = 0.1  # ≈ 0.28 pt
FOOT_BASE = H - M  # 42.0

INK = "#000000"  # every element 100 % black: no tints, no rich black, nothing halftoned at 6–8 pt


@dataclass(frozen=True)
class Style:
    family: str
    size_pt: float
    tracking_em: float = 0.0

    @property
    def size(self) -> float:
        return self.size_pt * PT

    @property
    def tracking(self) -> float:
        return self.tracking_em * self.size


ARTIST_STYLE = Style("G26 Label Caps", 6.5, 0.16)  # the website's .g-label
TITLE_STYLE = Style("G26 Label Title", 17.0, -0.012)  # the website's .g-title
FACT_STYLE = Style("G26 Label Text", 7.5, 0.01)  # the website's spec text
MARK_SERIF = Style("G26 Label Mark", 8.0, -0.01)  # .g-wordmark i
MARK_NUM = Style("G26 Label Num", 8.0, 0.02)  # .g-wordmark b
ID_STYLE = Style("G26 Label Num", 7.0, 0.06)  # the website's "G26-012" (.g-num, 0.06em)
MARK_GAP_EM = 0.32  # .g-wordmark gap

ARTIST_BASE = SYM_TOP + 0.686 * ARTIST_STYLE.size  # cap height 686/1000: capitals start on the top margin
TITLE_BASE = 18.25
FACT_LEAD = 3.5
FACT_BASES = [SYM_BOTTOM - 2 * FACT_LEAD, SYM_BOTTOM - FACT_LEAD, SYM_BOTTOM]


# ── Fonts & shaping ──────────────────────────────────────────────────────────
class Face:
    def __init__(self, family: str):
        self.family = family
        self.path = FONTS / (family.replace(" ", "") + ".ttf")
        self.data = self.path.read_bytes()
        self.tt = TTFont(io.BytesIO(self.data))
        self.upem = self.tt["head"].unitsPerEm
        self.glyphs = self.tt.getGlyphSet()
        self.order = self.tt.getGlyphOrder()
        self.hb_font = hb.Font(hb.Face(hb.Blob(self.data)))
        self._bounds: dict[str, tuple] = {}

    def bounds(self, gname: str):
        if gname not in self._bounds:
            pen = BoundsPen(self.glyphs)
            self.glyphs[gname].draw(pen)
            self._bounds[gname] = pen.bounds
        return self._bounds[gname]

    def shape(self, text: str, style: Style):
        """→ (advance width incl. CSS letter-spacing after every glyph, ink left, ink right), mm, from the pen origin."""
        buf = hb.Buffer()
        buf.add_str(text)
        buf.guess_segment_properties()
        # CSS: no optional ligatures once letter-spacing is non-zero (Chromium follows this)
        features = {"kern": True, "liga": style.tracking == 0, "clig": style.tracking == 0}
        hb.shape(self.hb_font, buf, features)
        s = style.size / self.upem
        x = 0.0
        ink_l, ink_r = None, None
        for info, pos in zip(buf.glyph_infos, buf.glyph_positions):
            g = self.order[info.codepoint]
            b = self.bounds(g)
            if b is not None:
                gl = x + (pos.x_offset + b[0]) * s
                gr = x + (pos.x_offset + b[2]) * s
                ink_l = gl if ink_l is None else min(ink_l, gl)
                ink_r = gr if ink_r is None else max(ink_r, gr)
            x += pos.x_advance * s + style.tracking
        return x, ink_l or 0.0, ink_r or 0.0


FACES = {f: Face(f) for f in {s.family for s in (ARTIST_STYLE, TITLE_STYLE, FACT_STYLE, MARK_SERIF, MARK_NUM, ID_STYLE)}}


def r(v: float) -> str:
    return f"{v:.4f}".rstrip("0").rstrip(".")


def text_el(txt: str, x: float, y: float, style: Style, role: str) -> str:
    attrs = [
        f'x="{r(x)}"',
        f'y="{r(y)}"',
        f'font-family="{style.family}"',
        f'font-size="{r(style.size)}"',
    ]
    if style.tracking:
        attrs.append(f'letter-spacing="{r(style.tracking)}"')
    attrs.append(f'fill="{INK}"')
    attrs.append(f'data-role="{role}"')
    return f'<text {" ".join(attrs)} style="font-kerning:normal">{html.escape(txt, quote=False)}</text>'


def left(txt: str, style: Style, y: float, role: str, edge: float = M) -> tuple[str, float]:
    """A line whose ink starts exactly on `edge`; returns (element, pen x)."""
    _, ink_l, _ = FACES[style.family].shape(txt, style)
    x = edge - ink_l
    return text_el(txt, x, y, style, role), x


def right(txt: str, style: Style, y: float, role: str, edge: float) -> str:
    """A line whose ink ends exactly on `edge`."""
    _, _, ink_r = FACES[style.family].shape(txt, style)
    return text_el(txt, edge - ink_r, y, style, role)


# ── Data ─────────────────────────────────────────────────────────────────────
def slug(s: str) -> str:
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def dimensions(a: dict) -> str | None:
    """Height × width (× depth) cm — lib/gallery/format.ts, en-GB."""
    if not a.get("heightCm") or not a.get("widthCm"):
        return None

    def n(v):
        return f"{v:,.1f}".rstrip("0").rstrip(".")

    parts = [n(a["heightCm"]), n(a["widthCm"])] + ([n(a["depthCm"])] if a.get("depthCm") else [])
    return " × ".join(parts) + " cm"


def load_records() -> list[dict]:
    cat = json.loads(CATALOGUE.read_text())
    by_id = {a["id"]: a for a in cat["artworks"]}
    manifest = {m["artworkId"] if "artworkId" in m else m["artwork_id"]: m for m in _manifest_rows()}
    out = []
    for i in IDS:
        a = by_id.get(i)
        if a is None:
            raise SystemExit(f"{i}: not in the catalogue")
        if a["publication"] != "published":
            raise SystemExit(f"{i}: not published ({a['publication']})")
        if a.get("artistId") != "milan-marin":
            raise SystemExit(f"{i}: artist is {a.get('artistId')}")
        qr = QR_PKG / "svg" / f"{i}.svg"
        raw = qr.read_bytes()
        sha = hashlib.sha256(raw).hexdigest()
        m = manifest[i]
        recorded = m.get("qrSvgSha256") or m.get("qr_svg_sha256")
        if sha != recorded:
            raise SystemExit(f"{i}: QR source checksum {sha} ≠ recorded {recorded}")
        url = f"{ORIGIN}/gallery/werke/{i}"
        svg_text = raw.decode("utf-8")
        if f"<title>{i.upper()} — {url}</title>" not in svg_text:
            raise SystemExit(f"{i}: the QR file's own title does not name {i} / {url}")
        technique = (a.get("technique") or {}).get("en")
        rec = {
            "id": i,
            "reference": i.upper(),
            "displayOrder": a["displayOrder"],
            "title": a["title"],
            "artist": ARTIST,
            "technique": technique,
            "dimensions": dimensions(a),
            "heightCm": a.get("heightCm"),
            "widthCm": a.get("widthCm"),
            "depthCm": a.get("depthCm"),
            "year": str(a["year"]) if a.get("year") else None,
            "url": url,
            "qrSource": f"deliverables/Galerie-26-QR-Assets-v2/svg/{i}.svg",
            "qrSourceSha256": sha,
            "name": f"{i}_{slug(a['title'])}",
        }
        rec["missing"] = [k for k in ("technique", "dimensions", "year") if not rec[k]]
        out.append(rec)
    if len({r["id"] for r in out}) != 15 or len({r["url"] for r in out}) != 15:
        raise SystemExit("expected 15 distinct works")
    return out


def _manifest_rows():
    data = json.loads((QR_PKG / "manifest.json").read_text())
    rows = data if isinstance(data, list) else data.get("artworks") or data.get("items") or data.get("codes")
    if rows is None:
        raise SystemExit("unexpected QR manifest shape")
    return rows


# ── QR: the original file, embedded verbatim ─────────────────────────────────
QR_ROOT = re.compile(r"<svg\b[^>]*>(.*)</svg>\s*$", re.S)


def qr_inner(i: str) -> str:
    """Everything inside the original file's root <svg>: its <title>, white <rect> and module <path>,
    byte for byte. Only the enclosing viewport (position and proportional scale) is new."""
    src = (QR_PKG / "svg" / f"{i}.svg").read_text(encoding="utf-8")
    m = QR_ROOT.search(src)
    assert m, i
    root = src[src.index("<svg") : src.index(">", src.index("<svg")) + 1]
    assert 'viewBox="0 0 45 45"' in root and 'shape-rendering="crispEdges"' in root, root
    return m.group(1)


def qr_el(i: str) -> str:
    return (
        f'<svg id="qr-{i}" x="{r(QR_X)}" y="{r(QR_Y)}" width="{r(QR_FILE)}" height="{r(QR_FILE)}" '
        f'viewBox="0 0 45 45" preserveAspectRatio="xMidYMid meet" shape-rendering="crispEdges">'
        f"{qr_inner(i)}</svg>"
    )


# ── The label ────────────────────────────────────────────────────────────────
def label_body(rec: dict) -> str:
    parts = []
    el, _ = left(rec["artist"].upper(), ARTIST_STYLE, ARTIST_BASE, "artist")
    parts.append(el)
    title_el, _ = left(rec["title"], TITLE_STYLE, TITLE_BASE, "title")
    _, _, title_r = FACES[TITLE_STYLE.family].shape(rec["title"], TITLE_STYLE)
    rec["_titleInkWidth"] = round(title_r - FACES[TITLE_STYLE.family].shape(rec["title"], TITLE_STYLE)[1], 3)
    parts.append(title_el)

    facts = [f for f in (rec["technique"], rec["dimensions"], rec["year"]) if f]
    # facts hang from the QR symbol's bottom edge: the last line always sits on it
    for txt, y in zip(facts, FACT_BASES[len(FACT_BASES) - len(facts) :]):
        el, _ = left(txt, FACT_STYLE, y, "fact")
        parts.append(el)

    parts.append(
        f'<line x1="{r(M)}" y1="{r(RULE_Y)}" x2="{r(W - M)}" y2="{r(RULE_Y)}" stroke="{INK}" '
        f'stroke-width="{r(RULE_W)}" stroke-linecap="butt" data-role="rule"/>'
    )

    # wordmark: Galerie (serif italic) + 26 (condensed sans), the website's .g-wordmark
    g_el, gx = left("Galerie", MARK_SERIF, FOOT_BASE, "wordmark")
    adv, _, _ = FACES[MARK_SERIF.family].shape("Galerie", MARK_SERIF)
    num_x = gx + adv - MARK_SERIF.tracking + MARK_GAP_EM * MARK_SERIF.size
    parts.append(g_el)
    parts.append(text_el("26", num_x, FOOT_BASE, MARK_NUM, "wordmark"))

    parts.append(right(rec["reference"], ID_STYLE, FOOT_BASE, "reference", SYM_RIGHT))
    parts.append(qr_el(rec["id"]))
    return "\n  ".join(parts)


def used_chars(rec: dict) -> dict[str, str]:
    by = {}

    def add(style, s):
        by[style.family] = by.get(style.family, "") + s

    add(ARTIST_STYLE, rec["artist"].upper())
    add(TITLE_STYLE, rec["title"])
    add(FACT_STYLE, "".join(f for f in (rec["technique"], rec["dimensions"], rec["year"]) if f))
    add(MARK_SERIF, "Galerie")
    add(MARK_NUM, "26" + rec["reference"])
    return by


def font_face_css(family: str, chars: str | None) -> str:
    data = FACES[family].data
    if chars is not None:
        opts = ftsubset.Options()
        opts.layout_features = ["kern", "liga", "clig", "calt", "case"]
        opts.name_IDs = ["*"]
        opts.notdef_outline = True
        opts.glyph_names = False
        sub = ftsubset.Subsetter(opts)
        tt = TTFont(io.BytesIO(data))
        sub.populate(text=chars + " ")
        sub.subset(tt)
        bio = io.BytesIO()
        tt.save(bio)
        data = bio.getvalue()
    b64 = base64.b64encode(data).decode()
    return f"@font-face{{font-family:'{family}';src:url(data:font/ttf;base64,{b64}) format('truetype');}}"


def label_svg(rec: dict, standalone: bool) -> str:
    """standalone: an editable file with its own (subset) fonts; otherwise a fragment for an HTML page
    that declares the fonts once."""
    head = (
        f'<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="{r(W)}mm" height="{r(H)}mm" '
        f'viewBox="0 0 {r(W)} {r(H)}" data-artwork="{rec["id"]}">'
    )
    meta = (
        f"<title>{html.escape(rec['reference'])} — {html.escape(rec['title'])} — {ARTIST} · Galerie 26 exhibition label</title>"
        f"<desc>Wall label {r(W)} × {r(H)} mm. QR: original file {rec['qrSource']} "
        f"(SHA-256 {rec['qrSourceSha256']}), embedded unchanged, scaled to {r(QR_FILE)} mm incl. quiet zone. "
        f"Destination {rec['url']}</desc>"
    )
    style = ""
    if standalone:
        fams = used_chars(rec)
        style = "<defs><style>" + "".join(font_face_css(f, c) for f, c in sorted(fams.items())) + "</style></defs>"
    bg = f'<rect width="{r(W)}" height="{r(H)}" fill="#FFFFFF" data-role="paper"/>'
    return f"{head}\n  {meta}\n  {style}\n  {bg}\n  {label_body(rec)}\n</svg>\n"


# ── Pages for Chromium ───────────────────────────────────────────────────────
def fonts_css() -> str:
    return "".join(font_face_css(f, None) for f in sorted(FACES))


def label_page(rec: dict) -> str:
    return f"""<!doctype html><html><head><meta charset="utf-8">
<title>Galerie 26 — {html.escape(rec['reference'])} — {html.escape(rec['title'])} — exhibition label</title>
<style>{fonts_css()}
@page {{ size: {r(W)}mm {r(H)}mm; margin: 0; }}
html, body {{ margin: 0; padding: 0; background: #FFFFFF; }}
svg {{ display: block; width: {r(W)}mm; height: {r(H)}mm; }}
</style></head><body>{label_svg(rec, False)}</body></html>"""


# A4 print sheet: one column of five labels per page, 6 mm apart, cut marks outside the trim
A4W, A4H = 210.0, 297.0
PER_PAGE = 5
GAP = 6.0
COL_X = (A4W - W) / 2  # 45
STACK = PER_PAGE * H + (PER_PAGE - 1) * GAP  # 274
TOP = (A4H - STACK) / 2  # 11.5
MARK_OFF = 2.0  # cut marks stop 2 mm short of the trim
MARK_LEN = 5.0
MARK_W = 0.1


def sheet_marks(n_labels: int) -> str:
    L = []

    def line(x1, y1, x2, y2):
        L.append(f'<line x1="{r(x1)}" y1="{r(y1)}" x2="{r(x2)}" y2="{r(y2)}"/>')

    xs = (COL_X, COL_X + W)
    for k in range(n_labels):
        y0 = TOP + k * (H + GAP)
        for y in (y0, y0 + H):  # horizontal cuts: marks in both side margins
            line(COL_X - MARK_OFF - MARK_LEN, y, COL_X - MARK_OFF, y)
            line(COL_X + W + MARK_OFF, y, COL_X + W + MARK_OFF + MARK_LEN, y)
        if k > 0:  # vertical cuts: short marks in the gap between two labels
            gy0 = y0 - GAP
            for x in xs:
                line(x, gy0 + 1.5, x, y0 - 1.5)
    first, last = TOP, TOP + (n_labels - 1) * (H + GAP) + H
    for x in xs:
        line(x, first - MARK_OFF - 4.0, x, first - MARK_OFF)
        line(x, last + MARK_OFF, x, last + MARK_OFF + 4.0)
    return f'<g fill="none" stroke="{INK}" stroke-width="{r(MARK_W)}" data-role="cut-marks">{"".join(L)}</g>'


def sheet_slug(page: int, pages: int, recs: list[dict]) -> str:
    txt = (
        f"Galerie 26 · Exhibition labels · Sheet {page} / {pages} · {recs[0]['reference']} – {recs[-1]['reference']} · "
        f"{int(W)} × {int(H)} mm · Print at 100 % (Actual size) — do not scale or fit to page"
    )
    style = Style("G26 Label Text", 6.0, 0.02)
    cx, cy = 20.0, A4H / 2
    adv, _, _ = FACES[style.family].shape(txt, style)
    t = text_el(txt, cx - adv / 2, cy, style, "slug")
    slug_g = f'<g transform="rotate(-90 {r(cx)} {r(cy)})">{t}</g>'
    # 100 mm scale bar in the right margin: measure it to confirm the print was not scaled
    bx, by0 = 190.0, A4H / 2 - 50.0
    bar = (
        f'<g stroke="{INK}" stroke-width="{r(MARK_W)}" data-role="scale-bar">'
        f'<line x1="{r(bx)}" y1="{r(by0)}" x2="{r(bx)}" y2="{r(by0 + 100)}"/>'
        f'<line x1="{r(bx - 1.5)}" y1="{r(by0)}" x2="{r(bx + 1.5)}" y2="{r(by0)}"/>'
        f'<line x1="{r(bx - 1.5)}" y1="{r(by0 + 100)}" x2="{r(bx + 1.5)}" y2="{r(by0 + 100)}"/></g>'
    )
    lab_style = Style("G26 Label Text", 6.0, 0.02)
    lab = "100 mm — check with a ruler"
    ladv, _, _ = FACES[lab_style.family].shape(lab, lab_style)
    lx, ly = bx + 4.2, A4H / 2
    lab_el = f'<g transform="rotate(-90 {r(lx)} {r(ly)})">{text_el(lab, lx - ladv / 2, ly, lab_style, "scale-label")}</g>'
    return slug_g + bar + lab_el


def sheet_page(recs: list[dict]) -> str:
    pages = [recs[i : i + PER_PAGE] for i in range(0, len(recs), PER_PAGE)]
    out = []
    for p, group in enumerate(pages, 1):
        labels = []
        for k, rec in enumerate(group):
            y0 = TOP + k * (H + GAP)
            labels.append(
                f'<div class="label" style="left:{r(COL_X)}mm;top:{r(y0)}mm" data-artwork="{rec["id"]}">{label_svg(rec, False)}</div>'
            )
        overlay = (
            f'<svg class="overlay" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {r(A4W)} {r(A4H)}">'
            f"{sheet_marks(len(group))}{sheet_slug(p, len(pages), group)}</svg>"
        )
        out.append(f'<section class="page">{"".join(labels)}{overlay}</section>')
    return f"""<!doctype html><html><head><meta charset="utf-8">
<title>Galerie 26 — exhibition labels — A4 print sheet (15 labels, 120 × 50 mm, print at 100 %)</title>
<style>{fonts_css()}
@page {{ size: A4; margin: 0; }}
html, body {{ margin: 0; padding: 0; background: #FFFFFF; }}
.page {{ position: relative; width: {r(A4W)}mm; height: {r(A4H)}mm; overflow: hidden; break-after: page; }}
.page:last-child {{ break-after: auto; }}
.label {{ position: absolute; width: {r(W)}mm; height: {r(H)}mm; }}
.label svg {{ display: block; width: {r(W)}mm; height: {r(H)}mm; }}
.overlay {{ position: absolute; inset: 0; width: {r(A4W)}mm; height: {r(A4H)}mm; }}
</style></head><body>{"".join(out)}</body></html>"""


def contact_page(recs: list[dict]) -> str:
    """Review sheet: the fifteen labels together, on the gallery's wall colour (#e7e4dd), no shadows."""
    cells = "".join(
        f'<figure><div class="lab">{label_svg(rec, False)}</div></figure>' for rec in recs
    )
    return f"""<!doctype html><html><head><meta charset="utf-8"><title>Galerie 26 — exhibition labels — contact sheet</title>
<style>{fonts_css()}
html, body {{ margin: 0; background: #e7e4dd; }}
main {{ padding: 72px 72px 80px; display: grid; grid-template-columns: repeat(3, 480px); gap: 40px 40px; width: max-content; }}
header {{ grid-column: 1 / -1; display: flex; justify-content: space-between; align-items: baseline; padding-bottom: 14px; border-bottom: 1px solid rgba(19,20,22,.32); margin-bottom: 18px;
  font-family: 'G26 Label Caps'; font-size: 11px; letter-spacing: .16em; text-transform: uppercase; color: #131416; }}
header i {{ font-family: 'G26 Label Mark'; font-style: normal; font-size: 19px; letter-spacing: -.01em; text-transform: none; }}
header b {{ font-family: 'G26 Label Num'; font-weight: normal; font-size: 19px; letter-spacing: .02em; }}
figure {{ margin: 0; }}
.lab svg {{ display: block; width: 480px; height: 200px; background: #fff; }}
</style></head><body><main>
<header><span><i>Galerie</i> <b>26</b></span><span>Exhibition labels · 15 works · 120 × 50 mm · shown at 4 px / mm</span></header>
{cells}</main></body></html>"""


def main() -> None:
    recs = load_records()
    (PKG / "labels/svg").mkdir(parents=True, exist_ok=True)
    for d in ("labels", "pages"):
        (BUILD / d).mkdir(parents=True, exist_ok=True)
    for old in (PKG / "labels/svg").glob("*.svg"):
        old.unlink()
    for rec in recs:
        (PKG / "labels/svg" / f"{rec['name']}.svg").write_text(label_svg(rec, True), encoding="utf-8")
        (BUILD / "labels" / f"{rec['name']}.html").write_text(label_page(rec), encoding="utf-8")
    (BUILD / "pages/a4-sheet.html").write_text(sheet_page(recs), encoding="utf-8")
    (BUILD / "pages/contact-sheet.html").write_text(contact_page(recs), encoding="utf-8")
    geometry = {
        "labelMm": [W, H],
        "marginMm": M,
        "qr": {"fileMm": QR_FILE, "x": QR_X, "y": QR_Y, "moduleMm": MOD, "symbol": [SYM_LEFT, SYM_TOP, SYM_RIGHT, SYM_BOTTOM]},
        "ruleY": RULE_Y,
        "sheet": {"pageMm": [A4W, A4H], "perPage": PER_PAGE, "gapMm": GAP, "colX": COL_X, "top": TOP},
    }
    (BUILD / "labels.json").write_text(
        json.dumps({"geometry": geometry, "labels": [{k: v for k, v in x.items() if not k.startswith("_")} for x in recs]}, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    for rec in recs:
        print(f"{rec['id']}  {rec['title']:<24} title ink {rec['_titleInkWidth']:6.2f} mm  missing={rec['missing']}")


if __name__ == "__main__":
    main()
