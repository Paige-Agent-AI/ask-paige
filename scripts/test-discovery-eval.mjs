import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {prepareDiscovery,assessDiscovery} from "./eval-paige-routing.mjs";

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
    ...meta,tool,outcome,kind,actor:"agent",details:JSON.stringify(data)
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
});
