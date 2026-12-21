import assert from "node:assert/strict";
import { test } from "node:test";
import { createOperationReconciler } from "../src/ask/operationReconciler.mjs";

function storage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, String(value)); },
    removeItem: (key) => { values.delete(key); },
    _values: values,
  };
}
function make(clock = (() => 1_000)) {
  const store = storage();
  const reconciler = createOperationReconciler({ storage: store, clock, uuid: (() => { let n = 0; return () => `key-${++n}`; })() });
  return { store, reconciler };
}

test("a deliberate submission begins one operation with one key", () => {
  const { store, reconciler } = make();
  const operation = reconciler.begin("Hello PAIGE", { chatId: "chat-1", scope: "a".repeat(64) });
  assert.match(operation.key, /^key-1$/);
  assert.equal(operation.message, "Hello PAIGE");
  assert.equal(operation.chatId, "chat-1");
  assert.equal(operation.scope, "a".repeat(64));
  assert.equal(reconciler.pending().key, operation.key);
  assert.equal(store._values.size, 1);
});

test("automatic replay keeps the same key, chat, scope and creation time", () => {
  let now = 1_000;
  const { reconciler } = make(() => now);
  const first = reconciler.begin("Hello PAIGE", { chatId: "chat-1", scope: "a".repeat(64) });
  now += 60_000; // one minute later
  const replayed = reconciler.replay(first);
  assert.equal(replayed.key, first.key, "the original operation id is preserved");
  assert.equal(replayed.chatId, first.chatId);
  assert.equal(replayed.scope, first.scope);
  assert.equal(replayed.createdAt, first.createdAt, "creation time is preserved, not restarted");
});

test("replay refuses a different chat, scope or message under the same key", () => {
  const { reconciler } = make();
  const operation = reconciler.begin("Hello PAIGE", { chatId: "chat-1", scope: "a".repeat(64) });
  assert.equal(reconciler.replay({ ...operation, chatId: "chat-2" }), null, "a different chat id cannot replay the claim");
  assert.equal(reconciler.replay({ ...operation, scope: "b".repeat(64) }), null, "a different account scope cannot replay the claim");
  assert.equal(reconciler.replay({ ...operation, message: "Other" }), null, "a different message cannot replay the claim");
  assert.ok(reconciler.replay(operation), "the original still replays");
});

test("a late result from an old operation cannot clear a newer submission", () => {
  const { reconciler } = make();
  const first = reconciler.begin("First", { chatId: "chat-1", scope: "a".repeat(64) });
  const second = reconciler.resubmit("Second", { chatId: "chat-1", scope: "a".repeat(64) });
  assert.notEqual(second.key, first.key);
  // The stale acknowledgment for the first operation arrives late:
  assert.equal(reconciler.commit(first), false, "the late commit is refused");
  assert.equal(reconciler.pending().key, second.key, "the newer operation still owns the claim");
  assert.equal(reconciler.commit(second), true);
  assert.equal(reconciler.pending(), null);
});

test("commit for the exact confirmed operation clears the claim", () => {
  const { reconciler } = make();
  const operation = reconciler.begin("Hello PAIGE");
  assert.equal(reconciler.commit(operation), true);
  assert.equal(reconciler.pending(), null);
});

test("refused recovery preserves the draft and abandons the claim", () => {
  const { store, reconciler } = make();
  reconciler.begin("Important draft");
  reconciler.abandon();
  assert.equal(reconciler.pending(), null);
  assert.equal(store._values.size, 0);
});

test("a replay at minute 14 expires at minute 16 from creation", () => {
  let now = 0;
  const { reconciler } = make(() => now);
  const operation = reconciler.begin("Old draft");
  now = 14 * 60 * 1000;
  assert.ok(reconciler.replay(operation), "still inside the original window");
  now = 16 * 60 * 1000; // 16 minutes after creation
  assert.equal(reconciler.pending(), null, "the window is measured from creation, not the last replay");
  assert.equal(reconciler.replay(operation), null, "an expired operation is not offered again");
});

test("corrupted storage never blocks the composer", () => {
  const broken = {
    getItem: () => "{not json",
    setItem: () => { throw new Error("denied"); },
    removeItem: () => { throw new Error("denied"); },
  };
  const reconciler = createOperationReconciler({ storage: broken, clock: () => 1, uuid: () => "k" });
  assert.equal(reconciler.pending(), null);
  const operation = reconciler.begin("Still works");
  assert.equal(operation.key, "k");
  // With no durable copy, commit() clears nothing but must never block or throw.
  assert.doesNotThrow(() => reconciler.commit(operation));
  assert.doesNotThrow(() => reconciler.abandon());
});
