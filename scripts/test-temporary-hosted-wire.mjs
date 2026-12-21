// Offline checks for the hosted Temporary client contract.
//
// The browser adapter is the only place the hosted wire is shaped:
//   - an explicit hosted `temporary` selection becomes wire mode "temporary";
//   - the desktop plan/build mode never reaches that wire;
//   - the accepted turn must echo the requested mode;
//   - the server's chat_select header is the recorded conversation mode;
//   - a different account scope clears recorded modes;
//   - sidebar rows and draft intent carry the server-provided flag only.
//
// No network, provider or AWS call is made: fetch and EventSource are local
// fakes, and the modules are transpiled in-process from the repository source.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const chatId = "11111111-1111-4111-8111-111111111111";
const otherChat = "22222222-2222-4222-8222-222222222222";
const turnId = "33333333-3333-4333-8333-333333333333";
const scopeA = "a".repeat(64);
const scopeB = "b".repeat(64);

function load(relative, globals = {}) {
  const source = readFileSync(new URL(relative, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  new Function("exports", ...Object.keys(globals), outputText)(exports, ...Object.values(globals));
  return exports;
}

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

function browser(respond) {
  const requests = [];
  const sessionStorage = storage();
  const EventSource = class {
    static CLOSED = 2;
    readyState = 0;
    constructor(url, options) { Object.assign(this, { url, options }); }
    addEventListener() {}
    close() { this.readyState = EventSource.CLOSED; }
  };
  const fetch = async (path, options) => {
    const request = { path, options, body: JSON.parse(options.body) };
    requests.push(request);
    return respond(request);
  };
  const web = load("../src/adapter/web.ts", { fetch, sessionStorage, EventSource });
  return { web, requests, sessionStorage };
}

const listResponse = (scope) => Response.json([], { status: 200, headers: { "X-Paige-Conversation-Scope": scope } });

test("only an explicit Temporary selection reaches the hosted wire", () => {
  const { web } = browser(() => listResponse(scopeA));
  const map = (request) => web.toHostedArgs("ask_send", { request });

  assert.deepEqual(map({ message: "hi", chatId, mode: "build", temporary: true }),
    { message: "hi", chatId, mode: "temporary" });
  // The plan/build mode alone is never forwarded, even if it were mislabeled.
  assert.deepEqual(map({ message: "hi", chatId, mode: "plan" }), { message: "hi", chatId });
  assert.deepEqual(map({ message: "hi", chatId, mode: "temporary" }), { message: "hi", chatId });
  assert.deepEqual(map({ message: "hi", temporary: false }), { message: "hi" });
  assert.deepEqual(map({ message: "hi", chat_id: chatId, temporary: true }),
    { message: "hi", chatId, mode: "temporary" });
});

test("temporary sends carry the mode and require its echo", async () => {
  const { web, requests } = browser((request) => request.body.command === "chat_list"
    ? listResponse(scopeA)
    : Response.json({ chat_id: chatId, turn_id: turnId, mode: request.body.args.mode }, { status: 202 }));
  await web.webHostAdapter.invoke("chat_list");
  await web.webHostAdapter.invoke("ask_send", { request: { message: "hello", chatId: null, mode: "build", temporary: true } });
  const temporary = requests.find((request) => request.body.command === "ask_send");
  assert.deepEqual(temporary.body.args, { message: "hello", chatId: null, mode: "temporary" });
  assert.equal(web.getHostedChatMode(chatId), "temporary");

  await web.webHostAdapter.invoke("ask_send", { request: { message: "plain", chatId: null, mode: "plan" } });
  const plain = requests.filter((request) => request.body.command === "ask_send").at(-1);
  assert.deepEqual(plain.body.args, { message: "plain", chatId: null });
});

test("a missing or unexpected mode echo is an honest failure", async () => {
  const missing = browser((request) => request.body.command === "chat_list"
    ? listResponse(scopeA) : Response.json({ chat_id: chatId, turn_id: turnId }, { status: 202 }));
  await missing.web.webHostAdapter.invoke("chat_list");
  await assert.rejects(missing.web.webHostAdapter.invoke("ask_send", { request: { message: "x", temporary: true } }),
    /did not confirm that this turn started/);

  const unexpected = browser((request) => request.body.command === "chat_list"
    ? listResponse(scopeA) : Response.json({ chat_id: chatId, turn_id: turnId, mode: "temporary" }, { status: 202 }));
  await unexpected.web.webHostAdapter.invoke("chat_list");
  await assert.rejects(unexpected.web.webHostAdapter.invoke("ask_send", { request: { message: "x" } }),
    /did not confirm that this turn started/);
});

test("the conversation mode comes from the server chat_select header", async () => {
  const headers = new Map([[chatId, "temporary"], [otherChat, null]]);
  const { web } = browser((request) => {
    if (request.body.command === "chat_list") return listResponse(scopeA);
    const header = headers.get(request.body.args.id);
    return Response.json([], { status: 200, headers: header ? { "x-ask-conversation-mode": header } : {} });
  });
  await web.webHostAdapter.invoke("chat_list");
  assert.equal(web.getHostedChatMode(chatId), null);
  await web.webHostAdapter.invoke("chat_select", { id: chatId });
  assert.equal(web.getHostedChatMode(chatId), "temporary");
  await web.webHostAdapter.invoke("chat_select", { id: otherChat });
  assert.equal(web.getHostedChatMode(otherChat), "standard");
  assert.equal(web.getHostedChatMode(chatId), "temporary");
  assert.equal(web.getHostedChatMode(null), null);
});

test("a different account scope clears recorded conversation modes", async () => {
  let scope = scopeA;
  const { web } = browser((request) => request.body.command === "chat_list"
    ? listResponse(scope)
    : Response.json([], { status: 200, headers: { "x-ask-conversation-mode": "temporary" } }));
  await web.webHostAdapter.invoke("chat_list");
  await web.webHostAdapter.invoke("chat_select", { id: chatId });
  assert.equal(web.getHostedChatMode(chatId), "temporary");
  scope = scopeB;
  await web.webHostAdapter.invoke("chat_list");
  assert.equal(web.getHostedChatMode(chatId), null);
});

for (const status of [401, 403]) {
  test(`a denied conversation reopen (${status}) clears its verified mode scope`, async () => {
    let denied = false;
    const { web } = browser((request) => request.body.command === "chat_list"
      ? listResponse(scopeA)
      : denied ? Response.json({ error: "conversation_unavailable" }, { status })
        : Response.json([], { headers: { "x-ask-conversation-mode": "temporary" } }));
    await web.webHostAdapter.invoke("chat_list");
    await web.webHostAdapter.invoke("chat_select", { id: chatId });
    assert.equal(web.getHostedChatMode(chatId), "temporary");

    denied = true;
    await assert.rejects(web.webHostAdapter.invoke("chat_select", { id: chatId }),
      (error) => error.code === "UNAUTHORIZED" && error.httpStatus === status);
    assert.equal(web.getHostedChatMode(chatId), null);
    assert.equal(web.getHostedConversationScope(), null);
    denied = false;
    await web.webHostAdapter.invoke("chat_list");
    assert.equal(web.getHostedConversationScope(), scopeA);
    assert.equal(web.getHostedChatMode(chatId), null);
    await web.webHostAdapter.invoke("chat_select", { id: chatId });
    assert.equal(web.getHostedChatMode(chatId), "temporary");
  });
}

for (const status of [401, 403]) {
  for (const nextScope of [scopeA, scopeB]) {
    test(`a pending ${nextScope === scopeA ? "same" : "different"}-scope refresh cannot preserve a denied reopen (${status})`, async () => {
      let historyCalls = 0;
      let selectionCalls = 0;
      let finishHistory;
      let finishSelection;
      const { web } = browser((request) => {
        if (request.body.command === "chat_list") {
          if (++historyCalls === 1) return listResponse(scopeA);
          return new Promise((resolve) => { finishHistory = resolve; });
        }
        if (++selectionCalls === 1) return Response.json([], { headers: { "x-ask-conversation-mode": "temporary" } });
        return new Promise((resolve) => { finishSelection = resolve; });
      });
      await web.webHostAdapter.invoke("chat_list");
      await web.webHostAdapter.invoke("chat_select", { id: chatId });
      const reopening = web.webHostAdapter.invoke("chat_select", { id: chatId });
      const refreshing = web.webHostAdapter.invoke("chat_list");
      finishSelection(Response.json({ error: "conversation_unavailable" }, { status }));
      await assert.rejects(reopening, (error) => error.httpStatus === status);
      const atDenial = { mode: web.getHostedChatMode(chatId), scope: web.getHostedConversationScope() };
      finishHistory(listResponse(nextScope));
      await refreshing;
      const afterRefresh = { mode: web.getHostedChatMode(chatId), scope: web.getHostedConversationScope() };
      assert.deepEqual({ atDenial, afterRefresh }, {
        atDenial: { mode: null, scope: null },
        afterRefresh: { mode: null, scope: nextScope },
      });
    });
  }
}

for (const nextScope of [scopeA, scopeB]) {
  test(`a late reopen denial preserves a freshly verified ${nextScope === scopeA ? "same" : "different"} scope`, async () => {
    let scope = scopeA;
    let finishDeniedRead;
    const { web } = browser((request) => {
      if (request.body.command === "chat_list") return listResponse(scope);
      if (request.body.args.id === otherChat) return new Promise((resolve) => { finishDeniedRead = resolve; });
      return Response.json([], { headers: { "x-ask-conversation-mode": "temporary" } });
    });
    await web.webHostAdapter.invoke("chat_list");
    const delayedRead = web.webHostAdapter.invoke("chat_select", { id: otherChat });
    scope = nextScope;
    await web.webHostAdapter.invoke("chat_list");
    await web.webHostAdapter.invoke("chat_select", { id: chatId });
    finishDeniedRead(Response.json({ error: "conversation_unavailable" }, { status: 401 }));
    await assert.rejects(delayedRead, (error) => error.code === "UNAUTHORIZED");
    assert.equal(web.getHostedConversationScope(), nextScope);
    assert.equal(web.getHostedChatMode(chatId), "temporary");
  });
}

test("hosted history rows admit only a boolean server temporary flag", async () => {
  const { web, sessionStorage } = browser(() => listResponse(scopeA));
  const history = load("../src/ask/hostedHistory.ts", { require: () => web, sessionStorage });
  const row = { id: chatId, title: "Temporary", updated_at: "2026-12-11T18:00:00.000Z",
    is_archived: false, message_count: 2, temporary: true };
  const flagged = await history.readHostedChatList([row], null, null);
  assert.equal(flagged.chats[0].temporary, true);
  const plain = await history.readHostedChatList([{ ...row, temporary: undefined }], null, null);
  assert.equal(plain.chats[0].temporary, undefined);
  await assert.rejects(history.readHostedChatList([{ ...row, temporary: "yes" }], null, null),
    /Saved conversations are unavailable/);
});

test("the Temporary draft intent is one boolean beside the draft and clears with it", () => {
  const drafts = load("../src/ask/composerDraft.ts");
  const store = storage();
  const key = drafts.temporaryDraftKey(scopeA, null);
  assert.equal(drafts.readTemporaryDraft(store, key), false);
  drafts.writeTemporaryDraft(store, key, true);
  assert.equal(drafts.readTemporaryDraft(store, key), true);
  assert.equal(store.getItem(key), "1");
  drafts.writeTemporaryDraft(store, key, false);
  assert.equal(drafts.readTemporaryDraft(store, key), false);
  drafts.writeTemporaryDraft(store, key, true);
  drafts.clearComposerDrafts(store);
  assert.equal(drafts.readTemporaryDraft(store, key), false);
});

test("the hosted screen keeps one Temporary action, one status line and no Memory prompt", () => {
  const screen = readFileSync(new URL("../src/screens/AskPaige.tsx", import.meta.url), "utf8");
  const ask = readFileSync(new URL("../src/hooks/useAsk.ts", import.meta.url), "utf8");
  assert.match(screen, /New temporary chat/);
  assert.match(screen, /Temporary conversation · Memory is skipped for this chat/);
  assert.match(screen, /getHostedChatMode/);
  assert.match(screen, /temporary: temporaryChat/);
  assert.match(ask, /!hostAdapter\.isNative && composer\.temporary === true/);
  for (const banned of ["Delete temporary chat", "Convert to standard", "Save this chat to Memory"]) {
    assert.ok(!screen.includes(banned), `Temporary UI must not offer: ${banned}`);
  }
});
