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
