// Fictional host. Exercise the app's subscription, settlement and reload paths.
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';

const samples = [
  ['conversation', 'When does the last van leave?', '**The last van leaves at 4 pm.** Pack the west route first.'],
  ['engineering', 'Show the fix and the test.', '## Check the order count\n\nReject negative counts before dispatch.\n\n```ts\nconst ready = orders.filter(order => order.quantity > 0);\n```\n\n- Test zero and negative values.\n- Check the boundary.'],
  ['research', 'Which source is current?', '## Delivery window\n\nThe revised schedule lists **Friday** [1]. The earlier memo still says Thursday [2].\n\n### Sources\n\n1. [Dispatch schedule](https://fixture.invalid/schedule)\n2. Office memo\n\n<img src="https://bad.invalid/remote">'],
  ['business', 'Compare both quotes and prepare the report.', '## Supplier comparison\n\n**North costs $120 less** for the same order. Both quotes include delivery.\n\n| Supplier | Units | Total |\n| --- | ---: | ---: |\n| North | 120 | $1,080 |\n| South | 120 | $1,200 |\n\nConfirm the delivery date before ordering.'],
];

export const sibling=samples.find(([name])=>name==='business')[2];

async function measure(el) {
  return el.evaluate(node=>{
    const first=selector=>node.querySelector(selector);
    const style=getComputedStyle(first('p')??node);
    const heading=first('h1,h2,h3,h4,h5,h6');
    const contrast=el=>{
      if(!el)return null;
      const lum=color=>{
        const rgb=color.match(/[\d.]+/g).slice(0,3).map(x=>Number(x)/255)
          .map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
        return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
      };
      let parent=el;
      while(parent && getComputedStyle(parent).backgroundColor==='rgba(0, 0, 0, 0)')parent=parent.parentElement;
      const fg=lum(getComputedStyle(el).color);
      const bg=lum(parent?getComputedStyle(parent).backgroundColor:getComputedStyle(document.documentElement).getPropertyValue('--pd-bg'));
      return +((Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)).toFixed(2);
    };
    return {contrast:contrast(first('p')),codeContrast:contrast(first('pre code')),font:style.fontSize,line:style.lineHeight,heading:heading?getComputedStyle(heading).fontSize:null,
      table:!!first('table'),columns:node.querySelectorAll('th[scope=col]').length,code:!!first('.ask-code'),
      copy:!!first('.ask-code-copy'),overflow:node.scrollWidth-node.clientWidth,
      unsafe:!!first('img,a,script,iframe'),width:Math.round(node.getBoundingClientRect().width)};
  });
}
export async function responseJourney({page,box,theme,width,path,errs}) {
  const out=[];
  for(const [name,question,answer] of samples){
    await box.fill(question);
    await box.press('Enter');
    await page.waitForFunction(()=>window.fixture.sent);
    await page.locator('.ask-msg-assistant .ask-run-summary').last().waitFor();
    const live=page.locator('.ask-streaming-text').last();
    await page.evaluate(()=>{
      const f=window.fixture;
      const tools=['list_files','search_files','read_file','git_status','read_file','run_command'];
      for(const [i,tool] of tools.entries()){
        f.emit('tool-start',{tool,call_id:'call-'+i});
        f.emit('tool-result',{tool,call_id:'call-'+i,ok:i!==1,summary:'fixture',output:'PRIVATE-RAW'});
      }
    });
    const activity=page.locator('.paige-turn-activity[data-stream=live]');
    await activity.waitFor();
    const activityHeight=Math.ceil((await activity.boundingBox()).height);
    const steps=await activity.locator('li:visible').count();
    const toggle=activity.locator('button[aria-expanded]').first();
    const toggleCount=await toggle.count();
    if(toggleCount){
      assert.match(await toggle.innerText(),/Check details/);
      await toggle.press('Enter');
      assert.equal(await activity.locator('li:visible').count(),6);
      assert.match(await activity.innerText(),/Not confirmed/);
      await toggle.press('Space');
      assert.equal(await activity.locator('li:visible').count(),0);
      assert.equal(await page.evaluate(()=>window.fixture.sentCount),1);
    }
    if(name==='business' && width===1366){
      await page.locator('.ask-left-list').getByText('Other conversation',{exact:true}).click();
      await page.locator('.ask-return-run').waitFor();
      const view=page.locator('.ask-reading .ask-reply').last();
      await view.waitFor();
      await view.getByText("Supplier comparison").waitFor();
      out[0].backgroundTable=!!await view.locator('table').count();
      await page.locator('.ask-return-run').click();
      await activity.waitFor();
    }
    const split=Math.floor(answer.length/2);
    await page.evaluate(text=>window.fixture.emit('delta',{text}),answer.slice(0,split));
    await live.waitFor();
    assert.equal(await live.locator('a,img,button').count(),0);
    await page.evaluate(text=>window.fixture.emit('delta',{text}),answer.slice(split));
    await page.waitForFunction(()=>document.querySelector('.ask-streaming-text')?.innerText?.length>25);
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))));
    await live.filter({hasText:({conversation:'first.',engineering:'boundary.',business:'ordering.',research:'Office memo'})[name]}).waitFor();
    const streaming=await measure(live);
    if(name==='business')await page.screenshot({path:path+'/'+width+'-live.png'});
    await page.evaluate(({question,answer,name})=>{
      const f=window.fixture,c=f.chat;
      const turn_id='fixture-2',gateway=name==='engineering'?'opencode-go':'sovereign',model='fixture-model';
      c.messages.push({role:'user',text:question,turn_id},{role:'assistant',text:answer,turn_id,gateway,model,model_label:'Fixture'});
      c.recorded_turn_ids.push(turn_id);
      const log=(tool,outcome,details={})=>({kind:'tool',tool,outcome,turn_id,gateway,model,actor:'agent',timestamp:1700000000000,summary:'Fixture',details:JSON.stringify(details)});
      c.execution=[log('read_file','ok'),log('search_files','error')];
      if(name==='business')c.execution.push(log('create_word_report','committed_verified',{readback_verified:true,path:'reports/Quote comparison.docx',after_sha256:'a'.repeat(64),report:{title:'Supplier comparison',blocks:[{style:'paragraph',text:'North costs less.'}],sources:[]}}));
      if(name==='research')c.execution.push(log('create_word_report','committed_verified',{readback_verified:false,path:'Unverified.docx',after_sha256:'a'.repeat(64),report:{title:'Draft',blocks:[{style:'paragraph',text:'Draft.'}],sources:[]}}));
      localStorage.setItem('fixture-saved',JSON.stringify(c));
      f.emit('done',{});
    },{question,answer,name});
    await live.waitFor({state:'hidden'});
    const saved=page.locator('.ask-msg-assistant .ask-reply').last();
    await saved.filter({hasText:answer.includes('van')?'last van':answer.split('\n')[0].replace('## ','')}).waitFor();
    const completed=await measure(saved);
    const artifact=page.getByRole('button',{name:/Review Quote comparison/});
    const artifacts=await artifact.count();
    assert.equal(await page.getByRole('button',{name:/Review .*Unverified/}).count(),0);
    const target=name==='business'?artifact:name==='engineering'?saved.locator('pre'):saved;
    await target.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    if(name==='business'){
      await artifact.focus();
      assert.equal(await artifact.evaluate(el=>el===document.activeElement),true);
    }
    await page.waitForFunction(()=>document.querySelector('.ask-transcript .ask-msg-assistant:last-child'));
    const reachable=await target.evaluate(el=>{
      const r=el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
    });
    if(name==='business'||name==='engineering')await page.screenshot({path:path+'/'+width+'-'+name+'.png'});
    await page.reload();
    await saved.waitFor();
    assert.equal(await page.locator('.ask-msg-assistant .ask-reply').count(),2);
    assert.equal(await page.evaluate(()=>window.fixture.sentCount??0),0);
    const reopened=await measure(saved);
    assert.equal(await artifact.count(),artifacts);
    assert.doesNotMatch(await page.locator('body').innerText(),/PRIVATE-RAW/);
    out.push({name,theme,width,steps,reachable,activityHeight,toggleCount,artifacts,streaming,completed,reopened});
    writeFileSync(path+'/'+width+'.json',JSON.stringify(out,null,2));
    await page.evaluate(()=>localStorage.removeItem('fixture-saved'));
    await page.reload();
    await box.waitFor();
    await page.waitForFunction(()=>!document.querySelector('textarea[aria-label="Message Ask PAIGE"]')?.disabled);
  }
  // A model narrative may immediately be followed by another tool. It must
  // remain readable, exactly once, both collapsed and expanded.
  await box.fill('Check the inventory');
  await box.press('Enter');
  await page.waitForFunction(()=>window.fixture.sent);
  await page.locator('.ask-msg-assistant .ask-run-summary').last().waitFor();
  const narrative='I found the inventory. I will check the quantities.';
  await page.evaluate(text=>{
    const f=window.fixture;
    f.emit('delta',{text});
    f.emit('activity',{actor:'agent',timestamp:1700000000000,summary:'Fixture',gateway:'sovereign',model:'fixture-model',details:'{}',kind:'model_turn',tool:'model_round',outcome:'tools_returned'});
    f.emit('tool-start',{tool:'read_file',call_id:'next'});
    f.emit('tool-result',{tool:'read_file',call_id:'next',ok:true,summary:'Fixture'});
  },narrative);
  const current=page.locator('.paige-turn-activity[data-stream=live]');
  await current.waitFor();
  const visibleUpdates=()=>current.locator('.pta-update:visible').filter({hasText:narrative}).count();
  const collapsed=await visibleUpdates();
  const details=current.locator('button[aria-expanded]').first();
  let expanded=0;
  if(await details.count()){
    await details.press('Enter');
    expanded=await visibleUpdates();
    await details.press('Space');
  }
  await page.evaluate(()=>window.fixture.emit('delta',{text:'Here is the code.\n\n```ts\nconst total = 5;'}));
  const reply=page.locator('.ask-streaming-text');
  await reply.waitFor();
  const replying=page.getByRole('status').filter({hasText:'PAIGE is replying'});
  const during=await replying.count();
  await page.evaluate(()=>window.fixture.emit('progress',{summary:'Checking totals'}));
  await page.locator('.ask-run-summary').getByText('Checking totals').waitFor();
  const inPhase=await replying.count();
  await page.evaluate(()=>window.fixture.emit('delta',{text:'\n'}));
  await page.locator('.ask-run-summary').getByText('Checking totals').waitFor({state:'hidden'});
  await page.getByRole('button',{name:'Cancel',exact:true}).last().click();
  await page.waitForFunction(()=>window.fixture.cancelled==='fixture-2');
  await page.locator('.ask-run-summary').getByText('Stopping…').waitFor();
  const stopping=await replying.count();
  const copyWhileStopping=await reply.locator('.ask-code-copy').count();
  const edge={collapsed,expanded,during,inPhase,stopping,copyWhileStopping};
  writeFileSync(path+'/'+width+'-states.json',JSON.stringify(edge,null,2));
  assert.deepEqual(errs,[]);
  for(const row of out){
    const {streaming:s,completed:c,reopened:r}=row;
    assert.deepEqual(r,c);
    for(const k of ['font','line','heading','table','code','columns'])assert.equal(s[k],c[k],row.name+' '+k);
    for(const phase of [s,c,r])assert.ok(!phase.unsafe && phase.overflow<=1);
    for(const phase of [s,c,r]){
      assert.ok(phase.contrast>=4.5 && (phase.codeContrast===null || phase.codeContrast>=4.5));
      assert.ok(parseFloat(phase.line)/parseFloat(phase.font)>=1.5);
    }
    if(width===1366)assert.ok(out[0].backgroundTable);
    assert.ok(row.reachable,row.name+' obscured');
    assert.equal(row.steps,0);
    assert.equal(row.toggleCount,1);
    assert.equal(row.artifacts,Number(row.name==='business'));
    if(row.name==='business')assert.equal(c.columns,3);
    if(row.name==='engineering')assert.ok(c.copy && !s.copy);
  }
  assert.deepEqual(edge,{collapsed:1,expanded:1,during:1,inPhase:0,stopping:0,copyWhileStopping:0});
  console.log('PASS',width,theme,'response journeys',out.length);
}
