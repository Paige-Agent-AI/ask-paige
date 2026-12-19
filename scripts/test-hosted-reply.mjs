import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const chatId = "11111111-1111-4111-8111-111111111111";
const newerChat = "22222222-2222-4222-8222-222222222222";
const intentId = "33333333-3333-4333-8333-333333333333";
const userId = "44444444-4444-4444-8444-444444444444";
const replyId = "55555555-5555-4555-8555-555555555555";
const scopeHeader = "X-Paige-Conversation-Scope";
const accountScope = "a".repeat(64);
const otherScope = "b".repeat(64);
const accepted = { chat_id: chatId, turn_id: intentId, turnId: intentId };
const terminal = { chat_id: chatId, turn_id: intentId, state: "FINAL", rowId: replyId };
const assistant = { id: replyId, role: "assistant", content: "Hello from the saved conversation.", seq: 2,
  interactive_intent_id: intentId, interactive_terminal_state: "FINAL" };
const rows = [{ id: userId, role: "user", content: "Hello, PAIGE.", seq: 1 }, assistant];
const summary = { id: chatId, title: "Saved conversation", updated_at: "2026-12-11T18:00:00.000Z",
  is_archived: false, message_count: 2 };

function load(path, globals = {}) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  new Function("exports", ...Object.keys(globals), outputText)(exports, ...Object.values(globals));
  return exports;
}

function browser(receive) {
  const requests = [];
  const sources = [];
  let status = 202;
  let result = accepted;
  let json = true;
  let headers;
  const EventSource = class extends EventTarget {
    static CLOSED = 2;
    readyState = 0;
    constructor(url, options) {
      super();
      Object.assign(this, { url, options });
      sources.push(this);
    }
    close() { this.readyState = EventSource.CLOSED; }
    frame(name, record, id = replyId) {
      this.dispatchEvent(new MessageEvent(name, { data: JSON.stringify(record), lastEventId: id }));
    }
  };
  const fetch = async (path, options) => {
    const request = { path, options, body: JSON.parse(options.body) };
    requests.push(request);
    if (receive) return receive(request);
    return json ? Response.json(result, { status, headers }) : new Response(result, { status, headers });
  };
  const storage = new Map();
  const sessionStorage = { getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key) };
  const reloadWeb = () => load("../src/adapter/web.ts", { EventSource, fetch, sessionStorage });
  const web = reloadWeb();
  const reloadHistory = () => load("../src/ask/hostedHistory.ts", { require: () => web, sessionStorage });
  return { web, reloadWeb, history: reloadHistory(), reloadHistory, requests, sources, storage, respond(code, payload, asJSON = true, responseHeaders) {
    status = code;
    result = payload;
    json = asJSON;
    headers = responseHeaders;
  } };
}

async function authorize(web, respond) {
  respond(200, [summary], true, { [scopeHeader]: accountScope });
  await web.webHostAdapter.invoke("chat_list");
  respond(202, accepted);
}

test("a website draft can acknowledge the signed-in index without restoring any conversation", async () => {
  const { history } = browser();
  const indexed = await history.readHostedChatList([summary], null, chatId);
  assert.equal(indexed.active_id, null);
  assert.equal(indexed.chats[0].id, chatId);
  assert.deepEqual(indexed.chats[0].messages, []);
  await assert.rejects(history.readHostedChatList([{}], null, null), /unavailable/);
  await assert.rejects(history.readHostedChatList([summary], null, chatId, terminal), /couldn’t be confirmed/);
});

