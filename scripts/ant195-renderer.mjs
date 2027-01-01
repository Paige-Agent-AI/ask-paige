// Renderer regression only. Native grant, persistence and release evidence must be exercised separately.
import fs from 'node:fs';
import {build} from 'vite';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)(process.env.PW_CORE);
const readerOnly=process.argv[4]==='--reader';
const readerCases=['reply','park','edit','approval'];
const breakRecovery=process.argv[4]==='--break-recovery';
const continuityOnly=process.argv[4]==='--continuity'||breakRecovery;
const responsesOnly=process.argv[4]==='--responses';
const navigationOnly=process.argv[4]==='--navigation';
const navigationCases=['blockedNew','missingAfterError','missingSameRoot'];
const referencesOnly=process.argv[4]==='--folder-references';
const tag=process.argv[2]||'rerun';assert.match(tag,/^[a-zA-Z0-9_-]+$/);const path='check70.local/ux90/'+tag;
if(!referencesOnly)fs.mkdirSync(path,{recursive:true});
// Inject the historical defect into the isolated bundle only. This mode must fail.
const breakPicker=process.argv[4]==='--break-bound-picker';
let mutations=0;
const {output}=await build({root:process.argv[3] || '.',...(readerOnly||referencesOnly||navigationOnly||responsesOnly||continuityOnly?{configLoader:'native'}:{}),logLevel:'error',plugins:breakRecovery?[{name:'remove-message-only',enforce:'pre',transform(input,id){if(id.endsWith('/src/hooks/useAsk.ts')){assert.ok(input.includes('{ messageOnly: true }'));mutations++;return input.replace('{ messageOnly: true }','{}');}}}]:breakPicker?[{
 name:'ant195-removed-bound-destinations',enforce:'pre',
 transform(input,id){
  if(!id.replaceAll('\\','/').endsWith('/src/screens/AskPaige.tsx'))return;
  const marker='.filter(root => !isProjectHome(root, projectHome)).map(root => {';
  assert.ok(input.includes(marker),'Update the mutation for the actual picker');
  mutations++;
  return input.replace(marker,'.filter(root => !pinnedWorkspace || root === pinnedWorkspace)'+marker);
 }
}]:[],build:{write:false,copyPublicDir:false,minify:false,sourcemap:false,reportCompressedSize:false}});
assert.equal(mutations,breakPicker||breakRecovery?1:0);
const browser=await chromium.launch({executablePath:process.env.PW_BIN,headless:true,chromiumSandbox:true,args:['--disable-background-networking']});
try {
const referenceCases=['home','continue','restore','review','unstage','team','workflow','back','teamBack','draftBack','draftRetry','draftExpired','plainFolder','plainModel','plainDetach'];
const viewports=[[1366,820,'light'],[readerOnly?384:640,720,'dark'],[980,535,'light']];
const selected=(readerOnly||referencesOnly||navigationOnly||responsesOnly||continuityOnly)&&process.argv[5]?viewports.filter(([width])=>width===Number(process.argv[5])):viewports;
assert.ok(selected.length,'Unknown renderer test width');
for (const [width,height,theme] of selected)
for (const scenario of (readerOnly ? readerCases : continuityOnly ? ['continuity'] : responsesOnly ? ['responses'] : navigationOnly ? navigationCases : referencesOnly ? referenceCases : breakPicker ? [null] : [null,...referenceCases,...navigationCases,'responses','continuity',...readerCases])){
const journey=readerCases.includes(scenario)?scenario:null;
const referenceCase=journey||scenario==='responses'||scenario==='continuity'?null:scenario;
const page=await browser.newPage({viewport:{width,height},reducedMotion:'reduce',serviceWorkers:'block'});
const navigationCase=navigationCases.includes(referenceCase);
const workbookOnly=true,index=0,errs=[],calls=[];
page.setDefaultTimeout(7000);
page.on('pageerror',e=>errs.push(e.stack.slice(0,390)));
await page.route('**/*',route=>{
 const u=new URL(route.request().url());
 if(u.origin==='https://fixture.invalid' && u.pathname==='/paige-command-mark.svg') return route.fulfill({body:fs.readFileSync('public/paige-command-mark.svg'),contentType:'image/svg+xml'});
 const file=output.find(x=>x.fileName===(u.pathname==='/'?'index.html':u.pathname.slice(1)));
 return u.origin==='https://fixture.invalid' && file ? route.fulfill({body:file.code??file.source,contentType:u.pathname.endsWith('.js')?'text/javascript':u.pathname.endsWith('.css')?'text/css':'text/html'}) : route.abort();
});
await page.exposeFunction('checkpoint',async()=>({revision:'0'.repeat(64),draft:null,retained:null}));
// Simulated native store survives a reload. Keep fictional draft text out of
// browser storage so this fixture cannot pass by restoring from the WebView.
let failOnce=journey==='reply';
const drafts=new Map();
if(failOnce)drafts.set('demo-2',{revision:'a'.repeat(64),body:'Saved instructions'});
let revision=0;
const firstRead=Promise.withResolvers();
await page.exposeFunction('composerDraft',({chatId,request})=>{
 if(chatId==='demo-2' && request.kind==='read' && failOnce){failOnce=false;throw Error('Fixture read interrupted');} const prior=drafts.get(chatId)??{revision:'a'.repeat(64),body:''};
 if(request.kind==='read')return firstRead.promise.then(()=>prior);
 if(request.kind!=='save'||request.revision!==prior.revision)throw Error('Stale draft revision');
 const next={revision:(++revision).toString(16).padStart(64,'0'),body:request.body};
 drafts.set(chatId,next);
 return next;
});
await page.exposeFunction('acceptDraft',request=>{
 const prior=drafts.get(request.chat_id);
 if(!prior || request.composer_revision!==prior.revision || request.message!==prior.body.trim())throw Error('Wrong submitted draft');
 const next={revision:(++revision).toString(16).padStart(64,'0'),body:''};
 drafts.set(request.chat_id,next);
 return next.revision;
});
await page.exposeFunction('selectFixture',async()=>{calls.push("switch")});
const sibling=scenario==='responses'?(await import('./ant195-responses.mjs')).sibling:null;
await page.addInitScript(({theme,width,workbookOnly,index,referenceCase,sibling,journey})=>{
   if(window!==window.top)return;
   localStorage.setItem('paige.startup','instant');localStorage.setItem('paige.appearance',theme);
   window.isTauri=true;
   window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
   const chat={id:index?'demo-2':'demo-1',title:'Winter field notes',archived:false,updated_at:1700000000000,created_at:1700000000000,
    recorded_turn_ids:["turn-demo-1"],project_roots:[],no_project:true,messages:[{role:'user',text:'Put the winter survey results in a short report.'},{role:'assistant',text:'The survey report is ready to review.'}],execution:[],workflow_runs:[]};
   if(referenceCase==='missingSameRoot')Object.assign(chat,{project_roots:['C:/Fictional/Studio'],no_project:false});
   const saved=localStorage.getItem('fixture-saved');
   if(saved)Object.assign(chat,JSON.parse(saved));
   const folder='C:/Fictional/Studio';
   window.fixture={chat,mode:'list',confirmed:false,calls:[]};
   const f=window.fixture,callbacks=[],listeners=new Map();
   if(referenceCase){
     localStorage.setItem('paige.savedProjectFolders',JSON.stringify(['C:/Users/demo']));
     f.files={[folder]:{'notes.txt':'original notes'},'C:/Fictional/Other/Studio':{'notes.txt':'unrelated notes'}};
     f.grants=Object.keys(f.files).map(root=>({root,session_only:true}));
     f.requests=[];
   }
   f.emit=(name,payload)=>{const set=listeners.get('ask-'+name);if(!set?.size)throw Error("missing listener "+name);for(const handler of set)callbacks[handler-1]({event:'ask-'+name,id:handler,payload:{turn_id:'fixture-2',...payload}});};
   window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback:fn=>callbacks.push(fn),unregisterCallback:()=>{},
    invoke:async (cmd,args={})=>{
     if(cmd==='plugin:event|listen'){
       const set=listeners.get(args.event)??new Set();
       listeners.set(args.event,set);set.add(args.handler);return args.handler;
     }
     if(cmd==='plugin:event|unlisten'){listeners.get(args.event)?.delete(args.eventId);return;}
     if(cmd==='scope_status')return {mode:'selected',profile_root:'C:/Users/demo',grants:f.grants??[]};
     if(cmd==='project_rename')return new Promise(resolve=>{ f.finishLabel=()=>resolve(null); });
     if(cmd==='project_list')return [
       {root:folder,name:'Studio',id:'repo',revoked:false},
       {root:'C:/Fictional/Other/Studio',name:'Studio',id:'repo-2',revoked:false},
       {root:'C:/Fictional/Retired',name:'Retired',id:'repo-3',revoked:true}];
     if(cmd==='broker_status' && f.failRefresh){f.failRefresh=false;throw Error('Status unavailable');}
     if(cmd==='broker_status' && f.projectOpened)return {granted:true,read:true,write:false,root:f.projectOpened,allowed_roots:[f.projectOpened],remembered_roots:[],pending_proposals:0};
     if(cmd==='broker_status')return {granted:!!chat.project_roots.length,read:true,write:false,root:chat.project_roots[0]??null,allowed_roots:[],remembered_roots:['C:/Fictional/Finance'],pending_proposals:0,terminal_available:false,session_id:'fixture'};
     if(cmd==='project_pick_folder'){f.calls.push([cmd,args.startInHome]);return f.pick??null;}
     if(referenceCase && cmd==='project_open_folder'){
       f.calls.push([cmd,args.root]);
       if(!Object.hasOwn(f.files,args.root))throw Error('Unexpected folder');
       if(f.selected==='demo-2' || (f.completeSwitch && referenceCase.startsWith('draft'))){
         f.reuseAttempts??=[];
         f.reuseAttempts.push(args.reuseOnly===true && !args.rememberAccess);
         if(['draftExpired','review'].includes(referenceCase) && args.reuseOnly)throw Error('Grant expired');
       }
       f.projectOpened=args.root;
       return {granted:true,read:true,write:false,root:args.root};
     }
     if(referenceCase && cmd==='broker_list_files'){
       f.calls.push([cmd,args.expectedRoot]);
       if(args.expectedRoot!==f.projectOpened)throw Error('Wrong listing root');
       return Object.entries(f.files[f.projectOpened]).map(([rel_path,body])=>({rel_path,size:body.length}));
     }
     if(journey && cmd==='project_open_folder' && !referenceCase && args.root===folder){
       f.calls.push([cmd,args.root,!!args.reuseOnly]);f.projectOpened=args.root;
       return {granted:true,read:true,write:false,root:args.root};
     }
     if(cmd==='project_open_folder' && f.inProjects){
       if(f.outside===args.root)throw Error("This folder needs access. Choose the folder in your chat to review permissions.");
       if(args.root!==f.projectPath)throw Error('Unexpected workspace');
       f.projectOpened=args.root;return {granted:true,read:true,write:false,root:args.root};
     }
     if(cmd==='project_grant'||cmd==='project_open_folder'){f.calls.push([cmd]);throw Error('Unexpected direct grant');}
     if(cmd==='scope_add_root'){
       f.scopeCalls??=[];f.scopeCalls.push(args);
       if(f.rejectScope)throw Error('Folder access declined');
       if(!f.outside||args.root!==f.outside)throw Error('Wrong folder');
       f.grants=[{root:args.root,session_only:args.sessionOnly}];f.outside=null;return {mode:'selected'};
     }
     if(cmd==='chat_pin_workspace'){
       f.calls.push([cmd,args.id,args.root,args.expectedRoot]);
       if(journey==='reply' && args.id==='demo-2' && args.expectedRoot===folder && f.selected===args.id && args.root==='C:/Fictional/Other/Studio'){
          if(!f.declined){f.declined=true;throw Error('Access declined in fixture');}
          f.otherRoot=args.root;return {...chat,id:args.id,project_roots:[args.root],no_project:false};
        }
        if(referenceCase && args.id===null){
         if(args.expectedRoot!==null || args.root!==f.projectOpened || f.pinned)throw Error('Unexpected new chat pin');
         f.pinned={...chat,id:'pinned-new',messages:[],recorded_turn_ids:[],project_roots:[args.root],project_connections:[args.root],no_project:false};
         return f.pinned;
       }
       if(args.id!==chat.id || (args.expectedRoot??null)!==(chat.project_roots[0]??null))throw Error('Stale or wrong assignment');
       if(f.outside===args.root)throw Error("This folder needs access. Choose the folder in your chat to review permissions.");
       if(f.decline)throw Error('Access declined');
       if(!args.openFolder)throw Error('Wrong action');
       chat.project_connections=[...new Set([...(chat.project_connections||[]),args.root])];
       chat.project_roots=[args.root];chat.no_project=false;
       localStorage.setItem('fixture-saved',JSON.stringify(chat));
       return chat;
     }
     if(cmd==='chat_review_draft' && referenceCase==='blockedNew'){
       if(args.request.action==='save'){
         if(args.chatId!=='demo-1')throw Error('Wrong draft owner');
         await new Promise(resolve=>{f.finishWrite=resolve;});
         return {revision:'b'.repeat(64),draft:args.request.draft,retained:false};
       }
       return {revision:'a'.repeat(64),draft:null,retained:null};
     }
     if(cmd==='chat_review_draft')return window.checkpoint(args);
     if(cmd==='chat_composer_draft'){
       const snapshot=await window.composerDraft(args);
       if(args.request.kind==='save')f.savedChat=args.chatId;
       if(args.request.kind==='save' && args.chatId===null)f.draftAcknowledged=true;
       return snapshot;
     }
     if(journey==='approval' && cmd==='ask_open_confirmation'){f.opened=true;throw Error('Unexpected approval');}
     if(journey==='approval' && cmd==='ask_cancel'){f.stopTarget=[args.turnId,args.attemptId];return {cancelled:true};}
     if(cmd==='ask_cancel' && sibling){f.cancelled=args.turnId;return {cancelled:true};}
     if(cmd==='ask_send'){f.expected=args.request.expected_project_roots;f.sentCount=(f.sentCount||0)+1;
       if(f.admission){
         f.payloads.push(args);
         if(!args.messageOnly && !f.startWork)throw Error("I couldn’t verify which earlier messages I can use here. Your draft is still in the message box.");
       }
       if(referenceCase){
         f.sentModel=args.request.model_choice;
         const {chat_id,attachments,context_refs,expected_project_roots}=args.request;
         const paths=[...attachments.map(item=>item.path),...context_refs];
         const root=f.pinned?.project_roots[0];
         f.requests.push({chat_id,expected_project_roots,attachments,context_refs,contents:paths.map(path=>f.files[root]?.[path])});
         if(referenceCase==='blockedNew' || referenceCase.startsWith('missing')){
           if(chat_id!==chat.id || f.selected!==chat.id)throw Error('Wrong owner after recovery');
         }else if(chat_id!==f.pinned?.id || root!==f.projectOpened)throw Error('Unbound send');
         const composer_revision=await window.acceptDraft(args.request);
         f.accepted=true;
         return {turn_id:'fixture-2',chat_id,composer_revision};
       }
       if(f.fail)throw Error('The private connection could not be restored. Your draft is here. Nothing was sent.');f.sent=true;
       return {...(journey==='approval'?{attempt:'attempt-a'}:{}),turn_id:f.admission?'fixture-'+f.sentCount:'fixture-2',chat_id:chat.id,composer_revision:await window.acceptDraft(args.request)};
     }
     if(cmd==='chat_select' && args.id)f.calls.push([cmd,args.id]);
     const delayed=['review','back','draftBack','draftRetry','draftExpired'].includes(referenceCase);
     const other={...chat,...(journey?{messages:[{role:'assistant',text:'Second conversation history'}],execution:[],recorded_turn_ids:[],project_roots:[f.otherRoot??folder],no_project:false}:{}),...(sibling?{messages:[{role:'assistant',text:sibling}]}:{}),title:"Other conversation",id:index?"demo-1":"demo-2",
       ...(delayed?{no_project:false,project_roots:['C:/Fictional/Other/Studio']}: {})};
     if(cmd==='chat_select'){
       const id=args.id??f.selected??chat.id;
       if(referenceCase?.startsWith('missing') && args.id==='demo-2' && !f.failedOnce){
         f.failedOnce=true;
         throw Error('Unavailable in fixture');
       }
       if(referenceCase?.startsWith('missing') && args.id==='demo-2')
         await new Promise(resolve=>{f.releaseRetry=resolve;});
       if(delayed || referenceCase==='restore'||referenceCase?.startsWith('plain')){
         const owner=id===chat.id?chat:other;
         f.projectOpened=owner.project_roots[0]??null;
         if(delayed && id===other.id && args.id)await new Promise(resolve=>{f.completeSwitch=resolve;});
         if(referenceCase==='draftRetry' && id===chat.id && f.completeSwitch && !f.failedOnce){
           f.failedOnce=true;f.failRefresh=true;
         }
       }
       await window.selectFixture(id);f.selected=id;
     }
     if(cmd==='chat_list'||cmd==='chat_select')return {chats:[...(f.pinned?[f.pinned]:[]),chat,other],active_id:args.id||f.pinned?.id||f.selected||chat.id};
     if(cmd==='ask_set_model_selection'){f.selection=args.selection;f.manual=args.manualPin;return;}
     if(cmd==='ask_probe_picker_route' && args.route!=='sovereign')return {gateways:[],catalog:[],openrouter_connected:false};
     if(cmd==='ask_status'||cmd==='ask_probe'||cmd==='ask_probe_picker_route'){
       if(cmd==='ask_probe') f.probed=(f.probed||0)+1;
       if(f.selection==='auto')f.afterAuto=true;
       if(f.selection==='manual' && cmd==='ask_status')return {gateways:[],catalog:[],selection:'manual',manual_pin:f.manual,openrouter_connected:false};
       if(false)throw Error("Status unavailable");
       const state=false?'configured_offline':'connected';
       const gateways=false?[]:[{gateway:'sovereign',state,label:'PAIGE Sovereign',reachable:state==='connected',authenticated:state==='connected',catalog_count:state==='connected'?1:0,detail:'',configured:true,rank:1}];
       return {gateways,catalog:true?[{gateway:'sovereign',id:'fixture-model',coding_tier:1,tools:true,context_bytes:4096}]:[],selection:'auto',openrouter_connected:false,sovereign_window:{enabled:false,start_hour:10,end_hour:22}};}
     if(cmd==='workflow_outputs')return [];
     if(['skills_installed','project_list','team_roster','git_files','ask_receipts'].includes(cmd))return [];
     if(cmd.startsWith('plugin:event|'))return 1;
     throw new Error("Not connected in fixture");
    }};
 },{theme,width,workbookOnly,index,referenceCase,sibling,journey});
try{
await page.goto('https://fixture.invalid/');
const box=page.getByRole('textbox',{name:'Message Ask PAIGE'});
await box.waitFor();await page.waitForTimeout(300);
assert.equal(await box.isDisabled(),true,'Wait for the native draft before editing');
firstRead.resolve();
await page.waitForFunction(()=>!document.querySelector('textarea[aria-label="Message Ask PAIGE"]')?.disabled);

const menu=page.getByRole('dialog',{name:'Folders for this chat'});
const trigger=page.locator('.ap-ctx:visible').first();
const open=async()=>{
 await trigger.press('Enter');
 await menu.waitFor({timeout:1500});
 assert.equal(await page.locator('#ask-folder-title').evaluate(el=>el===document.activeElement),true);
 assert.equal(await menu.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
};
const choose=async root=>{
 const row=menu.locator('.ask-project-choice').filter({hasText:root});
 assert.equal(await row.count(),1,'Missing or ambiguous folder: '+root);
 await row.press('Enter');
};
const done=async root=>{
 await menu.waitFor({state:'hidden',timeout:1800});
 assert.deepEqual(await page.evaluate(()=>window.fixture.chat.project_roots),[root]);
 assert.equal(await box.inputValue(),'Keep these details');
};
const browse=async root=>{
 await page.evaluate(path=>window.fixture.pick=path,root);
 await menu.getByRole('button',{name:/Browse…/}).click();
};
if(scenario==='continuity'){
 await page.evaluate(()=>Object.assign(window.fixture,{admission:true,payloads:[]}));
 if(width===1366){
   await page.getByRole('button',{name:/Options for Studio .*Fictional\/Studio/}).first().click();
   await page.getByRole('button',{name:'Rename project'}).click();
   const label=page.getByRole('textbox',{name:'Project name'});
   await label.fill('Winter');
   await label.press('Enter');
   await page.waitForFunction(()=>!!window.fixture.finishLabel);
   assert.ok(await box.isEnabled(),'Renaming a label must not lock the composer');
 }
 const draft='Why do rivers bend?';
 await box.fill(draft);
 await box.press('Enter');
 const choice=page.getByRole('button',{name:'Send this message only'});
 await choice.waitFor({timeout:4000});
 assert.equal(await box.inputValue(),draft);
 const initial=await page.evaluate(()=>window.fixture.payloads);
 assert.equal(initial.length,1);
 if(width===1366)await page.evaluate(()=>window.fixture.finishLabel());
 assert.equal(await choice.evaluate(el=>el.getBoundingClientRect().right<=window.innerWidth && el.getBoundingClientRect().bottom<=window.innerHeight),true);
 assert.equal(initial[0].messageOnly,undefined);
 assert.equal(initial[0].request.chat_id,'demo-1');
 await page.screenshot({path:path+'/recovery-'+width+'.png'});
 await choice.press('Enter');
 await page.waitForFunction(()=>window.fixture.sentCount===2);
 const pair=await page.evaluate(()=>window.fixture.payloads);
 assert.equal(pair.length,2);
 const [{request:first},{messageOnly,request:last}]=pair;
 assert.equal(messageOnly,true,'Recovery must not resubmit a refused full-context request');
 await page.waitForFunction(()=>window.fixture.sent);
 assert.equal(last.message,draft);
 assert.equal(last.mode,'plan');
 assert.equal(last.model_choice,'auto');
 assert.equal(last.chat_id,first.chat_id);
 assert.ok(last.composer_revision);
 assert.deepEqual(last.expected_project_roots,first.expected_project_roots);
 assert.deepEqual([last.attachments,last.context_refs],[[],[]]);
 assert.ok(!last.workflow && !last.skill_id && !last.specialist_handle && !last.history && !last.explicit_build);
 assert.deepEqual(errs,[]);
 // The worker still owns dispatch and approval. A queued plain draft
 // is revocable and cannot start until this exact turn has completed.
 await page.evaluate(()=>{
   const f=window.fixture;
   f.emit('done',{});
   f.startWork=true;
 });
 await page.getByRole('button',{name:'More message options'}).waitFor();
 await page.waitForFunction(()=>!document.querySelector('textarea[aria-label="Message Ask PAIGE"]')?.disabled);
 await box.fill('Compare the choices.');
 await box.press('Enter');
 await page.waitForFunction(()=>window.fixture.sentCount===3);
 await page.evaluate(()=>window.fixture.emit('activity',{turn_id:'fixture-3',actor:'agent',timestamp:1700000000000,summary:'Review',
   gateway:'sovereign',model:'fixture-model',details:'{}',kind:'approval',tool:'write_file',outcome:'awaiting_review'}));
 await box.fill('What is a watershed?');
 const queue=page.getByRole('button',{name:'Queue this message'});
 await queue.click({timeout:3000});
 const hold=page.getByRole('button',{name:'Keep as draft'});
 await hold.click();
 assert.equal(await box.inputValue(),'What is a watershed?');
 await queue.click();
 await box.fill('What is a catchment?');
 await queue.waitFor({timeout:3000});
 assert.equal(await page.evaluate(()=>window.fixture.sentCount),3);
 await queue.press('Enter');
 await hold.waitFor();
 assert.equal(await page.evaluate(()=>window.fixture.sentCount),3);
 await page.evaluate(()=>{
   const f=window.fixture, turn_id='fixture-3';
   f.chat.recorded_turn_ids.push(turn_id);
   f.chat.execution.push({turn_id,kind:'model_turn',actor:'agent',tool:'final_answer',outcome:'complete',
      summary:'Finished',timestamp:1700000000100,gateway:'sovereign',model:'fixture-model',details:'{}'});
   f.emit('done',{turn_id});
 });
 await page.waitForFunction(()=>window.fixture.sentCount===4,null,{timeout:3500});
 const queued=await page.evaluate(()=>window.fixture.payloads[3]);
 assert.equal(queued.messageOnly,true);
 assert.equal(queued.request.message,'What is a catchment?');
 assert.equal(queued.request.chat_id,first.chat_id);
 await page.waitForFunction(()=>!document.querySelector('textarea[aria-label="Message Ask PAIGE"]')?.disabled);
 await box.fill('Keep this draft if interrupted.');
 await queue.click();
 await hold.waitFor();
 await page.evaluate(()=>window.fixture.emit('error',{turn_id:'fixture-4',message:'Stopped before the next reply.'}));
 await page.getByText(/Follow-up held/).waitFor({timeout:3000});
 assert.equal(await box.inputValue(),'Keep this draft if interrupted.');
 assert.equal(await page.evaluate(()=>window.fixture.sentCount),4);
 assert.deepEqual(errs,[]);
 console.log(width,'Same chat, retained failed draft, explicit keyboard recovery, no silent retry, approval queue, withdrawal, edit, success and interruption.');
 await page.close();
 continue;
}
if(journey==='approval'){
 const {approvalJourney}=await import('./ant195-approval.mjs');
 await approvalJourney({page,box,width,drafts,errs});
 await page.close();
 continue;
}
if(journey){
 const {readerJourney}=await import('./ant195-reader.mjs');
 await readerJourney({page,box,theme,width,errs,drafts,journey,open,choose,menu});
 await page.close();
 continue;
}
if(scenario==='responses'){
 const { responseJourney }=await import('./ant195-responses.mjs');
 await responseJourney({page,box,theme,width,path,errs});
 await page.close();
 continue;
}
if(navigationCase){
 const route = async id => page.evaluate(id=>{
   history.pushState({},'', '#workspace/chat/'+id);
   dispatchEvent(new PopStateEvent('popstate',{state:history.state}));
 },id);
 const owner = '#workspace/chat/demo-1';
 // Seed an older entry without touching the active editor. Use a real Back
 // traversal, as happens when a previously valid destination becomes stale.
 const backTo = async id => page.evaluate(id=>new Promise(resolve=>{
   const original=location.href;
   history.pushState({},'', '#workspace/chat/'+id);
   history.pushState({},'', original);
   addEventListener('popstate',()=>resolve(true),{once:true});
   history.back();
 }),id);
 const guarded = async () => {
   await page.waitForFunction(()=>location.hash.split('/')[2]==='demo-1' &&
     !document.querySelector('.ask-topbar-conversation[aria-busy=true]'),null,{timeout:1800});
   assert.equal(await page.title(),'Winter field notes · Ask PAIGE');
   assert.equal(await page.evaluate(()=>window.fixture.sentCount??0),0);
   assert.deepEqual(await page.evaluate(()=>window.fixture.requests),[]);
   assert.equal(await page.evaluate(()=>window.fixture.selected??window.fixture.chat.id),'demo-1');
 };
 await box.fill('Keep the original draft');
 await page.waitForFunction(()=>window.fixture.savedChat==='demo-1');
 if(referenceCase==='blockedNew'){
   await route('demo-1/versions');
   const versions=page.locator('#workbench-view-Versions');
   await versions.waitFor();
   await versions.locator('input[type=file]').setInputFiles({name:'Notes.txt',mimeType:'text/plain',buffer:Buffer.from('Original notes')});
   await versions.getByRole('button',{name:'Edit a copy'}).click();
   const editor=versions.getByRole('textbox',{name:'Edit a copy'});
   await editor.fill('Retain this revision');
   await versions.getByRole('button',{name:'Keep draft'}).click();
   await page.waitForFunction(()=>!!window.fixture.finishWrite);
   await backTo('new');
   await page.waitForFunction(()=>document.querySelector('#workbench-view-Versions .ask-hosted-status, .ask-error-banner')?.textContent.includes('Versions'));
   await guarded();
   assert.equal(new URL(page.url()).hash,owner+'/versions');
   await versions.waitFor();
   assert.equal(await editor.inputValue(),'Retain this revision');
   const notice=versions.getByRole('status').filter({hasText:'protect your edits'});
   await notice.waitFor();
   assert.ok(await notice.evaluate(node=>{
     const box=node.getBoundingClientRect(), pane=node.closest('[role=tabpanel]').getBoundingClientRect();
     return box.top>=Math.max(0,pane.top) && box.bottom<=Math.min(innerHeight,pane.bottom)
       && box.left>=Math.max(0,pane.left) && box.right<=Math.min(innerWidth,pane.right);
   }),'Recovery notice and Dismiss must be inside the visible Versions pane');
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   await page.screenshot({path:path+'/'+width+'-versions.png'});
   await page.evaluate(()=>window.fixture.finishWrite());
   await versions.getByText('All edits saved',{exact:true}).waitFor();
   await page.getByRole('button',{name:'Close Workbench',exact:true}).click();
   await box.waitFor();
   await page.getByRole('alert').getByRole('button',{name:'Review edits'}).waitFor();
   assert.equal(await box.inputValue(),'Keep the original draft');
   await route('new');
   await page.waitForFunction(()=>location.hash.endsWith('/new') &&
     !document.querySelector('.ask-topbar-conversation[aria-busy=true]') &&
     document.querySelector('textarea[aria-label="Message Ask PAIGE"]')?.value==='');
   assert.equal(await page.locator('.ask-error-banner').count(),0,'Old refusal must not follow the new chat');
 }else{
   await route('demo-2');
   await page.getByRole('alert').filter({hasText:'Unavailable in fixture'}).waitFor();
   await guarded();
   await backTo('missing/versions');
   await guarded();
   assert.equal(new URL(page.url()).hash,owner,'Do not borrow panels from missing chats');
   assert.equal(await page.locator('#ask-right-panel').isVisible(),false);
   assert.equal(await box.inputValue(),'Keep the original draft');
   await page.getByRole('alert').filter({hasText:'Unavailable in fixture'}).waitFor();
   await page.screenshot({path:path+'/'+width+'-'+referenceCase+'.png'});
   await route('demo-2');
   await page.waitForFunction(()=>!!window.fixture.releaseRetry);
   assert.equal(await box.isVisible(),false);
   await page.keyboard.press('Enter');
   assert.equal(await page.evaluate(()=>window.fixture.sentCount??0),0);
   await page.evaluate(()=>window.fixture.releaseRetry());
   await page.waitForFunction(()=>window.fixture.selected==='demo-2');
   await page.waitForFunction(()=>document.title==='Other conversation · Ask PAIGE');
   assert.equal(await box.inputValue(),'');
 }
 await route('demo-1');
 await guarded();
 await box.waitFor();
 assert.equal(await box.inputValue(),'Keep the original draft');
 assert.deepEqual(await page.evaluate(()=>window.fixture.calls.filter(c=>c[0]==='chat_select').map(c=>c[1])),
   referenceCase==='blockedNew'?['demo-1']:['demo-2','demo-2','demo-1']);
 await box.press('Enter');
 await page.waitForFunction(()=>window.fixture.accepted);
 assert.deepEqual(await page.evaluate(()=>window.fixture.requests.map(r=>[r.chat_id,r.expected_project_roots??[]])),
   [['demo-1',referenceCase==='missingSameRoot'?['C:/Fictional/Studio']:[]]]);
 assert.equal(await page.evaluate(()=>window.fixture.sentCount),1);
 assert.deepEqual(errs,[]);
 console.log('PASS',width,'navigation',referenceCase);
 await page.close();
 continue;
}
if(referenceCase==='back'||referenceCase==='teamBack'){
  if(referenceCase==='back' && width===1366){
   const toggle=page.locator('#ask-right-toggle');
   if(await toggle.getAttribute('aria-expanded')!=='true') await toggle.click();
   await page.locator('#ask-right-panel').waitFor();
  }
 const other=page.locator('.ask-left-list').getByText('Other conversation',{exact:true});
 const show=page.getByRole('button',{name:'Show conversations'});
 if(await show.isVisible())await show.click();
 await other.click();
 const back=page.getByRole('button',{name:'Go back',exact:true});
 if(referenceCase==='back'){
   await page.waitForFunction(()=>!!window.fixture.completeSwitch);
   assert.equal(await page.title(),'Other conversation · Ask PAIGE','Stale title while opening another conversation');
   assert.equal(await page.locator('.ask-topbar-title').innerText(),'Other conversation');
   assert.equal(await page.locator('.ask-topbar-conversation .ask-breadcrumb, #ask-header-rename').count(),0,'No outgoing project or Rename during selection');
   assert.equal(await box.isVisible(),false);
   const panelToggle=page.locator('#ask-right-toggle');
   const conversationHeader=page.locator('.ask-topbar-conversation');
   assert.equal(await panelToggle.isDisabled(),true,'Do not reopen the outgoing Workbench during chat selection');
   assert.equal(await panelToggle.getAttribute('aria-expanded'),'false');
   assert.equal(await conversationHeader.getAttribute('aria-busy'),'true');
   assert.equal(await page.locator('#ask-right-panel').isVisible(),false);
   assert.equal(await page.locator('.ask-main[role=status]').innerText(),'Opening conversation…');
   await page.keyboard.press('Control+k');
   assert.equal(await page.getByRole('dialog').count(),0,'No commands for the outgoing chat');
   assert.deepEqual(await page.evaluate(()=>window.fixture.calls.filter(c=>c[0]==='chat_select')), [['chat_select','demo-2']]);
   await page.keyboard.press('Alt+f');
   await page.locator('.ask[data-focus=true]').waitFor();
   await page.keyboard.press('Escape');
   await page.locator('.ask:not([data-focus])').waitFor();
   assert.equal(await page.title(),'Other conversation · Ask PAIGE','Escape must not restore the outgoing chat');
   await back.click();
   await page.waitForFunction(()=>location.hash.includes('demo-1'));
   assert.equal(await box.isVisible(),false,'Wait for the native selection to be restored');
   await page.waitForFunction(()=>document.querySelector('.ask-topbar-title')?.textContent==='Winter field notes');
   assert.equal(await page.title(),'Winter field notes · Ask PAIGE');
   await page.evaluate(()=>window.fixture.completeSwitch());
   await page.waitForFunction(()=>window.fixture.selected==='demo-1');
   await box.waitFor();
   assert.equal(await panelToggle.isEnabled(),true);
   assert.equal(await conversationHeader.getAttribute('aria-busy'),null);
   assert.equal(await page.evaluate(()=>window.fixture.calls.filter(c=>c[0]==='chat_select').at(-1)[1]),'demo-1');
   assert.equal(await page.evaluate(()=>window.fixture.projectOpened),null,'No lingering folder on return');
 }else{
   await page.waitForFunction(()=>window.fixture.selected==='demo-2');
   await page.getByRole('button',{name:'Add specialists'}).click();
   await page.locator('.ask-team-picker').waitFor();
   await back.click();
   await page.waitForFunction(()=>location.hash.includes('demo-2') && !!document.querySelector('.ask-team-picker')?.offsetWidth);
   await page.locator('.ask-team-picker').getByRole('button',{name:'Cancel'}).click();
   await box.waitFor();
 }
 assert.deepEqual(await page.evaluate(()=>window.fixture.requests),[]);
 assert.deepEqual(errs,[]);
 console.log('PASS',width,'history',referenceCase);
 await page.close();
 continue;
}
const first='C:/Fictional/Studio',second='C:/Fictional/Other/Studio',third='C:/Fictional/Payroll';
if(referenceCase){
 // New chat has no saved project id yet. Both authorized roots contain notes.txt.
 // Select via the real file palette and inspect the outgoing native IPC envelope.
 const show=page.getByRole('button',{name:'Show conversations'});
 const sidebar=async()=>{if(await show.isVisible())await show.click();};
 const newChat=async()=>{
   await sidebar();
   await page.locator('.ask-new-chat:visible').first().click();
   await page.waitForFunction(()=>!document.querySelector('textarea[aria-label="Message Ask PAIGE"]')?.disabled);
 };
 const cancel=async()=>{
   await menu.getByRole('button',{name:'Cancel',exact:true}).click();
   await menu.waitFor({state:'hidden'});
   // Wait for the dialog to return keyboard focus before typing into the editor.
   await page.waitForFunction(()=>document.activeElement?.matches('.ap-ctx'));
 };
 const home=page.getByRole('button',{name:'Browse Home…',exact:true});
 const attached=referenceCase==='continue'||referenceCase==='unstage';
 const chip=page.locator(attached?'.ask-chip-attach':'.ask-chip-ctx').filter({hasText:'notes.txt'});
 const text='Summarize my notes';
 await newChat();await open();await choose(first);await menu.waitFor({state:'hidden'});
 if(referenceCase.startsWith('plain')){
   const model=page.locator('.ask-model-trigger:visible').first();
   await box.fill(text);
   if(referenceCase==='plainModel'){
     await model.click();
     await page.locator('.ask-model-options button').filter({hasText:'fixture-model'}).first().click();
     await page.locator('.ask-model-panel').waitFor({state:'hidden'});
     assert.match(await model.innerText(),/fixture-model/);
   }
   if(referenceCase==='plainDetach'){
     await open();
     await menu.getByRole('button',{name:'Continue without a project'}).click();
     await menu.waitFor({state:'hidden'});
   }
   await sidebar();
   await page.locator('.ask-left-list').getByText('Other conversation',{exact:true}).click();
   await page.waitForFunction(()=>window.fixture.selected==='demo-2');
   await page.waitForFunction(()=>document.querySelector('textarea[aria-label="Message Ask PAIGE"]')?.value==='');
   assert.doesNotMatch(await model.innerText(),/fixture-model/);
   assert.equal(await page.evaluate(()=>window.fixture.projectOpened),null,'A project-free chat parks the previous grant');
   await newChat();
   await page.waitForFunction(text=>document.querySelector('textarea[aria-label="Message Ask PAIGE"]')?.value===text,text);
   if(referenceCase==='plainModel')assert.match(await model.innerText(),/fixture-model/,'Explicit draft model lost');
   await open();
   const roots=await menu.locator('.ask-project-choice[aria-current=true] small').allTextContents();
   await cancel();
   assert.deepEqual(roots,referenceCase==='plainDetach'?[]:[first],'Plain draft folder changed');
   assert.deepEqual(await page.evaluate(()=>window.fixture.requests),[]);
   assert.deepEqual(await page.evaluate(()=>window.fixture.reuseAttempts??[]),referenceCase==='plainDetach'?[]:[true]);
   if(referenceCase!=='plainDetach'){
     assert.equal(await page.evaluate(()=>window.fixture.projectOpened),first);
     await box.press('Enter');
     await page.waitForFunction(()=>window.fixture.accepted);
     assert.deepEqual(await page.evaluate(()=>window.fixture.requests.map(r=>r.expected_project_roots)),[[first]]);
     if(referenceCase==='plainModel')assert.equal(await page.evaluate(()=>window.fixture.sentModel),'sovereign::fixture-model');
   }
   assert.deepEqual(errs,[]);
   console.log('PASS',width,'plain draft',referenceCase);
   await page.close();
   continue;
 }
 if(referenceCase==='workflow'){
   await page.getByRole('button',{name:'More message options'}).click();
   await page.getByRole('button',{name:/Run a workflow/}).click();
   await page.getByRole('button',{name:/^Visual QA/}).click();
   const field=page.getByPlaceholder('src/styles.css');
   await field.fill('shared/styles.css');
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve())));
   assert.equal(await field.inputValue(),'shared/styles.css','Focus must stay in the workflow field');
   assert.notEqual(await box.inputValue(),'shared/styles.css');
   await open();
   assert.equal(await menu.locator('.ask-project-choice').filter({hasText:second}).isDisabled(),true);
   assert.equal(await menu.getByRole('button',{name:'Continue without a project'}).isDisabled(),true);
   await cancel();
   assert.equal(await page.getByPlaceholder('src/styles.css').inputValue(),'shared/styles.css');
   assert.deepEqual(await page.evaluate(()=>window.fixture.requests),[]);
   assert.deepEqual(errs,[]);
   console.log('PASS',width,'workflow paths retain folder');
   await page.close();
   continue;
 }
 if(attached){
   await box.fill(text);
   await page.getByRole('button',{name:'More message options'}).click();
   await page.getByRole('button',{name:'Attach a project file'}).click();
 }else await box.fill(text+' @notes');
 await page.locator('.ask-palette-item').filter({hasText:'notes.txt'}).click();
 await chip.waitFor();
 assert.deepEqual(await page.evaluate(()=>window.fixture.calls.filter(([cmd])=>cmd==='broker_list_files').map(([,root])=>root)),[first]);
 await open();
 assert.equal(await menu.locator('[aria-current=true]').filter({hasText:first}).count(),1);
 assert.ok(await menu.locator('.ask-project-choice').filter({hasText:second}).isDisabled(),'Regular picker must block B');
 const without=menu.getByRole('button',{name:'Continue without a project',exact:true});
 if(referenceCase==='continue' && await without.isEnabled())await without.click();
 if(await menu.isVisible())await cancel();
   if(referenceCase.startsWith('draft')){
     await sidebar();
     await page.locator('.ask-left-list').getByText('Other conversation',{exact:true}).click();
     await page.waitForFunction(()=>!!window.fixture.completeSwitch);
     await page.getByRole('button',{name:'Go back',exact:true}).click();
     await page.waitForFunction(()=>!location.hash.includes('demo-2'));
     assert.equal(await box.isVisible(),false);
     await page.evaluate(()=>window.fixture.completeSwitch());
     if(referenceCase==='draftRetry'){
       const reconnect=page.getByRole('button',{name:'Reconnect conversation'});
       await reconnect.waitFor();
       assert.deepEqual(await page.evaluate(()=>window.fixture.requests),[]);
       await reconnect.click();
     }
     await box.waitFor();
     await page.waitForFunction(()=>window.fixture.selected==='demo-1');
     await page.waitForFunction(()=>window.fixture.reuseAttempts?.length);
     assert.equal(await page.locator('.ask-history-scrim').count(),0,'Back must close the history drawer');
     assert.deepEqual(await page.evaluate(()=>window.fixture.reuseAttempts),[true],'Back may only reuse an existing grant');
     if(referenceCase==='draftExpired'){
       await page.locator('small[role=alert]').filter({hasText:'original folder'}).waitFor();
       await box.press('Enter');
       assert.equal((await box.inputValue()).trim(),text);
       assert.equal(await page.evaluate(()=>window.fixture.calls.some(([cmd])=>cmd==='chat_pin_workspace')),false);
       assert.deepEqual(await page.evaluate(()=>window.fixture.requests),[]);
       assert.equal(await page.evaluate(()=>window.fixture.projectOpened),null);
       await open();
       const choice=menu.locator('[aria-current=true]').filter({hasText:first});
       assert.match(await choice.innerText(),/Review access/);
       await choice.click();
       await menu.waitFor({state:'hidden'});
       assert.deepEqual(await page.evaluate(()=>window.fixture.reuseAttempts),[true,false]);
     }
     await page.waitForFunction(root=>window.fixture.projectOpened===root,first);
     await page.getByRole('button',{name:'Reconnect conversation'}).waitFor({state:'detached'});
   }
 if(referenceCase==='restore'||referenceCase==='review'){
   await sidebar();
   await page.locator('.ask-left-list').getByText('Other conversation',{exact:true}).click();
   if (referenceCase==='review') {
     await page.waitForFunction(()=>!!window.fixture.completeSwitch);
     assert.equal(await box.isVisible(),false,'A previous composer must not be exposed while switching');
     assert.equal(await chip.isVisible(),false,'Previous project files must not appear under the destination');
     assert.equal(await page.locator('#ask-right-panel').isVisible(),false);
     assert.equal(await page.getByRole('status').filter({hasText:'Opening conversation'}).count(),1);
     await page.evaluate(()=>window.fixture.completeSwitch());
   }
   await page.waitForFunction(()=>window.fixture.selected==='demo-2');
   await chip.waitFor({state:'detached'});
   assert.equal(await box.inputValue(),'');
   await newChat();
   await page.waitForFunction(text=>document.querySelector('textarea[aria-label="Message Ask PAIGE"]')?.value.trim()===text,text);
 }else if(referenceCase==='home'||referenceCase==='unstage'){
   if(referenceCase==='unstage')await chip.getByRole('button').click();
   await page.evaluate(root=>window.fixture.pick=root,second);
   await sidebar();await home.waitFor();
   if(referenceCase==='unstage'||await home.isEnabled())await home.click();
   // The compact drawer makes the conversation inert. After a native picker
   // focus may be on the document, where the sidebar's Escape handler is absent.
   const scrim=page.locator('.ask-history-scrim');
   if(await scrim.count()){
     await scrim.press('Enter');
     await scrim.waitFor({state:'detached'});
   }
 }
 assert.equal((await box.inputValue()).trim(),text);
 if(referenceCase==='team'){
   await page.getByRole('button',{name:'Add specialists'}).click();
   const team=page.locator('.ask-team-picker');
   await team.waitFor();
   assert.deepEqual(await page.evaluate(()=>window.fixture.pinned?.project_roots),[first]);
   await team.getByRole('button',{name:'Cancel'}).click();
   await box.waitFor();
 }
 if(referenceCase==='review'){
   await open();
   const review=menu.locator('[aria-current=true]').filter({hasText:first});
   assert.match(await review.innerText(),/Review access/);
   await review.click();
   await menu.waitFor({state:'hidden'});
   await page.waitForFunction(()=>window.fixture.projectOpened==='C:/Fictional/Studio');
 }
 const clean=referenceCase==='unstage';
 const expected=clean?second:first;
 await open();
 const current=await menu.locator('.ask-project-choice[aria-current=true] small').allTextContents();
 await cancel();
 assert.equal(await chip.count(),clean?0:1,'References must stay with the original draft until removed');
 assert.deepEqual(await page.evaluate(()=>window.fixture.requests),[],'Navigation must not submit a draft');
 assert.equal(current.length,1,'Staged relative reference lost its originating folder');
 await box.press('Enter');
 await page.waitForFunction(()=>window.fixture.accepted);
 const result=await page.evaluate(()=>({requests:window.fixture.requests,calls:window.fixture.calls}));
 assert.deepEqual(result.requests,[{chat_id:'pinned-new',expected_project_roots:[expected],
   attachments:attached&&!clean?[{path:'notes.txt'}]:[],context_refs:attached||clean?[]:['notes.txt'],contents:clean?[]:['original notes']}],
   'Never submit a project reference against a different folder');
 assert.deepEqual(current,[expected]);
 assert.deepEqual(result.calls.filter(([cmd])=>cmd==='project_open_folder').map(([,root])=>root),clean?[first,second]:['draftExpired','review'].includes(referenceCase)?[first,first,first]:['restore','draftBack','draftRetry'].includes(referenceCase)?[first,first]:[first]);
 assert.deepEqual(result.calls.filter(([cmd])=>cmd==='project_pick_folder'),clean?[['project_pick_folder',true]]:[]);
 assert.deepEqual(errs,[]);
 console.log('PASS',width,'folder reference',referenceCase);
}else{
await box.fill('Keep these details');
const workbench=page.getByRole('button',{name:'Workbench',exact:true});
if(width===1366 && await workbench.getAttribute('aria-expanded')!=='true')await workbench.click();
await open();
assert.doesNotMatch(await menu.innerText(),/Retired/);
assert.match(await menu.innerText(),/Finance/);
await page.keyboard.press('Escape');
await menu.waitFor({state:'hidden'});
await page.waitForFunction(()=>document.activeElement?.classList.contains('ap-ctx'));
if(width===1366){
 assert.equal(await workbench.getAttribute('aria-expanded'),'true','Escape must not dismiss the Workbench behind the picker');
 await workbench.click();
}
await open();
if(width===640)await browse(first);else await choose(first);
await done(first);
await open();
await page.screenshot({path:path+'/'+width+'-bound.png'});
const bounds=await menu.boundingBox();
const actions=await menu.locator('.ask-project-picker-actions').boundingBox();
assert.ok(actions && bounds && actions.y>=bounds.y && actions.y+actions.height<=bounds.y+bounds.height+1,'Actions are clipped');
const row2=menu.locator('button').filter({hasText:second});
assert.equal(await row2.count(),1,'Existing chat lost secondary folder');
await page.keyboard.press('Tab');
assert.equal(await row2.evaluate(el=>el===document.activeElement),true,'Tab should reach other folder');
assert.equal(await menu.getByRole('button',{name:'Browse…'}).count(),1);
await choose(second);await done(second);
await open();
await page.evaluate(()=>window.fixture.decline=true);
await browse('C:/Rejected');
await page.getByText('Access declined',{exact:false}).first().waitFor({state:'attached',timeout:1500});
assert.deepEqual(await page.evaluate(()=>window.fixture.chat.project_roots),[second]);
assert.equal(await box.inputValue(),'Keep these details');
await page.evaluate(()=>window.fixture.decline=false);
await browse(third);await done(third);
await open();await choose(first);await done(first);
assert.deepEqual(await page.evaluate(()=>window.fixture.chat.project_connections),[first,second,third]);
assert.equal(await page.evaluate(()=>window.fixture.calls.filter(x=>x[0]==='chat_pin_workspace').length),5);
const outside='C:/Fictional/Workshop/Quarterly planning and development files';
const access=page.getByRole('dialog',{name:'Connect a folder'});
const review=access.getByRole('button',{name:'Review access',exact:true});
await page.evaluate(value=>{window.fixture.outside=value;window.fixture.rejectScope=true;},outside);
await open();await browse(outside);
await access.waitFor({timeout:2000});
assert.equal(await access.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
assert.equal(await access.getByRole('checkbox',{checked:false}).count(),2);
assert.equal(await page.evaluate(()=>window.fixture.scopeCalls),undefined,'No automatic widening');
assert.equal(await box.inputValue(),'Keep these details');
await page.keyboard.press("Escape");
await access.waitFor({state:'hidden',timeout:1600});
assert.equal(await trigger.evaluate(el=>document.activeElement===el),true,'Escape returns focus immediately to the current folder');
assert.deepEqual(await page.evaluate(()=>window.fixture.chat.project_roots),[first]);
await open();await browse(outside);
await access.waitFor({timeout:2000});
assert.match(await access.innerText(),/Read only across chats until PAIGE closes/);
await page.screenshot({path:path+'/access-'+width+'-'+theme+'.png'});
await access.getByRole('checkbox',{name:/after restart/}).check();
assert.match(await access.innerText(),/until you remove access/);
await access.getByRole('checkbox',{name:/after restart/}).uncheck();
await review.press('Enter');
await access.getByRole('alert').waitFor({timeout:2000});
assert.match(await access.innerText(),/Folder access declined/);
assert.equal(await access.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
await page.screenshot({path:path+'/denied-'+width+'-'+theme+'.png'});
assert.equal(await box.inputValue(),'Keep these details');
assert.deepEqual(await page.evaluate(()=>window.fixture.chat.project_roots),[first]);
assert.deepEqual(await page.evaluate(()=>window.fixture.scopeCalls),[
 {root:outside,read:true,write:false,entityId:'personal',entityName:'Personal',sessionOnly:true}
]);
await access.getByRole('button',{name:'Back to folders'}).click();
await menu.waitFor({timeout:1500});
await page.evaluate(()=>window.fixture.rejectScope=false);
await browse(outside);await access.waitFor({timeout:1800});
await access.getByRole('combobox').selectOption('coreconnect');
await access.getByRole('checkbox',{name:/Allow PAIGE to edit files/}).check();
const picks=await page.evaluate(()=>window.fixture.calls.filter(x=>x[0]==='project_pick_folder').length);
await review.click();await done(outside);
assert.equal(await page.evaluate(()=>window.fixture.calls.filter(x=>x[0]==='project_pick_folder').length),picks);
assert.deepEqual(await page.evaluate(()=>window.fixture.scopeCalls.at(-1)),
 {root:outside,read:true,write:true,entityId:'coreconnect',entityName:'CoreConnect Technology Inc.',sessionOnly:true});
assert.deepEqual(await page.evaluate(()=>window.fixture.chat.project_connections),[first,second,third,outside]);
await open();await choose(first);await done(first);
assert.equal(await page.evaluate(()=>window.fixture.scopeCalls.length),2,'Returning to a folder never widens access');

assert.match(await page.locator('.ap-access').first().innerText(),/Read-only/);
// Enter through Projects too. Keep the current chat independent from catalog changes.
await page.evaluate(()=>{const f=window.fixture;f.inProjects=true;f.pick=f.outside=f.projectPath='C:/Fictional/Meeting records';});
await page.getByRole('button',{name:/Projects — workspaces and folders/}).click({timeout:2000});
await page.getByRole('button',{name:'Add local project'}).click({timeout:2000});
await page.locator('#add-project').getByRole('button',{name:'Browse…'}).click();
await page.locator('#add-project').getByRole('button',{name:'Add project'}).click();
const setup=page.locator('.projects .ask-connect-folder');
await setup.waitFor({timeout:1600});
assert.equal(await page.locator('.projects-grid').isVisible(),false,'Inactive project actions must stay hidden during consent');
assert.equal(await setup.getByRole('checkbox',{checked:false}).count(),2);
assert.equal(await setup.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
await page.screenshot({path:path+'/projects-'+width+'-'+theme+'.png'});
await setup.getByRole('button',{name:'Review access'}).press('Enter');
await page.getByText('Active until PAIGE closes',{exact:true}).waitFor({timeout:2000});
assert.equal(await page.getByRole('button',{name:'Remember access'}).count(),0);
assert.deepEqual(await page.evaluate(()=>window.fixture.chat.project_roots),[first]);
await page.getByRole('button',{name:/Ask PAIGE — conversations and work/}).click();
await box.waitFor();
assert.equal(await box.inputValue(),'Keep these details');
await page.reload();await box.waitFor();await page.waitForTimeout(250);
await page.waitForFunction(()=>document.querySelector('textarea[aria-label="Message Ask PAIGE"]')?.value==='Keep these details');
assert.equal(await page.evaluate(()=>Object.keys(sessionStorage).some(key=>key.startsWith('paige.composer-draft.'))),false);
await open();assert.match(await menu.innerText(),/Payroll/);
await menu.getByRole('button',{name:'Cancel'}).click();
assert.equal(await trigger.evaluate(el=>document.activeElement===el),true,'Cancel restores folder focus before the next key');
await box.focus();
await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))));
assert.equal(await box.evaluate(el=>document.activeElement===el),true,'Closing the picker must not steal focus back from the editor');
await page.evaluate(()=>window.fixture.fail=true);
await box.press('Enter');
await page.getByRole('button',{name:'Edit draft',exact:true}).waitFor();
assert.equal(await box.inputValue(),'Keep these details');
await page.reload();
await page.waitForFunction(()=>document.querySelector('textarea[aria-label="Message Ask PAIGE"]')?.value==='Keep these details');
assert.equal(await page.evaluate(()=>window.fixture.sentCount??0),0,'Restoration must never replay a failed send');
await box.fill('Examine these records');await box.press('Enter');
await page.waitForFunction(()=>!!window.fixture.sent);
const show=page.getByRole('button',{name:'Show conversations'});
if(await show.isVisible())await show.click();
await page.evaluate(()=>window.fixture.pick='C:/Fictional/Invoices');
const add=page.getByRole('button',{name:'Add project',exact:true});
// A fixture invocation starts before React has committed the running state.
// Require the second-draft control to become available while the first turn
// still waits. Keep the independent Add assertion and the original deadline.
await page.locator('.ask-new-chat:visible:enabled').first().waitFor();
assert.equal(await add.isEnabled(),true);await add.click();
await page.locator('.ask-folder-notice').filter({hasText:'Invoices'}).waitFor();
assert.equal(await page.getByRole('button',{name:'Use Invoices in this chat'}).isDisabled(),true,'Ongoing work cannot be redirected');
assert.deepEqual(await page.evaluate(()=>window.fixture.calls.map(x=>x[0]).filter(n=>n!=='chat_select')),['project_pick_folder']);
assert.equal(await page.evaluate(()=>window.fixture.sentCount),1);
assert.deepEqual(await page.evaluate(()=>window.fixture.expected),[first],'Send must assert the exact displayed folder');
if(width===1366){
 if(await workbench.getAttribute('aria-expanded')!=='true')await workbench.click();
 const panel=page.locator('#ask-right-panel');
 await panel.waitFor();
 await page.locator('.ask-left-list').getByText('Other conversation',{exact:true}).click();
 await page.locator('.ask-return-run').waitFor();
 assert.equal(await panel.isVisible(),false);
 assert.equal(await workbench.getAttribute('aria-expanded'),'false');
 await page.keyboard.press('Alt+f');
 await page.locator('.ask[data-focus=true]').waitFor();
 await page.keyboard.press('Escape');
 await page.locator('.ask:not([data-focus])').waitFor();
 assert.equal(await page.title(),'Other conversation · Ask PAIGE');
 await page.locator('.ask-return-run').click();
 await panel.waitFor();
 assert.equal(await workbench.getAttribute('aria-expanded'),'true');
 assert.equal(await page.evaluate(()=>window.fixture.sentCount),1);
 assert.deepEqual(await page.evaluate(()=>window.fixture.expected),[first]);
}
await page.locator('.ask-new-chat:visible').first().click();
const secondary=page.getByRole('textbox',{name:'Draft a new message'});
await secondary.fill('Separate request');
await page.waitForFunction(()=>window.fixture.draftAcknowledged);
assert.equal(drafts.get(null)?.body,'Separate request');
assert.equal(await page.title(),'New chat · Ask PAIGE','Title must follow the visible draft while its sibling works');
assert.equal(drafts.get('demo-1')?.body,'');
assert.deepEqual(await page.evaluate(()=>window.fixture.chat.project_roots),[first]);
assert.deepEqual(errs,[]);
console.log('PASS',width,'renderer: same-chat targets, decline, return, draft, active-turn bookmark isolation');
}
} catch(e){console.log(width,referenceCase,e.stack.slice(0,750),errs,(await page.locator('body').innerText()).slice(-330));if(!referencesOnly)await page.screenshot({path:path+'/'+width+(referenceCase?'-'+referenceCase:'')+'-error.png'});process.exitCode=1;}
await page.close();
}
}finally{await browser.close()}
if(breakPicker && !process.exitCode)throw Error('Regression was not detected');
