import {connectionsOpen} from "./packaged-test-fixture.mjs";
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)(process.env.PW_CORE);
const out=process.env.EVIDENCE;
const workbookOnly=process.argv.includes('--workbook-only');
const browser=await chromium.launch({executablePath:process.env.PW_BIN,headless:true});
const errors=[];
try {
for(const [width,height,theme] of [[1366,850,'light'],[740,720,'dark'],[1024,768,'dark'],[640,720,'light']]){
 const page=await browser.newPage({viewport:{width,height},reducedMotion:'reduce'});
 page.setDefaultTimeout(5200);
 page.on('pageerror',e=>errors.push(e.message.slice(0,140)));
 await page.route('**/*', route=>{
   const u=new URL(route.request().url());
   if(u.origin!=='https://fixture.invalid'||(!['/','/paige-command-mark.svg','/favicon.png'].includes(u.pathname)&&!/^\/assets\/[\w.-]+$/.test(u.pathname))) return route.abort();
   return route.fulfill({path:path.resolve('dist',u.pathname==='/'?'index.html':u.pathname.slice(1))});
 });
 await page.addInitScript(({theme,width,workbookOnly})=>{
   localStorage.setItem('paige.startup','instant');localStorage.setItem('paige.appearance',theme);
   window.isTauri=true;
   window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
   const chat={id:'demo-1',title:'Winter field notes',archived:false,updated_at:1700000000000,created_at:1700000000000,
    recorded_turn_ids:["t1"],project_roots:['Work'],no_project:false,messages:[{role:'user',text:'Put the winter survey results in a short report.'},{role:'assistant',text:'The survey report is ready to review.'}],execution:[],workflow_runs:[]};
   const unpinned=localStorage.getItem('unpinned')==='true';
   if(unpinned){chat.project_roots=[];chat.no_project=true;}
   const row={path:'Survey/Field notes.html',turn_id:'t1',id:'a',decision:'pending',bytes:1378,timestamp:1700000000000,preview:'html',can_reveal:true,sha256:'e'.repeat(64),tool:'write_file'};
   const files=[row,{...row,id:'b',path:'Weather/Field notes.html'}, {...row,id:'c',path:'Work/Survey results.xlsx',preview:'none',can_reveal:false}];
   const report = files[2];
   const pdf = !workbookOnly && theme==='dark';
   if(workbookOnly)report.preview='text';
   if(workbookOnly)files.push({...report,id:'d',path:'Work/Earlier.docx',sha256:'f'.repeat(64),tool:'create_word_report'});
   if(pdf) report.path='Work/Survey results.pdf';
   report.tool=pdf?'create_pdf_document':'create_excel_workbook';
   chat.messages[0].turn_id=chat.messages[1].turn_id='t1';
   chat.workflow_runs=[{turn_id:'t1',template:'research_v1',word_report:true,requested_at:1700000000000,workspace_root:'Work'}];
   function receipt(tool,details,outcome='committed_verified'){return {kind:tool==='final_answer'?'workflow':'tool',timestamp:1700000000000,turn_id:'t1',model:'',actor:'agent',gateway:'',tool,details:JSON.stringify(details),outcome,summary:'Fictional report'};}
   chat.execution=[receipt('create_word_report',{report:{title:'Older',blocks:[],sources:[]},path:'Work/Earlier.docx',after_sha256:'f'.repeat(64),readback_verified:true}),
     receipt(report.tool,{path:report.path,after_sha256:report.sha256,readback_verified:true,
     workbook:{title:'Latest survey',sheets:[{name:'Areas',rows:3,columns:2}]},pdf:{lines:2,pages:1,headings:1}}),
     receipt('final_answer',{},'complete')];
   window.fixture={mode:'list',confirmed:false,calls:[]};
   const f=window.fixture;
   window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback:()=>1,unregisterCallback:()=>{},
    invoke:async (cmd,args={})=>{
     if(cmd==='chat_list'||cmd==='chat_select')return {chats:[chat],active_id:chat.id};
     if(cmd==='ask_set_model_selection'){f.selection=args.selection;f.manual=args.manualPin;return;}
     if(cmd==='ask_status'||cmd==='ask_probe'){
       if(cmd==='ask_probe') f.probed=(f.probed||0)+1;
       if(f.selection==='auto')f.afterAuto=true;
       if(f.selection==='manual' && cmd==='ask_status')return {gateways:[],catalog:[],selection:'manual',manual_pin:f.manual,openrouter_connected:false};
       if(width===640&&!f.recovered)throw Error("Status unavailable");
       const state=width===740?'configured_offline':'connected';
       const gateways=width===1366?[]:[{gateway:'sovereign',state,label:'PAIGE Sovereign',reachable:state==='connected',authenticated:state==='connected',catalog_count:state==='connected'?1:0,detail:'',configured:true,rank:1}];
       return {gateways,catalog:width===1024?[{gateway:'sovereign',id:'fixture-model',coding_tier:1,tools:false,context_bytes:4096}]:[],selection:'auto',openrouter_connected:false,sovereign_window:{enabled:false,start_hour:10,end_hour:22}};}
     if(cmd.startsWith('workflow_')){
       if(args.chatId!==chat.id)throw new Error('Unexpected chat');
       f.calls.push([cmd,args.outputId,args.decision]);
       if(cmd==='workflow_outputs'){
        if(unpinned)return [];
        if(f.mode==='denied')throw new Error('Unavailable');
        if(f.mode==='mixed')return [{...files[0],partial:true}];
        return f.mode==='empty'?[]:files.filter(x=>f.mode!=='removed'||x.id!=='b').map(x=>({...x}));
       }
       if(cmd==='workflow_read_output'){
        if(f.mode==='stale')throw new Error('Changed');
        if(workbookOnly && args.outputId==='d')return new TextEncoder().encode(
          '# Earlier\nResult [1].\n\nSources\n[1] Source https://example.org/report\n').buffer;
        if(workbookOnly && args.outputId==='c')return new TextEncoder().encode(
          'Areas\nA1 "Area"   B1 "Figures"\nA2 —   B2 0\nA3 FALSE   B3 "=<img src=x>"\n').buffer;
        if(f.mode==='late'&&args.outputId==='a')await new Promise(r=>{f.release=r});
        return new TextEncoder().encode(args.outputId==='a'?'<h1>Winter survey</h1>\n<p>Snow cover remained steady at four sites.</p>':'Second version').buffer;
       }
       if(cmd==='workflow_decide_output'){
        if(!f.confirmed)return false;
        files.find(v=>v.id===args.outputId).decision=args.decision==='accept'?'accepted':'discarded';
        return true;
       }
       if(cmd==='workflow_reveal_output')return;
     }
     if(['skills_installed','project_list','team_roster','git_files','ask_receipts'].includes(cmd))return [];
     if(cmd.startsWith('plugin:event|'))return 1;
     throw new Error("Not connected in fixture");
    }};
 },{theme,width,workbookOnly});
 const screenshot=async name=>page.screenshot({path:path.join(out,(width===1024||width===640?width+'-':'')+theme+'-'+name+'.png')});
 const mode=async m=>page.evaluate(v=>window.fixture.mode=v,m);
 try {
 await page.goto('https://fixture.invalid/');
 const link=page.getByRole('button',{name:/Review Survey results/});
 await link.waitFor();
 if(width<=720 && await page.locator('#ask-left-panel').count())await page.locator('#ask-left-toggle').click();
 const chat=page.locator('.ask-main');
 if(workbookOnly){
   await link.click();
   const pane=page.locator('#workbench-view-Outputs');
   const preview=pane.getByRole('region',{name:'Preview of Survey results.xlsx'});
   const refresh=()=>pane.getByRole('button',{name:'Refresh',exact:true}).click();
   const fits=async()=>assert(await pane.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
   await preview.waitFor();
   assert.match(await preview.textContent(),/A2 —   B2 0\nA3 FALSE   B3 "=<img src=x>"/);
   assert.equal(await pane.locator('img').count(),0);
   await preview.focus();
   assert(await preview.evaluate(el=>document.activeElement===el));
   await fits();await screenshot('workbook');
   await pane.getByRole('radio',{name:/Earlier\.docx/}).check();
   const word=pane.getByRole('region',{name:'Preview of Earlier.docx'});
   await word.waitFor();
   assert.match(await word.textContent(),/Result \[1\]\.\n\nSources\n\[1\] Source https:\/\/example.org\/report/);
   assert.equal(await word.getByRole('link').count(),0);
   assert.equal(await preview.count(),0);
   await fits();await screenshot('word');
   await pane.getByRole('radio',{name:/Survey results\.xlsx/}).check();
   await preview.waitFor();
   assert.equal(await word.count(),0);
   await mode('stale');await refresh();
   await pane.getByRole('alert').filter({hasText:/preview this file/}).waitFor();
   assert.equal(await preview.count(),0);
   assert.equal(await pane.getByRole('button',{name:'Accept',exact:true}).count(),0);
   await mode('list');await refresh();await preview.waitFor();
   await mode('denied');await refresh();
   await pane.getByText(/couldn’t verify the files/).waitFor();
   assert.equal(await pane.locator('pre').count(),0);
   await fits();await screenshot('workbook-denied');
   await mode('empty');await refresh();
   await pane.getByText(/That version is no longer available/).waitFor();
   await pane.getByRole('button',{name:'See current files'}).click();
   await pane.getByText('0 verified files',{exact:true}).waitFor();
   assert.equal(await pane.locator('pre').count(),0);
   await fits();await screenshot('workbook-empty');
   assert(await page.evaluate(()=>window.fixture.calls.every(([cmd,id])=>
     cmd==='workflow_outputs'||(cmd==='workflow_read_output'&&['c','d'].includes(id)))));
   console.log('PASS',width,theme,'inert workbook, stale, refreshed, denied, empty');
   continue;
 }
 const auto=chat.getByRole('button',{name:'Model: PAIGE Auto',exact:true});
 const picker=chat.getByRole('region',{name:'Choose a model'});
 const checkClean=async()=>{
   await auto.waitFor();
   assert.equal(await chat.getByText(/Gateway probe failed|No model gateway|Connection status unavailable|Models & Connections/).count(),0);
   assert.equal(await chat.locator('.ask-connect-banner,.ask-status-chip').count(),0);
   assert.equal(await chat.getByRole('button',{name:/Models & Connections/}).count(),0);
   assert.equal(await page.locator('.ask-topbar').getByText(/Models/).count(),0);
 };
 await checkClean();
 await screenshot('conversation');
 const draft=chat.getByRole('textbox',{name:'Message Ask PAIGE'});
 await draft.fill('Unsent field notes');
 await auto.focus();await page.keyboard.press('Enter');
 await picker.getByText(({1366:'No model connections are available.',740:'Offline',1024:'Ready',640:'Connection status unavailable.'})[width],{exact:true}).waitFor();
 await screenshot('auto');
 assert(await picker.evaluate(e=>{const b=e.getBoundingClientRect();return b.left>=0&&b.top>=0&&b.right<=innerWidth&&b.bottom<=innerHeight;}));
 if(width===640){
   await page.keyboard.press('ArrowDown');
   assert(await picker.getByRole('button',{name:'Models & Connections'}).evaluate(el=>document.activeElement===el));
 }
 await page.keyboard.press('Escape');
 assert(await auto.evaluate(el=>document.activeElement===el));
 await auto.click();
 await picker.getByRole('button',{name:'Models & Connections',exact:true}).click();
 await page.locator('.models-connections').waitFor();
 assert(page.url().endsWith('/connections'));
 assert(await page.evaluate(connectionsOpen));
 if(width===1024){
   const models=page.locator('.connection-nav').getByRole('button',{name:'Models',exact:true});
   await models.click();
   const trigger=page.locator('.connection-default-model .ask-model-trigger');
   await trigger.click();
   await page.locator('.connection-default-model .ask-model-panel button').filter({hasText:'fixture-model'}).click();
   await page.waitForFunction(()=>window.fixture.selection==='manual');
   await page.getByRole('button',{name:'Refresh status',exact:true}).click();
   await page.waitForFunction(()=>window.fixture.probed===1);
   await trigger.click();
   await page.locator('.connection-default-model .ask-model-panel button').filter({hasText:'PAIGE Auto'}).click();
   await page.waitForFunction(()=>window.fixture.afterAuto);
   await page.locator('.connection-default-model .ask-model-trigger[aria-label="Model: PAIGE Auto"]').waitFor();
   await page.locator('.connection-catalog-controls').waitFor();
   console.log("PASS explicit connection probe, manual to Auto and fresh catalog");
 }
 if(width===640){
   const unavailable=page.getByText('Connection status is unavailable. Refresh to check again.');
   await unavailable.waitFor();
   await page.evaluate(()=>window.fixture.recovered=true);
   await page.getByRole('button',{name:'Refresh status',exact:true}).click();
   await unavailable.waitFor({state:'detached'});
 }
 await page.goBack();await checkClean();
 assert.equal(await draft.inputValue(),'Unsent field notes');
 if(width===640){
   await auto.click();
   await picker.getByText('Ready',{exact:true}).waitFor();
   await page.keyboard.press('Escape');
 }
 await draft.fill('');
 const metrics=await page.evaluate(()=>Object.fromEntries(['.ask-topbar','.ask-composer','.ask-main','.ask-transcript'].map(s=>{const e=document.querySelector(s);return [s,[e.clientWidth,e.scrollWidth,e.clientHeight]]})));
 console.log('layout',width,JSON.stringify(metrics));
 for(const [k,v] of Object.entries(metrics))assert(v[1]<=v[0]+2,k+' overflows at '+width);
 await link.click();
 const expected=theme==='light'?'Work/Survey results.xlsx':'Work/Survey results.pdf';
 await page.locator('#workbench-view-Outputs h3').getByText(expected).waitFor();
 await page.keyboard.press("Escape");
 await page.waitForFunction(()=>document.activeElement?.classList.contains('ask-file-link'));
 await page.getByRole('button',{name:'Report activity'}).click();
 const activity=page.locator('#workbench-view-Activity');
 await activity.getByText('Review in Outputs').waitFor();
 assert.equal(await activity.getByText('Accept this version').count(),0);
 assert.equal(await activity.getByText('Save Word copy').count(),0);
 await activity.getByText('Review in Outputs').click();
 await page.locator('#workbench-view-Outputs h3').getByText(theme==='light'?'Work/Survey results.xlsx':'Work/Survey results.pdf').waitFor();
 await page.getByRole('tab',{name:'Versions',exact:true}).click();
 const tab=page.getByRole('tab',{name:'Outputs',exact:true});
 await tab.click();
 const pane=page.locator('#workbench-view-Outputs');
 const btn=name=>pane.getByRole('button',{name,exact:true});
 const reload=()=>btn('Refresh').click();
 await pane.locator('h3').getByText(expected).waitFor();
 await pane.getByRole('radio').first().check();
 await pane.locator('pre').waitFor();
 assert.equal(await pane.locator('h1').count(),0);
 assert.equal(await pane.getByRole('radio').count(),3);
 await screenshot('list');
 const partial=pane.getByText('Some files couldn’t be verified. Refresh to check again.',{exact:true});
 await mode('mixed');await reload();
 await partial.waitFor();
 await pane.locator('pre').waitFor();
 assert.equal(await pane.getByRole('radio').count(),1);
 assert.equal(await pane.getByText('Weather',{exact:true}).count(),0);
 assert(await pane.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 await screenshot('mixed');
 await mode('list');await reload();
 await pane.getByRole('radio').nth(2).waitFor();
 await pane.locator('pre').waitFor();
 assert.equal(await partial.count(),0);
 if(width>720&&width<1000)assert(await page.locator('#ask-left-panel').evaluate(el=>el.inert));
 assert(await page.locator('.ask-main').evaluate(el=>el.clientWidth>350));
 assert(await page.locator('.ask-workbench-tabs button').evaluateAll(els=>els.every(el=>el.offsetWidth>=el.scrollWidth-1)));
 assert(await pane.getByText('Weather',{exact:true}).count());
 assert(await page.locator('.pcm-glyph').evaluateAll(els=>els.every(el=>el.tagName!=='IMG'||el.naturalWidth>0)));
 assert(await pane.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 await btn('Show in folder').click();
 await btn('Accept').click(); await pane.getByText('Decision cancelled.').waitFor();
 await mode('late');await reload();
 await page.waitForFunction(()=>!!window.fixture.release);
 await pane.getByRole('radio').nth(1).check();
 await page.evaluate(()=>window.fixture.release());
 await pane.getByText('Second version').waitFor();
 await page.getByRole('tab',{name:'Versions',exact:true}).click();
 await tab.click();
 await pane.getByText('Second version').waitFor();
 await mode('removed');await reload();
 await pane.getByText('See current files').waitFor();
 assert.equal(await btn('Accept').count(),0);
 await btn('See current files').click();
 await pane.locator('pre').waitFor();
 await mode('list');await reload();
 await pane.getByRole('radio').nth(1).check();
 await page.evaluate(()=>window.fixture.confirmed=true);
 await btn('Discard').click();await pane.getByText('Discarded',{exact:true}).waitFor();
 assert.equal(await btn('Accept').count(),0);
 await mode('list');await pane.getByRole('radio').first().check();await btn('Accept').click();
 await pane.getByText('Accepted',{exact:true}).waitFor();
 await pane.getByRole('radio').nth(2).check();await pane.getByText('Preview unavailable for this file.').waitFor();
 assert.equal(await btn('Show in folder').count(),0);
 await mode('stale');await pane.getByRole('radio').first().check();await pane.getByRole('alert').waitFor();
 assert.equal(await btn('Accept').count(),0);
 for(const m of ['empty','denied','list']){
   await mode(m);await reload();
   if(m==='empty'){
     await pane.getByText('See current files').click();
     await pane.getByText(/No verified outputs/).waitFor();
   }
   if(m==='denied'){await pane.getByRole('alert').waitFor();await btn('Review project access').waitFor();}
   if(m==='list')await pane.locator('pre').waitFor();
   assert(await pane.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
   if(m!=='list')await screenshot(m);
 }
 assert(page.url().endsWith('/outputs'));
 await tab.focus();await page.keyboard.press('ArrowLeft');await page.locator('#workbench-tab-Versions[aria-selected=true]').waitFor();
 await page.goBack();await pane.locator('pre').waitFor();
 await page.keyboard.press('Escape');
 await page.locator('#ask-right-panel[hidden]').waitFor({state:'attached'});
 await page.keyboard.press('Alt+f');
 await page.locator('.ask[data-focus]').waitFor();
 await screenshot('focus');
 await page.keyboard.press('Escape');
 await page.locator('.ask:not([data-focus])').waitFor();
 const calls=await page.evaluate(()=>window.fixture.calls);
 assert.deepEqual([...new Set(calls.map(x=>x[0]))].sort(),['workflow_decide_output','workflow_outputs','workflow_read_output','workflow_reveal_output']);
 await page.evaluate(()=>localStorage.setItem('unpinned','true'));
 await page.reload();
 await page.getByRole('button',{name:'Workbench',exact:true}).click();
 await tab.click();
 await btn('Choose project').click();
 await page.locator('.ask-project-picker').waitFor();
 await page.waitForFunction(()=>document.activeElement.closest('.ask-project-picker'));
 console.log('PASS',width,height,theme,'synthetic native interface',calls.length,'calls');
 } catch(e){await screenshot('failure');console.log('fixture errors',errors.slice(-4),await page.locator('body').innerText().then(t=>t.slice(0,360)));throw e;}
 finally{await page.close()}
}
assert.deepEqual(errors,[]);
}finally{await browser.close()}