test("one accepted send opens an authenticated event feed for the exact conversation and intent", async () => {
  const { web, requests, sources, respond } = browser();
  await authorize(web, respond);
  const received = [];
  await web.webHostAdapter.listen(web.HOSTED_CONVERSATION_EVENT, ({ payload }) => received.push(payload));
  assert.equal(sources.length, 0);
  assert.deepEqual(await web.webHostAdapter.invoke("ask_send", { request: { chat_id: null, message: "Hello, PAIGE." } }), accepted);
  assert.equal(requests.length, 2);
  const sent = requests[1];
  assert.equal(sent.path, "/api/ask/v1/commands");
  assert.equal(sent.options.credentials, "include");
  assert.ok(sent.options.headers["Idempotency-Key"]);
  assert.equal(sent.options.headers[scopeHeader], accountScope);
  assert.deepEqual(sent.body, { command: "ask_send", args: { chatId: null, message: "Hello, PAIGE." } });
  const [source] = sources;
  assert.deepEqual(source.options, { withCredentials: true });
  assert.equal(source.url, `/api/ask/v1/events?chat_id=${chatId}&intent_id=${intentId}`);
  const frame = { role: "assistant", turn_id: replyId, interactive_intent_id: intentId };
  source.frame("FINAL", { ...frame, interactive_intent_id: newerChat });
  source.frame("FINAL", { ...frame, interactive_intent_id: undefined });
  source.frame("FINAL", { ...frame, thread_id: newerChat });
  source.frame("FINAL", { ...frame, role: "user" });
  source.frame("FINAL", frame, newerChat);
  source.frame("WAIT_WORK", frame);
  assert.deepEqual(received, []);
  source.frame("FINAL", frame);
  source.frame("FINAL", frame);
  assert.deepEqual(received, [terminal]);
  assert.equal(source.readyState, 2);
  assert.equal(requests.length, 2);
});

test("an explicit first-send retry after reload recovers the accepted Work with the same key and body", async () => {
  const message = "Save this accented draft — déjà vu";
  let acceptedKey;
  let creates = 0;
  const browserTab = browser(({ options, body }) => {
    if (body.command === "chat_list") return Response.json([summary], { headers: { [scopeHeader]: accountScope } });
    assert.deepEqual(body, { command: "ask_send", args: { chatId: null, message } });
    assert.equal(options.headers[scopeHeader], accountScope);
    const key = options.headers["Idempotency-Key"];
    if (!acceptedKey) {
      acceptedKey = key;
      creates++;
      throw new TypeError("response lost after original acceptance");
    }
    if (key === acceptedKey) return Response.json(accepted, { status: 202 });
    creates++;
    return Response.json({ chat_id: newerChat, turn_id: userId }, { status: 202 });
  });
  const send = (web) => web.webHostAdapter.invoke("ask_send", { request: { chat_id: null, message } });
  await browserTab.web.webHostAdapter.invoke("chat_list");
  await assert.rejects(send(browserTab.web), /Could not reach PAIGE Cloud/);
  assert.equal(browserTab.web.hasPendingHostedSend(null), true);
  assert.equal(browserTab.storage.size, 1);
  assert.equal([...browserTab.storage.values()].some((value) => value.includes(message)), false);

  const cold = browserTab.reloadWeb();
  assert.equal(cold.hasPendingHostedSend(null), false);
  await cold.webHostAdapter.listen(cold.HOSTED_CONVERSATION_EVENT, () => {});
  assert.deepEqual(await cold.webHostAdapter.invoke("chat_list"), [summary]);
  assert.equal(cold.hasPendingHostedSend(null), true);
  assert.equal(browserTab.requests.filter((request) => request.body.command === "ask_send").length, 1);
  assert.equal(browserTab.sources.length, 0);

  assert.deepEqual(await send(cold), accepted);
  assert.equal(creates, 1);
  assert.equal(cold.hasPendingHostedSend(null), false);
  assert.equal(browserTab.storage.size, 0);
  assert.equal(browserTab.sources[0].url, `/api/ask/v1/events?chat_id=${chatId}&intent_id=${intentId}`);
  assert.deepEqual(await send(cold), { chat_id: newerChat, turn_id: userId });
  assert.equal(creates, 2);
  const keys = browserTab.requests.filter((request) => request.body.command === "ask_send")
    .map((request) => request.options.headers["Idempotency-Key"]);
  assert.equal(keys[0], keys[1]);
  assert.notEqual(keys[1], keys[2]);
});

