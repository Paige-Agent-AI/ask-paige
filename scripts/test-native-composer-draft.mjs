import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { compileFixture } from "./fixture-compiler.mjs";

const compiled = {};
const code = readFileSync(new URL("../src/ask/nativeComposerDraft.ts", import.meta.url), "utf8");
new Function("exports", await compileFixture(code))(compiled);
const { createNativeComposerDrafts } = compiled;
const rev = n => n.toString(16).padStart(64, "0");
function fixture() {
  let counter = 0;
  const storage = new Map();
  const calls = [];
  const put = (key, body) => {
    const snapshot = { revision: rev(++counter), body };
    storage.set(key, snapshot);
    return snapshot;
  };
  const exchange = async (id, request) => {
    calls.push({ id, request });
    const current = storage.get(id) ?? { revision: rev(101), body: "" };
    if (request.kind === "read") return current;
    if (request.kind !== "save" || request.revision !== current.revision) throw Error("stale");
    return put(id, request.body);
  };
  return { storage, calls, put, exchange, mount: () => createNativeComposerDrafts(exchange) };
}

test("native restart restores text alone by account, including a second chat and New chat", async () => {
  const owner = fixture();
  const drafts = owner.mount();
  await Promise.all([drafts.change("first", "next"), drafts.change("second", "reply"), drafts.change(null, "new")]);
  const reopened = owner.mount();
  await reopened.open("first");
  assert.equal(reopened.body("first"), "next");
  assert.equal(reopened.body(null), "");
  await Promise.all([reopened.open("second"), reopened.open(null)]);
  assert.equal(reopened.body("second"), "reply");
  assert.equal(reopened.body(null), "new");
  assert.equal(fixture().mount().body("first"), "");
  assert.deepEqual(owner.calls.slice(-3).map(c => c.request), [{kind:"read"}, {kind:"read"}, {kind:"read"}]);
  assert.ok(owner.calls.filter(c => c.request.kind === "save").every(c =>
    Object.keys(c.request).sort().join(",") === "body,kind,revision"));
});

test("typing and switching during a read cannot restore stale text over edits", async () => {
  const f = fixture();
  f.put("a", "earlier");
  f.put("b", "second");
  const gate = Promise.withResolvers();
  const drafts = createNativeComposerDrafts(async (key, request) => {
    if (key === "a" && request.kind === "read") await gate.promise;
    return f.exchange(key, request);
  });
  const pending = drafts.open("a");
  assert.equal(drafts.ready("a"), false);
  await assert.rejects(drafts.submit("a", "earlier", () => assert.fail("early send")), /Nothing was sent/);
  void drafts.change("a", "newer");
  await drafts.open("b");
  gate.resolve();
  await pending;
  assert.equal(drafts.body("b"), "second");
  assert.equal(drafts.body("a"), "newer");
  assert.equal(f.storage.get("a").body, "earlier");
  assert.equal(drafts.ready("a"), false);
  assert.match(drafts.error("a"), /different draft/);
  assert.ok(f.calls.every(c => c.request.kind === "read"));
});

test("a failed initial read blocks sends until explicit recovery", async () => {
  const f = fixture();
  f.put("a", "saved");
  let fail = true;
  const drafts = createNativeComposerDrafts(async (key, req) => {
    if (fail) throw Error("unavailable");
    return f.exchange(key, req);
  });
  await drafts.open("a");
  assert.equal(drafts.ready("a"), false);
  assert.equal(drafts.retryable("a"), true);
  await assert.rejects(drafts.submit("a", "saved", () => assert.fail("unverified")), /Nothing was sent/);
  fail = false;
  await drafts.open("a");
  assert.equal(drafts.ready("a"), true);
  assert.equal(drafts.body("a"), "saved");
});

test("mode changes invalidate an outstanding read or write before Temporary typing", async () => {
  for (const kind of ["read", "save"]) {
    const f = fixture();
    const gate = Promise.withResolvers();
    const drafts = createNativeComposerDrafts(async (id, req) => {
      if (req.kind === kind) await gate.promise;
      return f.exchange(id, req);
    });
    const pending = kind === "read" ? drafts.open("a") : drafts.change("a", "normal");
    await Promise.resolve();
    await drafts.change("a", "private", true);
    gate.resolve();
    await pending;
    assert.equal(drafts.body("a", true), "private");
    assert.equal(drafts.body("a"), "");
    assert.ok(!f.calls.some(c => c.request.body === "private"));
    await drafts.open("a");
    assert.notEqual(drafts.body("a"), "private");
  }
});

