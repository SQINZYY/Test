"""Erzeugt alle Symbole: Android-Launcher (PNG + adaptives Vektor-Icon), Windows-.ico und eine 512er-Vorschau.

Motiv: Sofa (Verlauf Violett → Türkis) mit Play-Dreieck auf dunklem Grund.
Aufruf: python3 tools/make_icons.py
"""
import os
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
RES = os.path.join(ROOT, 'app', 'res')
BG = (18, 21, 42)
C1, C2 = (124, 92, 255), (34, 211, 238)  # Violett, Türkis
DARK = (18, 21, 42)

# Formen im 108er-Raster des adaptiven Icons (sichtbarer Bereich ca. 18..90)
BACK = (32, 34, 76, 60, 7)
ARM_L = (25, 49, 38, 75, 6)
ARM_R = (70, 49, 83, 75, 6)
SEAT = (34, 57, 74, 71, 3)
LEG_L = (30, 74, 35, 80, 1.5)
LEG_R = (73, 74, 78, 80, 1.5)
PLAY = [(49, 40), (62, 47), (49, 54)]


def gradient(n):
    g = Image.new('RGBA', (n, n))
    px = g.load()
    for y in range(n):
        for x in range(n):
            t = min(1.0, max(0.0, (x + y) / (2.0 * n)))
            px[x, y] = tuple(int(C1[i] + (C2[i] - C1[i]) * t) for i in range(3)) + (255,)
    return g


def draw(px, full_bg=True, rounded=True):
    s = 4
    n = px * s
    k = n / 108.0
    im = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    if full_bg:
        bg = Image.new('RGBA', (n, n), (0, 0, 0, 0))
        d = ImageDraw.Draw(bg)
        if rounded:
            d.rounded_rectangle([0, 0, n - 1, n - 1], radius=n * 0.23, fill=BG + (255,))
        else:
            d.rectangle([0, 0, n - 1, n - 1], fill=BG + (255,))
        im.alpha_composite(bg)
        # Im PNG ohne adaptive Maske etwas größer zeichnen
        scale, off = 1.3, -16
    else:
        scale, off = 1.0, 0
    mask = Image.new('L', (n, n), 0)
    d = ImageDraw.Draw(mask)

    def tr(v):
        return (v + off) * scale * k

    for x0, y0, x1, y1, r in (BACK, ARM_L, ARM_R, SEAT, LEG_L, LEG_R):
        d.rounded_rectangle([tr(x0), tr(y0), tr(x1), tr(y1)], radius=r * scale * k, fill=255)
    im.paste(gradient(n), (0, 0), mask)
    d2 = ImageDraw.Draw(im)
    d2.polygon([(tr(x), tr(y)) for x, y in PLAY], fill=DARK + (255,))
    return im.resize((px, px), Image.LANCZOS)


def vector_foreground():
    def rr(x0, y0, x1, y1, r):
        return (f"M{x0 + r},{y0}H{x1 - r}A{r},{r} 0 0 1 {x1},{y0 + r}V{y1 - r}A{r},{r} 0 0 1 {x1 - r},{y1}"
                f"H{x0 + r}A{r},{r} 0 0 1 {x0},{y1 - r}V{y0 + r}A{r},{r} 0 0 1 {x0 + r},{y0}Z")
    sofa = ''.join(rr(*b) for b in (BACK, ARM_L, ARM_R, SEAT, LEG_L, LEG_R))
    play = 'M{},{}L{},{}L{},{}Z'.format(*[c for p in PLAY for c in p])
    c1 = '#FF%02X%02X%02X' % C1
    c2 = '#FF%02X%02X%02X' % C2
    dark = '#FF%02X%02X%02X' % DARK
    return f'''<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt"
    android:width="108dp" android:height="108dp"
    android:viewportWidth="108" android:viewportHeight="108">
    <path android:pathData="{sofa}">
        <aapt:attr name="android:fillColor">
            <gradient android:type="linear" android:startX="25" android:startY="34" android:endX="83" android:endY="80"
                android:startColor="{c1}" android:endColor="{c2}" />
        </aapt:attr>
    </path>
    <path android:fillColor="{dark}" android:pathData="{play}" />
</vector>
'''


def main():
    for name, px in {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}.items():
        folder = os.path.join(RES, 'mipmap-' + name)
        os.makedirs(folder, exist_ok=True)
        draw(px).save(os.path.join(folder, 'ic_launcher.png'), optimize=True)
    with open(os.path.join(RES, 'drawable', 'ic_launcher_foreground.xml'), 'w') as f:
        f.write(vector_foreground())
    os.makedirs(os.path.join(RES, 'mipmap-anydpi-v26'), exist_ok=True)
    with open(os.path.join(RES, 'mipmap-anydpi-v26', 'ic_launcher.xml'), 'w') as f:
        f.write('''<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/icon_bg" />
    <foreground android:drawable="@drawable/ic_launcher_foreground" />
</adaptive-icon>
''')
    big = draw(256)
    big.save(os.path.join(ROOT, 'pc', 'Windows', 'icon.ico'), sizes=[(256, 256), (64, 64), (48, 48), (32, 32), (16, 16)])
    draw(512).save(os.path.join(ROOT, 'app', 'assets', 'www', 'icon.png'))
    draw(180).save(os.path.join(ROOT, 'tools', 'icon-preview.png'))


if __name__ == '__main__':
    main()