test("edits, another conversation and an explicit new draft receive distinct send keys", async () => {
  const { web, reloadWeb, requests } = browser(({ body }) => body.command === "chat_list"
    ? Response.json([summary], { headers: { [scopeHeader]: accountScope } })
    : Response.json({ error: "acknowledgement unavailable" }, { status: 409 }));
  const rejectedSend = (adapter, target, message) => assert.rejects(adapter.webHostAdapter.invoke("ask_send", {
    request: { chat_id: target, message },
  }), /acknowledgement unavailable/);
  await web.webHostAdapter.invoke("chat_list");
  await rejectedSend(web, null, "Original");
  await rejectedSend(web, null, "Edited");
  await rejectedSend(web, chatId, "Original");
  const cold = reloadWeb();
  await cold.webHostAdapter.invoke("chat_list");
  await rejectedSend(cold, null, "Original");
  await rejectedSend(cold, chatId, "Original");
  cold.startNewHostedDraft();
  assert.equal(cold.hasPendingHostedSend(null), false);
  assert.equal(cold.hasPendingHostedSend(chatId), true);
  await rejectedSend(cold, null, "Original");

  const keys = requests.filter((request) => request.body.command === "ask_send")
    .map((request) => request.options.headers["Idempotency-Key"]);
  assert.equal(new Set(keys.slice(0, 3)).size, 3);
  assert.equal(keys[3], keys[0]);
  assert.equal(keys[4], keys[2]);
  assert.equal(keys.slice(0, 5).includes(keys[5]), false);
});

test("a signed-in account change cannot expose or replay another account’s pending draft", async () => {
  let scope = accountScope;
  let allowed = true;
  let includeScope = true;
  const tab = browser(({ body, options }) => {
    if (body.command === "chat_list") {
      if (!allowed) return Response.json({}, { status: 403, headers: { [scopeHeader]: scope } });
      return Response.json([], { headers: includeScope ? { [scopeHeader]: scope } : {} });
    }
    if (options.headers[scopeHeader] !== scope) return Response.json({ error: "workspace changed" }, { status: 403 });
    throw new TypeError("response lost after original acceptance");
  });
  const submit = (web) => web.webHostAdapter.invoke("ask_send", { request: { chat_id: null, message: "Hello" } });
  await tab.web.webHostAdapter.invoke("chat_list");
  await assert.rejects(submit(tab.web), /Could not reach PAIGE Cloud/);
  assert.equal(tab.web.hasPendingHostedSend(null), true);
  const originalKey = tab.requests.at(-1).options.headers["Idempotency-Key"];

  scope = otherScope;
  await assert.rejects(submit(tab.web), /workspace changed/);
  assert.equal(tab.web.hasPendingHostedSend(null), false);
  const second = tab.reloadWeb();
  await second.webHostAdapter.invoke("chat_list");
  assert.equal(second.hasPendingHostedSend(null), false);
  await assert.rejects(submit(second), /Could not reach PAIGE Cloud/);
  assert.notEqual(tab.requests.at(-1).options.headers["Idempotency-Key"], originalKey);

  scope = accountScope;
  allowed = false;
  await assert.rejects(second.webHostAdapter.invoke("chat_list"), { httpStatus: 403 });
  assert.equal(second.hasPendingHostedSend(null), false);
  allowed = true;
  includeScope = false;
  await second.webHostAdapter.invoke("chat_list");
  assert.equal(second.hasPendingHostedSend(null), false);
  const beforeUnverifiedSend = tab.requests.length;
  await assert.rejects(submit(second), { code: "UNAUTHORIZED" });
  assert.equal(tab.requests.length, beforeUnverifiedSend);
  includeScope = true;
  await second.webHostAdapter.invoke("chat_list");
  assert.equal(second.hasPendingHostedSend(null), true);
  await assert.rejects(submit(second), /Could not reach PAIGE Cloud/);
  assert.equal(tab.requests.at(-1).options.headers["Idempotency-Key"], originalKey);
});

