// Bounded comparison, uses existing server-side credentials, never prints them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exploreMessages, beatLine } from '../server/explore.mjs';
for (const line of fs.readFileSync('.env','utf8').split(/\r?\n/)) {
 const m=line.match(/^([A-Z0-9_]+)=(.*)$/); if(m && !process.env[m[1]])process.env[m[1]]=m[2].replace(/^["']|["']$/g,'');
}
const candidates=[
 {name:'groq-120b',model:'openai/gpt-oss-120b',url:'https://api.groq.com/openai/v1/chat/completions',key:process.env.GROQ_API_KEY,extra:{reasoning_effort:'low'}},
 {name:'deepseek-flash',model:'deepseek-flash',url:'https://api.deepseek.com/chat/completions',key:process.env.DEEPSEEK_API_KEY,extra:{thinking:{type:'disabled'}}},
 {name:'deepseek-pro',model:'deepseek-v4-pro',url:'https://api.deepseek.com/chat/completions',key:process.env.DEEPSEEK_API_KEY,extra:{thinking:{type:'disabled'}}},
].filter(c=>c.key);
const topics=['How does a backend handle a website request?','How does sunlight help a plant grow?'];
const out=process.env.SABI_EVAL_OUT || path.join(os.tmpdir(), 'sabi-teacher-comparison.json');
const results=[];
for(const topic of topics){
 await Promise.all(candidates.map(async c=>{
  const t0=performance.now(); let first=null, buffer='', content='', beats=[];
  try{
   const r=await fetch(c.url,{method:'POST',headers:{authorization:`Bearer ${c.key}`,'content-type':'application/json'},body:JSON.stringify({model:c.model,messages:exploreMessages({topic}).messages,stream:true,temperature:0.3,max_tokens:5500,...c.extra}),signal:AbortSignal.timeout(45000)});
   if(!r.ok)throw Error(`HTTP ${r.status}`);
   const dec=new TextDecoder();
   for await(const chunk of r.body){buffer+=dec.decode(chunk,{stream:true});let nl;while((nl=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,nl);buffer=buffer.slice(nl+1);if(!line.startsWith('data:'))continue;let d;try{d=JSON.parse(line.slice(5));}catch{continue;}const text=d.choices?.[0]?.delta?.content;if(text){content+=text;const parsed=content.split('\n').map(beatLine).filter(Boolean);if(parsed.length&&!first)first=Math.round(performance.now()-t0);beats=parsed;}}}
   const tail=beatLine(content.split('\n').at(-1)||'');if(tail && beats.at(-1)?.say!==tail.say)beats.push(tail);
   const result={model:c.name,topic,firstBeatMs:first,totalMs:Math.round(performance.now()-t0),beatCount:beats.length,firstNodes:beats[0]?.diagram.nodes.length,beats};results.push(result);
   console.log(JSON.stringify({...result,beats:undefined}));
  }catch(e){results.push({model:c.name,topic,error:e.message});console.log(c.name,topic,e.message);}
 }));
 fs.writeFileSync(out,JSON.stringify(results,null,2));
}
console.log(`Saved bounded comparison to ${out}`);