test("identity rejection invalidates the mounted cache, queued saves and other late reads", async () => {
  const f = fixture();
  f.put("a", "saved");
  const gate = Promise.withResolvers();
  const drafts = createNativeComposerDrafts(async (id, req) => {
    if (id === "bad") throw "Reopen the original account to restore drafts.";
    if (id === "later") await gate.promise;
    return f.exchange(id, req);
  });
  await drafts.open("a");
  const later = drafts.change("later", "later edit");
  await drafts.open("bad");
  gate.resolve();
  await later;
  assert.equal(drafts.body("a"), "");
  assert.equal(drafts.ready("a"), false);
  assert.equal(drafts.retryable("a"), false);
  assert.equal(drafts.body("later"), "");
  assert.equal(f.storage.has("later"), false);
  assert.equal(f.storage.get("a").body, "saved");
});

test("archive and send wait for the last acknowledged write and refuse on failure", async () => {
  const f = fixture();
  const gate = Promise.withResolvers();
  const drafts = createNativeComposerDrafts(async (id, req) => {
    if (req.kind === "save") await gate.promise;
    return f.exchange(id, req);
  });
  await drafts.open("a");
  void drafts.change("a", "first");
  void drafts.change("a", "latest");
  assert.equal(drafts.pending("a"), true);
  let finished = false;
  const archive = drafts.settled("a").then(ok => { finished = true; return ok; });
  await Promise.resolve();
  assert.equal(finished, false);
  gate.resolve();
  assert.equal(await archive, true);
  assert.equal(f.storage.get("a").body, "latest");
  f.put("a", "conflict");
  await drafts.change("a", "unsaved");
  assert.equal(await drafts.settled("a"), false);
  await assert.rejects(drafts.submit("a", "unsaved", () => assert.fail("unsaved")), /Nothing was sent/);
});

test("first save starts immediately, pending edits coalesce and stale send completion cannot clear newer text", async () => {
  const f = fixture();
  const gate = Promise.withResolvers();
  const writes = [];
  const drafts = createNativeComposerDrafts(async (key, request) => {
    if (request.kind === "save") {
      writes.push(request.body);
      await gate.promise;
    }
    return f.exchange(key, request);
  });
  await drafts.open("x");
  const pending = drafts.change("x", "one");
  const accepted = drafts.capture("x");
  void drafts.change("x", "two");
  void drafts.change("x", "three");
  assert.deepEqual(writes, ["one"]);
  await accepted();
  gate.resolve();
  await pending;
  assert.deepEqual(writes, ["one", "three"]);
  assert.equal(f.storage.get("x").body, "three");
  await drafts.change("x", "one");
  await accepted();
  assert.equal(drafts.body("x"), "one");
});

test("failed send keeps text, acceptance clears just its submitted revision, no replay", async () => {
  const f = fixture();
  const first = f.mount();
  await first.change(null, "waiting");
  await first.submit(null, "waiting", async () => null);
  const restarted = f.mount();
  await restarted.open(null);
  assert.equal(restarted.body(null), "waiting");
  await restarted.change("a", "other");
  await restarted.submit(null, "waiting", async token => {
    assert.equal(token, f.storage.get(null).revision);
    return { chat_id:"chat-a0-23", composer_revision:f.put(null, "").revision };
  });
  const next = f.mount();
  await next.open(null);
  await next.open("a");
  assert.equal(next.body(null), "");
  assert.equal(next.body("a"), "other");
  assert.equal(f.calls.filter(c => c.request.kind === "save" && !c.request.body).length, 0);
});

test("a submitted draft freezes native writes until the new revision resumes a newer edit", async () => {
  const f = fixture();
  const drafts = f.mount();
  await drafts.open("a");
  void drafts.change("a", "send this");
  const accepted = await drafts.submit("a", "send this", async token => {
    assert.equal(token, f.storage.get("a").revision);
    await drafts.change("a", "next");
    assert.equal(f.storage.get("a").body, "send this");
    return { chat_id:"a", composer_revision:f.put("a", "").revision };
  });
  assert.equal(await drafts.settled("a"), true);
  assert.equal(f.calls.at(-1).request.revision, accepted.composer_revision);
  assert.equal(f.storage.get("a").body, "next");
});

test("missing, malformed, zero, unchanged or misdirected receipts cannot navigate, replay or clear", async () => {
  for (const result of [{chat_id:"a"},{chat_id:"a",composer_revision:"bad"},
    {chat_id:"a",composer_revision:rev(0)}, {chat_id:"a",composer_revision:rev(1)},{chat_id:"other",composer_revision:rev(2)}]) {
    const f = fixture();
    const drafts = f.mount();
    await drafts.change("a", "message");
    let runs = 0;
    const started = await drafts.submit("a", "message", async () => { runs++; return result; });
    assert.equal(started, null);
    assert.equal(runs, 1);
    assert.equal(drafts.body("a"), "message");
    assert.match(drafts.error("a"), /removal/);
    assert.equal(f.calls.length, 2);
  }
});