test("a refused or incorrectly scoped acceptance never opens a feed", async () => {
  const { web, respond, sources } = browser();
  await authorize(web, respond);
  await web.webHostAdapter.listen(web.HOSTED_CONVERSATION_EVENT, () => assert.fail("unexpected terminal"));
  const send = () => web.webHostAdapter.invoke("ask_send", { request: { chat_id: chatId, message: "Hello" } });
  respond(200, { error: "original_refusal" });
  await assert.rejects(send, { message: "PAIGE Cloud declined this request. Your message is saved — retry or rephrase." });
  for (const invalid of [
    [202, { turn_id: intentId }], [202, { ...accepted, chat_id: newerChat }],
    [202, { ...accepted, turnId: newerChat }], [202, { ...accepted, turn_id: "not-a-uuid" }], [200, accepted],
  ]) {
    respond(...invalid);
    await assert.rejects(send, { message: "PAIGE Cloud did not confirm that this turn started." });
  }
  respond(202, "<!DOCTYPE html>", false);
  await assert.rejects(send, /non-JSON response/);
  assert.deepEqual(sources, []);
  assert.equal(web.hasPendingHostedSend(chatId), true);
});

test("an already opened website draft cannot send after a newer workspace is verified", async () => {
  const { web, respond, requests } = browser();
  await authorize(web, respond);
  const expectedHostedScope = web.getHostedConversationScope();
  assert.equal(expectedHostedScope, accountScope);
  const send = () => web.webHostAdapter.invoke("ask_send", {
    request: { chat_id: null, message: "Bound draft" }, expectedHostedScope,
  });
  respond(200, [summary], true, { [scopeHeader]: otherScope });
  await web.webHostAdapter.invoke("chat_list");
  const before = requests.length;
  await assert.rejects(send(), { code: "UNAUTHORIZED" });
  assert.equal(requests.length, before);

  await authorize(web, respond);
  assert.deepEqual(await send(), accepted);
  assert.equal(requests.at(-1).options.headers[scopeHeader], accountScope);
  assert.deepEqual(requests.at(-1).body, { command: "ask_send", args: { chatId: null, message: "Bound draft" } });
});

test("another accepted conversation uses a fresh stream and ignores callbacks from the old stream", async () => {
  const { web, respond, sources } = browser();
  await authorize(web, respond);
  const received = [];
  const release = await web.webHostAdapter.listen(web.HOSTED_CONVERSATION_EVENT, ({ payload }) => received.push(payload));
  await web.webHostAdapter.invoke("ask_send");
  sources[0].frame("FINAL", { role: "assistant", turn_id: replyId, interactive_intent_id: intentId });
  respond(202, { chat_id: newerChat, turn_id: userId });
  await web.webHostAdapter.invoke("ask_send");
  assert.equal(sources[1].url, `/api/ask/v1/events?chat_id=${newerChat}&intent_id=${userId}`);
  sources[0].frame("FINAL", { role: "assistant", turn_id: replyId, interactive_intent_id: userId });
  assert.deepEqual(received, [terminal]);
  release();
  assert.equal(sources[1].readyState, 2);
});

test("finite replay can reconnect while a closed feed signals recovery without replaying the send", async () => {
  const { web, requests, sources, respond } = browser();
  await authorize(web, respond);
  const received = [];
  await web.webHostAdapter.listen(web.HOSTED_CONVERSATION_EVENT, ({ payload }) => received.push(payload));
  await web.webHostAdapter.invoke("ask_send");
  const [source] = sources;
  source.dispatchEvent(new Event("error"));
  assert.deepEqual(received, []);
  source.close();
  source.dispatchEvent(new Event("error"));
  assert.deepEqual(received, [{ chat_id: chatId, turn_id: intentId, state: "disconnected" }]);
  assert.equal(requests.length, 2);
});

