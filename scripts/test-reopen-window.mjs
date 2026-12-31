import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)(process.env.PW_CORE);
const out=process.env.EVIDENCE;
const browser=await chromium.launch({executablePath:process.env.PW_BIN,headless:true});
const errors=[];
try {
for (const scenario of ['normal','retry','reflow','express','blocked','other','empty','restart']) {
 const width=scenario==='reflow'?420:1280, height=780;
 const context=await browser.newContext({viewport:{width,height},reducedMotion:'reduce',serviceWorkers:'block'});
 await context.route('**/*', route=>{
   const u=new URL(route.request().url());
   if(u.origin!=='https://fixture.invalid'||(!['/','/paige-command-mark.svg','/favicon.png'].includes(u.pathname)&&!/^\/assets\/[\w.-]+$/.test(u.pathname))) return route.abort();
   return route.fulfill({path:path.resolve('dist',u.pathname==='/'?'index.html':u.pathname.slice(1))});
 });
 await context.addInitScript(scenario=>{
   const returning=!!localStorage.getItem('return');
   localStorage.setItem('paige.startup',returning&&scenario==='express'?'express':'instant');
   localStorage.setItem('paige.appearance',scenario==='retry'?'dark':'light');
   window.isTauri=true;
   window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
   const messages=Array.from({length:77},(_,i)=>({role:i%2?'assistant':'user',turn_id:'pair-'+Math.floor(i/2),
    text:'Reading marker '+i+'. '+('Winter field observations at the lake. ').repeat(i===39?86:6)}));
   const chat={id:'chat-381',title:'Winter survey',archived:false,updated_at:1700000000000,created_at:1700000000000,
     recorded_turn_ids:[],project_roots:[],no_project:true,messages,execution:[],workflow_runs:[],
     resume:{rounds:1,read:false,write:false,turn_id:messages[76].turn_id,blocked:scenario==='blocked'?'Waiting for review':null,
     restart_waiting:scenario==='restart',restart_ready:returning&&scenario==='restart'}};
   const other={...chat,id:'chat-382',title:'Newer unrelated chat',updated_at:chat.updated_at+1,resume:undefined};
   const f=window.fixture={frames:[],calls:[],failed:false};
   function observe(){
     const v=document.querySelector('#ask-transcript');
     if(v&&!document.querySelector('.app-awakening')){
       const row=v.querySelector('[data-read-index="39"]');
       f.frames.push({key:v.dataset.workspaceScroll,empty:document.body.innerText.includes('No saved conversations.'),
        offset:row?row.getBoundingClientRect().top-v.getBoundingClientRect().top:null,
        h:row?.offsetHeight, ready:v.dataset.readingReady==='true', welcome:!!v.querySelector('.ap-welcome')});
     }
     requestAnimationFrame(observe);
   }
   requestAnimationFrame(observe);
   window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback:()=>1,unregisterCallback:()=>{},
    invoke:async (cmd,args={})=>{

     f.calls.push([cmd,args.chatId,args.afterRestart]);
     if(cmd==='chat_composer_draft'){
       if(args.request.kind!=='read')throw Error('Unexpected draft write on reopen');
       const body=returning&&scenario==='retry'
         ? args.chatId==='chat-381'?'Winter draft':'Unrelated draft' : '';
       return {revision:'a'.repeat(64),body};
     }
     if(cmd==='chat_list'){
       await new Promise(resolve=>setTimeout(resolve,220));
       if(returning&&scenario==='retry'&&!f.failed){ f.failed=true;throw Error('Synthetic read failure'); }
       if(returning&&scenario==='empty')return {chats:[],active_id:null};
       return {chats:[other,chat],active_id:returning&&scenario==='other'?other.id:chat.id};
     }
     if(cmd==='ask_status'||cmd==='ask_probe'){

       const state='connected';
       const gateways=[{gateway:'sovereign',state,label:'PAIGE Sovereign',reachable:state==='connected',authenticated:state==='connected',catalog_count:state==='connected'?1:0,detail:'',configured:true,rank:1}];
       return {gateways,catalog:[{gateway:'sovereign',id:'fixture-model',coding_tier:1,tools:false,context_bytes:4096}],selection:'auto',openrouter_connected:false,sovereign_window:{enabled:false,start_hour:10,end_hour:22}};}
     if(['skills_installed','project_list','team_roster','git_files','ask_receipts'].includes(cmd))return [];
     if(cmd.startsWith('plugin:event|'))return 1;
     throw new Error("Not connected in fixture");
    }};

 },scenario);
 async function open(w){
   const page=await context.newPage();
   page.on('pageerror',e=>errors.push(e.message.slice(0,140)));
   page.setDefaultTimeout(4000);
   await page.setViewportSize({width:w,height});
   await page.goto('https://fixture.invalid/');
   return page;
 }
 try{
   const first=await open(width);
   await first.waitForSelector('[data-read-index="39"],.ask-error-banner');
   assert.equal(await first.locator('.ask-error-banner').count(),0,'invalid initial history');
   await first.evaluate(reflow=>{
     const v=document.querySelector('#ask-transcript'),row=v.querySelector('[data-read-index="39"]');
     v.scrollTop+=row.getBoundingClientRect().top-v.getBoundingClientRect().top+(reflow?row.offsetHeight-60:26);
   },scenario==='reflow');
   await first.waitForFunction(()=>JSON.parse(localStorage.getItem('ask.desktop.reading.v1'))?.index===39);
   const saved=await first.evaluate(()=>{localStorage.setItem('return','1');return JSON.parse(localStorage.getItem('ask.desktop.reading.v1'));});
   await first.close();
   const page=await open(scenario==='reflow'?1540:width);
   if(scenario==='retry'){
     const retry=page.locator('.ask-error-banner button');
     await retry.waitFor();
     const composer=page.locator('textarea[aria-label="Message Ask PAIGE"]');
     assert(await composer.isDisabled());
     assert.equal(await composer.inputValue(),'');
     assert(await page.locator('.ask-add-project').isDisabled());
     assert(await page.locator('.ask-composer').evaluate(el=>el.inert));
     await page.screenshot({path:path.join(out,'retry.png')});
     await retry.click();
     await page.waitForFunction(()=>document.querySelector('textarea[aria-label="Message Ask PAIGE"]')?.value==='Winter draft');
     assert.deepEqual(await page.evaluate(()=>window.fixture.calls.filter(([cmd])=>cmd==='chat_composer_draft').map(call=>call[1])),['chat-381']);
     assert(await composer.isEnabled());
     assert(await page.locator('.ask-add-project').isEnabled());
   }
   await page.waitForFunction(()=>window.fixture.frames.filter(f=>f.ready).length>=6);
   await page.waitForTimeout(360);
   const {frames,calls}=await page.evaluate(()=>window.fixture);
   const selected=frames.filter(x=>x.key==='thread-chat-381');
   const resumes=calls.filter(([cmd])=>cmd==='ask_resume');
   console.log(scenario,JSON.stringify({saved:saved.offset,frames:frames.length,loaded:selected.length,empty:frames.some(x=>x.empty),first:selected[0],last:frames.at(-1),resumes}));
   assert(!calls.some(([cmd])=>['ask_send','chat_delete','chat_select','chat_new'].includes(cmd)));
   if(scenario==='empty') assert(!frames.some(x=>x.empty&&!x.ready),'false empty while loading');
   if(scenario==='empty'){assert(frames.at(-1)?.empty);assert(!selected.length);continue;}
   if(scenario==='other'){assert(!selected.length);assert.equal(frames.at(-1)?.key,'thread-chat-382');continue;}
   assert(selected.length>=2,'selected chat missing');
   assert(!frames.some(x=>x.key==='thread-chat-382'||x.welcome||x.ready&&x.key==='thread-new'),'wrong chat');
   if(scenario==='restart'){
     assert.deepEqual(resumes,[['ask_resume','chat-381',true]]);
     continue;
   }
   assert.equal(resumes.length,0);
   const button=page.getByRole('button',{name:'Resume task',exact:true});
   assert.equal(await button.isEnabled(),scenario!=='blocked');
   if(scenario==='reflow')assert(-saved.offset>selected[0].h,'fixture must shrink the reply');
   assert(selected.every(x=>x.offset+x.h>1&&x.offset<=1),'anchor off screen');
   assert(selected.every(x=>Math.abs(x.offset-selected[0].offset)<=1),'anchor moved');
   if(scenario!=='reflow')assert(Math.abs(selected[0].offset-saved.offset)<=1,'wrong offset');
   assert(!frames.some(x=>x.empty),'false empty state');
   if(scenario==='normal'||scenario==='reflow')await page.screenshot({path:path.join(out,scenario+'.png')});
 }catch(e){errors.push(scenario+' '+e.message.slice(0,165));}
 finally{await context.close();}
}
}finally{await browser.close();}
assert.deepEqual(errors,[]);
console.log('PASS first unobscured transcript frames and checkpoint actions. Browser fixture only.');
