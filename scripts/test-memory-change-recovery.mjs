import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";

const account = "fictional-account";
const scope = "personal";
const item = { id: "fictional-item", updatedAt: "2026-12-21T00:00:00.000Z", scope };
const view = items => ({ version: 1, scopes: [{ id: scope, label: "Personal", writable: true }], items });
const response = (body, status = 200) => Response.json(body, { status, headers: { "X-Ask-Workspace-Account": account } });

async function clientFixture(memoryRequest) {
  const items = new Map();
  const key = `memory-change-fixture-${crypto.randomUUID()}`;
  globalThis[key] = { memoryRequest, localStorage: {
    getItem: name => items.get(name) ?? null,
    setItem: (name, value) => items.set(name, value),
    removeItem: name => items.delete(name),
  }, navigator: { locks: { request: async (_name, callback) => callback() } } };
  const source = await readFile(new URL("../src/screens/memoryChanges.ts", import.meta.url), "utf8");
  const code = stripTypeScriptTypes(source).replace('import { memoryRequest } from "./memoryRequest";',
    `const { memoryRequest, localStorage, navigator } = globalThis[${JSON.stringify(key)}];`);
  try {
    return await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
  } finally {
    delete globalThis[key];
  }
}

test("a late correction response cannot restore an item another tab already forgot", async () => {
  const checked = Promise.withResolvers();
  const releaseLate = Promise.withResolvers();
  let observations = 0;
  let corrections = 0;
  let removals = 0;
  const client = await clientFixture(async (observedAccount, input) => {
    assert.equal(observedAccount, account);
    if (input.action === "correct") {
      corrections++;
      return response({ status: "unconfirmed" }, 503);
    }
    if (input.action === "forget") {
      removals++;
      return response(view([]));
    }
    assert.equal(input.action, "reconcile");
    assert.equal(input.observeOnly, true);
    assert.equal(input.operation, "correct");
    assert.equal(input.id, item.id);
    assert.equal(input.updatedAt, item.updatedAt);
    const snapshot = response({ ...view([item]), settledIntent: input.intent, resolution: "completed" });
    if (++observations === 1) {
      checked.resolve();
      await releaseLate.promise;
    }
    return snapshot;
  });
  const signal = new AbortController().signal;
  const original = client.submitMemoryChange(account, { ...item, action: "correct", content: "Fictional preference" }, signal);
  await checked.promise;
  const reference = client.readPendingMemoryChange(account);
  assert.equal(reference.content, undefined);
  const otherTab = await client.checkMemoryChange(account, reference, signal);
  assert.equal(otherTab.items.length, 1);
  const afterForget = await client.submitMemoryChange(account, { ...item, action: "forget" }, signal);
  assert.deepEqual(afterForget.items, []);
  assert.equal(client.readPendingMemoryChange(account), null);
  releaseLate.resolve();
  await assert.rejects(original, { message: "stale-view" });
  assert.deepEqual([corrections, removals, observations], [1, 1, 2]);
});

test("an acknowledgement missing its terminal result keeps the original recovery reference", async () => {
  let mutation;
  const client = await clientFixture(async (_account, input) => {
    if (input.action === "save") {
      mutation = input;
      throw new Error("Fixture transport closed after dispatch");
    }
    assert.equal(input.intent, mutation.intent);
    assert.equal(input.observeOnly, true);
    return response({ ...view([]), settledIntent: input.intent });
  });
  await assert.rejects(client.submitMemoryChange(account, { action: "save", scope, content: "Fictional preference" },
    new AbortController().signal), { message: "pending" });
  assert.deepEqual(client.readPendingMemoryChange(account), { scope, operation: "save", intent: mutation.intent });
});

