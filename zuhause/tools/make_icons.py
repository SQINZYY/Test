"""Erzeugt die PNG-Launcher-Icons (für Android 7; ab Android 8 wird das Vektor-Icon genutzt).

Aufruf: python3 zuhause/tools/make_icons.py [vorschau-512.png]
"""
import os
import sys
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'app', 'res')
SIZES = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
BG, WHITE, AMBER = (27, 32, 48), (255, 255, 255), (255, 176, 46)


def draw(px):
    s = 4  # Supersampling
    n = px * s
    im = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, n - 1, n - 1], radius=n * 0.22, fill=BG)
    # Gleiche Koordinaten wie das Vektor-Icon (108er-Raster), auf die 72er-Sicherheitszone skaliert
    k = n / 72
    off = (108 - 72) / 2

    def p(x, y):
        return ((x - off) * k, (y - off) * k)

    # Schein
    glow = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    cx, cy = p(54, 60)
    r = 12.5 * k
    gd.ellipse([cx - r, cy - r, cx + r, cy + r], fill=AMBER + (51,))
    im = Image.alpha_composite(im, glow)
    d = ImageDraw.Draw(im)
    # Haus
    w = round(4.5 * k)
    pts = [p(32, 52), p(54, 34), p(76, 52), p(76, 74), p(32, 74), p(32, 52)]
    d.line(pts, fill=WHITE, width=w, joint='curve')
    for pt in pts:
        d.ellipse([pt[0] - w / 2, pt[1] - w / 2, pt[0] + w / 2, pt[1] + w / 2], fill=WHITE)
    # Lampe
    cx, cy = p(54, 60)
    r = 7 * k
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=AMBER)
    return im.resize((px, px), Image.LANCZOS)


for name, size in SIZES.items():
    folder = os.path.join(ROOT, 'mipmap-' + name)
    os.makedirs(folder, exist_ok=True)
    draw(size).save(os.path.join(folder, 'ic_launcher.png'), optimize=True)
if len(sys.argv) > 1:
    draw(512).save(sys.argv[1])
