import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../src/ask/composerDraft.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const exports = {};
new Function("exports", outputText)(exports);
const { composerDraftKey, readComposerDraft, writeComposerDraft, clearComposerDraft, clearComposerDrafts } = exports;

function storage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    get length() { return values.size; },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

test("drafts are separated by verified scope and conversation", () => {
  const scope = "a".repeat(64);
  assert.equal(composerDraftKey(null, null), "paige.composer-draft.v1.local.new");
  assert.equal(composerDraftKey(scope, "chat-1"), `paige.composer-draft.v1.${scope}.chat-1`);
  assert.notEqual(composerDraftKey(scope, "chat-1"), composerDraftKey(scope, "chat-2"));
  assert.notEqual(composerDraftKey(scope, null), composerDraftKey("b".repeat(64), null));
  assert.notEqual(composerDraftKey(scope, null), composerDraftKey(null, null));
});

test("a draft round-trips and is removed when emptied or sent", () => {
  const store = storage();
  const key = composerDraftKey(null, "chat-1");
  writeComposerDraft(store, key, "Half a thought");
  assert.equal(readComposerDraft(store, key), "Half a thought");
  writeComposerDraft(store, key, "");
  assert.equal(readComposerDraft(store, key), "");
  writeComposerDraft(store, key, "Send me");
  clearComposerDraft(store, key);
  assert.equal(readComposerDraft(store, key), "");
});

test("oversized drafts are refused rather than truncated", () => {
  const store = storage();
  const key = composerDraftKey(null, null);
  writeComposerDraft(store, key, "x".repeat(20_000));
  assert.equal(readComposerDraft(store, key).length, 20_000);
  writeComposerDraft(store, key, "y".repeat(20_001));
  assert.equal(readComposerDraft(store, key), "");
});

test("unavailable storage falls back to the in-memory draft", () => {
  const failing = {
    getItem: () => { throw new Error("denied"); },
    setItem: () => { throw new Error("denied"); },
    removeItem: () => { throw new Error("denied"); },
  };
  assert.equal(readComposerDraft(failing, "key"), "");
  assert.doesNotThrow(() => writeComposerDraft(failing, "key", "text"));
  assert.doesNotThrow(() => clearComposerDraft(failing, "key"));
  const foreign = storage({ key: 42 });
  assert.equal(readComposerDraft(foreign, "key"), "");
});

test("ending the session removes every draft but leaves unrelated tab state", () => {
  const scope = "a".repeat(64);
  const store = storage({
    [composerDraftKey(scope, "chat-1")]: "First draft",
    [composerDraftKey(scope, null)]: "New conversation draft",
    [composerDraftKey(null, "chat-2")]: "Local draft",
    ["paige.hosted.pending-sends.v2." + scope]: "{}",
    "paige.appearance": "dark",
  });
  clearComposerDrafts(store);
  assert.deepEqual([...store.values.keys()].sort(), [
    "paige.appearance", "paige.hosted.pending-sends.v2." + scope,
  ].sort());
});
