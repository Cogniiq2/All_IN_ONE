#!/usr/bin/env python3
"""
Galerie 26 — build the gallery's self-hosted web fonts (reproducible).

    python3 scripts/gallery/fonts.py <dir-with-upstream-ttf>

Upstream sources (SIL OFL 1.1, no Reserved Font Name — modified versions may keep the name):
  https://github.com/google/fonts/tree/main/ofl/newsreader   Newsreader[opsz,wght].ttf, Newsreader-Italic[opsz,wght].ttf
  https://github.com/google/fonts/tree/main/ofl/archivo      Archivo[wdth,wght].ttf

What it does — no outline is redrawn, nothing is restyled:
  1. Restricts each variable axis to the range the gallery actually uses
     (measured in the rendered pages, see docs/gallery.md → Fonts):
        Newsreader  wght 300–400, opsz 16–72      (roman and italic)
        Archivo     wght 300–700, wdth 62–100
  2. Keeps only the characters the gallery needs: Basic Latin, Latin-1
     (German ä ö ü ß Ä Ö Ü, « » „ “), ı Œ œ, typographic punctuation, € and
     arrows — the coverage of Google's "latin" subset the gallery used before.
     Latin Extended-A (č ć š ž đ ł ő …) costs ≈ 60 KB more across the three
     files; the content import (lib/gallery/import.ts → FONT_COVERAGE) warns
     when a real title or text needs a character outside this set. If one
     does, add  + list(range(0x100, 0x180))  to UNICODES and rebuild.
     Exception, added for the artist's biography and exhibition record (Grožnjan,
     Novigrad, Sečovlje, Đakovo …): the Croatian / Bosnian / Slovenian letters
     Č č Ć ć Đ đ Š š Ž ž — ten glyphs, ≈ 3 KB across the three files.
  3. Keeps every OpenType layout feature (kerning, ligatures, figures).
  4. Writes WOFF2 to app/(gallery)/gallery/fonts/.
"""
import sys
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools import subset

SRC = Path(sys.argv[1] if len(sys.argv) > 1 else '.')
OUT = Path(__file__).resolve().parents[2] / 'app' / '(gallery)' / 'gallery' / 'fonts'

UNICODES = (
    list(range(0x20, 0x7F)) + list(range(0xA0, 0x100))
    + [0x0131, 0x0152, 0x0153, 0x0192, 0x02BB, 0x02BC, 0x02C6, 0x02DA, 0x02DC]
    + list(range(0x2010, 0x2028)) + list(range(0x2030, 0x203B)) + [0x2044, 0x20AC, 0x2116, 0x2122]
    + list(range(0x2190, 0x2194)) + [0x2212, 0x2215]
    # Č č Ć ć Đ đ Š š Ž ž
    + [0x010C, 0x010D, 0x0106, 0x0107, 0x0110, 0x0111, 0x0160, 0x0161, 0x017D, 0x017E]
)

FONTS = [
    ('Newsreader[opsz,wght].ttf', 'newsreader-roman.woff2', {'wght': (300, 400, 400), 'opsz': (16, 18, 72)}),
    ('Newsreader-Italic[opsz,wght].ttf', 'newsreader-italic.woff2', {'wght': (300, 400, 400), 'opsz': (16, 18, 72)}),
    # Archivo keeps its own default master: pinning the default to 400 adds ≈ 22 KB for nothing,
    # because the @font-face weight range always drives the axis.
    ('Archivo[wdth,wght].ttf', 'archivo.woff2', {'wght': (300, 700), 'wdth': (62, 100)}),
]


def build(src_name, out_name, limits):
    font = TTFont(SRC / src_name)
    font = instancer.instantiateVariableFont(font, {k: instancer.AxisTriple(*t) if len(t) == 3 else t for k, t in limits.items()}, updateFontNames=False)
    opts = subset.Options()
    opts.layout_features = ['*']
    opts.name_IDs = ['*']
    opts.name_languages = ['*']
    opts.notdef_outline = True
    opts.glyph_names = False
    opts.hinting = False          # variable web fonts render unhinted on every current browser
    opts.desubroutinize = True    # smaller after WOFF2/Brotli
    opts.flavor = 'woff2'
    s = subset.Subsetter(opts)
    s.populate(unicodes=UNICODES)
    s.subset(font)
    OUT.mkdir(parents=True, exist_ok=True)
    font.flavor = 'woff2'
    font.save(OUT / out_name)
    axes = {a.axisTag: (a.minValue, a.defaultValue, a.maxValue) for a in font['fvar'].axes}
    print(f'{out_name:26} {(OUT / out_name).stat().st_size / 1024:7.1f} KB  axes {axes}  glyphs {len(font.getGlyphOrder())}')


for f in FONTS:
    build(*f)
