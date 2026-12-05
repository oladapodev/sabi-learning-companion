"""Original, small educational loops. No external media or attribution debt.
Run with python3 scripts/generate-motion-assets.py (Pillow).
The artwork is dedicated to CC0. Animation is illustrative, not to scale.
"""
from PIL import Image, ImageDraw, ImageFont
from pathlib import Path
import math
OUT=Path('public/assets/motion'); OUT.mkdir(parents=True,exist_ok=True)
BG='#FBFAF7'; GREEN='#0F7B4F'; BLUE='#3B6EF5'; INK='#1E2125'; AMBER='#E9A100'
font=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',14)
def arrow(d,a,b,color):
 d.line([a,b],fill=color,width=3)
 ang=math.atan2(b[1]-a[1],b[0]-a[0])
 d.polygon([b,(b[0]-10*math.cos(ang-.5),b[1]-10*math.sin(ang-.5)),(b[0]-10*math.cos(ang+.5),b[1]-10*math.sin(ang+.5))],fill=color)
def sun(d,x,y):
 d.ellipse((x-25,y-25,x+25,y+25),fill='#FFF3D1',outline=AMBER,width=3)
 for i in range(10):
  a=i*math.tau/10;d.line([(x+34*math.cos(a),y+34*math.sin(a)),(x+44*math.cos(a),y+44*math.sin(a))],fill=AMBER,width=3)
def plant(d,x,y):
 d.line([(x,y+60),(x,y-30)],fill=GREEN,width=4)
 d.ellipse((x-52,y-39,x,y-5),fill='#E3F2EA',outline=GREEN,width=3)
 d.ellipse((x,y-18,x+52,y+16),fill='#E3F2EA',outline=GREEN,width=3)
 d.line([(x-65,y+60),(x+65,y+60)],fill='#9B7350',width=3)
for name in ['sunlight-energy','request-journey','water-cycle']:
 frames=[]
 for i in range(32):
  im=Image.new('RGB',(480,260),BG); d=ImageDraw.Draw(im); t=i/32
  if name=='sunlight-energy':
   sun(d,85,80);plant(d,365,140)
   arrow(d,(145,85),(300,125),AMBER)
   for j in range(3):
    p=(t+j/3)%1; x=145+155*p;y=85+40*p;d.ellipse((x-5,y-5,x+5,y+5),fill=AMBER)
   d.text((42,210),'LIGHT ENERGY',font=font,fill=INK);d.text((305,210),'LEAF',font=font,fill=GREEN)
  elif name=='request-journey':
   d.rounded_rectangle((32,60,150,170),radius=8,outline=BLUE,width=3);d.line((32,82,150,82),fill=BLUE,width=2)
   for y in [65,110,155]:
    d.rounded_rectangle((330,y,448,y+31),radius=5,outline=GREEN,width=3);d.ellipse((427,y+11,434,y+18),fill=GREEN)
   arrow(d,(170,90),(305,90),BLUE);arrow(d,(305,150),(170,150),GREEN)
   if t<.5:x=170+135*t*2;y=90;c=BLUE
   else:x=305-135*(t-.5)*2;y=150;c=GREEN
   d.ellipse((x-7,y-7,x+7,y+7),fill=c)
   d.text((42,210),'BROWSER',font=font,fill=BLUE);d.text((340,210),'SERVER',font=font,fill=GREEN)
  else:
   d.ellipse((280,45,400,100),fill='#EAF0FF',outline=BLUE,width=3)
   d.line((30,210,450,210),fill=BLUE,width=4)
   arrow(d,(90,175),(90,70),AMBER);arrow(d,(150,55),(255,55),BLUE);arrow(d,(350,115),(350,180),BLUE)
   d.text((24,110),'VAPOUR',font=font,fill=INK);d.text((292,15),'CLOUD',font=font,fill=INK)
   for j in range(4):
    y=112+((t+j/4)%1)*80;x=310+j*25;d.line((x,y,x-3,y+9),fill=BLUE,width=2)
   d.text((162,229),'WATER CYCLE',font=font,fill=INK)
  frames.append(im)
 frames[0].save(OUT/f'{name}.png')
 frames[0].save(OUT/f'{name}.gif',save_all=True,append_images=frames[1:],duration=80,loop=0,optimize=True)
 print(name,(OUT/f'{name}.gif').stat().st_size)
