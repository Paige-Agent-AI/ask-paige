// Fabricated ChatsFile v1 examples. These do not invoke a desktop or provider.
import test from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { assessSpecialistHandoff } from "./specialist-handoff.mjs";

const hash = s => createHash("sha256").update(s).digest("hex");
const gateway = "openrouter-direct", model = "fixture/model", turn = "turn-1";
const project = "C:\\fixture\\garden", path = "src/title.rs";
const lead = {name:"Reviewer", slug:"reviewer", description:"Coordinate the check"};
const child = {name:"File Reader", slug:"file-reader", description:"Check the title"};
const source = "🪴\r\nTitle\n";
const longAnswer = "a".repeat(3999) + "🪴more";

function fixture({chunks = [source], reply = "Read the title", summary = "Lead reply"} = {}) {
  const sha256 = hash(chunks.join("")), bytes = Buffer.byteLength(chunks.join(""));
  const key = {project, path, sha256, bytes, lead:{...lead}, child:{...child}};
  const events = [];
  function add(kind, tool, outcome, actor, details) {
    events.push({kind, tool, outcome, actor, model, gateway, summary:"synthetic",
      turn_id:turn, timestamp:100 + events.length, details:JSON.stringify(details)});
  }
  function round(member, calls) {
    add("model_turn", "model_round", calls ? "tools_returned" : "answered", "@" + member.slug, {
      reported_model:model, provider:"Fixture", http_status:200, returned_tool_calls:calls,
      finish_reason:calls ? "tool_calls" : "stop"
    });
  }
  function handoff(member, parent, answer = null, link = null) {
    const truncated = answer === longAnswer;
    add("handoff", "delegate_specialist", answer ? "completed" : "assigned", "@" + member.slug, {
      name:member.name, slug:member.slug, assignment:member.description, parent,
      answer:truncated ? "a".repeat(3999) + "…" : answer, answer_truncated:truncated,
      answer_bytes:answer && Buffer.byteLength(answer), answer_sha256:answer && hash(answer),
      required_read_evidence:link, independent_review:false, workspace:project, model_route:{model,gateway}
    });
  }
  add("model_turn", "select_model", "selected", "agent", {
    manual_pin_honored:true, rationale:"Manual override honored: fixture/model on openrouter-direct."
  });
  handoff(lead, "PAIGE");
  round(lead, 1);
  handoff(child, lead.name);
  let start = 0, line = 1;
  chunks.forEach((content, i) => {
    const n = Buffer.byteLength(content), end = start + n;
    round(child, 1);
    add("tool_start", "read_file", "started", "@file-reader", {call_id:"call-"+i});
    add("tool", "read_file", "ok", "@file-reader", {
      path, sha256, content, offset_bytes:start, start_line:line, complete:end === bytes,
      delivered_bytes:n, total_bytes:bytes, size:bytes, next_offset_bytes:end === bytes ? null : end,
      ...(end === bytes ? {} : {notice:"TRUNCATED: bytes " + start + ".." + end + " of " + bytes +
        " delivered. The file is NOT fully read - call read_file again for this path with offset_bytes=" +
        end + ' and expected_sha256="' + sha256 + '" (this also proves the file did not change between reads). ' +
        "Do not summarize or propose against this file until complete=true is received."})
    });
    start = end;
    line += content.split("\n").length - 1;
  });
  round(child, 0);
  handoff(child, lead.name, reply, {
    actor:"@file-reader", sha256, total_bytes:bytes, call_id_sha256:hash("call-" + (chunks.length-1))
  });
  round(lead, 0);
  handoff(lead, "PAIGE", summary);
  const messages = [
    {role:"user", turn_id:turn, text:'@reviewer Delegate the check to a supporting specialist. Have them call read_file with path "src/title.rs".'},
    {role:"assistant", turn_id:turn, text:summary, model, gateway, model_label:"Reviewer · fixture/model (openrouter-direct)"}
  ];
  const chat = {id:"chat", project_roots:[project], project_bound_from:0, specialists:[{...lead}],
    archived:false, no_project:false, recorded_turn_ids:[turn], messages, execution:events};
  const document = {version:1, chats:[chat]};
  function edit(i, patch) {
    const event = events.at(i), data = JSON.parse(event.details);
    if (typeof patch === "function") patch(data);
    else Object.assign(data, patch);
    event.details = JSON.stringify(data);
  }
  return {document, chat, key, events, edit, check:() => assessSpecialistHandoff(key, document, turn, gateway, model)};
}

