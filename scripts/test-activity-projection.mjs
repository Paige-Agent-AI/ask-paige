import assert from "node:assert/strict";
import test from "node:test";
import { interruptedWithoutReply, liveRows, savedRows, notificationWindow, legacyRows } from "../src/ask/activityProjection.ts";

test("legacy fallbacks do not render arbitrary summaries or unknown tool names",()=>{
 const rows=legacyRows([{tool:"PRIVATE",ok:false,summary:"PRIVATE"}]);
 assert.equal(rows[0].state,"Not confirmed");
 assert(!JSON.stringify(rows).includes("PRIVATE"));
});

const packet = {turn_id:"T1", tool:"run_command", call_id:"A", ok:false, summary:"Failed", output:"PRIVATE"};
const event=(kind,tool,outcome,details={})=>({
  turn_id:"T1", kind, tool, outcome, details:JSON.stringify(details), actor:"agent",
  timestamp:1, gateway:"private", model:"test", summary:"PRIVATE"
});
const receipt=(...args)=>({receipt:event(...args)});

test("native interruptions remain visible even if no assistant reply was saved",()=>{
 for(const [tool,outcome,state] of [["task_paused","paused","Paused"],["turn_ended","failed","Failed"],["turn_ended","cancelled","Cancelled"]]){
   const events=[event("tool","read_file","ok"),event("model_turn",tool,outcome)];
   assert.equal(interruptedWithoutReply(events,new Set(["T2"]),"T1"),true);
   assert.equal(interruptedWithoutReply(events,new Set(["T1"]),"T1"),false);
   assert.equal(interruptedWithoutReply(events,new Set(),"T1","T1"),false);
   assert.equal(interruptedWithoutReply(events,new Set(),"T2"),false);
   const rows=savedRows(events,"T1");
   assert.deepEqual(rows.at(-1),{index:1,title:"Work",state,attention:true});
   assert.equal(JSON.stringify(rows).includes("PRIVATE"),false);
 }
});

