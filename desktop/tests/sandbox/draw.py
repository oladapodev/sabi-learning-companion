#!/usr/bin/env python3
"""Draw rectangles on a picture of the THROWAWAY desktop, for inspection (sandbox only).
  draw.py in.png out.png rects.json     rects: [{"x","y","w","h","color":[r,g,b],"label":"..."}] in picture pixels
"""
import json, sys
from PIL import Image, ImageDraw
im = Image.open(sys.argv[1]).convert('RGB')
d = ImageDraw.Draw(im)
for r in json.load(open(sys.argv[3])):
    x, y, w, h = [float(r[k]) for k in ('x', 'y', 'w', 'h')]
    c = tuple(r.get('color') or (255, 0, 0))
    if r.get('fill'):
        ov = Image.new('RGBA', im.size, (0, 0, 0, 0)); od = ImageDraw.Draw(ov)
        od.rectangle([x, y, x + w, y + h], fill=c + (60,)); im = Image.alpha_composite(im.convert('RGBA'), ov).convert('RGB'); d = ImageDraw.Draw(im)
    d.rectangle([x, y, x + w - 1, y + h - 1], outline=c, width=int(r.get('width') or 1))
    if r.get('label'):
        d.text((x + 1, max(0, y - 11) if r.get('above') else y + h + 1), str(r['label'])[:40], fill=c)
im.save(sys.argv[2])
print('ok')
