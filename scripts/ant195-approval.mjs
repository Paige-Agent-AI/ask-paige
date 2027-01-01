import assert from 'node:assert/strict';

export async function approvalJourney({page,box,width,drafts,errs}){
  const status=page.locator('.ask-return-run');
  const show=page.getByRole('button',{name:'Show conversations'});
  const enter=async()=>{
    if(await show.isVisible())await show.click();
    await page.locator('.ask-left-list').getByText('Other conversation',{exact:true}).click();
    await status.waitFor();
  };
  const note=async (kind,outcome,attempt='attempt-a')=>page.evaluate(({kind,outcome,attempt})=>{
    window.fixture.emit('activity',{attempt,kind,outcome,actor:'agent',timestamp:1700000000000,
      gateway:'sovereign',model:'fixture-model',tool:kind==='approval'?'git_fetch':'specialist',
      summary:kind==='approval'?'Review fetch':'Checking evidence',details:JSON.stringify({review_id:'review-a',call_id:'call-a'})});
  },{kind,outcome,attempt});
  await box.fill('Inspect the fictional repository');await box.press('Enter');
  await page.waitForFunction(()=>window.fixture.sent);
  await enter();
  const draft=page.getByRole('textbox',{name:'Draft a reply'});
  await page.waitForFunction(()=>!document.querySelector('.ask-reading-draft textarea')?.readOnly);
  await draft.fill('Private B draft');
  await note('approval','awaiting_review');
  await status.filter({hasText:/Needs approval|Review request/}).waitFor();
  await note('approval','review_closed','stale');
  await note('handoff','started');
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
  assert.match(await status.innerText(),/Needs approval|Review request/,'Pending review vanished after another activity');
  assert.equal(await draft.inputValue(),'Private B draft');
  await status.press('Enter');
  const confirm=page.getByRole('button',{name:'Open Windows confirmation'});
  await confirm.waitFor();
  assert.equal(await page.evaluate(()=>window.fixture.opened),undefined);
  await note('approval','review_closed');
  await confirm.waitFor({state:'hidden'});
  const close=page.getByRole('button',{name:'Close Workbench',exact:true});
  if(await close.isVisible())await close.click();
  await page.getByRole('button',{name:'Cancel',exact:true}).last().click();
  await page.waitForFunction(()=>!!window.fixture.stopTarget);
  assert.deepEqual(await page.evaluate(()=>window.fixture.stopTarget),['fixture-2','attempt-a']);
  await page.evaluate(()=>window.fixture.emit('done',{attempt:'stale',status:'cancelled'}));
  await page.locator('.ask-run-summary').getByText('Stopping…').waitFor();
  await page.evaluate(()=>window.fixture.emit('done',{attempt:'attempt-a',status:'cancelled'}));
  await page.waitForFunction(()=>!document.querySelector('textarea[aria-label="Message Ask PAIGE"]')?.disabled);
  assert.deepEqual(await page.evaluate(()=>[window.fixture.sentCount,!!window.fixture.opened]),[1,false]);
  assert.equal(drafts.get('demo-2')?.body,'Private B draft');
  if(await show.isVisible())await show.click();
  await page.locator('.ask-left-list').getByText('Other conversation',{exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('textarea[aria-label="Message Ask PAIGE"]')?.value==='Private B draft');
  assert.deepEqual(errs,[]);
  console.log('PASS',width,'approval interruption, scoped cancellation, stale settlement ignored, B retained');
}
