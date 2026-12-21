import assert from "node:assert/strict";
import { test } from "node:test";
import { manageMemory } from "./memory.mjs";
import { memoryFixture } from "../../scripts/fixture-reviewed-memory.mjs";

const command = (action, args) => ({ version: 1, action, intent: crypto.randomUUID(), ...args });
const listing = { version: 1, action: "list" };
const create = () => command("save", { scope: "pilot", content: "Use decision summaries." });
const itemOf = response => JSON.parse(response.body).items[0];
function setup() {
  const port = memoryFixture();
  const options = { account: "a", expectedAccount: "a", issuer: "test", subject: "verified-subject",
    openMemory: async identity => {
      assert.deepEqual(identity, { issuer: "test", subject: "verified-subject" });
      return port;
    } };
  return { port, run: (input, override) => manageMemory({ ...options, ...override, input }) };
}
test("save, refresh, correct and explicitly retire a scoped item with readback", async () => {
  const { run } = setup();
  const save = create();
  const original = itemOf(await run(save));
  assert.equal(original.content, save.content);
  assert.deepEqual(itemOf(await run(listing)), original);
  assert.deepEqual(itemOf(await run(save)), original);
  const edit = command("correct", { id: original.id, updatedAt: original.updatedAt, content: "Use a question." });
  const edited = itemOf(await run(edit));
  assert.equal(edited.content, edit.content);
  assert.notEqual(edited.updatedAt, original.updatedAt);
  assert.equal((await run(edit)).statusCode, 409);
  const retired = await run(command("forget", { id: edited.id, updatedAt: edited.updatedAt }));
  assert.deepEqual(JSON.parse(retired.body).items, []);
  assert.deepEqual(JSON.parse((await run(listing)).body).items, []);
});
test("separate subjects cannot see or edit an existing memory", async () => {
  const one = setup(), two = setup();
  const item = itemOf(await one.run(create()));
  assert.equal(itemOf(await two.run(listing)), undefined);
  assert.equal((await two.run(command("forget", { id: item.id, updatedAt: item.updatedAt }))).statusCode, 409);
  assert.equal(itemOf(await one.run(listing)).id, item.id);
});
test("session mismatch, forged identity, unknown scope and disabled service fail closed", async () => {
  const { run } = setup();
  assert.equal((await run(listing, { expectedAccount: "b", openMemory: null })).statusCode, 403);
  assert.equal((await run({ ...create(), subject: "other" })).statusCode, 400);
  assert.equal((await run({ ...create(), intent: "arbitrary" })).statusCode, 400);
  assert.equal((await run({ ...create(), scope: "other" })).statusCode, 403);
  assert.equal((await run(listing, { openMemory: undefined })).statusCode, 503);
});
test("revocation during a write withholds the readback", async () => {
  const { port, run } = setup();
  const write = port.apply;
  port.apply = input => { const receipt = write(input); port.revoke(); return receipt; };
  const result = await run(create());
  assert.equal(result.statusCode, 403);
  assert.equal(JSON.parse(result.body).items, undefined);
});
test("lost acknowledgement never retries an uncertain write; a list can display its effects", async () => {
  const { port, run } = setup();
  let calls = 0;
  const write = port.apply;
  port.apply = input => { calls++; write(input); throw new Error("Dropped response"); };
  const result = await run(create());
  assert.equal(result.statusCode, 503);
  assert.equal(JSON.parse(result.body).status, "unconfirmed");
  assert.equal(itemOf(await run(listing)).content, "Use decision summaries.");
  assert.equal(calls, 1);
});
test("a verified pre-dispatch rejection unlocks editing; an ambiguous post-apply denial stays pending", async () => {
  const { run, port } = setup();
  let granted = false, writes = 0;
  port.isCurrent = () => granted;
  const originalApply = port.apply;
  port.apply = input => { writes++; const receipt = originalApply(input); granted = false; return receipt; };
  const input = create();
  const denied = await run(input);
  assert.equal(writes, 0);
  assert.equal(denied.statusCode, 403);
  assert.deepEqual(JSON.parse(denied.body).receipt, { operation: "save", scope: input.scope,
    intent: input.intent, state: "closed_without_effect" });
  assert.equal(denied.headers["X-Ask-Workspace-Account"], "a");
  const wrongAccount = await run(input, { expectedAccount: "b" });
  assert.equal(JSON.parse(wrongAccount.body).receipt, undefined);
  granted = true;
  const next = create();
  const after = await run(next);
  assert.equal(writes, 1);
  assert.equal(after.statusCode, 403);
  assert.deepEqual(JSON.parse(after.body), { status: "denied" });
  const reconcile = { version: 1, action: "reconcile", operation: "save", intent: next.intent, scope: next.scope };
  assert.equal((await run(reconcile)).statusCode, 403);
  granted = true;
  assert.equal(JSON.parse((await run(reconcile)).body).settledIntent, next.intent);
  assert.equal(writes, 1);
});
test("unexpected scope in a producer list withholds the entire view", async () => {
  const { port, run } = setup();
  await run(create());
  const list = port.list;
  port.list = () => ({ ...list(), scopes: [] });
  assert.equal((await run(listing)).statusCode, 503);
});

