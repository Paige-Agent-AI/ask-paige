import fs from 'node:fs';
import {build} from 'vite';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)(process.env.PW_CORE);
const {output}=await build({configLoader:'native',logLevel:'error',plugins:[{name:'scoped-review',enforce:'pre',transform(_,id){
 if(!id.replaceAll('\\','/').endsWith('/src/main.tsx'))return;
 return `import React from 'react';
 import {createRoot} from 'react-dom/client';
 import './styles/global.css';
 import './styles/experience.css';
 import {ModelsConnections} from './screens/ModelsConnections';
 createRoot(document.getElementById('root')).render(<main style={{height:'100%', overflow:'auto', padding:16}}><ModelsConnections/></main>);`;
}}],build:{write:false,copyPublicDir:false,minify:false,sourcemap:false}});
const browser=await chromium.launch({executablePath:process.env.PW_BIN,headless:true,chromiumSandbox:true,args:['--disable-background-networking']});
try{
for(const width of [1366,384]){
 const page=await browser.newPage({viewport:{width,height:820},reducedMotion:'reduce',serviceWorkers:'block'});
 page.setDefaultTimeout(3500);
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{
 const u=new URL(route.request().url());
 const file=output.find(x=>x.fileName===(u.pathname==='/'?'index.html':u.pathname.slice(1)));
 return u.origin==='https://fixture.invalid' && file ? route.fulfill({body:file.code??file.source,contentType:u.pathname.endsWith('.js')?'text/javascript':u.pathname.endsWith('.css')?'text/css':u.pathname.endsWith('.svg')?'image/svg+xml':u.pathname.endsWith('.png')?'image/png':'text/html'}) : route.abort();
 });
 await page.addInitScript(({width})=>{
   document.addEventListener('DOMContentLoaded',()=>{document.documentElement.setAttribute('data-theme',width===384?'dark':'light')});
   window.isTauri=true;
   const f=window.test={side:[],state:'ready',seen:[],changed:false};
   const callbacks=[],listeners=new Map();
   f.update=()=>{for(const id of listeners.get("mcp-status-changed")||[])callbacks[id-1]({event:"mcp-status-changed",payload:null,id})};
   window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
   window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback:fn=>callbacks.push(fn),unregisterCallback:()=>{},
    invoke:async(cmd,args={})=>{
     if(cmd==='plugin:event|listen'){if(location.hash==='#broken' && args.event==='mcp-status-changed')throw Error('listener');const ids=listeners.get(args.event)??new Set();listeners.set(args.event,ids);ids.add(args.handler);return args.handler;}
     if(cmd==='plugin:event|unlisten'){listeners.get(args.event)?.delete(args.eventId);return;}
     if(cmd==='ask_provider_writes'){
       f.reads=(f.reads||0)+1;
       if(f.readFailure)throw Error('fixture:private');
       if(f.defer){f.defer=false;return new Promise(ok=>{f.unlock=(result=[])=>ok([...result])})}
       return [...(f.grants||[])];
     }
     if(cmd==='ask_sovereign_roster')return {models:[],tool_models:[]};
     if(cmd==='ask_set_provider_writes_reviewed'){f.attempts=(f.attempts??0)+1; f.reviewed=args.reviewed;
       if(f.deny)throw 'Permission was not changed.';
       if(JSON.stringify(args.reviewed)!==JSON.stringify(f.grants))throw Error('Saved connector permissions changed. fixture:private');
       f.commits=(f.commits??0)+1;return f.grants=[...args.entries]}
     if(cmd==='mcp_status'){
       if(location.hash==='#permissions')return {servers:f.off?[]:[{id:'git',name:'Fictional repo',display:'github.com/fictional/demo',kind:'stdio',state:'ready',oauth_provider:'github',capabilities:{tools:[{name:'create_pull_request'}],resources:[],prompts:[]}}]};
     }
     if(cmd==='mcp_server_icon')return null;
     if(cmd==='ask_status'||cmd==='ask_probe')return {gateways:[],catalog:[],selection:'auto',sovereign_window:{enabled:false,start_hour:10,end_hour:22}};
     if(['mcp_receipts','ask_receipts','ask_provider_writes','skills_installed'].includes(cmd))return [];
     f.side.push(cmd);throw Error('Unexpected command '+cmd);
    }};
 },{width});
 const button=name=>page.getByRole('button',{name,exact:true});
 const visit=async(hash)=>{await page.goto('about:blank');await page.goto('https://fixture.invalid/'+hash)};
 const check=async(name)=>{
   if(process.env.CAPTURE_DIR) await page.screenshot({path:process.env.CAPTURE_DIR+'/'+name+width+'.png'});
   assert.deepEqual(errors,[]);
   assert.deepEqual(await page.evaluate(()=>window.test.side.filter(c=>c.startsWith("mcp_")||c.includes("workflow_")||c.startsWith("project_"))),[]);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1 && document.querySelector('main').scrollWidth<=window.innerWidth+1),'viewport overflow');
 };
 try{
 await visit('#permissions');
 await page.evaluate(()=>{test.readFailure=true;test.grants=['linear::save_issue','github::issue_write']});
 const details=button('Details, PAIGE Sovereign');
 await details.press('Enter');
 const group=page.locator('#sovereign-writes-title').locator('..');
 const boxes=group.getByRole('checkbox');
 const close=button('Close, PAIGE Sovereign');
 const frame=()=>page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))));
 const ready=async()=>{await group.locator('input:enabled').first().waitFor();await frame()};
 await page.waitForFunction(()=>test.reads===1);
 await frame();
 assert.ok(await boxes.nth(0).isDisabled(),'a failed inventory cannot authorize replacement');
 assert.doesNotMatch(await group.innerText(),/fixture:private|No connector writes allowed/);
 await group.scrollIntoViewIfNeeded();
 await check('unknown');
 await page.evaluate(()=>{test.readFailure=false;test.defer=true});
 await button('Retry permissions').press('Enter');
 await page.waitForFunction(()=>!!test.unlock);
 await close.press('Enter');
 await details.press('Enter');
 await ready();
 await page.evaluate(()=>test.unlock());
 await frame();
 assert.ok(await boxes.nth(1).isChecked(),'old reads must be ignored');
 await page.evaluate(()=>{test.grants.push('notion::update_page')});
 await boxes.nth(1).press('Space');
 await group.getByText(/Permissions changed elsewhere/).waitFor();
 await ready();
 assert.deepEqual(await page.evaluate(()=>test.reviewed),['linear::save_issue','github::issue_write']);
 assert.equal(await page.evaluate(()=>test.attempts),1);
 assert.equal(await page.evaluate(()=>test.commits),undefined);
 assert.ok(await boxes.nth(1).isChecked());
 assert.doesNotMatch(await group.innerText(),/fixture:private/);
 await group.scrollIntoViewIfNeeded();
 await check('conflict');
 await page.evaluate(()=>test.deny=true);
 await boxes.nth(1).press('Space');
 await group.getByText(/Permission change cancelled/).waitFor();
 await ready();
 assert.equal(await page.evaluate(()=>test.commits),undefined);
 assert.ok(await boxes.nth(1).isChecked());
 await page.evaluate(()=>test.deny=false);
 await boxes.nth(1).press('Space');
 await page.waitForFunction(()=>test.commits===1);
 await ready();
 assert.deepEqual(await page.evaluate(()=>test.grants),['linear::save_issue','notion::update_page']);
 assert.ok(!(await boxes.nth(1).isChecked()));
 await close.press('Enter');
 await details.press('Enter');
 await ready();
 assert.ok(!(await boxes.nth(1).isChecked()));
 assert.ok(await boxes.nth(1).isDisabled(),'An unadvertised tool cannot be re-enabled');
 await page.evaluate(()=>test.grants.push('github::issue_write'));
 await button('Refresh status').press('Enter');
 await page.waitForFunction(()=>document.querySelectorAll('#sovereign-writes-title ~ label input')[1]?.checked);
 await page.evaluate(()=>{test.off=true;test.update()});
 await page.waitForFunction(()=>test.off && !!document.querySelector('#sovereign-writes-title')?.parentElement.querySelector('input:disabled'));
 await group.getByText(/Connect GitHub to allow new actions/).waitFor();
 await boxes.nth(1).press('Space');
 await page.waitForFunction(()=>test.commits===2);
 await page.waitForFunction(()=>!document.querySelectorAll('#sovereign-writes-title ~ label input')[1]?.checked);
 await group.getByText(/Connect GitHub to allow new actions/).waitFor();
 assert.deepEqual(await page.evaluate(()=>test.grants),['linear::save_issue','notion::update_page']);
 assert.equal(await page.evaluate(()=>test.attempts),4);
 await check('reopened');
 console.log('PASS',width,'unreadable inventory, retry, stale read, intervening grant, denial, unrelated preservation, online and offline revoke, refresh and reopen');
 }catch(e){console.log(errors,await page.evaluate(()=>test.side),(await page.locator('body').innerText()).slice(0,960));throw e}
 await page.close();
}
}finally{await browser.close()}
