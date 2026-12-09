"""Draws the Smoney "Send" mark into the PNG/ICO icons in apps/web/public.

Same shapes as MARK in src/components/ui/Logo.tsx (100x100 grid). Run: python3 apps/web/scripts/make-icons.py
Needs Pillow only.
"""
from pathlib import Path
from PIL import Image, ImageDraw

INK, IVORY, SAGE = (11, 10, 9, 255), (243, 238, 229, 255), (141, 181, 150, 255)
P0, P1, P2, P3 = (29, 33.5), (71, 25.5), (27, 69.5), (61, 61.5)
STROKE, FROM, TO = 7, (24, 27.5, 10), (71, 67.5, 15)
OUT = Path(__file__).resolve().parent.parent / 'public'
SS = 8  # supersampling


def mark(img, box, line=IVORY, end=SAGE):
    """Draw the mark scaled into box=(x, y, size) on a supersampled image."""
    d = ImageDraw.Draw(img)
    x0, y0, size = box
    k = size / 100
    tx = lambda x, y: (x0 + x * k, y0 + y * k)
    r = STROKE / 2 * k
    for i in range(801):
        t = i / 800
        u = 1 - t
        x = u**3 * P0[0] + 3 * u * u * t * P1[0] + 3 * u * t * t * P2[0] + t**3 * P3[0]
        y = u**3 * P0[1] + 3 * u * u * t * P1[1] + 3 * u * t * t * P2[1] + t**3 * P3[1]
        cx, cy = tx(x, y)
        d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=line)
    for (cx, cy, rr), col in ((FROM, line), (TO, end)):
        cx, cy = tx(cx, cy)
        rr *= k
        d.ellipse((cx - rr, cy - rr, cx + rr, cy + rr), fill=col)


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