test("same saved conversation reopens with one authorized select even when another is newer", async () => {
  const { history, requests } = browser();
  history.rememberHostedChatSelection(chatId);
  const selected = [];
  const list = [
    { ...summary, id: newerChat, title: "Newer conversation", message_count: 3 }, summary,
  ];
  const loadSelected = async (id) => { selected.push(id); return rows; };
  const first = await history.readHostedChatList(list, loadSelected, null, terminal);
  const reopened = await history.readHostedChatList(list, loadSelected, history.readHostedChatSelection());
  assert.deepEqual(reopened, first);
  assert.equal(reopened.active_id, chatId);
  assert.equal(reopened.chats[0].message_count, 3);
  assert.deepEqual(reopened.chats[0].messages, []);
  assert.deepEqual(reopened.chats[1].messages.map(({ text }) => text), rows.map(({ content }) => content));
  assert.deepEqual(selected, [chatId, chatId]);
  assert.deepEqual(requests, []);
});

test("a terminal is not shown as a saved reply without the original row in the intended thread", async () => {
  const { history } = browser();
  for (const record of [
    { ...assistant, id: newerChat }, { ...assistant, interactive_intent_id: newerChat },
    { ...assistant, interactive_terminal_state: "WAIT_WORK" }, { ...assistant, content: " " },
  ]) {
    await assert.rejects(history.readHostedChatList([summary], async () => [rows[0], record], null, terminal), /couldn’t be confirmed/);
  }
  await assert.rejects(history.readHostedChatList([], () => assert.fail("foreign read"), null, terminal), /couldn’t be confirmed/);
  await assert.rejects(history.readHostedChatList([summary], async () => [null], null), /could not be loaded/);
  await assert.rejects(history.readHostedChatList([summary, null], () => assert.fail("invalid index"), null), /Saved conversations/);
  const empty = await history.readHostedChatList([], () => assert.fail("empty index"), null);
  assert.deepEqual(empty, { chats: [], active_id: null });
});

test("an early wrong assistant row stays withheld across browser reload until the matching saved row exists", async () => {
  const { history, reloadHistory } = browser();
  const wrong = { ...assistant, id: newerChat, content: "Not the original saved reply" };
  const loadWrong = async () => [rows[0], wrong];
  history.guardHostedReply(accepted);
  assert.equal((await history.readHostedChatList([summary], loadWrong, chatId)).chats[0].messages.length, 1);
  const pending = reloadHistory();
  assert.deepEqual(pending.pendingHostedReply(chatId), { chat_id: chatId, turn_id: intentId });
  assert.equal((await pending.readHostedChatList([summary], loadWrong, chatId)).chats[0].messages.length, 1);
  pending.guardHostedReply(terminal, terminal);
  await assert.rejects(pending.readHostedChatList([summary], loadWrong, chatId, terminal), /couldn’t be confirmed/);
  const afterTerminal = reloadHistory();
  assert.equal(afterTerminal.pendingHostedReply(chatId), null);
  const unavailable = await afterTerminal.readHostedChatList([summary], loadWrong, chatId);
  assert.equal(unavailable.reply_unconfirmed, true);
  assert.equal(unavailable.chats[0].messages.length, 1);
  const recovered = await afterTerminal.readHostedChatList([summary], async () => [rows[0], wrong, { ...assistant, seq: 3 }], chatId);
  assert.equal(recovered.reply_unconfirmed, undefined);
  assert.deepEqual(recovered.chats[0].messages.map((message) => message.text), rows.map((row) => row.content));
});

test("a known terminal UUID never renders as a legacy row without its matching accepted intent", async () => {
  const { history, reloadHistory } = browser();
  history.guardHostedReply(terminal, terminal);
  const cold = reloadHistory();
  const prior = { id: newerChat, role: "assistant", seq: 2, content: "Unrelated historical message" };
  for (const wrongIntent of [undefined, null, newerChat]) {
    const actual = await cold.readHostedChatList([summary], async () => [rows[0], prior, {
      ...assistant, seq: 3, interactive_intent_id: wrongIntent,
    }], chatId);
    assert.equal(actual.reply_unconfirmed, true);
    assert.deepEqual(actual.chats[0].messages.map((message) => message.text), [rows[0].content, prior.content]);
  }
  const recovered = await cold.readHostedChatList([summary], async () => [rows[0], prior, { ...assistant, seq: 3 }], chatId);
  assert.equal(recovered.reply_unconfirmed, undefined);
  assert.equal(recovered.chats[0].messages.at(-1)?.text, assistant.content);
});

