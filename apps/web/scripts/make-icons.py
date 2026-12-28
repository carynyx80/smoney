"""Draws the Okxmoney two-arc S mark into the PNG/ICO icons in apps/web/public.

Same shapes as MARK in src/components/ui/Logo.tsx (100x100 grid). Run: python3 apps/web/scripts/make-icons.py
Needs Pillow only.
"""
import math
from pathlib import Path
from PIL import Image, ImageDraw

INK, IVORY, SAGE = (11, 10, 9, 255), (243, 238, 229, 255), (141, 181, 150, 255)
STROKE, R = 13, 18
# (centre, start angle, end angle) in degrees, screen coordinates (y down). Matches MARK in Logo.tsx.
TOP = ((50, 32), 0, -270)      # right, over the top and left, to the bottom
BOTTOM = ((50, 68), -90, 180)  # top, round the right and bottom, to the left
OUT = Path(__file__).resolve().parent.parent / 'public'
SS = 8  # supersampling


def mark(img, box, top=IVORY, bottom=SAGE):
    """Draw the two-arc S scaled into box=(x, y, size) on a supersampled image."""
    d = ImageDraw.Draw(img)
    x0, y0, size = box
    k = size / 100
    r = STROKE / 2 * k
    for ((cx, cy), a0, a1), col in ((TOP, top), (BOTTOM, bottom)):
        for i in range(721):
            a = math.radians(a0 + (a1 - a0) * i / 720)
            x, y = x0 + (cx + R * math.cos(a)) * k, y0 + (cy + R * math.sin(a)) * k
            d.ellipse((x - r, y - r, x + r, y + r), fill=col)


def render(px, bg=None, radius=0.0, scale=1.0):
    """Icon of px*px. bg: tile colour or None (transparent). radius: corner radius as share of size.
    scale: mark size as share of the tile."""
    n = px * SS
    img = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    if bg:
        ImageDraw.Draw(img).rounded_rectangle((0, 0, n - 1, n - 1), radius=int(n * radius), fill=bg)
    m = n * scale
    mark(img, ((n - m) / 2, (n - m) / 2, m))
    return img.resize((px, px), Image.LANCZOS)


if __name__ == '__main__':
    for px in (128, 256, 512):
        render(px).save(OUT / f'logo-mark-{px}.png')
    render(32, INK, 0.22, 0.98).save(OUT / 'favicon-32.png')
    render(180, INK, 0, 0.72).save(OUT / 'apple-touch-icon.png')
    for px in (192, 512):
        render(px, INK, 0, 0.66).save(OUT / f'icon-{px}.png')
    ico = render(256, INK, 0.22, 0.98)
    ico.save(OUT / 'favicon.ico', sizes=[(16, 16), (32, 32), (48, 48)])
    print('written to', OUT)
