"""Package real browser footage with tutorial voiceover and instruction captions.
No fabricated UI, seeded classes, or mocked model responses are used.
"""
import json,subprocess,urllib.request,pathlib,textwrap
p=pathlib.Path('submission/media');data=json.loads((p/'capture-timeline.json').read_text());marks=data['markers']
# Tutorial narration is a separate recorded voice track. It is not system-audio capture.
inputs=[];filters=[];audio_names=[]
for i,m in enumerate(marks):
 out=p/f'voice-{i:02}.mp3'
 from urllib.parse import urlencode
 url='http://127.0.0.1:8787/api/tts?'+urlencode({'text':m['text'],'voice':'female','rate':'1','rid':f'sabi-walkthrough-{i}'})
 if not out.exists():
  with urllib.request.urlopen(url,timeout=35) as r:out.write_bytes(r.read())
 inputs+=['-i',str(out)]
 delay=round(m['seconds']*1000)
 duration=float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',str(out)]))
 next_time=marks[i+1]['seconds'] if i+1<len(marks) else data['duration']
 available=max(1,next_time-m['seconds']-.25)
 speed=max(1,duration/available)
 filters.append(f'[{i+1}:a]atempo={min(2,speed):.4f},atrim=duration={available},afade=t=out:st={max(0,min(duration/speed,available)-.15):.3f}:d=0.15,adelay={delay}|{delay}[a{i}]');audio_names.append(f'[a{i}]')
# Burn legible how-to captions below the actual application, never over its controls.
def stamp(sec):
 h=int(sec//3600);mi=int(sec%3600//60);s=sec%60;return f'{h}:{mi:02}:{s:05.2f}'
ass='''[Script Info]
ScriptType: v4.00+
PlayResX: 1440
PlayResY: 1080
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,DejaVu Sans,24,&H00FFFFFF,&H00FFFFFF,&H001E2125,&H001E2125,0,0,0,0,100,100,0,0,1,0,0,2,65,65,28,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
'''
for i,m in enumerate(marks):
 end=marks[i+1]['seconds'] if i+1<len(marks) else data['duration']
 txt='\\N'.join(textwrap.wrap(m['text'],100))
 ass+=f"Dialogue: 0,{stamp(m['seconds'])},{stamp(end)},Default,,0,0,0,,{txt}\n"
(p/'walkthrough.ass').write_text(ass)
filters+=[''.join(audio_names)+f'amix=inputs={len(marks)}:normalize=0:dropout_transition=0,alimiter=limit=0.9[audio]',f"[0:v]pad=1440:1080:0:0:color=0x1E2125,subtitles={p/'walkthrough.ass'}[video]"]
cmd=['ffmpeg','-y','-i',str(p/'Sabi-walkthrough-raw.webm')]+inputs+['-filter_complex',';'.join(filters),'-map','[video]','-map','[audio]','-t',str(data['duration']),'-c:v','libx264','-preset','fast','-crf','21','-pix_fmt','yuv420p','-c:a','aac','-b:a','160k','-movflags','+faststart',str(p/'Sabi-how-to-use.mp4')]
subprocess.run(cmd,check=True)
print('MP4 complete')
