"""Draws the Halcyon icon (a calm sun over two waves) for all three versions.

Writes:
  android/res/mipmap-*/ic_launcher.png   launcher icons for Android 7 (Android 8+ uses the vector icon)
  shared/halcyon.ico                     Windows icon for the C# and Rust versions (16–256 px)
  shared/halcyon.png                     256 px PNG (window icon on Linux, README)

Run: python3 halcyon/tools/make_icons.py
"""
import math
import os

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
TOP, BOTTOM = (24, 34, 66), (9, 13, 28)
SUN, WAVE = (94, 234, 212), (94, 234, 212)


def draw(px, rounded=True):
    s = 4  # supersampling
    n = px * s
    bg = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    grad = Image.new('RGBA', (n, n))
    gd = ImageDraw.Draw(grad)
    for y in range(n):
        t = y / (n - 1)
        gd.line([(0, y), (n, y)], fill=tuple(round(a + (b - a) * t) for a, b in zip(TOP, BOTTOM)) + (255,))
    mask = Image.new('L', (n, n), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, n - 1, n - 1], radius=n * (0.22 if rounded else 0), fill=255)
    bg.paste(grad, (0, 0), mask)

    # soft glow behind the sun
    glow = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    gl = ImageDraw.Draw(glow)
    cx, cy, r = n * 0.5, n * 0.42, n * 0.17
    for i in range(12, 0, -1):
        rr = r * (1 + i * 0.06)
        gl.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=SUN + (int(10 * (13 - i) / 12),))
    bg = Image.alpha_composite(bg, glow)
    d = ImageDraw.Draw(bg)
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=SUN + (255,))

    # two waves, stamped as many small discs: a smooth round stroke (thick PIL polylines get jagged joints)
    for y0, alpha, width in ((0.68, 255, 0.055), (0.80, 150, 0.05)):
        layer = Image.new('RGBA', (n, n), (0, 0, 0, 0))
        ld = ImageDraw.Draw(layer)
        rad = width * n / 2
        for i in range(0, 801):
            x = (0.18 + 0.64 * i / 800) * n
            y = (y0 + 0.028 * math.sin(i / 800 * math.pi * 3)) * n
            ld.ellipse([x - rad, y - rad, x + rad, y + rad], fill=WAVE + (255,))
        if alpha < 255:
            layer.putalpha(layer.getchannel('A').point(lambda a: a * alpha // 255))
        bg = Image.alpha_composite(bg, layer)
    if not rounded:
        bg.putalpha(mask)
    return bg.resize((px, px), Image.LANCZOS)


def main():
    for name, px in {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}.items():
        folder = os.path.join(ROOT, 'android', 'res', 'mipmap-' + name)
        os.makedirs(folder, exist_ok=True)
        draw(px).save(os.path.join(folder, 'ic_launcher.png'), optimize=True)
    big = draw(256)
    big.save(os.path.join(ROOT, 'shared', 'halcyon.png'), optimize=True)
    big.save(os.path.join(ROOT, 'shared', 'halcyon.ico'), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    print('Icons written')


if __name__ == '__main__':
    main()
