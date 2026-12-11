"""Erzeugt das App-Icon von Tiefenuhr: Vektor-Icon (ab Android 8) und PNGs (Android 7).

Motiv: zwei schmale Ziffern „08“, vor denen Blüten stehen – genau der Tiefeneffekt der App.
Koordinaten im 108er-Raster des adaptiven Icons (sichtbar etwa 21–87).
"""
import os
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
RES = os.path.join(HERE, 'android', 'res')
SIZES = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
BG = '#15161C'
INK = '#FFFFFF'
STROKE = 5.5
# Ziffern als abgerundete Rechtecke (x, y, b, h, r)
DIGITS = [(33, 25, 18, 47, 9), (57, 25, 18, 22, 9), (56, 47, 20, 25, 10)]
# Blüten (x, y, r, Farbe) – stehen vor den Ziffern
BLOSSOMS = [
    (30, 88, 9, '#FF6C9B'), (79, 87, 9, '#FF7AA5'),
    (39, 75, 11, '#FF4F86'), (70, 74, 11, '#FF5A8F'), (54, 69, 10, '#FF7AA5'),
    (46, 86, 10, '#FF86AE'), (63, 85, 10, '#FF4F86'), (54, 80, 6, '#FFB3CA'),
]


def rrect_path(x, y, w, h, r):
    return (f'M{x + r},{y} h{w - 2 * r} a{r},{r} 0 0 1 {r},{r} v{h - 2 * r} a{r},{r} 0 0 1 {-r},{r} '
            f'h{-(w - 2 * r)} a{r},{r} 0 0 1 {-r},{-r} v{-(h - 2 * r)} a{r},{r} 0 0 1 {r},{-r} z')


def circle_path(cx, cy, r):
    return f'M{cx - r},{cy} a{r},{r} 0 1,0 {2 * r},0 a{r},{r} 0 1,0 {-2 * r},0 z'


def vector():
    parts = ['<?xml version="1.0" encoding="utf-8"?>',
             '<vector xmlns:android="http://schemas.android.com/apk/res/android"',
             '    android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">']
    for d in DIGITS:
        parts.append(f'    <path android:strokeColor="{INK}" android:strokeWidth="{STROKE}" android:pathData="{rrect_path(*d)}" />')
    for x, y, r, col in BLOSSOMS:
        parts.append(f'    <path android:fillColor="{col}" android:pathData="{circle_path(x, y, r)}" />')
    parts.append('</vector>')
    path = os.path.join(RES, 'drawable', 'ic_launcher_foreground.xml')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w') as f:
        f.write('\n'.join(parts) + '\n')


def png(px):
    s = 4
    n = px * s
    im = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, n - 1, n - 1], radius=n * 0.22, fill=BG)
    k = n / 66  # sichtbarer Ausschnitt 21–87 auf die volle Fläche
    m = lambda v: (v - 21) * k
    for x, y, w, h, r in DIGITS:
        d.rounded_rectangle([m(x), m(y), m(x + w), m(y + h)], radius=r * k, outline=INK, width=round(STROKE * k))
    for x, y, r, col in BLOSSOMS:
        d.ellipse([m(x - r), m(y - r), m(x + r), m(y + r)], fill=col)
    # unten abschneiden, damit nichts über die abgerundeten Ecken ragt
    mask = Image.new('L', (n, n), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, n - 1, n - 1], radius=n * 0.22, fill=255)
    im.putalpha(Image.composite(im.getchannel('A'), mask, mask))
    return im.resize((px, px), Image.LANCZOS)


vector()
for name, px in SIZES.items():
    folder = os.path.join(RES, 'mipmap-' + name)
    os.makedirs(folder, exist_ok=True)
    png(px).save(os.path.join(folder, 'ic_launcher.png'))
png(512).save(os.path.join(HERE, 'icon-512.png'))
print('Icons geschrieben')
