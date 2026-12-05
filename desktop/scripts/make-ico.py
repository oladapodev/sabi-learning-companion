"""Turns desktop/build/icon.png into desktop/build/icon.ico (Windows), with the usual sizes inside."""
from pathlib import Path
from PIL import Image

build = Path(__file__).resolve().parent.parent / 'build'
img = Image.open(build / 'icon.png').convert('RGBA')
img.save(build / 'icon.ico', sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print('wrote', build / 'icon.ico')
