// Same-conversation controls. Run beside the existing render harness.
import './render.test.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isDeepStrictEqual as same} from 'node:util';
const {ConversationActivity}=await import('./ConversationActivityRow.tsx');
const parent={tenant:'t',actor:'paige',chat_id:'chat',work_id:'work',turn_id:'history',
  attempt:'p',workspace:'root',grant:'g1',mode:'build',pin:'manual',route:'openrouter-direct',model:'openrouter/free',session:'one'};
const child={...parent,actor:'specialist',attempt:'s',session:'two'};
function snapshot(key,phase='approval'){
  const bound=id=>({id,key});
  return {key,revision:3,phase,ticket:bound('review'),cancel:bound('stop'),receipts:[bound('proof')],checkpoint:bound('checkpoint')};
}
function controls(initial,live){
  const sent=[],stale=[],lookups=[];
  const latest=key=>{
    lookups.push(key);
    // A chat-only query returns the primary conversation, never its specialist.
    return live.find(x=>typeof key==='string'?x.key.chat_id===key:
      x.key.chat_id===key.chat_id&&x.key.work_id===key.work_id&&x.key.actor===key.actor);
  };
  const row=ConversationActivity({expected:initial.key,title:initial.key.actor,snapshot:initial,latest,
    onStale:key=>stale.push(key),onReviewRequest:i=>sent.push(i)});
  const buttons=[];
  function walk(v){
    if(Array.isArray(v))return v.forEach(walk);
    if(!v?.props)return;
    if(v.props.onClick)buttons.push(v.props);
    walk(v.props.children);
  }
  walk(row);
  return {sent,stale,lookups,buttons,click:label=>{
    const match=buttons.filter(b=>b['aria-label'].startsWith(label+' — '));
    assert.equal(match.length,1);
    match[0].onClick();
  }};
}
for(const [phase,label,action] of [['approval','Review request','review'],['active','Cancel','cancel'],
  ['paused','Review saved work','recover'],['complete','View evidence (1)','inspect'],['queued','Withdraw','cancel']]){
  test(label+' addresses the selected specialist sharing the parent chat',()=>{
    const current=[snapshot(parent,phase),snapshot(child,phase)];
    const c=controls(current[1],current);
    c.click(label);
    assert.deepEqual(c.sent.map(x=>[x.action,x.key]),[[action,child]]);
    assert.deepEqual(c.stale,[]);
    assert.ok(Object.isFrozen(c.lookups[0]));
  });
}
for(const change of [{attempt:'new'},{grant:'revoked'},{tenant:'neighbor'},{workspace:'foreign'},
 {actor:'other'},{session:'replaced'},{route:'other'},{work_id:'neighbor'},{chat_id:'another'}]){
  test('late approval scoped to stale row after '+Object.keys(change)[0]+' change',()=>{
    const live=[snapshot(parent),snapshot(child)];
    const c=controls(live[1],live);
    live[1]=snapshot({...child,...change});
    c.click('Review request');
    assert.equal(c.sent.length,0);
    assert.deepEqual(c.stale,[child]);
  });
}
test('late Stop and late approval after withdrawal do not reach a successor',()=>{
  for(const newPhase of ['stopping','cancelled','complete','failed','interrupted']){
    const live=[snapshot(child)];
    const c=controls(live[0],live);
    live[0]=snapshot(child,newPhase);
    c.click('Cancel');c.click('Review request');
    assert.deepEqual(c.sent,[]);
    assert.equal(c.stale.length,2);
    assert.ok(c.stale.every(key=>same(key,child)));
  }
});
test('current grant with withdrawn ticket and mismatched control links has no effect',()=>{
  const live=[snapshot(child)];
  const c=controls(live[0],live);
  live[0]={...live[0],ticket:undefined,cancel:{key:parent,id:'stop'}};
  c.click('Review request');c.click('Cancel');
  assert.deepEqual(c.sent,[]);
  assert.equal(c.stale.length,2);
});
