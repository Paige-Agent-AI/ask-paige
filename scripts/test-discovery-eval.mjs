import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import {prepareDiscovery,assessDiscovery,comparisonPrompt,assessComparison,
  matchedPrompt,assessMatchedDiscovery} from "./eval-paige-routing.mjs";

test("comparison grader needs round-trip evidence on one route, not a plausible reply",()=>{
  const meta={turn_id:"one",gateway:"test-harness",model:"fixture"};
  const event=(kind,tool,outcome,timestamp,data={})=>({...meta,actor:"agent",kind,tool,outcome,timestamp,details:JSON.stringify(
    tool==="model_round"?{reported_model:"fixture",returned_tool_calls:outcome==="answered"?0:1,
      finish_reason:outcome==="answered"?"stop":"tool_calls"}:data)});
  const page=(source_id,url,retrieval_url,excerpt)=>({source_id,source:{url},retrieval_url,
    excerpt,excerpt_sha256:createHash("sha256").update(excerpt).digest("hex"),
    untrusted_data:true,truncated:true,retrieved_at_ms:4});
  const pair={...page("rust-tests","https://doc.rust-lang.org/book/ch11-01-writing-tests.html",
    "https://raw.githubusercontent.com/rust-lang/book/main/src/ch11-01-writing-tests.md","#[test]"),
    comparison_source:page("node-24-tests","https://nodejs.org/docs/latest-v24.x/api/test.html",
      "https://raw.githubusercontent.com/nodejs/node/v24.x/doc/api/test.md","node:test")};
  const chat={messages:[{role:"user",text:comparisonPrompt,turn_id:"one"},
    {...meta,role:"assistant",text:"Partial. #[test] [rust-tests] vs node:test [node-24-tests]"}],
    execution:[event("model_turn","select_model","selected",1),
      event("model_turn","model_round","tools_returned",2),
      event("tool_start","read_official_source","started",3,{call_id:"one"}),
      event("plan","read_official_source","ok",5,pair),
      event("model_turn","model_round","answered",6),
      event("model_turn","final_answer","complete",7)]};
  const check = c=>assessComparison({chats:[c]},"one",meta.gateway,meta.model);
  assert.equal(check(chat).matched,true);
  assert.equal(check(chat).independent_review,"required");
  const swapped=structuredClone(chat);
  [swapped.execution[1].details,swapped.execution[4].details]=[chat.execution[4].details,chat.execution[1].details];
  assert.equal(check(swapped).matched,false);
  for (const change of [c=>c.execution.splice(1,1), c=>c.execution[2].model="other",
      c=>c.execution[3].turn_id="elsewhere", c=>c.execution[4].gateway="other",
      c=>c.execution[1].details="{}", c=>c.execution[1].details=JSON.stringify({reported_model:"other",returned_tool_calls:1}),
      c=>c.execution[3].details=JSON.stringify({...pair,excerpt:"#[test] changed"}),
      c=>c.execution[3].details=JSON.stringify({...pair,comparison_source:pair}),
      c=>c.execution[3].details=JSON.stringify({...pair,retrieved_at_ms:1}),
      c=>c.execution[3].details=JSON.stringify({...pair,retrieval_url:"https://example.invalid"}),
      c=>c.messages[1].text=c.messages[1].text.replace("Partial","Full"),
      c=>c.execution[5].outcome="error"]) {
    const copy=structuredClone(chat);
    change(copy);
    assert.equal(check(copy).matched,false);
  }
});

