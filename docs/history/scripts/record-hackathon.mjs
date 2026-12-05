import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
const out=path.resolve('submission/media');await fs.mkdir(`${out}/raw`,{recursive:true});await fs.mkdir(`${out}/gallery`,{recursive:true});
const browser=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});
const context=await browser.newContext({viewport:{width:1440,height:960},recordVideo:{dir:`${out}/raw`,size:{width:1440,height:960}},deviceScaleFactor:1});
const page=await context.newPage();let start=Date.now();const markers=[];const mark=(name,text)=>{markers.push({name,text,seconds:(Date.now()-start)/1000});console.log(name);};
const hold=ms=>page.waitForTimeout(ms);const shot=name=>page.screenshot({path:`${out}/gallery/${name}.png`});
let video;
try{
 await page.goto('https://sabi-learning-companion.vercel.app',{waitUntil:'networkidle'});start=Date.now();
 mark('welcome','Meet Sabi, a visual AI tutor. Start with a question, and follow an explanation on a shared illustrated canvas.');await hold(7000);await shot('01-start-learning');
 const topic='Explain what a backend is using a Node.js server and PostgreSQL. Keep it beginner friendly with a short code example.';
 await page.getByRole('textbox',{name:'What would you like to learn?'}).pressSequentially(topic,{delay:35});await hold(2000);
 mark('start','Type a topic and choose Teach me. Sabi introduces the idea, then builds the example one element at a time.');
 await page.getByRole('button',{name:'Teach me',exact:true}).click();
 await page.getByTestId('explore-caption').waitFor({timeout:45000});
 // Captions keep the screen recording free of overlapping app narration. The delivered
 // video has a separate explanatory voice track, not a claim to capture system audio.
 await page.getByLabel('Captions only',{exact:true}).check();
 await hold(26000);await shot('02-illustrated-live-class');
 mark('pause','You stay in control. Pause the explanation whenever you need a moment to look at the drawing.');
 await page.getByRole('button',{name:'Pause',exact:true}).click();await hold(6000);await shot('03-pause-and-explore');
 mark('followup','Ask a follow-up in your own words. Sending it changes the direction of the current lesson.');
 await page.getByLabel('Ask a follow-up or change direction').pressSequentially('Why does the backend need a database? Explain it more simply.',{delay:45});await hold(2000);
 await page.getByRole('button',{name:'Send follow-up'}).click();await hold(22000);await shot('04-follow-up-explanation');
 mark('library','Your generated class is saved automatically in this browser. Return home to find it again, even if you did not finish listening.');
 await page.getByRole('button',{name:'Back to home'}).click();
 await page.getByRole('region',{name:'Your classes'}).getByRole('button',{name:'Open class',exact:true}).first().waitFor();
 await page.getByRole('region',{name:'Your classes'}).scrollIntoViewIfNeeded();await hold(7000);await shot('05-your-saved-classes');
 mark('notes','Open the class to revisit its explanations and diagrams. Choose any saved part without generating the lesson again.');
 await page.getByRole('region',{name:'Your classes'}).getByRole('button',{name:'Open class',exact:true}).first().click();
 await page.getByRole('navigation',{name:'Saved class explanations'}).waitFor();await hold(5000);
 const parts=page.getByRole('navigation',{name:'Saved class explanations'}).getByRole('button');
 await parts.nth(Math.min(3,(await parts.count())-1)).click();await hold(7000);await shot('06-revisit-class-notes');
 mark('backup','Download a class backup before clearing browser data. Saved classes are device-local, not cloud synced. AI explanations can make mistakes.');
 await page.getByRole('button',{name:'Download class backup'}).hover();await hold(8000);
 mark('finish','Try Sabi at sabi-learning-companion.vercel.app. Ask, understand, and come back to what you learned.');await hold(7000);
 await fs.writeFile(`${out}/capture-timeline.json`,JSON.stringify({markers,duration:(Date.now()-start)/1000,origin:'https://sabi-learning-companion.vercel.app',mocked:false},null,2));
 video=page.video();await context.close();await video.saveAs(`${out}/Sabi-walkthrough-raw.webm`);
 console.log('CAPTURE COMPLETE',out);
}catch(e){await page.screenshot({path:`out-capture-failure.png`}).catch(()=>{});throw e;}finally{await browser.close();}
