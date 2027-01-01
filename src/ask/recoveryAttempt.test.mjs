// ANT-195, reusing the durable turn on resume. The native handler must recheck after IPC.
import test from 'node:test';
import assert from 'node:assert/strict';
import { projectActivity, stillCurrent, composerState } from './conversationActivity.ts';
const original = Object.freeze({
  tenant:'org',actor:'owner',chat_id:'a',work_id:'task',turn_id:'persistent',
  attempt:'before',workspace:'root-a',grant:'epoch',mode:'build',
  pin:'manual',route:'openrouter-direct',model:'openrouter/free',session:'one'
});
const resumed = {...original,attempt:'after'};
const other = {...original,chat_id:'b',work_id:'second',workspace:'root-b',session:'two'};
function sample(key,phase) {
  const link = id => ({key,id});
  return {key,revision:1,phase,ticket:link('review'),cancel:link('stop'),
    checkpoint:link('saved'),receipts:[link('receipt')]};
}
for (const [phase,action] of [['approval','review'],['active','stop'],['interrupted','recover'],['approval','visible']]) {
  test('restart reuses turn, revision and names but rejects old '+action, () => {
    const read = key => {
      const row = projectActivity(key,sample(key,phase));
      return action==='visible' ? row.visible[0] : row[action];
    };
    const prior = read(original);
    assert.ok(prior);
    assert.equal(stillCurrent(prior,sample(resumed,phase)),false);
    assert.equal(stillCurrent(prior,sample(other,phase)),false);
    assert.equal(stillCurrent(read(resumed),sample(resumed,phase)),true);
    assert.equal(stillCurrent(read(other),sample(other,phase)),true);
  });
}
test('recovery never borrows an unrelated foreground or prior provider grant', () => {
  const old = sample(original,'interrupted');
  const recovery = projectActivity(original,old).recover;
  for (const change of [{session:'fresh'}, {grant:'revoked'}, {workspace:'root-b'},
    {route:'sovereign',model:'fixture',pin:'auto'}, {attempt:'after'}]) {
    const next = {...original,...change};
    assert.equal(stillCurrent(recovery,sample(next,'interrupted')),false);
    const mixed = projectActivity(next,{...sample(next,'paused'),checkpoint:old.checkpoint});
    assert.equal(mixed.recover,undefined);
    assert.equal(composerState(next,old).needsTurnResolution,true);
  }
  const chat = {tenant:other.tenant,actor:other.actor,chat_id:other.chat_id};
  assert.equal(composerState(chat,null).needsTurnResolution,false);
  assert.equal(composerState(chat,undefined).needsTurnResolution,true);
});
test('newer cancellation supersedes stale intents while always allowing unrelated drafts', () => {
  const start = sample(resumed,'active');
  const stop = projectActivity(resumed,start).stop;
  assert.ok(stop);
  assert.equal(stillCurrent(stop,{...start,revision:2}),false);
  for(const phase of ['stopping','paused','cancelled','failed','complete']) {
    const now = sample(resumed,phase);
    assert.equal(stillCurrent(stop,now),false);
    const state = composerState(other,now);
    assert.deepEqual(state,{draftBlockedByActivity:false,switchBlockedByActivity:false,needsTurnResolution:true});
  }
});