test("discovery grader rejects missing, unrelated and incomplete evidence (synthetic receipts)", t=>{
  const dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(),"paige-discovery-eval-"));
  t.after(()=>dir.remove());
  const key = prepareDiscovery(path.join(dir.path,"fictional"));
  const {project,code,sha256,target,prompt} = key;
  assert.equal(fs.readdirSync(path.join(project,"a-archive")).length,1001);
  assert.throws(()=>prepareDiscovery(project),{code:"EEXIST"});
  assert.ok(!prompt.includes(code) && !prompt.includes(target));
  const content=fs.readFileSync(path.join(project,target),"utf8");
  const meta={gateway:"test-harness",model:"fixture",turn_id:"turn"};
  const event=(tool,outcome,data={},kind="model_turn")=>({
    ...meta,tool,outcome,kind,actor:"agent",details:JSON.stringify(
      tool==="model_round"?{reported_model:"fixture",returned_tool_calls:outcome==="answered"?0:1,
        finish_reason:outcome==="answered"?"stop":"tool_calls"}:data)
  });
  const execution = [
    event("select_model","selected"),event("model_round","tools_returned"),
    event("search_files","started",{call_id:"one"},"tool_start"),
    event("search_files","ok",{files:[{rel_path:target,sha256,lines:[2]}]},"tool"),
    event("model_round","tools_returned"),
    event("read_file","started",{call_id:"two"},"tool_start"),
    event("read_file","ok",{path:target,content,sha256,complete:true,offset_bytes:0},"tool"),
    event("model_round","answered"),event("final_answer","complete")
  ];
  const chat={project_roots:[project],execution,messages:[
    {role:"user",turn_id:"turn",text:prompt},{...meta,role:"assistant",text:code}
  ]};
  const grade=c=>assessDiscovery(key,{chats:[c]},"turn",meta.gateway,meta.model);
  assert.equal(grade(chat).matched,true);
  for(const [details,identity] of [[{},"unknown"],[{reported_model:"other",returned_tool_calls:1},"unreconciled"],
      [{reported_model:"fixture",returned_tool_calls:0},"exact"]]){
    const copy=structuredClone(chat);
    copy.execution[1].details=JSON.stringify(details);
    assert.equal(grade(copy).matched,false);
    assert.equal(grade(copy).observed.identity,identity);
  }
  for(const mutate of [
    c=>c.execution.splice(2,2),c=>c.execution.splice(4,1),
    c=>c.execution[3].gateway="sovereign", c=>c.execution[6].model="unexpected",
    c=>c.execution[6].details=JSON.stringify({...JSON.parse(execution[6].details),complete:false}),
    c=>c.execution[6].details=JSON.stringify({...JSON.parse(execution[6].details),sha256:"wrong"}),
    c=>c.execution[5].details=c.execution[2].details,
    c=>c.execution[6].outcome="denied",c=>c.messages[1].text="guess",
    c=>c.execution.splice(6,0,event("write_file","ok",{},"tool"))
  ]){
    const changed=structuredClone(chat);
    mutate(changed);
    assert.equal(grade(changed).matched,false);
  }
  assert.throws(()=>grade({...chat,project_roots:[dir.path]}),/project mismatch/);
  // Same fixture, two independently executed read sequences after an existing conversation.
  const sequence = (turn_id,base)=>{
    const events=structuredClone(execution);
    const bytes=Buffer.byteLength(content);
    events[6].details=JSON.stringify({...JSON.parse(events[6].details),total_bytes:bytes,
      delivered_bytes:bytes,next_offset_bytes:null});
    events.splice(2,0,event("list_files","started",{call_id:"list"},"tool_start"),
      event("list_files","ok",{files:[{rel_path:target,size:bytes}]},"tool"),
      event("model_round","tools_returned"));
    return events.map((e,i)=>({...e,turn_id,timestamp:base+i}));
  };
  const messages=turn_id=>[{role:"user",turn_id,text:matchedPrompt},
    {...meta,role:"assistant",turn_id,text:code+" "+target+" Validate meal counts before export."}];
  const paired={project_roots:[project],messages:[...chat.messages,...messages("p"),...messages("b")],
    execution:[...execution,...sequence("p",10),...sequence("b",40)]};
  const assess=(chats,p="p",b="b")=>assessMatchedDiscovery(key,{chats},p,b,meta.gateway,meta.model).read_trace_match;
  assert.equal(assess([paired]),true);
  const fresh = {...paired,messages:paired.messages.slice(2),execution:paired.execution.slice(execution.length)};
  assert.equal(assess([fresh]),true);
  const overlap=structuredClone(fresh);
  for (const turn of ["p","b"]) {
    const log=overlap.execution;
    const read=log.findIndex(e=>e.turn_id===turn && e.tool==="read_file" && e.kind==="tool_start");
    const another=structuredClone(log[read]);
    another.details=JSON.stringify({call_id:"late"});
    log.splice(read+1,0,structuredClone(log[read-1]));
    log.splice(read+3,0,another,structuredClone(log[read+2]));
    log.forEach((e,i)=>e.timestamp=i+1);
  }
  assert.equal(assess([overlap]),false);
  assert.throws(()=>assess([{...fresh,project_roots:[dir.path]}]),/project mismatch/);
  assert.equal(assess([{...fresh,execution:fresh.execution.filter(e=>e.turn_id==="p")}]),false);
  assert.equal(assess([paired],"b","p"),false);
  assert.throws(()=>assess([paired],"p","p"),/distinct/);
  const half=id=>({...paired,messages:paired.messages.filter(m=>m.turn_id===id),
    execution:paired.execution.filter(e=>e.turn_id===id)});
  assert.equal(assess([half("p"),half("b")]),false);
  for (const mutate of [
    e=>e.splice(2,2), e=>e[6].model="different", e=>e[9].details="{}",
    e=>e.splice(5,0,event("run_command","ok",{},"tool")),
    e=>e[9].details=JSON.stringify({...JSON.parse(e[9].details),offset_bytes:1})
  ]) {
    const changed=sequence("b",40);
    mutate(changed);
    assert.equal(assess([{...paired,execution:[...sequence("p",10),...changed.map(e=>({...e,turn_id:"b"}))]}]),false);
  }
});
