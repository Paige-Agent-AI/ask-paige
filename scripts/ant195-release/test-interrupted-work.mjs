// Offline controls for the test reader only. No UI, permission, or model acceptance.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {interruptedBook,verifyInterruptedBook,verifyWorkOriginals,verifyWorkWindows,verifyConversation,workOptIn} from './interrupted-work.mjs'

test('The opt-in paused scenario cannot be retrofitted into a later process',()=>{
  assert.equal(workOptIn(['RC23','image','--interrupted-work']),true)
  assert.equal(workOptIn(['RC23','image']),false)
  assert.throws(()=>workOptIn(['RC25c','image','label','migration','--interrupted-work']))
})

test('Paused checkpoint, history and effect markers survive unchanged',()=>{
  const original=interruptedBook('A','marker')
  const verify=b=>verifyInterruptedBook(b,'A','marker')
  verify(original)
  for (const change of [
    b=>b.active_id='chat-403',
    b=>delete b.checkpoints['chat-403'],
    b=>b.checkpoints['chat-403'].rounds++,
    b=>b.checkpoints['chat-403'].verified_effects.push('unexpected'),
    b=>b.checkpoints['chat-403'].workspace_access[1]=true,
    b=>b.chats[2].execution.push(b.chats[2].execution[0]),
    b=>b.chats[2].execution[0].outcome='complete',
    b=>b.chats[0].project_roots[0]='B',
    b=>b.chats[2].messages[0].text='wrong'
  ]){
    const copy=structuredClone(original)
    change(copy)
    assert.throws(()=>verify(copy))
  }
  verify(original)
})

test('A transition with mismatched Work evidence cannot be called a clean recovery',()=>{
  const phases=['migration','reopen'].map((phase,i)=>({phase,start:i*100+1,end:i*100+99,exe:phase+'.exe'}))
  const document=(name,id)=>'16 document '+name+' · Ask PAIGE Value: http://tauri.localhost/#workspace/chat/chat-'+id+' ID: RootWebArea'
  const screen=(name,id)=>[document(name,id),'8 pane '+name+' · Ask PAIGE',
    '10 pane (region) '+name+' · Ask PAIGE - Web content','42 text (heading) '+name+' Description: '+name]
  const project=p=>'73 button '+p+' ▾ Description: Execution environment and project for this conversation'
  const dispatch='72 text Review the winter dispatch list'
  const start=[...screen('North route',401),dispatch,project('▦ WinterOffice')]
  const south=[...screen('South route',402),project('◇ No project')]
  for (const [title,rows] of [['North route', start],['South route', south]]) {
    const check=s=>verifyConversation(s,title,'migration','now')
    check(rows)
    for (const i of [1,2,3,rows.length-1]) {
      const stale=[...rows]
      stale[i]=taskRow(i)
      assert.throws(()=>check(stale))
      assert.throws(()=>check([...rows,stale[i]]))
    }
    function taskRow(i) {
      return i<=3 ? screen('Winter inventory',403)[i] : project('▦ StudyRepo')
    }
  }
  const task=[...screen('Winter inventory',403),'104 text Outline the winter inventory review.','105 text Task needs attention',
    '106 text Fictional interruption before dispatch. No action ran.','107 button (disabled) Resume task',project('◇ No project')]
  const panel='124 pane (tab panel) Activity ID: workbench-view-Activity'
  const observations=phases.flatMap(p=>[start,task,[...task,'111 button View activity','125 list item Checkpoint saved',panel],
    [...start,panel,'142 text No recorded activity for this conversation.']].map((rows,i)=>({
      app:'process:'+p.exe,when:new Date(p.start+i).toISOString(),rows:[...rows]
    })))
  const verify=s=>verifyWorkWindows(s,phases)
  const viaPanel=structuredClone(observations)
  for (const i of [2,3,6,7]) viaPanel[i].rows[0]=viaPanel[i].rows[0].replace(' ID:', '/activity ID:')
  const changes=structuredClone(viaPanel[1])
  changes.when=new Date(phases[0].start+2).toISOString()
  changes.rows[0]=changes.rows[0].replace(' ID:', '/changes ID:')
  changes.rows.push('117 pane (tab panel) Changes ID: workbench-view-Changes')
  for (const i of [2,3]) viaPanel[i].when=new Date(phases[0].start+i+1).toISOString()
  viaPanel.splice(2,0,changes)
  verify(viaPanel)
  for (const mutate of [
    x=>x[2].rows.pop(), x=>x[2].rows.push(panel), x=>x[3].rows[1]=start[1],
    x=>x[3].rows[2]=start[2], x=>x[3].rows[3]=start[3],
    ...['/changes','/activity/extra','/terminal','/activity?other','/activity#relay'].map(path=>
      x=>x[3].rows[0]=x[3].rows[0].replace('/activity',path)),
    x=>x[3].rows[0]=x[3].rows[0].replace('403','401'),
    x=>x[4].rows[0]=x[4].rows[0].replace('localhost','external.invalid')
  ]) {
    const altered=structuredClone(viaPanel)
    mutate(altered)
    assert.throws(()=>verify(altered))
  }
  verify(observations)
  for(const change of [
    s=>s[2].rows.push('143 pane (tab panel) Changes ID: workbench-view-Changes'),
    s=>s[3].rows[6]='124 pane (tab panel) Changes ID: workbench-view-Activity',
    s=>s[6].rows.push('124 pane (tab panel) Activity ID: workbench-view-Activity'),
    s=>s[7].rows[6]='124 text Activity ID: workbench-view-Activity',
    s=>s[0].rows.splice(4,1), s=>s[3].rows.splice(5,1),
    s=>s[1].rows.push(start[5]), s=>s[6].rows[7]=start[5],
    s=>s[2].rows.splice(-2,1), s=>s[6].rows.push('117 list item Checkpoint saved'),
    s=>s[1].rows=[...s[2].rows], s=>s[5].rows=[...s[6].rows],
    s=>s[3].rows.push('117 list item Checkpoint saved'),
    s=>s.splice(2,0,{...s[0],when:new Date(3).toISOString()},...s.splice(2,2).map(
      (row,i)=>({...row,when:new Date(i+4).toISOString()}))),
    s=>s.push({...s[4],when:new Date(105).toISOString()}),
    s=>s.push({...s[6],when:new Date(105).toISOString()}),
    s=>s.pop(),s=>s.splice(1,1),s=>s[2].rows.pop(),
    s=>s[3].rows.push('Task needs attention'),s=>s[4].when=s[3].when,
    s=>s[5].rows.push('29 button Resume task'),s=>s[6].app=s[2].app,
    s=>s[7].rows.push(document('Winter inventory',403)),
    s=>s[3].rows[1]=task[1],s=>s[7].rows[2]=task[2],s=>s[5].rows[3]=start[3],
    s=>s[5].rows.splice(4,1),s=>s[6].rows.push('142 text No recorded activity for this conversation.'),
    s=>s[2].rows.push('119 button (focused) Resume task'),
    s=>s[1].rows.splice(1,1),s=>s[5].rows.push(start[3]),
    s=>s[2].rows.push('35 text (heading) North route Description: North route'),
    s=>s[1].rows.push('204 button Resume task ID: next'),
    s=>s[2].rows.push('205 text (heading) North route'),
    s=>s[6].rows.push('222 text Review the winter dispatch list'),
    s=>s[1].rows.push('8 pane North route · Ask PAIGE ID: old'),
    s=>s[2].rows.push('10 pane (region) North route · Ask PAIGE - Web content ID: old')
  ]){
    const bad=structuredClone(observations)
    change(bad)
    assert.throws(()=>verify(bad))
  }
  verify(observations)
})

