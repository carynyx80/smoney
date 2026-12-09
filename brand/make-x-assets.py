"""Smoney X (Twitter) profile picture and header. Run: python3 brand/make-x-assets.py (needs Pillow)."""
import importlib.util
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('icons', ROOT.parent / 'apps/web/scripts/make-icons.py')
icons = importlib.util.module_from_spec(spec); spec.loader.exec_module(icons)

INK, IVORY, MUTED, BRASS = (11, 10, 9), (243, 238, 229), (166, 159, 147), (200, 162, 107)
SERIF = str(ROOT / 'fonts/InstrumentSerif-Regular.ttf')
SANS = '/System/Library/Fonts/HelveticaNeue.ttc'
SS = 3


def profile(px=400):
    icons.render(px, icons.INK, 0, 0.62).convert('RGB').save(ROOT / 'x-profile.png')


def header(w=1500, h=500):
    img = Image.new('RGBA', (w * SS, h * SS), INK + (255,))
    d = ImageDraw.Draw(img)
    s = lambda v: int(v * SS)
    # mark on the right
    icons.mark(img, (s(1130), s(115), s(270)))
    # headline, left-aligned in the middle band (X covers the bottom-left with the profile photo)
    serif = ImageFont.truetype(SERIF, s(104))
    x, y = s(150), s(150)
    head = 'Pay anyone by their '
    d.text((x, y), head, font=serif, fill=IVORY)
    d.text((x + d.textlength(head, font=serif), y), '@.', font=serif, fill=BRASS)
    sans = ImageFont.truetype(SANS, s(30))
    d.text((x + s(4), y + s(140)), 'Paste a username. Send money. Cash out almost anywhere.', font=sans, fill=MUTED)
    small = ImageFont.truetype(SANS, s(22))
    d.text((x + s(4), y + s(196)), 'smoney.work  ·  public beta live', font=small, fill=(141, 181, 150))
    img.resize((w, h), Image.LANCZOS).convert('RGB').save(ROOT / 'x-header.png')


if __name__ == '__main__':
    profile()
    header()
    icons.render(1024).save(ROOT / 'smoney-logo-1024.png')
    print('done')
