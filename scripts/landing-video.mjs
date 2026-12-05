// Records a real class for the landing page: Sabi explaining a topic, drawing a diagram while it talks.
// Frames are taken straight from the browser (sharp, with their real timing) and joined with ffmpeg.
// Needs the dev server and the API (npm run dev), and ffmpeg. Uses one class from the local server.
//   node scripts/landing-video.mjs ["question"]        -> design/landing-work/class-raw.mp4 and a contact sheet
// Then cut the best part:  see the ffmpeg lines printed at the end.
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const BASE = process.env.SABI_WEB || 'http://127.0.0.1:5199/';
const QUESTION = process.argv[2] || 'Where does the money in my shop go?';
const SECONDS = Number(process.env.SECONDS || 80);
const WORK = new URL('../design/landing-work/', import.meta.url).pathname;
const FRAMES = WORK + 'frames/';
mkdirSync(FRAMES, { recursive: true });

const prefs = { gender: 'female', rate: 1, theme: 'dark', aiOn: true, askFirst: false, profile: { name: 'Ada', age: '', school: '', how: [], fields: [], voice: '', done: true } };
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });
await ctx.addInitScript((p) => localStorage.setItem('sabi.prefs.v1', JSON.stringify(p)), prefs);
// No sound card here: each sentence "plays" for a time that fits its length, so the class runs at a real pace.
await ctx.addInitScript(() => {
  HTMLMediaElement.prototype.play = function () { const el = this; setTimeout(() => el.dispatchEvent(new Event('ended')), 2600); return Promise.resolve(); };
});
const page = await ctx.newPage();
await page.goto(BASE + '#/');
await page.waitForTimeout(1500);
await page.fill('#learn-ask', QUESTION);

const cdp = await ctx.newCDPSession(page);
const frames = [];
cdp.on('Page.screencastFrame', async (f) => {
  const name = `f${String(frames.length).padStart(5, '0')}.jpg`;
  writeFileSync(FRAMES + name, Buffer.from(f.data, 'base64'));
  frames.push({ name, t: f.metadata.timestamp });
  await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
});
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1 });
await page.keyboard.press('Enter');
await page.waitForSelector('.cx', { timeout: 30000 });
await page.waitForTimeout(SECONDS * 1000);
await cdp.send('Page.stopScreencast');
await b.close();

// join the frames with their real durations
let list = '';
for (let i = 0; i < frames.length; i++) {
  const d = i + 1 < frames.length ? Math.max(0.01, frames[i + 1].t - frames[i].t) : 0.2;
  list += `file '${FRAMES}${frames[i].name}'\nduration ${d.toFixed(4)}\n`;
}
writeFileSync(WORK + 'frames.txt', list);
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', WORK + 'frames.txt', '-vf', 'fps=30,scale=1600:-2:flags=lanczos', '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', WORK + 'class-raw.mp4']);
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', WORK + 'class-raw.mp4', '-vf', 'fps=1/4,scale=480:-1,tile=5x5', '-frames:v', '1', WORK + 'class-sheet.jpg']);
console.log(`${frames.length} frames, ${(frames.at(-1).t - frames[0].t).toFixed(1)} s -> ${WORK}class-raw.mp4, contact sheet (one picture every 4 s): ${WORK}class-sheet.jpg`);
console.log(`cut: ffmpeg -ss <start> -t <length> -i ${WORK}class-raw.mp4 -an -c:v libx264 -crf 27 -preset slow -pix_fmt yuv420p -movflags +faststart public/landing/class.mp4`);