test('Interrupted Work retains every original sample in exact numbered order',()=>{
  const bytes=o=>Buffer.from(JSON.stringify(o))
  const samples=[0,1,2].map(i=>({app:'process:fixture',when:new Date(i).toISOString(),rows:['row '+i]}))
  const raw=samples.map(bytes)
  const names=['work-00.json','work-01.json','work-02.json']
  const check=(aggregate=bytes(samples),entries=names,files=raw)=>
    verifyWorkOriginals(aggregate,entries,name=>files[names.indexOf(name)])
  assert.deepEqual(check(undefined,['work.json','other.json',...names.toReversed()]),samples)
  assert.deepEqual(check(bytes(samples.slice(0,2)),names.slice(0,2)),samples.slice(0,2))
  assert.throws(()=>check(bytes([samples[0],samples[2]])))
  assert.throws(()=>check(bytes(samples.slice(0,2))))
  assert.throws(()=>check(bytes(samples.toReversed())))
  assert.throws(()=>check(undefined,[]))
  assert.throws(()=>check(undefined,[names[0],names[2]]))
  assert.throws(()=>check(undefined,names.slice(0,2)))
  for (const alias of ['work-01.json','work-1.json','Work-01.JSON','work-bad.json','work-001.json']) {
    assert.throws(()=>check(undefined,[...names,alias]))
  }
  assert.throws(()=>check(undefined,undefined,raw.toReversed()))
  assert.throws(()=>check(undefined,undefined,[raw[0],Buffer.from('{}'),raw[2]]))
  for (const invalid of ['{', '{}', '{"app":"test","when":"now","rows":[42]}',
    '{"app":"test","app":"test","when":"now","rows":["text"]}']) {
    assert.throws(()=>check(Buffer.from('['+invalid+']'),[names[0]],[Buffer.from(invalid)]))
  }
  assert.deepEqual(check(),samples)
})