test("one complete read and child handback support only offline consistency", () => {
  const result = fixture().check();
  assert.equal(result.matched, true, JSON.stringify(result));
  assert.equal(result.read_link_verified, true);
  assert.equal(result.child_answer_verified, true);
  assert.equal(result.pages, 1);
  assert.equal(result.independent_review, "required");
  for (const field of ["grant", "live_acceptance", "incorporation"]) assert.equal(result[field], "unconfirmed");
  assert.equal(result.release_authorized, false);
  assert.doesNotMatch(JSON.stringify(result), /fixture|Reviewer|Title|garden|call-0|Lead reply/);
});

const paged = () => fixture({chunks:["🪴\r\n", "Title\n"]});
test("only distinct, populated context receipts are consistent with specialist dispatch",()=>{
  const check=(...rows)=>{
    const f=fixture();
    f.events.splice(1,0,...rows.map(([tool,data])=>({...f.events[0],kind:"context",tool,
      outcome:"applied",details:JSON.stringify(data)})));
    return f.check().matched;
  };
  const skill=["skill",{skill_id:"code-review",name:"Code review",selection:"manual",source:null,standard:null}];
  const second=["skill",{...skill[1],skill_id:"source-verification",name:"Source verification"}];
  const prior={chat_id:"prior",turn_id:"previous",title:"Prior result"};
  const memory=["project_memory",{source_chats:[prior]}];
  assert.equal(check(skill,memory),true);
  const listed=JSON.parse(readFileSync(new URL("../src/skills.json",import.meta.url),"utf8"));
  for(const s of listed.filter(s=>s.design)){
    const record={skill_id:s.id,name:s.name,selection:"manual",source:s.source,standard:"ANT-147"};
    assert.equal(check(["skill",record]),true);
    assert.equal(check(skill,["skill",{...record,selection:"automatic"}],memory),true);
    assert.equal(check(["skill",{...record,source:null}]),false);
  }
  const installed={...skill[1],name:"code-review",skill_id:"github-"+hash("example/repo/notes/SKILL.md").slice(0,24),
    source:"https://github.com/Example/Repo/blob/"+"1".repeat(40)+"/notes/SKILL.md"};
  assert.equal(check(["skill",installed]),true);
  for(const [owner,folder] of [["bad.owner","notes"],["a".repeat(40),"notes"],
      ...["NUL","COM0.md","lpt9","conout$",".git",".paige-install.json","notes.","notes~1","x".repeat(121)].map(s=>["example",s])]){
    const record={...installed,source:installed.source.replace("Example",owner).replace("notes",folder),
      skill_id:"github-"+hash(owner+"/repo/"+folder+"/SKILL.md").slice(0,24)};
    assert.equal(check(["skill",record]),false);
  }
  for(const patch of [{name:"Code review"},{name:"two--parts"},{name:"x".repeat(65)},
    {skill_id:"unknown"},{source:"example"},{source:installed.source.replace("notes","other")},
    {source:installed.source.replace("1".repeat(40),"main")},{selection:"automatic"}])
    assert.equal(check(["skill",{...installed,...patch}]),false);
  for(const entries of [[skill,skill],[memory,memory],[memory,skill],[skill,second],
    [["skill",{...skill[1],selection:"automatic"}]],[["skill",{}]],[["project_memory",{}]],
    [["project_memory",{source_chats:[prior,prior]}]],[["project_memory",{source_chats:[{...prior,chat_id:"chat"}]}]]])
    assert.equal(check(...entries),false);
});
test("two ordered reads can share a model round", () => {
  const f = paged();
  f.edit(4, {returned_tool_calls:2});
  f.events.splice(7, 1);
  assert.equal(f.check().matched, true);
});

test("two individually complete reads cannot impersonate one continuous read", () => {
  const f = fixture();
  f.edit(4, {returned_tool_calls:2});
  f.events.splice(7, 0, {...f.events[5],timestamp:f.events[6].timestamp}, {...f.events[6]});
  f.edit(7, {call_id:"second"});
  f.edit(-3, d => d.required_read_evidence.call_id_sha256 = hash("second"));
  assert.deepEqual(f.check().problems, ["expected one complete child read"]);
});

