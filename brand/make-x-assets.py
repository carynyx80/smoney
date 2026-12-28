"""Okxmoney X (Twitter) profile picture and header. Run: python3 brand/make-x-assets.py (needs Pillow)."""
import importlib.util
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('icons', ROOT.parent / 'apps/web/scripts/make-icons.py')
icons = importlib.util.module_from_spec(spec); spec.loader.exec_module(icons)

INK, IVORY, MUTED, BRASS = (11, 10, 9), (243, 238, 229), (166, 159, 147), (200, 162, 107)
SERIF = str(ROOT / 'fonts/InstrumentSerif-Regular.ttf')
SANS = next((p for p in ('/System/Library/Fonts/HelveticaNeue.ttc', '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf') if Path(p).exists()), None)
SS = 3


def profile(px=400):
    icons.render(px, icons.INK, 0, 0.62).convert('RGB').save(ROOT / 'x-profile.png')


def header(w=1500, h=500):
    img = Image.new('RGBA', (w * SS, h * SS), INK + (255,))
    d = ImageDraw.Draw(img)
    s = lambda v: int(v * SS)
    # mark on the right
    icons.mark(img, (s(1130), s(115), s(270)))
    # copy, left-aligned in the middle band (X covers the bottom-left with the profile photo)
    x = s(150)
    big = ImageFont.truetype(SERIF, s(108))
    d.text((x, s(118)), 'The first social money.', font=big, fill=IVORY)
    mid = ImageFont.truetype(SERIF, s(54))
    y2, pre = s(250), 'Your '
    d.text((x + s(3), y2), pre, font=mid, fill=MUTED)
    px = x + s(3) + d.textlength(pre, font=mid)
    d.text((px, y2), '@', font=mid, fill=BRASS)
    d.text((px + d.textlength('@ ', font=mid), y2), 'is your account number.', font=mid, fill=MUTED)
    small = ImageFont.truetype(SANS, s(23))
    d.text((x + s(5), s(338)), 'Pay anyone on X, Instagram or TikTok   ·   Beta live on X Layer   ·   okxmoney.ink', font=small, fill=(141, 181, 150))
    img.resize((w, h), Image.LANCZOS).convert('RGB').save(ROOT / 'x-header.png')


if __name__ == '__main__':
    profile()
    header()
    icons.render(1024).save(ROOT / 'okxmoney-logo-1024.png')
    print('done')
