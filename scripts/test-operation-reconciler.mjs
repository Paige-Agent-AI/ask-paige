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
  return { store, reconciler: createOperationReconciler({ storage: store, clock, uuid: (() => { let n = 0; return () => `key-${++n}`; })() }) };
}

test("a deliberate submission begins one operation with one key", () => {
  const { store, reconciler } = make();
  const operation = reconciler.begin("Hello PAIGE");
  assert.match(operation.key, /^key-1$/);
  assert.equal(operation.message, "Hello PAIGE");
  assert.equal(reconciler.pending().key, operation.key);
  assert.equal(store._values.size, 1);
});

test("automatic replay keeps the same operation id and message", () => {
  const { reconciler } = make();
  const first = reconciler.begin("Hello PAIGE");
  const replayed = reconciler.replay(first);
  assert.equal(replayed.key, first.key, "the original operation id is preserved through automatic replay");
  assert.equal(replayed.message, first.message);
  assert.equal(reconciler.pending().key, first.key);
});

test("commit clears the claim after a stored turn", () => {
  const { reconciler } = make();
  reconciler.begin("Hello PAIGE");
  reconciler.commit();
  assert.equal(reconciler.pending(), null);
});

test("refused recovery preserves the draft and abandons the claim", () => {
  const { store, reconciler } = make();
  reconciler.begin("Important draft");
  reconciler.abandon();
  assert.equal(reconciler.pending(), null, "no stale operation remains to silently regenerate");
  // The draft itself is preserved by the composer, not by this claim.
  assert.equal(store._values.size, 0);
});

test("only a deliberate resubmission creates a new operation id", () => {
  const { reconciler } = make();
  const first = reconciler.begin("First message");
  const second = reconciler.resubmit("First message");
  assert.notEqual(second.key, first.key, "resubmission is a genuinely new operation");
  assert.equal(second.message, "First message");
  assert.equal(reconciler.pending().key, second.key);
});

test("a stale pending operation is not replayed", () => {
  let now = 1_000;
  const { reconciler } = make(() => now);
  const operation = reconciler.begin("Old draft");
  now += 16 * 60 * 1000; // past the reconciliation window
  const stale = reconciler.pending();
  assert.equal(stale, null, "a stale claim is not offered for automatic replay");
  const replayed = reconciler.replay(operation);
  assert.equal(replayed, null, "replay re-checks freshness and refuses the stale operation");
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
  assert.doesNotThrow(() => reconciler.commit());
  assert.doesNotThrow(() => reconciler.abandon());
});