test("valid file bytes still need the operator's expected digest", () => {
  const f = paged();
  f.key.sha256 = hash("unrelated");
  assert.deepEqual(f.check().problems, ["requested file identity"]);
});

test("an otherwise coherent path outside native relative_key bounds fails", () => {
  const f = fixture();
  f.key.path = "x".repeat(241);
  f.edit(6, {path:f.key.path});
  f.chat.messages[0].text = f.chat.messages[0].text.replace(path, f.key.path);
  assert.deepEqual(f.check().problems, ["operator key or route"]);
});

test("a receipt cannot contain an oversized single page or impossible round count", () => {
  assert.equal(fixture({chunks:["a".repeat(12001)]}).check().matched, false);
  assert.equal(fixture({chunks:Array(31).fill("line\n")}).check().matched, false);
});

test("only the same addressed lead can recur, regardless of case or trailing punctuation", () => {
  const f = fixture();
  f.chat.messages[0].text += " Return the result to @REVIEWER!";
  assert.equal(f.check().matched, true);
  f.chat.messages[0].text += " Consult @another_2, too.";
  assert.equal(f.check().matched, false);
});

test("all rounds require their own response status", () => {
  for (const index of [2, 4, -4, -2]) {
    const f = paged();
    f.edit(index, data => delete data.http_status);
    assert.deepEqual(f.check().problems, ["model response status"]);
  }
});

test("only allowed relative source names can be bound to an ordinary child read", () => {
  for (const [target, allowed] of [["src/con.txt", false], ["src/PRN", false], ["Lpt9.rs/a", false],
    ["src/COM1.txt", false], ["src/LONGFI~1.rs", false], ["src/console.rs", true], ["src/.gitignore", true]]) {
    const f = fixture();
    f.key.path = target;
    f.edit(6, {path:target});
    f.chat.messages[0].text = f.chat.messages[0].text.replace(path, target);
    assert.equal(f.check().matched, allowed, target);
  }
  const f = fixture();
  f.edit(6, {path:project + "\\" + path});
  assert.equal(f.check().matched, false);
});

test("serialized page size includes JSON escapes and the read metadata", () => {
  assert.equal(fixture({chunks:['"'.repeat(12000)]}).check().matched, false);
  assert.equal(fixture({chunks:['"'.repeat(6000), '"'.repeat(6000)]}).check().matched, true);
});

test("minimum requested window still permits a short final page and multibyte boundaries", () => {
  for (const chunks of [["a", "b"], ["ab", "é"], ["abc", "d"]])
    assert.equal(fixture({chunks}).check().matched, false);
  for (const chunks of [["a"], ["abcd", "e"], ["a", "🪴"], ["ab", "€"], ["abc", "é"]])
    assert.equal(fixture({chunks}).check().matched, true);
});

test("UTF-8 pages bind the final read call and allow a verifiable shortened lead answer", () => {
  const f = fixture({chunks:["a".repeat(12000), "🪴\r\n", "Title\n"], summary:longAnswer});
  const result = f.check();
  assert.equal(result.matched, true, JSON.stringify(result));
  assert.equal(result.pages, 3);
  assert.equal(result.lead_answer_truncated, true);
  f.edit(-1, {answer:"a".repeat(4000) + "…"});
  assert.equal(f.check().matched, false);
});

test("a shortened supporting answer cannot be reconstructed from its digest", () => {
  const f = fixture({reply:longAnswer});
  const result = f.check();
  assert.equal(result.matched, false);
  assert.equal(result.read_link_verified, true);
  assert.equal(result.child_answer_verified, false);
  assert.equal(result.child_answer_truncated, true);
  assert.match(result.problems[0], /full text unavailable/);
  f.edit(-3, {answer_truncated:false});
  assert.equal(f.check().matched, false);
});