test("an interrupted turn raises no unconfirmed-saved-reply banner (nothing was saved)", async () => {
  const { history } = browser();
  const interrupted = { chat_id: chatId, turn_id: intentId, state: "INTERRUPTED", rowId: replyId };
  history.guardHostedReply(accepted, interrupted);
  const userOnly = [{ id: userId, role: "user", content: "Hello, PAIGE.", seq: 1 }];
  const listed = await history.readHostedChatList([summary], async () => userOnly, chatId);
  assert.equal(listed.reply_unconfirmed, undefined, "interrupted saved nothing; the notice is the outcome");
  assert.deepEqual(listed.chats[0].messages.map((m) => m.text), ["Hello, PAIGE."]);
  // Expected-reply verification must not demand a saved row for a non-saved terminal.
  const decoded = history.decodeHostedMessages(userOnly, chatId, interrupted);
  assert.deepEqual(decoded.map((m) => m.text), ["Hello, PAIGE."]);
  // A FINAL guard whose saved row is missing still reports unconfirmed (preserved).
  const finalGuard = { chat_id: chatId, turn_id: intentId, state: "FINAL", rowId: replyId };
  history.guardHostedReply(accepted, finalGuard);
  const missing = await history.readHostedChatList([summary], async () => userOnly, chatId);
  assert.equal(missing.reply_unconfirmed, true);
});

test("a confirmed late reply resolves a provisional WITHHELD guard on reopen without reopening the stream", async () => {
  const { history, storage } = browser();
  const withheldRow = "66666666-6666-4666-8666-666666666666";
  const withheld = { chat_id: chatId, turn_id: intentId, state: "WITHHELD", rowId: withheldRow };
  history.guardHostedReply(accepted, withheld);
  const lateRows = [
    { id: userId, role: "user", content: "Hello, PAIGE.", seq: 1 },
    { id: replyId, role: "assistant", content: "Confirmed late reply.", seq: 2,
      interactive_intent_id: intentId, interactive_terminal_state: "FINAL" },
  ];
  // The saved FINAL row for the same intent confirms the late reply; the
  // fabricated provisional row is never required and the stream stays closed.
  const messages = history.decodeHostedMessages(lateRows, chatId, withheld);
  assert.equal(messages.at(-1).text, "Confirmed late reply.");
  assert.equal(messages.at(-1).turn_id, replyId);
  const persisted = JSON.parse(storage.get(`paige.hosted.selected-conversation.${chatId}`));
  const guard = persisted.find(([id]) => id === intentId)[1];
  assert.equal(guard.state, "FINAL", "the resolved guard is persisted for later reads");
  assert.equal(guard.rowId, replyId);
  const again = history.decodeHostedMessages(lateRows, chatId, guard);
  assert.equal(again.at(-1).text, "Confirmed late reply.", "reopen is stable and consistent");
  const listed = await history.readHostedChatList([summary], async () => lateRows, chatId, guard);
  assert.equal(listed.reply_unconfirmed, undefined, "no unconfirmed banner once history confirms");
  assert.equal(listed.chats[0].messages.at(-1)?.text, "Confirmed late reply.");
  // A genuine hold with no saved reply stays truthfully unconfirmed.
  const otherIntent = "77777777-7777-4777-8777-777777777777";
  const holdOnly = { chat_id: chatId, turn_id: otherIntent, state: "WITHHELD", rowId: withheldRow };
  history.guardHostedReply({ chat_id: chatId, turn_id: otherIntent }, holdOnly);
  assert.throws(() => history.decodeHostedMessages(lateRows, chatId, holdOnly), /couldn’t be confirmed/);
});
