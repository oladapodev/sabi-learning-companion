from PIL import Image,ImageDraw,ImageFont
from pathlib import Path
p=Path('submission/media');gallery=p/'gallery';gallery.mkdir(parents=True,exist_ok=True)
font='/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';bold='/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
im=Image.new('RGB',(1440,960),'#FBFAF7');d=ImageDraw.Draw(im)
for x in range(18,1440,24):
 for y in range(18,960,24):d.ellipse((x,y,x+1,y+1),fill='#E4DFD5')
d.rounded_rectangle((78,72,151,145),radius=20,fill='#0F7B4F');d.text((96,78),'S',font=ImageFont.truetype(bold,52),fill='white')
d.text((177,87),'SABI',font=ImageFont.truetype(bold,34),fill='#0F7B4F')
d.text((80,200),'Understand it.',font=ImageFont.truetype(bold,76),fill='#1E2125');d.text((80,290),'See it take shape.',font=ImageFont.truetype(bold,76),fill='#0F7B4F')
d.text((83,410),'A patient visual AI tutor, one connected idea at a time.',font=ImageFont.truetype(font,29),fill='#6B6F76')
shot=gallery/'06-revisit-class-notes.png'
if shot.exists():
 s=Image.open(shot).convert('RGB');s.thumbnail((1250,330));im.paste(s,((1440-s.width)//2,495))
d.text((83,874),'ASK  /  WATCH  /  UNDERSTAND  /  RETURN',font=ImageFont.truetype(bold,19),fill='#0F7B4F')
d.text((83,910),'sabi-learning-companion.vercel.app',font=ImageFont.truetype(font,18),fill='#6B6F76')
im.save(gallery/'00-sabi-cover.png',optimize=True)
print('Cover created')
