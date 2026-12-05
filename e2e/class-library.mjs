// Acceptance: generated content survives leaving mid-lesson, refresh, and new classes.
import {chromium} from 'playwright';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
const base=process.env.SABI_TEST_BASE||'http://127.0.0.1:8831';
const srv=process.env.SABI_TEST_BASE?null:spawn('node',['server/index.mjs','--serve-dist'],{env:{...process.env,PORT:'8831'},stdio:['ignore','pipe','pipe']});
let browser;
try{
 if(srv)await new Promise((ok,bad)=>{srv.stdout.once('data',ok);srv.once('exit',()=>bad(Error('server exited')));});
 browser=await chromium.launch();const page=await browser.newPage();
  // a learner who has finished the first-time questions and starts classes without the plan screen
  await page.addInitScript(() => { if (!localStorage.getItem('sabi.prefs.v1')) localStorage.setItem('sabi.prefs.v1', JSON.stringify({ askFirst: false, profile: { name: '', age: '', school: '', reads: '', fields: [], done: true } })); });const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/api/status',r=>r.fulfill({json:{azure:false,primary:null,ai:[]}}));
 await page.route('**/api/warm*',r=>r.fulfill({json:{}}));
 await page.route('**/api/explore',r=>r.fulfill({contentType:'application/x-ndjson',body:[...Array.from({length:3},(_,i)=>({type:'beat',say:`This is saved explanation ${i+1}. It remains available even before you hear it.`,chapter:`Part ${i+1}`,diagram:{title:'A lasting class',nodes:[{id:'idea',label:`Idea ${i+1}`,visual:'book',detail:'Kept for later',column:0,row:0}],edges:[]}})),{type:'done'}].map(JSON.stringify).join('\n')+'\n'}));
 await page.goto(base+'/#/');
 const create=async topic=>{await page.getByRole('textbox',{name:'What do you want to learn?'}).fill(topic);await page.getByRole('button',{name:'Teach me',exact:true}).click();await page.locator('.cx[data-saved]').waitFor();await page.getByRole('button',{name:'Back to home'}).click();await page.locator('.home').waitFor();await page.goto(base+'/#/classes');await page.getByRole('region',{name:'Your classes'}).getByRole('heading',{name:topic,exact:true}).waitFor();};
 await create('Backend basics');
 await page.reload();const library=page.getByRole('region',{name:'Your classes'});
 await library.getByRole('button',{name:'Open class',exact:true}).click();
 await page.getByText('3 saved explanations',{exact:false}).waitFor();
 await page.getByRole('navigation',{name:'Saved class explanations'}).getByRole('button').nth(2).click();
 await page.getByText('This is saved explanation 3. It remains available even before you hear it.',{exact:true}).waitFor();
 const download=page.waitForEvent('download');await page.getByRole('button',{name:'Download class backup'}).click();assert.ok((await download).suggestedFilename().endsWith('.json'));
 await page.goto(base+'/#/');
 await create('Plant energy');
 assert.equal(await page.getByRole('region',{name:'Your classes'}).locator('.saved-class').count(),2,'new class does not replace earlier class');
 // classes are read from the browser database after the page loads, so wait for them before counting
 await page.reload();await page.getByRole('region',{name:'Your classes'}).locator('.saved-class').nth(1).waitFor();assert.equal(await page.getByRole('region',{name:'Your classes'}).locator('.saved-class').count(),2);
 await page.getByLabel('Search your classes').fill('Backend');assert.equal(await page.locator('.saved-class').count(),1);
 assert.deepEqual(errors,[]);console.log('CLASS LIBRARY PASSED: immediate save, unwatched content, reload, multiple classes, search, backup');
}finally{await browser?.close();srv?.kill();}
