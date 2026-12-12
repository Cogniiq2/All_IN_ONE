"""Static print instances of the two Galerie 26 typefaces.

The website ships Newsreader and Archivo as variable WOFF2 files
(app/(gallery)/gallery/fonts/, SIL OFL 1.1, no Reserved Font Name). A print file
should not rely on a PDF renderer resolving variable-font axes, so each style the
label uses is fixed here as a static TrueType instance. The website files are read,
never written.

Run from the repository root:  python3 deliverables/Galerie-26-Premium-Exhibition-Labels/source/make_fonts.py
"""
from pathlib import Path
import shutil

from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT / "app/(gallery)/gallery/fonts"
OUT = Path(__file__).resolve().parent / "fonts"

# family name in the PDF / SVG  ->  (source file, axis location)
STYLES = {
    # the artwork title: the website's .g-title (Newsreader italic, light-regular weight);
    # optical size set for 16 pt in print, not for a 60 px screen headline
    "G26 Label Title": ("newsreader-italic.woff2", {"wght": 350, "opsz": 24}),
    # "Galerie" in the wordmark: the website's .g-wordmark i
    "G26 Label Mark": ("newsreader-italic.woff2", {"wght": 400, "opsz": 24}),
    # artist line: the website's .g-label (Archivo 500, full width, tracked capitals)
    "G26 Label Caps": ("archivo.woff2", {"wght": 500, "wdth": 100}),
    # technique, dimensions, year: the website's spec text (Archivo regular)
    "G26 Label Text": ("archivo.woff2", {"wght": 400, "wdth": 100}),
    # "26" in the wordmark and the catalogue number: the website's .g-num / .g-wordmark b
    "G26 Label Num": ("archivo.woff2", {"wght": 500, "wdth": 62}),
}


def file_name(family: str) -> str:
    return family.replace(" ", "") + ".ttf"


def build() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for family, (src, loc) in STYLES.items():
        font = TTFont(SRC / src)
        static = instantiateVariableFont(font, loc, updateFontNames=False)
        static.flavor = None  # plain TrueType for print tools
        name = static["name"]
        for rec in list(name.names):
            if rec.nameID in (1, 3, 4, 6, 16, 17, 21, 22, 25):
                name.removeNames(nameID=rec.nameID)
        ps = family.replace(" ", "")
        for nid, val in ((1, family), (2, "Regular"), (3, f"{ps};print-instance"), (4, family), (6, ps)):
            name.setName(val, nid, 3, 1, 0x409)
            name.setName(val, nid, 1, 0, 0)
        static["OS/2"].usWeightClass = int(loc.get("wght", 400))
        static["OS/2"].fsSelection = (static["OS/2"].fsSelection & ~0b1100001) | 0b1000000  # REGULAR
        static["head"].macStyle = 0
        static.save(OUT / file_name(family))
    for lic in ("OFL-Newsreader.txt", "OFL-Archivo.txt"):
        shutil.copyfile(SRC / lic, OUT / lic)


if __name__ == "__main__":
    build()
    for p in sorted(OUT.iterdir()):
        print(p.name, p.stat().st_size)
