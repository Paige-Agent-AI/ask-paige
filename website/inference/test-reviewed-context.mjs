import assert from "node:assert/strict";
import { test } from "node:test";
import { createReviewedContextReader } from "./reviewed-context.mjs";

const [actor, tenant, intent, memoryId, chatId] = Array.from({ length: 5 }, (_, i) =>
  "aaaaaaaa-bbbb-4ccc-8ddd-" + String(i + 1).padStart(12, "0"));
const stamp = "2026-12-18T12:00:00Z";
const turn = { actor, scope: "signed-scope", session: "a".repeat(64), chatId };
function fixture(application = "first", project = "alpha") {
  const selection = { actor, tenant, application, project, intent, memoryId, updatedAt: stamp };
  const grant = { version: 1, ...turn, chat: chatId, tenant, application, project,
    purpose: "conversation-reply", providerContextAllowed: true, temporary: false, recall: true, selections: [selection] };
  const memory = { status: "present", eligibleForContext: true, sourceState: "current",
    memoryId, updatedAt: stamp, content: "Use short headings.", review: {
      expected_actor: actor, expected_tenant: tenant, intent_id: intent } };
  let reads = 0;
  const ports = { authorize: async () => grant, current: async () => true,
    inspect: async () => { reads++; return memory; } };
  return { selection, grant, memory, ports, reads: () => reads };
}
for (const app of ["first", "independent-consumer"]) {
  test(app + " reads its own confirmed selection", async () => {
    const f = fixture(app);
    assert.deepEqual(await createReviewedContextReader(f.ports)(turn), [{ content: f.memory.content, updatedAt: stamp }]);
    assert.equal(f.reads(), 1);
  });
}
for (const [entity, key, value] of [
  ["grant", "actor", tenant], ["grant", "scope", "other"], ["grant", "chat", memoryId],
  ["grant","purpose","other"], ["grant","session","b".repeat(64)], ["grant","providerContextAllowed",false],
  ["grant","temporary",true], ["grant","recall",false],
  ["selection","project","other"], ["selection","application","other"], ["selection","tenant",actor],
  ["selection","actor",tenant], ["selection","project",undefined],
  ["memory","status","retired"], ["memory","sourceState","changed"], ["memory","eligibleForContext",false],
  ["memory","updatedAt","2026-12-19T12:00:00Z"], ["memory","content","🍐".repeat(550)]
]) {
  test(entity + "." + key + " excludes ineligible context (" + String(value).slice(0,12) + ")",async () => {
    const f = fixture();
    f[entity][key] = value;
    assert.deepEqual(await createReviewedContextReader(f.ports)(turn), []);
    if (entity !== "memory") assert.equal(f.reads(), 0);
  });
}
test("revocation during a selected read withholds every fact", async () => {
  const f = fixture();
  f.ports.current = async () => f.reads() === 0;
  assert.deepEqual(await createReviewedContextReader(f.ports)(turn), []);
});
test("duplicate grants do not repeat a read or a fact", async () => {
  const f = fixture();
  f.grant.selections.push(f.selection);
  assert.equal((await createReviewedContextReader(f.ports)(turn)).length,1);
  assert.equal(f.reads(),1);
});

test("external-only and hybrid recall honor selected connections, source revisions and account scope", async () => {
  const f = fixture();
  let externalReads = 0;
  const external = { ...f.selection, intent: memoryId, memoryId: intent, connection: "my-source", sourceId: "note", revision: "r2", sourceLabel: "Customer notes" };
  f.grant.readConnections = ["my-source"];
  f.grant.modelConnections = ["my-source"];
  f.grant.selections.push(external);
  const record = { ...f.memory, memoryId: intent, connection: "my-source", sourceId: "note", revision: "r2",
    permission: "current", memoryType: "decision", review: { ...f.memory.review, intent_id: memoryId } };
  f.ports.inspectExternal = async () => { externalReads++; return record; };
  const read = createReviewedContextReader(f.ports);
  f.grant.memoryMode = "external";
  assert.deepEqual(await read(turn), [{ content:record.content, updatedAt:stamp, kind:"decision", source:"Customer notes" }]);
  assert.equal(f.reads(), 0);
  for (const [key, value] of [["revision","r1"],["permission","withdrawn"],["connection","other"],["sourceId","other"]]) {
    const previous=record[key]; record[key]=value;
    assert.deepEqual(await read(turn), []); record[key]=previous;
  }
  f.grant.modelConnections=[];
  const count=externalReads;
  assert.deepEqual(await read(turn),[]);
  assert.equal(externalReads,count);
  f.grant.modelConnections=["my-source"];
  f.grant.memoryMode="hybrid";
  assert.equal((await read(turn)).length,2);
  // Customer stores can use the same UUID as a native selection.
  external.memoryId = record.memoryId = f.memory.memoryId;
  assert.equal((await read(turn)).length, 2);
  const unavailable = createReviewedContextReader({ ...f.ports, inspectExternal: async () => { throw Error("Unavailable"); } });
  assert.deepEqual(await unavailable(turn), [{ content: f.memory.content, updatedAt: stamp }]);
  f.grant.memoryMode = "external";
  assert.deepEqual(await unavailable(turn), []);
  f.grant.memoryMode = "hybrid";
  f.grant.readConnections=[];
  assert.equal((await read(turn)).length,1);
  const before=externalReads;
  f.grant.readConnections=["my-source"];
  external.actor=tenant;
  assert.equal((await read(turn)).length,1);
  assert.equal(externalReads,before);
  f.grant.memoryMode="unknown";
  assert.deepEqual(await read(turn),[]);
});
