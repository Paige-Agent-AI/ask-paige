import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const key = "ask-paige.public-draft.v1";
const now = 1_800_000_000_000;
const text = "Review the proposal.\n\nKeep the details 📋.";
const source = readFileSync(new URL("../src/ask/websiteDraft.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});

function browser(search = "?entry=website", settings = {}) {
  const values = new Map([[key, JSON.stringify({ text, createdAt: now })], ["unrelated", "untouched"]]);
  let location = new URL(`/app${search}#composer`, "https://ask.example.test");
  const state = { preserve: true };
  const replacement = [];
  const window = {
    get location() { return location; },
    get sessionStorage() {
      if (settings.noStorage) throw new Error("Storage unavailable");
      return {
        getItem: (name) => values.get(name) ?? null,
        setItem(name, value) {
          if (settings.noWrite) throw new Error("Writing unavailable");
          values.set(name, value);
        },
        removeItem(name) {
          if (settings.noRemove) throw new Error("Removal unavailable");
          values.delete(name);
        },
      };
    },
    history: { state, replaceState(receivedState, _unused, next) {
      if (settings.noReplace) throw new Error("History unavailable");
      assert.equal(receivedState, state);
      replacement.push(next.href);
      location = next;
    } },
  };
  const exports = {};
  new Function("exports", "window", "Date", outputText)(exports, window, { now: () => now });
  return { ...exports, values, replacement, get url() { return location.href; } };
}

test("website entry keeps the exact editable text until transfer is acknowledged", () => {
  const client = browser("?theme=dark&entry=website&label=Coffee%20%2B%20Tea&tag=%7e");
  const original = client.values.get(key);
  const draft = client.readWebsiteDraft();
  assert.equal(draft.text, text);
  assert.equal(draft.expiresAt, now + 30 * 60 * 1000);
  assert.equal(client.values.get(key), original);
  assert.deepEqual(client.replacement, []);

  client.finishWebsiteDraft(draft);
  assert.equal(client.values.has(key), false);
  assert.equal(client.values.get("unrelated"), "untouched");
  assert.equal(client.url, "https://ask.example.test/app?theme=dark&label=Coffee%20%2B%20Tea&tag=%7e#composer");
  assert.deepEqual(client.replacement, [client.url]);
  assert.equal(client.readWebsiteDraft(), null);
});

test("missing, wrong or repeated entry markers cannot load a draft", () => {
  for (const search of ["", "?prompt=Hello", "?entry=other", "?entry=website&entry=other", "?entry=website&entry=website"]) {
    const client = browser(search);
    assert.equal(client.readWebsiteDraft(), null);
    assert.equal(client.values.has(key), true);
  }
});

test("draft data requires the exact shape, current age and at most 8000 UTF-16 units", () => {
  const client = browser();
  const keep = (record) => client.values.set(key, JSON.stringify(record));
  keep({ text: "📋".repeat(4000), createdAt: now - 30 * 60 * 1000 + 1 });
  assert.equal(client.readWebsiteDraft().text.length, 8000);
  const invalid = [null, [], { text }, { text, createdAt: now, other: true },
    { text, createdAt: String(now) }, { text, createdAt: now + 1 },
    { text, createdAt: now - 30 * 60 * 1000 }, { text: "  ", createdAt: now },
    { text: " untrimmed ", createdAt: now }, { text: "📋".repeat(4000) + "x", createdAt: now }];
  for (const record of invalid) {
    keep(record);
    assert.equal(client.readWebsiteDraft(), null);
  }
  client.values.set(key, "{malformed");
  assert.equal(client.readWebsiteDraft(), null);
  assert.equal(client.values.has(key), true);
  assert.deepEqual(client.replacement, []);
});

test("browser storage and history exceptions keep the normal composer available", () => {
  assert.equal(browser(undefined, { noStorage: true }).readWebsiteDraft(), null);
  const storageDenied = browser(undefined, { noRemove: true });
  storageDenied.finishWebsiteDraft(storageDenied.readWebsiteDraft());
  assert.equal(storageDenied.values.has(key), true);
  assert.equal(storageDenied.readWebsiteDraft(), null);
  const historyDenied = browser(undefined, { noReplace: true });
  historyDenied.finishWebsiteDraft(historyDenied.readWebsiteDraft());
  assert.equal(historyDenied.values.has(key), false);
  assert.equal(historyDenied.readWebsiteDraft(), null);
});

test("the confirmed workspace can recover the edited website draft without extending its lifetime", () => {
  const client = browser();
  const scope = "a".repeat(64);
  const original = client.readWebsiteDraft();
  const claimed = client.retainWebsiteDraft(original, scope);
  const edited = client.retainWebsiteDraft(claimed, scope, " Keep the edited wording. ");
  assert.deepEqual(client.readWebsiteDraft(), edited);
  assert.equal(edited.text, " Keep the edited wording. ");
  assert.equal(edited.expiresAt, original.expiresAt);
  assert.equal(edited.scope, scope);
  assert.equal(client.retainWebsiteDraft(edited, "b".repeat(64)), null);
  assert.equal(client.retainWebsiteDraft(edited, "invalid"), null);
  assert.equal(client.retainWebsiteDraft(claimed, scope, "Old snapshot"), null);
  client.finishWebsiteDraft(claimed);
  assert.deepEqual(client.readWebsiteDraft(), edited);
  client.finishWebsiteDraft(edited);
  assert.equal(client.readWebsiteDraft(), null);
});

test("an unavailable write cannot create a persisted workspace claim", () => {
  const client = browser(undefined, { noWrite: true });
  const draft = client.readWebsiteDraft();
  assert.equal(client.retainWebsiteDraft(draft, "a".repeat(64)), null);
  assert.deepEqual(client.readWebsiteDraft(), draft);
});
