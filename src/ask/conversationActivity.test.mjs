import test from "node:test";
import assert from "node:assert/strict";
import {projectActivity as project, composerState, stillCurrent} from "./conversationActivity.ts";
const a=Object.freeze({tenant:"org",actor:"owner",chat_id:"a",turn_id:"turn",attempt:"1",work_id:"work",
  workspace:"project-a",grant:"epoch-1",mode:"build",pin:"auto",route:"sovereign",model:"model",session:"s"});
const b={...a,chat_id:"b",turn_id:"turn-b",workspace:"project-b",grant:"epoch-b"};
function request(key, phase="approval") {
  const scope=id=>({key,id});
  return {key, phase, revision:8, ticket:scope("review"), checkpoint:scope("pause"),
    receipts:[scope("read"),scope("second-read")],cancel:scope("stop")};
}
test("two chat projections stay distinct, drafts and switching independent",()=>{
  const active=request(a,"active");
  const waiting=request(b,"queued");
  assert.equal(project(a,active).label,"Working");
  assert.equal(project(b,waiting).label,"Queued for capacity");
  const states=new Map([["a",active],["b",null]]);
  assert.equal(composerState(a,states.get("a")).needsTurnResolution,true);
  assert.deepEqual(composerState(b,states.get("b")),{
    draftBlockedByActivity:false,switchBlockedByActivity:false,needsTurnResolution:false});
  assert.equal(composerState(b,undefined).needsTurnResolution,true);
  assert.equal(composerState(b,active).needsTurnResolution,true);
  assert.equal(composerState(b,waiting).needsTurnResolution,true);
  assert.equal(composerState(b,request(b,"complete")).needsTurnResolution,false);
});
for (const field of Object.keys(a)) {
  test("reject foreign "+field+" despite matching action ids",()=>{
    const foreign={...a,[field]:"other"};
    const source=request(a), bad=request(foreign);
    const v=project(a,source);
    assert.equal(project(a,bad),null);
    for(const intent of [v.stop,v.review,...v.visible]) {
      assert.equal(stillCurrent(intent,source),true);
      assert.equal(stillCurrent(intent,bad),false);
    }
    const mixed=project(a,{...bad,key:a});
    assert.deepEqual(mixed.visible,[]);
    assert.equal(mixed.review,undefined);
    assert.equal(mixed.stop,undefined);
    assert.equal(mixed.incomplete,true);
    assert.equal(project(a,{...bad,key:a,phase:"paused"}).recover,undefined);
  });
}
test("stale approvals, cancelled requests, old checkpoints, changed revisions",()=>{
  const snapshot=request(a), view=project(a,snapshot);
  assert.equal(stillCurrent(view.review,{...snapshot,revision:9}),false);
  assert.equal(stillCurrent(view.review,{...snapshot,ticket:{key:a,id:"new"}}),false);
  assert.equal(stillCurrent(view.review,request(a,"active")),false);
  for(const phase of ["stopping","cancelled","complete","recovering","failed","interrupted","paused"]){
    assert.equal(stillCurrent(view.stop,request(a,phase)),false);
  }
  const recovery=project(a,request(a,"interrupted")).recover;
  assert.equal(stillCurrent(recovery,undefined),false);
  assert.equal(stillCurrent(recovery,request(a,"recovering")),false);
  assert.equal(stillCurrent(recovery,request(a,"interrupted")),true);
});
test("malformed snapshots, unknown status and duplicate evidence cannot create controls",()=>{
  const raw=request(a);
  assert.equal(project(a,{...raw,phase:"invented"}),null);
  assert.equal(project(a,{...raw,revision:NaN}),null);
  assert.equal(project({...a,grant:""},raw),null);
  const v=project(a,{...raw,key:{...a,secret:"never"},receipts:[...raw.receipts,raw.receipts[0],{key:b,id:"foreign"}]});
  assert.equal(JSON.stringify(v).includes("never"),false);
  assert.deepEqual(v.visible.map(r=>r.id),["read","second-read"]);
  assert.equal(v.incomplete,true);
  assert.ok(Object.isFrozen(v.review.key));
});
test("settled snapshot from another binding is unresolved even in the same chat",()=>{
  for(const field of Object.keys(a)){
    const foreign={...a,[field]:"foreign"};
    assert.equal(composerState(a,request(foreign,"complete")).needsTurnResolution,true);
  }
  assert.equal(composerState({...a,grant:""},request(a,"complete")).needsTurnResolution,true);
  assert.equal(composerState(a,request(a,"complete")).needsTurnResolution,false);
});
test("queued withdrawal cannot become active cancellation with identical IDs and revision",()=>{
  const queued=request(a,"queued"), active=request(a,"active");
  assert.equal(stillCurrent(project(a,queued).stop,active),false);
  assert.equal(stillCurrent(project(a,active).stop,queued),false);
  assert.equal(stillCurrent(project(a,queued).stop,queued),true);
});
test("missing and malformed receipt collections never expose actions",()=>{
  for (const receipts of [undefined,null,false,{},"not an array",17]) {
    const bad={...request(a),receipts};
    assert.equal(project(a,bad),null);
    assert.equal(stillCurrent(project(a,request(a)).review,bad),false);
    assert.equal(composerState(a,bad).needsTurnResolution,true);
  }
  assert.equal(project(a,{...request(a),phase:["approval"]}),null);
  assert.equal(stillCurrent(null,request(a)),false);
});
test("known idle chat requires only trusted tenant, actor and chat; no fictional turn",()=>{
  const chat={tenant:a.tenant,actor:a.actor,chat_id:a.chat_id};
  assert.equal(composerState(chat,null).needsTurnResolution,false);
  for(const field of Object.keys(chat)) assert.equal(composerState({...chat,[field]:""},null).needsTurnResolution,true);
  assert.equal(composerState(chat,undefined).needsTurnResolution,true);
  assert.equal(composerState(chat,request(a,"complete")).needsTurnResolution,true);
});