test("New chat keeps its draft and error in place on invalid native receipt", async () => {
  for (const result of [{chat_id:"chat-a0-7"}, {chat_id:"chat-a0-7",composer_revision:rev(0)},
    {chat_id:"chat-a0-7",composer_revision:"wrong"}, {chat_id:" ",composer_revision:rev(2)},
    {chat_id:"not-a-native-id",composer_revision:rev(2)}]) {
    const f = fixture();
    const drafts = f.mount();
    await drafts.change(null, "unsent");
    let calls = 0;
    const started = await drafts.submit(null, "unsent", async () => { calls++; return result; });
    assert.equal(started, null);
    assert.equal(calls, 1);
    assert.equal(drafts.body(null), "unsent");
    assert.equal(f.storage.get(null).body, "unsent");
    assert.match(drafts.error(null), /removal/);
    assert.equal(f.calls.length, 2);
  }
});

test("an acknowledged first pin retains a failed request in that chat, without dropping newer New chat text", async () => {
  const f = fixture();
  const drafts = f.mount();
  await drafts.change(null, "request");
  drafts.adoptNew("pinned");
  assert.equal(drafts.body("pinned"), "request");
  await drafts.open("pinned");
  await drafts.open(null);
  assert.equal(f.storage.get("pinned").body, "request");
  assert.equal(f.storage.get(null).body, "");
  await drafts.change(null, "another");
  drafts.adoptNew("pinned2");
  await drafts.change(null, "newer");
  await drafts.open("pinned2");
  assert.equal(f.storage.get(null).body, "newer");
});

test("a failed transfer preserves the original and exposes a save failure", async () => {
  const f = fixture();
  const drafts = createNativeComposerDrafts(async (id, req) => {
    if (id === "pinned" && req.kind === "save") throw Error("rejected");
    return f.exchange(id, req);
  });
  await drafts.change(null, "keep");
  drafts.adoptNew("pinned");
  await drafts.open("pinned");
  assert.equal(f.storage.get(null).body, "keep");
  assert.match(drafts.error("pinned"), /save/);
});

test("a first pin cannot overwrite a destination that already has a draft", async () => {
  const f = fixture();
  const drafts = f.mount();
  await drafts.change(null, "new");
  f.put("existing", "original");
  drafts.adoptNew("existing");
  await drafts.open("existing");
  assert.equal(f.storage.get("existing").body, "original");
  assert.equal(f.storage.get(null).body, "new");
  assert.match(drafts.error("existing"), /save/);
});

test("a stale writer keeps local text and never refreshes the revision to overwrite another writer", async () => {
  const f = fixture();
  const drafts = f.mount();
  await drafts.open("a");
  f.put("a", "other writer");
  await drafts.change("a", "my edit");
  await drafts.open("a");
  assert.equal(f.calls.filter(c => c.request.kind === "read").length, 1);
  assert.equal(drafts.body("a"), "my edit");
  assert.equal(f.storage.get("a").body, "other writer");
  assert.match(drafts.error("a"), /save/);
});

test("a late read cannot resurrect a deleted draft and temporary text never crosses IPC", async () => {
  const f = fixture();
  f.put("a", "old");
  const drafts = f.mount();
  const pending = drafts.open("a");
  drafts.forget("a");
  await pending;
  assert.equal(drafts.body("a"), "");
  await drafts.change("temporary", "ephemeral", true);
  await drafts.capture("temporary", true)();
  assert.equal(f.calls.length, 1);
});

test("reject malformed native replies and wrong save acknowledgements without exposing error content", async () => {
  for (const reply of [null, {revision:"bad", body:"hidden"}, {revision:rev(1), body:7}]) {
    const drafts = createNativeComposerDrafts(async () => reply);
    await drafts.open("a");
    assert.equal(drafts.body("a"), "");
    assert.match(drafts.error("a"), /open/);
  }
  const drafts = createNativeComposerDrafts(async (_, req) =>
    req.kind === "read" ? {revision:rev(1), body:""} : {revision:rev(2), body:"wrong"});
  await drafts.change("a", "mine");
  assert.equal(drafts.body("a"), "mine");
  assert.match(drafts.error("a"), /save/);
});

test("native size limit counts Unicode scalars, never silently truncates, and recovers on edit", async () => {
  const f = fixture();
  const drafts = f.mount();
  const valid = "🌍".repeat(24_000);
  await drafts.change(null, valid);
  for (const text of [valid + "x", "bad\0text"]) {
    await drafts.change(null, text);
    assert.equal(drafts.body(null), text);
    assert.equal(f.storage.get(null).body, valid);
    assert.match(drafts.error(null), /24,000/);
  }
  await drafts.change(null, "fixed");
  assert.equal(f.storage.get(null).body, "fixed");
  assert.equal(drafts.error(null), undefined);
});
