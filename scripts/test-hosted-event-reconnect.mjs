#!/usr/bin/env node
// Repeatable verification for the actual hosted Ask web adapter:
// incremental SSE, reconnect honoring Last-Event-ID, bounded cursor replay,
// and reopening saved conversation. Local disposable transport only; this
// proves the consumer contract, not live sign-in, model quality or production.
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const root = join(new URL(".", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"), "..");

async function loadWebAdapter() {
  const sourcePath = join(root, "src", "adapter", "web.ts");
  const source = await readFile(sourcePath, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022, verbatimModuleSyntax: false },
  }).outputText;
  const tmp = await mkdtemp(join(tmpdir(), "paige-web-adapter-"));
  const outputPath = join(tmp, "web.mjs");
  await writeFile(outputPath, output, "utf8");
  return await import(pathToFileURL(outputPath).href);
}

const eventRequests = [];
const commandsSeen = [];

const savedConversation = { id: "11111111-1111-4111-8111-111111111111", title: "Saved Ask" };
const savedTurns = [
  { id: "22222222-2222-4222-8222-222222222222", role: "user", content: "hello", seq: 1 },
  { id: "33333333-3333-4333-8333-333333333333", role: "assistant", content: "Hello from original", seq: 2 },
];
const intentId = "44444444-4444-4444-8444-444444444444";
const conversationScope = "a".repeat(64);
const activityId = "55555555-5555-4555-8555-555555555555";
const assistantId = savedTurns[1].id;
const accepted = { chat_id: savedConversation.id, turn_id: intentId, turnId: intentId };
const activity = { turn_id: intentId, summary: "Working" };
let finishInitialPage = () => {};

function frame(event, payload, id) {
  return `${id ? `id: ${id}\n` : ""}event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (url.pathname === "/api/ask/v1/events") {
    const cursor = req.headers["last-event-id"] ?? null;
    eventRequests.push({
      cursor, chat: url.searchParams.get("chat_id"), intent: url.searchParams.get("intent_id"),
    });
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    });
    if (cursor === null) {
      res.write("retry: 100\n\n" + frame("ready", {}) + frame("ask-activity", activity, activityId));
      finishInitialPage = () => res.end();
    } else if (cursor === activityId) {
      res.end(frame("FINAL", {
        role: "assistant", thread_id: savedConversation.id, turn_id: assistantId, interactive_intent_id: intentId,
      }, assistantId));
    } else {
      res.end();
    }
    return;
  }
  if (url.pathname === "/api/ask/v1/commands" && req.method === "POST") {
    let body = "";
    req.setEncoding("utf8");
    for await (const chunk of req) body += chunk;
    let parsed;
    try { parsed = JSON.parse(body); } catch { parsed = null; }
    commandsSeen.push(parsed);
    const ok = (data, status = 200, headers = {}) => {
      const text = JSON.stringify(data);
      res.writeHead(status, { "content-type": "application/json", "cache-control": "private, no-store", ...headers });
      res.end(text);
    };
    if (parsed?.command === "chat_list") return ok([savedConversation], 200, { "x-paige-conversation-scope": conversationScope });
    if (parsed?.command === "chat_select") {
      return parsed.args?.id === savedConversation.id ? ok(savedTurns) : ok({ error: "not_found" }, 404);
    }
    if (parsed?.command === "ask_send") {
      if (req.headers["x-paige-conversation-scope"] !== conversationScope) return ok({ error: "scope_mismatch" }, 403);
      return parsed.args?.chatId === savedConversation.id && parsed.args?.message === "Hello"
        ? ok(accepted, 202)
        : ok({ error: "invalid_request" }, 400);
    }
    if (parsed?.command === "ask_status") return ok({ executor_active: false, settled: true });
    return ok({ error: "work_unavailable" }, 503);
  }
  res.writeHead(404, { "content-type": "application/json" });
  res.end("{}");
});

await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
const base = `http://127.0.0.1:${address.port}`;

const originalFetch = globalThis.fetch;
globalThis.fetch = (input, init = {}) => {
  const target = new URL(typeof input === "string" ? input : input.url, base);
  const headers = new Headers(init.headers ?? {});
  if (init.method === "POST" && !headers.has("origin")) headers.set("origin", target.origin);
  return originalFetch(target, { ...init, headers });
};

const NativeEventSource = globalThis.EventSource;
if (typeof NativeEventSource === "undefined") {
  console.error("EventSource is required in Node 24 for this repeatable test");
  process.exit(1);
}
globalThis.EventSource = class extends NativeEventSource {
  constructor(url, opts) { super(new URL(url, base).href, opts); }
};

const unsubscribes = [];
try {
  const { webHostAdapter: adapter, HOSTED_CONVERSATION_EVENT } = await loadWebAdapter();
  const activities = [];
  const terminal = [];
  unsubscribes.push(await adapter.listen("ask-activity", event => activities.push(event.payload)));
  unsubscribes.push(await adapter.listen(HOSTED_CONVERSATION_EVENT, event => terminal.push(event.payload)));
  assert.deepEqual(eventRequests, []);
  assert.deepEqual(await adapter.invoke("chat_list"), [savedConversation]);
  assert.deepEqual(await adapter.invoke("ask_send", { request: { message: "Hello", chat_id: savedConversation.id } }), accepted);
  await waitFor(() => activities.length > 0, 5000);
  assert.deepEqual(activities, [activity]);
  assert.deepEqual(terminal, []);
  finishInitialPage();
  await waitFor(() => terminal.length > 0, 5000);
  assert.deepEqual(terminal, [{ chat_id: savedConversation.id, turn_id: intentId, state: "FINAL", rowId: assistantId }]);
  assert.deepEqual(eventRequests, [
    { cursor: null, chat: savedConversation.id, intent: intentId },
    { cursor: activityId, chat: savedConversation.id, intent: intentId },
  ]);

  const list = await adapter.invoke("chat_list");
  assert.deepEqual(list, [savedConversation]);
  const selected = await adapter.invoke("chat_select", { id: savedConversation.id });
  assert.deepEqual(selected, savedTurns);
  assert.deepEqual(commandsSeen, [
    { command: "chat_list", args: {} },
    { command: "ask_send", args: { chatId: savedConversation.id, message: "Hello" } },
    { command: "chat_list", args: {} },
    { command: "chat_select", args: { id: savedConversation.id } },
  ]);
  console.log("The accepted turn reconnects with its original cursor and reopens the saved conversation with one send.");
} finally {
  for (const unsubscribe of unsubscribes) unsubscribe();
  finishInitialPage();
  await new Promise(resolve => server.close(resolve));
  globalThis.fetch = originalFetch;
  globalThis.EventSource = NativeEventSource;
}

async function waitFor(predicate, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error("timed out");
}
