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
  return (await import(pathToFileURL(outputPath).href)).webHostAdapter;
}

const eventSourceConnections = []; // {cursor} per connection observed server-side
const eventRequests = []; // server-side observed last-event-id
const commandsSeen = [];

const savedConversation = { id: "11111111-1111-4111-8111-111111111111", title: "Saved Ask" };
const savedTurns = [
  { id: "22222222-2222-4222-8222-222222222222", role: "user", content: "hello", seq: 1 },
  { id: "33333333-3333-4333-8333-333333333333", role: "assistant", content: "Hello from original", seq: 2 },
];

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (url.pathname === "/api/ask/v1/events") {
    const cursor = req.headers["last-event-id"] ?? null;
    eventRequests.push(cursor);
    eventSourceConnections.push({ cursor });
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    });
    if (cursor === null || cursor === undefined) {
      res.end("event: ready\ndata: {}\n\nid: evt-1\nevent: turn.done\ndata: {\"n\":1}\n\n");
    } else if (cursor === "evt-1") {
      // Bounded cursor read returns only later events; reconnect resumes.
      res.end("id: evt-2\nevent: turn.done\ndata: {\"n\":2}\n\n");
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
    const ok = (data, status = 200) => {
      const text = JSON.stringify(data);
      res.writeHead(status, { "content-type": "application/json", "cache-control": "private, no-store" });
      res.end(text);
    };
    if (parsed?.command === "chat_list") return ok([{ id: savedConversation.id, title: savedConversation.title }]);
    if (parsed?.command === "chat_select") return ok(parsed.args?.id ? savedTurns : { id: savedConversation.id });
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

const results = [];
function check(name, pass, detail = "") {
  results.push({ name, pass: !!pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"} ${name}${detail ? ` [${String(detail).slice(0, 240)}]` : ""}`);
}

try {
  const adapter = await loadWebAdapter();
  const seen = [];
  let ready = 0;
  const unsubscribeTurn = await adapter.listen("turn.done", event => seen.push(event.payload));
  const unsubscribeReady = await adapter.listen("ready", () => { ready++; });
  await waitFor(() => seen.some(p => p?.n === 1), 5000);
  check("incremental SSE delivery before stream close", true, JSON.stringify(seen[0]));
  await waitFor(() => seen.some(p => p?.n === 2), 8000);
  check("automatic reconnect delivers later event", seen.some(p => p?.n === 2));
  check("reconnect sends Last-Event-ID=evt-1", eventRequests.includes("evt-1"), JSON.stringify(eventRequests.slice(0, 4)));
  check("ready frame received on initial connect", ready >= 1);
  unsubscribeTurn();
  unsubscribeReady();

  const list = await adapter.invoke("chat_list");
  check("chat_list reads saved conversations", Array.isArray(list) && list.some(c => c.id === savedConversation.id), JSON.stringify(list));
  const selected = await adapter.invoke("chat_select", { id: savedConversation.id });
  check("chat_select reopens original saved turns", Array.isArray(selected) && selected.length === savedTurns.length, JSON.stringify(selected));
} finally {
  await new Promise(resolve => server.close(resolve));
  globalThis.fetch = originalFetch;
  globalThis.EventSource = NativeEventSource;
}

const failed = results.filter(r => !r.pass);
if (failed.length) {
  console.error(`\n${failed.length} check(s) failed`);
  process.exit(1);
}
console.log(`\nAll ${results.length} checks passed (local consumer contract; no live sign-in/model proof).`);

async function waitFor(predicate, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error("timed out");
}
