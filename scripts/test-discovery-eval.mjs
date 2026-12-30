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
    event("search_files","ok",{files:[{rel_path:target,size:Buffer.byteLength(content),sha256,lines:[2]}]},"tool"),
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
  assert.equal(grade(chat).saved_project.matched,false);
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
    c=>c.execution[6].details=JSON.stringify({...JSON.parse(execution[6].details),truncated:true}),
    c=>c.execution[6].details=JSON.stringify({...JSON.parse(execution[6].details),next_offset_bytes:0}),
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
    events[6].details=JSON.stringify({...JSON.parse(events[6].details),size:bytes,start_line:1,total_bytes:bytes,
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
  const saved={version:1,chats:[{...paired,id:"chat-a-2",archived:false,no_project:false,
    recorded_turn_ids:["turn","p","b"],project_bound_from:2}]};
  const evaluate=file=>assessMatchedDiscovery(key,file,"p","b",meta.gateway,meta.model);
  const reopened=evaluate(JSON.parse(JSON.stringify(saved)));
  assert.equal(reopened.saved_project.matched,true,JSON.stringify(reopened.saved_project));
  assert.match(reopened.mode_source,/operator/);
  // C2/C5. Only native, ordered bytes count. The known batch code, a
  // whole-file search checksum and an EOF flag are all available without them.
  const big=prepareDiscovery(path.join(dir.path,"large"),"70kb");
  const raw=fs.readFileSync(path.join(big.project,big.target));
  assert.equal(raw.length,70000);
  const long=structuredClone(saved);
  const largeChat=long.chats[0];
  largeChat.project_roots=[big.project];
  for(const id of ["p","b"]) {
    const reply=largeChat.messages.find(m=>m.turn_id===id && m.role==="assistant");
    reply.text=reply.text.replace(code,big.code).replace(target,big.target);
    const log=largeChat.execution;
    const pos=log.findIndex(e=>e.turn_id===id && e.kind==="tool" && e.tool==="read_file");
    log[pos-6].details=JSON.stringify({files:[{rel_path:big.target,size:raw.length}]});
    log[pos-3].details=JSON.stringify({files:[{rel_path:big.target,size:raw.length,sha256:big.sha256,lines:[2]}]});
    const parts=[];
    let line=1;
    for(let at=0;at<raw.length;){
      let end=Math.min(at+12000,raw.length);
      while((raw[end]&192)===128)end--;
      const content=raw.toString("utf8",at,end);
      const complete=end===raw.length;
      const window={path:big.target,sha256:big.sha256,size:raw.length,total_bytes:raw.length,
        offset_bytes:at,start_line:line,delivered_bytes:end-at,content,complete,next_offset_bytes:complete?null:end};
      if(!complete)window.notice="TRUNCATED: bytes "+at+".."+end+" of "+raw.length+
        ' delivered. The file is NOT fully read - call read_file again for this path with offset_bytes='+
        end+' and expected_sha256="'+big.sha256+'" (this also proves the file did not change between reads). '+
        'Do not summarize or propose against this file until complete=true is received.';
      parts.push({...log[pos-2]}, {...log[pos-1],details:JSON.stringify({call_id:"page"+at})},
        {...log[pos],details:JSON.stringify(window)});
      at=end;line+=content.split("\n").length-1;
    }
    log.splice(pos-2,3,...parts);
  }
  largeChat.execution.forEach((e,i)=>e.timestamp=i+1);
  const gradeLarge=record=>assessMatchedDiscovery(big,record,"p","b",meta.gateway,meta.model);
  const actual=gradeLarge(long);
  assert.equal(actual.saved_project.matched,true,JSON.stringify(actual));
  assert.equal(actual.build.inspection,"contiguous");
  for(const [id,limit] of [["p",17],["b",32]]) {
    const extra=structuredClone(long);
    const log=extra.chats[0].execution;
    const start=log.findIndex(e=>e.turn_id===id && e.tool==="model_round");
    const insert=()=>{
      const copies=structuredClone(log.slice(start,start+3));
      copies[1].details=JSON.stringify({call_id:"list-"+log.length});
      log.splice(start,0,...copies);
      log.forEach((e,i)=>e.timestamp=i+1);
    };
    while(log.filter(e=>e.turn_id===id && e.tool==="model_round").length<limit)insert();
    assert.equal(gradeLarge(extra).saved_project.matched,true);
    insert();
    assert.equal(gradeLarge(extra).read_trace_match,false);
  }
  const inconsistent=structuredClone(long);
  const hit=inconsistent.chats[0].execution.find(e=>e.turn_id==="b"&&e.kind==="tool"&&e.tool==="search_files");
  hit.details=hit.details.replace('"size":70000','"size":1');
  assert.equal(gradeLarge(inconsistent).read_trace_match,false);
  for(const change of [
    (log,i)=>log.splice(i-2,15), // EOF alone, with all valid final-page fields
    (log,i)=>log.splice(i+1,3), // one missing middle page
    (log,i)=>log[i+3].actor="another",
    (log,i)=>log[i+3].model="wrong",
    ...[d=>d.content="Z"+d.content.slice(1),d=>d.offset_bytes++,d=>d.start_line++,
      d=>d.total_bytes++,d=>d.path=target,d=>d.sha256=sha256,d=>d.complete=true,
      d=>d.next_offset_bytes=0,d=>d.notice="Wrong page",d=>d.delivered_bytes--].map(mutate=>(log,i)=>{
        const d=JSON.parse(log[i+3].details);mutate(d);log[i+3].details=JSON.stringify(d);
      })
  ]) {
    const bad=structuredClone(long);
    const log=bad.chats[0].execution;
    change(log,log.findIndex(e=>e.turn_id==="b" && e.kind==="tool" && e.tool==="read_file"));
    const result=gradeLarge(bad);
    assert.equal(result.plan.inspection,"contiguous");
    assert.equal(result.build.inspection,"partial_or_unconfirmed");
    assert.equal(result.read_trace_match,false);
    assert.equal(result.saved_project.matched,false);
  }
  const single=structuredClone(saved);
  single.chats[0].project_bound_from=0;
  single.chats[0].execution.forEach((e,i)=>e.timestamp ??= i);
  const read=single.chats[0].execution[6];
  read.details=JSON.stringify({...JSON.parse(read.details),start_line:1,size:content.length,
    total_bytes:content.length,delivered_bytes:content.length,next_offset_bytes:null});
  assert.equal(assessDiscovery(key,single,"turn",meta.gateway,meta.model).saved_project.matched,true);
  for (const change of [
    c=>c.project_bound_from=3, c=>c.project_bound_from=-1, c=>delete c.project_bound_from,
    c=>c.recorded_turn_ids=["turn","b","p"], c=>c.recorded_turn_ids=["turn","p"],
    c=>c.recorded_turn_ids.push("b"), c=>c.no_project=true,
    c=>c.workflow_runs=[{turn_id:"b",template:"engineering_v1"}],
    (c,f)=>f.chats.push({id:c.id,messages:[],execution:[]}),
    (c,f)=>f.chats.push({id:"other",messages:[],execution:[{turn_id:"p"}]}),
    (c,f)=>f.checkpoints={[c.id]:{turn_id:"b"}},
    c=>c.execution=[...execution,...sequence("b",40),...sequence("p",10)],
  ]) {
    const copy=structuredClone(saved);
    change(copy.chats[0],copy);
    const result=evaluate(copy);
    assert.equal(result.read_trace_match,true,String(change));
    assert.equal(result.saved_project.matched,false,String(change));
  }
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
    e=>{const d=JSON.parse(e[9].details);delete d.size;e[9].details=JSON.stringify(d);},
    e=>e.splice(5,0,event("run_command","ok",{},"tool")),
    ...[{offset_bytes:1},{size:42},{truncated:true},{next_offset_bytes:0},{start_line:2}]
      .map(patch=>e=>e[9].details=JSON.stringify({...JSON.parse(e[9].details),...patch}))
  ]) {
    const changed=sequence("b",40);
    mutate(changed);
    assert.equal(assess([{...paired,execution:[...sequence("p",10),...changed.map(e=>({...e,turn_id:"b"}))]}]),false);
  }
});