test("an inconclusive list never clears the original pending intent across a scope change", async () => {
  const { port, run } = setup();
  const save = create();
  const original = port.apply;
  port.apply = () => { throw new Error("Late commit"); };
  assert.equal((await run(save)).statusCode, 503);
  const inspect = { version: 1, action: "reconcile", intent: save.intent, operation: "save", scope: save.scope };
  assert.equal((await run(inspect)).statusCode, 202);
  original(save);
  assert.equal((await run({ ...inspect, scope: "personal" })).statusCode, 202);
  assert.equal((await run({ ...inspect, scope: "other" })).statusCode, 403);
  assert.equal((await run({ ...inspect, intent: crypto.randomUUID() })).statusCode, 202);
  const response = await run(inspect);
  assert.equal(response.statusCode, 200);
  assert.equal(JSON.parse(response.body).settledIntent, save.intent);
  assert.equal(JSON.parse(response.body).items.length, 1);
});

test("only a verified terminal no-effect receipt can unlock a pending operation without a saved item", async () => {
  const { run, port } = setup();
  const input = { version: 1, action: "reconcile", intent: crypto.randomUUID(), operation: "save", scope: "pilot" };
  port.inspectOperation = () => ({ ...input, state: "closed_without_effect", verified: false });
  assert.equal((await run(input)).statusCode, 202);
  port.inspectOperation = () => ({ ...input, state: "closed_without_effect", verified: true });
  const r = await run(input);
  assert.equal(r.statusCode, 200);
  assert.equal(JSON.parse(r.body).resolution, "closed_without_effect");
});

test("automatic status checks preserve the original intent and get only a scoped result", async () => {
  const { run, port } = setup();
  const input = { version: 1, action: "reconcile", intent: crypto.randomUUID(), operation: "save", scope: "pilot",
    observeOnly: true };
  let checks = 0;
  port.apply = () => assert.fail("A status check must never submit a change");
  port.inspectOperation = (reference, options) => {
    checks++;
    assert.equal(reference.intent, input.intent);
    assert.equal(reference.scope, input.scope);
    assert.deepEqual(options, { observeOnly: true });
    return checks === 1 ? null : { ...input, state: "closed_without_effect", verified: true };
  };
  assert.equal((await run({ ...input, observeOnly: "true" })).statusCode, 400);
  assert.equal((await run({ ...input, scope: "unavailable" })).statusCode, 403);
  assert.equal((await run(input)).statusCode, 202);
  const settled = await run(input);
  assert.equal(settled.statusCode, 200);
  assert.equal(JSON.parse(settled.body).settledIntent, input.intent);
  assert.equal(JSON.parse(settled.body).resolution, "closed_without_effect");
  assert.equal(checks, 2);
});