const failures = {
  "missing selection details": f => f.events[0].details = "{}",
  "pin not honored": f => f.edit(0, {manual_pin_honored:false}),
  "contradictory selection rationale": f => f.edit(0, {rationale:"Automatic selection"}),
  "missing manual pin": f => f.edit(0, d => delete d.manual_pin_honored),
  "missing rationale": f => f.edit(0, d => delete d.rationale),
  "second addressed lead": f => f.chat.messages[0].text += " @another",
  "missing every model response status": f => f.events.forEach((e, i) => {
    if (e.tool === "model_round") f.edit(i, d => delete d.http_status);
  }),
  "wrong continuation hash in notice": f => f.edit(6, d => d.notice = d.notice.replace(d.sha256, hash("other"))),
  "different saved project": f => f.chat.project_roots[0] += "2",
  "conflicting message history": f => f.chat.messages[1].tool_events = [{tool:"write_file"}],
  "contradictory notice": f => f.edit(6, {notice:"TRUNCATED: bytes 1..3 of 8 delivered."}),
  "different child workspace": f => f.edit(3, {workspace:"C:\\elsewhere"}),
  "checkpoint still pending": f => f.document.checkpoints = {chat:{}},
  "unrecorded turn": f => f.chat.recorded_turn_ids = [],
  "second chat claims same turn": f => f.document.chats.push({id:"other", recorded_turn_ids:[turn]}),
  "missing role": f => f.chat.specialists = [],
  "changed saved role": f => f.chat.specialists[0].description = "Different",
  "different child assignment": f => f.edit(-3, {assignment:"Different"}),
  "wrong parent": f => f.edit(3, {parent:"PAIGE"}),
  "wrong user request": f => f.chat.messages[0].text = "@reviewer Discuss the other report.",
  "different requested path": f => f.chat.messages[0].text = f.chat.messages[0].text.replace(path,"other.rs"),
  "cross-turn receipt": f => f.events[6].turn_id = "turn-2",
  "reversed timestamp": f => f.events[6].timestamp = 2,
  "read from lead": f => f.events[6].actor = "@reviewer",
  "tool start by agent": f => f.events[5].actor = "agent",
  "wrong actor for final round": f => f.events.at(-2).actor = "@file-reader",
  "wrong model": f => f.edit(4, {reported_model:"other"}),
  "provider switch": f => f.edit(2, {provider:"Elsewhere"}),
  "false successful HTTP status": f => f.edit(-2, {http_status:429}),
  "wrong nested route": f => f.edit(-3, d => d.model_route.gateway = "other"),
  "extra delegation call": f => f.edit(2, {returned_tool_calls:2}),
  "unpaired start": f => f.events.splice(6, 1),
  "duplicate call": f => f.edit(8, {call_id:"call-0"}),
  "unrelated effect": f => f.events.push({...f.events.at(-1),kind:"tool",tool:"write_file"}),
  "read error": f => f.events[6].outcome = "error",
  "mismatched page path": f => f.edit(9, {path:"src\\title.rs"}),
  "wrong relative target": f => f.edit(6, {path:"../src/title.rs"}),
  "offset overlap": f => f.edit(9, {offset_bytes:5}),
  "offset gap": f => f.edit(9, {offset_bytes:7}),
  "wrong line": f => f.edit(9, {start_line:1}),
  "inconsistent cursor": f => f.edit(6, {next_offset_bytes:7}),
  "suffix without prefix": f => f.events.splice(4, 3),
  "false EOF": f => f.edit(6, {complete:true}),
  "truncated EOF": f => f.edit(9, {truncated:true}),
  "wrong file length": f => f.edit(9, {size:11}),
  "changed page": f => f.edit(9, {content:"Wrong\n"}),
  "wrong byte count": f => f.edit(6, {delivered_bytes:4}),
  "different hash": f => f.edit(6, {sha256:hash("other")}),
  "wrong final call digest": f => f.edit(-3, d => d.required_read_evidence.call_id_sha256 = hash("call-0")),
  "wrong linked child": f => f.edit(-3, d => d.required_read_evidence.actor = "@reviewer"),
  "wrong linked length": f => f.edit(-3, d => d.required_read_evidence.total_bytes++),
  "wrong linked hash": f => f.edit(-3, d => d.required_read_evidence.sha256 = hash("other")),
  "legacy unlinked result": f => f.edit(-3, {required_read_evidence:null}),
  "independent review claim": f => f.edit(-1, {independent_review:true}),
  "child answer tampered": f => f.edit(-3, {answer:"Changed"}),
  "saved reply differs": f => f.chat.messages[1].text += " Extra",
  "child alone": f => f.events.splice(-2),
  "malformed details": f => f.events[4].details = "private text"
};
for (const [name, change] of Object.entries(failures)) {
  test("reject " + name, () => {
    const f = paged();
    change(f);
    const result = f.check();
    assert.equal(result.matched, false);
    assert.equal(result.problems.length, 1);
    assert.doesNotMatch(JSON.stringify(result), /private text|Title|fixture|Reviewer/);
  });
}
