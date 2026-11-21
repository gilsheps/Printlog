"""Android launcher icons, splash screens and Google Play graphics, all from build/icon.png.

Run from the repo root:  python3 mobile/tools/make_android_assets.py [play output dir]
(needs Pillow; on an Apple-silicon Mac with an x86_64 Pillow: arch -x86_64 python3 ...)
Writes mobile/android/app/src/main/res/{mipmap-*,drawable*}; with a folder argument also the
Play listing graphics: play-icon-512.png and play-feature-1024x500.png.
"""
import os
import sys
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
RES = os.path.join(ROOT, 'mobile/android/app/src/main/res')
ORANGE = (255, 106, 19)
DARK = (20, 20, 19)  # the desktop window background (#141413)

icon = Image.open(os.path.join(ROOT, 'build/icon.png')).convert('RGBA')
N = icon.size[0]


def glyph():
    """The printer-head-and-layers mark on transparent: the icon with its orange made see-through."""
    g = icon.copy()
    px = g.load()
    for y in range(N):
        for x in range(N):
            r, gg, b, a = px[x, y]
            if a and abs(r - ORANGE[0]) < 24 and abs(gg - ORANGE[1]) < 24 and abs(b - ORANGE[2]) < 24:
                px[x, y] = (0, 0, 0, 0)
    return g


GLYPH = glyph()
GLYPH_H = 943 - 112  # height of the mark inside the 1024 icon


def mark_on(size, bg, mark_frac, shape=None):
    """A square image: background (a colour or None), the mark scaled to mark_frac of its height, centred."""
    im = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    if bg is not None:
        if shape == 'circle':
            ImageDraw.Draw(im).ellipse((0, 0, size - 1, size - 1), fill=bg + (255,))
        else:
            im.paste(bg + (255,), (0, 0, size, size))
    s = size * mark_frac / GLYPH_H
    g = GLYPH.resize((round(N * s), round(N * s)), Image.LANCZOS)
    im.alpha_composite(g, ((size - g.size[0]) // 2, (size - g.size[1]) // 2))
    return im


def save(im, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    im.save(path, optimize=True)


# launcher icons: legacy square (the desktop icon), round, and the adaptive foreground (108dp, mark inside the 66dp safe zone)
for dpi, px in {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}.items():
    d = os.path.join(RES, f'mipmap-{dpi}')
    save(icon.resize((px, px), Image.LANCZOS), os.path.join(d, 'ic_launcher.png'))
    save(mark_on(px, ORANGE, 0.62, 'circle'), os.path.join(d, 'ic_launcher_round.png'))
    save(mark_on(round(px * 108 / 48), None, 0.48), os.path.join(d, 'ic_launcher_foreground.png'))
with open(os.path.join(RES, 'values/ic_launcher_background.xml'), 'w') as f:
    f.write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#FF6A13</color>\n</resources>\n')

# splash (shown before the WebView paints): the icon on the dark background, same sizes as Capacitor's
for name in os.listdir(RES):
    p = os.path.join(RES, name, 'splash.png')
    if not name.startswith('drawable') or not os.path.exists(p):
        continue
    w, h = Image.open(p).size
    im = Image.new('RGBA', (w, h), DARK + (255,))
    s = round(min(w, h) * 0.28)
    im.alpha_composite(icon.resize((s, s), Image.LANCZOS), ((w - s) // 2, (h - s) // 2))
    save(im.convert('RGB'), p)

# Google Play listing graphics
if len(sys.argv) > 1:
    out = sys.argv[1]
    # 512×512, full bleed: Play rounds the corners itself
    save(mark_on(512, ORANGE, 0.62).convert('RGB'), os.path.join(out, 'play-icon-512.png'))
    fg = Image.new('RGBA', (1024, 500), DARK + (255,))
    s = 260
    fg.alpha_composite(icon.resize((s, s), Image.LANCZOS), (150, (500 - s) // 2))
    font = ImageFont.truetype('/System/Library/Fonts/Avenir Next.ttc', 120, index=0)
    for i in range(12):  # the bold face of Avenir Next
        f = ImageFont.truetype('/System/Library/Fonts/Avenir Next.ttc', 120, index=i)
        if f.getname()[1] == 'Bold':
            font = f
            break
    d = ImageDraw.Draw(fg)
    box = d.textbbox((0, 0), 'PrintLog', font=font)
    d.text((150 + s + 60, (500 - (box[3] - box[1])) // 2 - box[1]), 'PrintLog', font=font, fill=(245, 243, 238))
    save(fg.convert('RGB'), os.path.join(out, 'play-feature-1024x500.png'))
print('android assets written')