test("retry is a request, never a success or permission to resume",()=>{
 const retry=event("model_turn","model_recovery","retrying");
 const events=[retry,retry,event("model_turn","turn_ended","ok"),
   event("model_turn","model_round","failed"),event("model_turn","task_paused","cancelled")];
 assert.equal(interruptedWithoutReply(events,new Set(),"T1"),false);
 assert.deepEqual(savedRows(events,"T1").map(x=>x.state),["Retry requested","Retry requested"]);
 assert.deepEqual(liveRows(events.map(receipt=>({receipt})),"T1"),savedRows(events,"T1"));
});
function feed(){
  const window=notificationWindow(), events=[];
  const accept=(report)=>{if(report) events.push({report});};
  return {window,events,start:(changes={})=>accept(window.start({...packet,...changes})),
    result:(changes={})=>accept(window.result({...packet,...changes})),rows:()=>liveRows(events,"T1")};
}
test("only exact notifications coalesce after an identified start",()=>{
 const f=feed();
 f.start();f.result();f.result();
 assert.equal(f.rows().length,1);
 f.result({output:"OTHER"});f.result({ok:true});f.result({ok:true});
 assert.deepEqual(f.rows().map(r=>r.state),["Not confirmed","Not confirmed","Result received"]);
 assert(f.rows().every(r=>r.conflict));
 assert(!JSON.stringify(f.rows()).includes("PRIVATE"));
 f.start({call_id:"B"});f.result({call_id:"B"});
 assert.equal(f.rows().length,4);
});
test("missing start, foreign turns, reused IDs and extra fields never silently coalesce",()=>{
 const f=feed(); f.result();f.result();
 assert.equal(f.rows().length,2);
 f.start({turn_id:"T2"}); f.result({turn_id:"T2"});
 assert.equal(f.rows().length,2);
 const reused=feed();reused.start();reused.result();reused.start();reused.result();reused.result();
 assert.equal(reused.rows().length,4);
 for(const extra of [{call_id:" "},{output:null},{future:true}]){
  const g=feed();g.start(extra);g.result(extra);g.result(extra);
  assert.equal(g.rows().length,3);
 }
});
test("interleaved disconnected and simultaneous starts preserve arrival order",()=>{
 const f=feed();f.start();f.start({call_id:"B"});f.result();f.result({call_id:"B"});
 f.window.clear();f.result();f.result();
 assert.equal(f.rows().length,6);
 const g=feed();g.start();g.start();g.result();g.result();
 assert.equal(g.rows().length,4);
});
test("a result summary cannot impersonate a start and unknown names stay private",()=>{
 const f=feed(); f.start({tool:"PRIVATE"});f.result({tool:"PRIVATE",summary:"Started"});
 assert.equal(f.rows()[0].state,"Not confirmed");
 assert(!JSON.stringify(f.rows()).includes("PRIVATE"));
});
test("ordinary and approval events stay interleaved in one turn",()=>{
 const f=feed();f.start();f.events.push(receipt("approval","write_file","awaiting_review"));
 f.result();assert.deepEqual(f.rows().map(r=>r.state),["Requested","Approval requested","Not confirmed"]);
 assert.deepEqual(liveRows(f.events,"T2"),[]);
});
const verified={path:"PRIVATE",readback_verified:true,after_sha256:"1".repeat(64)};
test("verified saved history has no stale approvals, unsupported successes or leaked paths",()=>{
 const rows=savedRows([event("tool_start","write_file","started"),
 ...["awaiting_review","awaiting_confirmation","confirmed","applying"].map(o=>event("approval","write_file",o)),
 event("tool","write_file","committed_verified",verified)],"T1");
 assert.equal(rows.length,6);assert(!rows.some(r=>r.attention));
 assert.equal(rows.at(-1).state,"Saved and checked");
 assert(!JSON.stringify(rows).includes("PRIVATE"));
 for(const e of [event("tool","write_file","committed_verified",{...verified,outcome:"declined"}),
   event("tool","write_file","committed_verified",{...verified,readback_verified:false}),
   event("tool","write_file","committed_verified",{}), event("tool_start","read_file","already_applied"),
   event("recovery","read_file","target_verified",verified)])
   assert.equal(savedRows([e],"T1")[0].state,"Unconfirmed");
});
test("after restart preserve repeated effects and distinguish target check from a new write",()=>{
 const e=event("tool","create_excel_workbook","target_verified",verified);
 const trace=[event("model_turn","task_paused","paused"),e,e,{...e,turn_id:"T2"}];
 assert.deepEqual(savedRows(JSON.parse(JSON.stringify(trace)),"T1").map(r=>r.state),["Paused","Target verified","Target verified"]);
 assert.deepEqual(savedRows(trace,""),[]);
});
test("partial, timed out, cancelled and redacted results stay distinct from a clean command",()=>{
 const data={exit_code:0,timed_out:false,cancelled:false,output_complete:true,output_redacted:false,killed:false};
 const cmd=extra=>event("tool","run_command","ok",{...data,...extra});
 const trace=[event("tool","read_file","ok",{complete:false}),cmd({}),cmd({timed_out:true}),
   cmd({cancelled:true}),cmd({truncated:true}),cmd({redacted:true}),event("workflow","final_answer","test_failed")];
 assert.deepEqual(savedRows(trace,"T1").map(r=>r.state),
  ["Partial read","Exit code 0","Timed out","Cancelled","Exit unconfirmed","Exit unconfirmed","Test failed"]);
});
test("native exit metadata, saved artefacts and contradictory recovery",()=>{
 const clean={exit_code:1,timed_out:false,cancelled:false,killed:false,output_complete:true,output_redacted:false};
 const status=extra=>savedRows([event("tool","run_command","ok",{...clean,...extra})],"T1")[0].state;
 assert.equal(status({}),"Exit code 1");
 for(const extra of [{output_redacted:true},{output_complete:false},{killed:true},{output_complete:null},{ok:false}]){
  assert.equal(status({...extra,truncated:false,exit_code:0}),"Exit unconfirmed");
 }
 for(const extra of [{ok:false},{cancelled:true},{status:"denied"},{success:false}]){
  assert.equal(savedRows([event("tool","create_word_report","target_verified",{...verified,...extra})],"T1")[0].state,"Unconfirmed");
 }
});
test("answer alone produces no activity and a research read cannot be a saved plan",()=>{
 assert.deepEqual(savedRows([event("workflow","final_answer","complete")],"T1"),[]);
 assert.deepEqual(savedRows(["submit_workbench_plan","read_official_source"].map(t=>event("plan",t,"ok")),"T1")
   .map(r=>r.state),["Plan saved","Result received"]);
});
