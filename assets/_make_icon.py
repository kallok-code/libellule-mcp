"""Generate the 512x512 icon for libellule-mcp (no external assets)."""
from PIL import Image, ImageDraw
import math, os

S = 512
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# Rounded dark background
d.rounded_rectangle([0, 0, S - 1, S - 1], radius=96, fill=(12, 24, 38, 255))

# Concentric radar / signal rings (AI crawlers reading a page)
cx, cy = 200, 256
for r, col in [(70, (56, 189, 248, 255)), (120, (56, 189, 248, 190)), (170, (56, 189, 248, 110))]:
    d.arc([cx - r, cy - r, cx + r, cy + r], start=-60, end=60, fill=col, width=14)

# Center dot
d.ellipse([cx - 26, cy - 26, cx + 26, cy + 26], fill=(125, 211, 252, 255))

# A document / "L" glyph on the right
d.rounded_rectangle([300, 110, 440, 402], radius=18, fill=(240, 249, 255, 255))
# text lines on the page
line = (12, 24, 38, 255)
for i, y in enumerate([160, 196, 232, 268]):
    w = 96 if i % 2 == 0 else 72
    d.rounded_rectangle([322, y, 322 + w, y + 14], radius=7, fill=line)
# check mark (passing audit)
d.line([(330, 340), (356, 366), (404, 304)], fill=(22, 163, 74, 255), width=18, joint="curve")

out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "icon.png")
img.save(out, "PNG", optimize=True)
print(out, img.size, os.path.getsize(out))
