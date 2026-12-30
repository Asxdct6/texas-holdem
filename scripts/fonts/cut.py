"""Cuts the site's Chinese display face down to the characters it shows.

    pip install fonttools brotli
    python3 scripts/fonts/cut.py ResourceHanRoundedCN-VF.otf

Reads client/src/fonts/characters.txt, writes client/src/fonts/round-heavy.woff2. Where the source
font comes from: client/src/fonts/README.md.
"""

import sys
from pathlib import Path

from fontTools import subset
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont, newTable

FONTS = Path(__file__).resolve().parents[2] / "client/src/fonts"
text = (FONTS / "characters.txt").read_text(encoding="utf-8")

font = TTFont(sys.argv[1])
options = subset.Options()
options.layout_features = []
options.hinting = False
options.name_IDs = ["*"]  # keeps the copyright and the licence
cutter = subset.Subsetter(options)
cutter.populate(text=text)
cutter.subset(font)

# The heaviest weight, redrawn as plain TrueType outlines: every browser reads those.
glyph_set = font.getGlyphSet(location={"wght": font["fvar"].axes[0].maxValue})
order = font.getGlyphOrder()
font["loca"] = newTable("loca")
glyf = font["glyf"] = newTable("glyf")
glyf.glyphOrder = order
glyf.glyphs = {}
for name in order:
    pen = TTGlyphPen(None)
    glyph_set[name].draw(Cu2QuPen(pen, 1.2, reverse_direction=True))
    glyph = glyf.glyphs[name] = pen.glyph()
    glyph.recalcBounds(glyf)
    font["hmtx"][name] = (round(glyph_set[name].width), glyph.xMin if glyph.numberOfContours else 0)

maxp = font["maxp"]
maxp.tableVersion = 0x00010000
for field in (
    "maxPoints maxContours maxCompositePoints maxCompositeContours maxTwilightPoints maxStorage "
    "maxFunctionDefs maxInstructionDefs maxStackElements maxSizeOfInstructions maxComponentElements "
    "maxComponentDepth"
).split():
    setattr(maxp, field, 0)
maxp.maxZones = 1
font["post"].formatType = 3.0
font["head"].glyphDataFormat = 0
for tag in "avar BASE CFF2 fvar GDEF GPOS GSUB HVAR STAT vhea vmtx VORG VVAR".split():
    if tag in font:
        del font[tag]
font.sfntVersion = "\0\1\0\0"

missing = {c for c in text if not c.isspace()} - {chr(c) for c in font.getBestCmap()}
if missing:
    sys.exit(f"not in the source font: {''.join(sorted(missing))}")
font.flavor = "woff2"
font.save(FONTS / "round-heavy.woff2")
print(f"{len(order)} glyphs, {(FONTS / 'round-heavy.woff2').stat().st_size} bytes")
