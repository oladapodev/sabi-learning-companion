// Browser acceptance for arbitrary-topic continuous teaching. Models and voices are mocked.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const srv = spawn('node', ['server/index.mjs', '--serve-dist'], { env: { ...process.env, PORT: '8819', GROQ_API_KEY: '', DEEPSEEK_API_KEY: '', ELEVENLABS_API_KEY: '', AZURE_SPEECH_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
const wav = () => { const n=16000, b=Buffer.alloc(44+n*2); b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(16000,24);b.writeUInt32LE(32000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(n*2,40);return b; };
let browser;
try {
  await new Promise((ok,bad)=>{srv.stdout.once('data',ok);srv.once('exit',()=>bad(new Error('server failed')));});
  browser=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});
  const page=await browser.newPage({viewport:{width:1280,height:720}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/status',r=>r.fulfill({json:{primary:{provider:'mock',female:{name:'Demo',accent:'English'},male:{name:'Demo',accent:'English'}},azure:false,ai:[{name:'Mock',model:'test'}]}}));
  await page.route('**/api/warm*',r=>r.fulfill({json:{warmed:0}}));
  await page.route('**/api/tts?*',r=>r.fulfill({contentType:'audio/wav',body:wav()}));
  await page.route('**/api/tts-info?*',r=>r.fulfill({json:{provider:'mock'}}));
  let calls=0,fail=false;
  await page.route('**/api/explore',async r=>{
    calls++;
    if(fail)return r.fulfill({status:503,body:'Unavailable'});
    const req=r.request().postDataJSON();assert.ok(req.topic);
    const lines=[{type:'provider',name:'Mock',model:'test'},...['Edit title.txt from Hello to Hello Sabi in your working folder.','git add selects the current file content for your next snapshot.','git commit records that staged snapshot in local history.'].map((say,i)=>({type:'beat',say,ops:[],chapter:'A file becomes a saved snapshot',diagram:{title:'Git: select, then save',subtitle:'A real file change, not a list of commands',nodes:[{id:'working',label:'Working folder',detail:i?'title.txt: Hello Sabi':'title.txt: Hello',column:0,row:0,shape:'file',tone:'blue'},...(i>=1?[{id:'staged',label:'Staging area',detail:'Selected: Hello Sabi',column:1,row:0,shape:'card',tone:'amber'}]:[]),...(i>=2?[{id:'saved',label:'Commit C1',detail:'Saved locally',column:2,row:0,shape:'commit',tone:'primary'}]:[])],edges:[...(i>=1?[{from:'working',to:'staged',label:'git add title.txt'}]:[]),...(i>=2?[{from:'staged',to:'saved',label:'git commit'}]:[])],focus:i>=2?'saved':i>=1?'staged':'working',takeaway:'Edit your file. Select what to save. Record a snapshot.'}})),{type:'done',provider:'Mock',model:'test',ms:1,blocked:0}];
    return r.fulfill({contentType:'application/x-ndjson',body:lines.map(JSON.stringify).join('\n')+'\n'});
  });
  await page.goto('http://127.0.0.1:8819/');
  await page.getByRole('textbox',{name:'What would you like to learn?'}).fill('How does Git work?');
  await page.getByRole('button',{name:'Teach me',exact:true}).click();
  await page.getByTestId('explore-caption').waitFor();
  assert.equal(await page.locator('.diagram-entity').count(),0,'first frame starts with heading, not a pasted class');
  await page.getByRole('button',{name:'Show conversation',exact:true}).click();
  await page.getByRole('button',{name:'Pause',exact:true}).click();
  await page.locator('.explore-status').filter({hasText:'Paused'}).waitFor();
  const pausedInk = await page.locator('[data-id]').count();
  await page.waitForTimeout(1200);
  assert.equal(await page.locator('[data-id]').count(),pausedInk,'pause prevents queued drawings from appearing');
  assert.equal(await page.locator('.explore-message.tutor').count(),1,'future explanations remain queued, not dumped in transcript');
  assert.equal(await page.getByRole('button',{name:'Resume',exact:true}).isEnabled(),true);
  await page.getByRole('button',{name:'Resume',exact:true}).click();
  await page.locator('.explore-status').filter({hasText:'Explanation complete'}).waitFor({timeout:35000});
  assert.equal(await page.locator('.explore-message.tutor').count(),3,'all beats taught without Continue clicks');
  await page.getByLabel('Ask a follow-up or change direction').fill('Explain a formula');
  await page.getByRole('button',{name:'Send follow-up'}).click();
  await page.locator('.explore-status').filter({hasText:'Explanation complete'}).waitFor({timeout:35000});
  assert.equal(calls,2);
  assert.equal(await page.locator('.explore-message.tutor').count(),6);
  assert.equal(await page.locator('[data-id^="diagram-edge-"]').count(),2,'visible connections explain actions');
  assert.equal(await page.locator('[data-id="diagram-working"]').count(),1,'scenes update rather than scatter duplicates');
  await page.getByRole('button',{name:'Focus on lesson',exact:true}).click();
  for(const [width,height]of [[1280,720],[1440,900]]){
    await page.setViewportSize({width,height});await page.waitForTimeout(200);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await fs.mkdir('design/screens',{recursive:true});await page.screenshot({path:`design/screens/explore-${width}x${height}.png`});
  }
  fail=true;
  await page.getByLabel('Ask a follow-up or change direction').fill('Another example');
  await page.getByRole('button',{name:'Send follow-up'}).click();
  await page.getByRole('alert').filter({hasText:'unavailable'}).waitFor();
  fail=false;await page.getByRole('button',{name:'Retry live AI'}).click();
  await page.locator('.explore-status').filter({hasText:'Explanation complete'}).waitFor({timeout:35000});
  // Even if a model returns a large first scene, the director must never paste it all.
  await page.route('**/api/explore',r=>r.fulfill({contentType:'application/x-ndjson',body:[{type:'beat',say:'A request starts with a person. It travels through a service to stored information.',diagram:{title:'Follow the request',nodes:[{id:'person',label:'Person',detail:'Needs an answer',column:0,row:0},{id:'service',label:'Service',detail:'Handles the request',column:1,row:0},{id:'data',label:'Database',detail:'Stores information',column:2,row:0}],edges:[{from:'person',to:'service',label:'asks'},{from:'service',to:'data',label:'looks up'}],takeaway:'Trace one request at a time.'}},{type:'done'}].map(JSON.stringify).join('\n')+'\n'}));
  await page.getByRole('button',{name:'New topic',exact:true}).click();
  await page.getByRole('textbox',{name:'What would you like to learn?'}).fill('How does a request work?');
  await page.getByRole('button',{name:'Teach me',exact:true}).click();
  await page.locator('[data-id="diagram-title"]').waitFor();
  assert.equal(await page.locator('.diagram-entity').count(),0);
  await page.locator('[data-id="diagram-person"]').waitFor();
  assert.equal(await page.locator('.diagram-entity').count(),1,'one entity is drawn before the rest');
  assert.equal(await page.locator('[data-id^="diagram-edge-"]').count(),0,'links do not appear before their entities');
  assert.equal(await page.locator('[data-id="diagram-takeaway"]').count(),0,'conclusion is held until the end');
  await page.getByRole('button',{name:'Stop',exact:true}).click();
  const stoppedInk = await page.locator('[data-id]').count();
  await page.waitForTimeout(2200);
  assert.equal(await page.locator('[data-id]').count(),stoppedInk,'stop cancels pending pen strokes');
  assert.deepEqual(errors,[]);
  console.log('EXPLORE UI PASSED: custom topic, continuous 3-beat explanation, pause/resume, follow-up, retry, responsive screenshots');
} finally {await browser?.close();srv.kill();}
