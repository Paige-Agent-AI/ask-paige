import { connectionsOpen } from "./packaged-test-fixture.mjs";
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)(process.env.PW_CORE);
const out=process.env.EVIDENCE;
const browser=await chromium.launch({executablePath:process.env.PW_BIN,headless:true});
const errors=[];
try {
for (const ref of ['3c32013','91b4824','fa80dd2','successor']) {
 const base=ref==='successor'?process.cwd():path.resolve(out,'controls',ref);
 const context=await browser.newContext({viewport:{width:1280,height:800},reducedMotion:'reduce',serviceWorkers:'block'});
 await context.route('**/*', route=>{
   const u=new URL(route.request().url());
   if(u.origin!=='https://fixture.invalid'||(!['/','/paige-command-mark.svg','/favicon.png'].includes(u.pathname)&&!/^\/assets\/[\w.-]+$/.test(u.pathname))) return route.abort();
   return route.fulfill({path:path.resolve(base,'dist',u.pathname==='/'?'index.html':u.pathname.slice(1))});
 });
 await context.addInitScript(scenario=>{
   localStorage.setItem('paige.startup','instant');
   window.isTauri=true;
   window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
   const chat={id:'chat-381',title:'Winter survey',archived:false,updated_at:1700000000000,created_at:1700000000000,
    recorded_turn_ids:[],project_roots:[],no_project:true,messages:[{role:'user',text:'Fictional survey'}],execution:[],workflow_runs:[]};
   window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback:()=>1,unregisterCallback:()=>{},
    invoke:async (cmd,args={})=>{

     if(cmd==='chat_list')return {chats:[chat],active_id:chat.id};
     if(cmd==='ask_status'||cmd==='ask_probe')return {gateways:[],catalog:[],selection:'auto',openrouter_connected:false};
     if(['skills_installed','project_list','team_roster','git_files','ask_receipts'].includes(cmd))return [];
     if(cmd.startsWith('plugin:event|'))return 1;
     throw new Error("Not connected in fixture");
    }};

 },'normal');

 const page=await context.newPage();
 page.setDefaultTimeout(5000);
 page.on('pageerror',e=>errors.push(e.message.slice(0,100)));
 try{
   await page.goto('https://fixture.invalid/');
   await page.getByText("Winter survey",{exact:true}).first().waitFor();
   const route=await page.evaluate(()=>location.hash.split('/').slice(0,2).join('/'));
   await page.locator('.rail [aria-label^="Projects"]').click();
   await page.locator('#app-main h1.app-header-title').waitFor();
   await page.locator('.rail [aria-label="Models & Connections"]').click();
   await page.locator('#app-main .models-connections').waitFor();
   const heading=await page.locator('#app-main h1.app-header-title').innerText();
   const old=/Models & Connections/.test((await page.locator('#app-main').innerText()).slice(0,400));
   const semantic=await page.evaluate(connectionsOpen);
   console.log(JSON.stringify({ref,route,heading,old,semantic}));
   assert.equal(semantic,true);
 }catch(e){errors.push(ref+': '+e.message.slice(0,130));}
 finally{await context.close();}
}
}finally{await browser.close();}
assert.deepEqual(errors,[]);
console.log('PASS route checks on compiled interfaces with synthetic service responses only.');
