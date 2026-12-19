/**
 * Browser-adapter reconciliation against the real handler (async accept/worker).
 *
 * Drives the REAL transpiled webHostAdapter through a local gateway running the
 * real accept handler + worker + reference store + simulated free provider.
 * Proves the browser-side operation claim behavior:
 *   - a lost acknowledgment reconciles the same operation with no second call;
 *   - a refused recovery drops the claim so an explicit resubmission is new.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";
import { createInferenceHandler } from "../website/inference/handler.mjs";
import { createConversationStore } from "../website/inference/store.mjs";

const actor = "34950f76-4ec8-4ee1-8f60-b74ca9157619";
const authority = { productionScope: "org/ask-paige/ask-paige/production", productionActor: actor, productionSession: "a".repeat(64) };
const accountScope = "a".repeat(64);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(predicate, timeout = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeout) { if (await predicate()) return true; await sleep(15); }
  return false;
}

function loadWeb(fetchImpl, sessionStorage) {
  const source = readFileSync(new URL("../src/adapter/web.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports = {};
  const EventSource = class { constructor() {} close() {} };
  new Function("exports", "fetch", "sessionStorage", "EventSource", outputText)(exports, fetchImpl, sessionStorage, EventSource);
  return exports;
}

function simulatedProvider() {
  const requests = [];
  return { requests, listen: () => new Promise((resolve) => {
    const server = createServer(async (request, response) => {
      const chunks = []; for await (const c of request) chunks.push(c);
      requests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(`data: ${JSON.stringify({ model: "meta/muse-ember-1.1:free", choices: [{ delta: { content: "Hello owner" }, finish_reason: "stop" }], usage: { prompt_tokens: 5 } })}\n\n`);
      response.end("data: [DONE]\n\n");
    });
    server.listen(0, "127.0.0.1", () => resolve({ origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((d) => { server.closeAllConnections?.(); server.close(d); }) }));
  }) };
}

function gateway(handler, store, state) {
  return new Promise((resolve) => {
    const server = createServer(async (request, response) => {
      const chunks = []; for await (const c of request) chunks.push(c);
      const body = Buffer.concat(chunks).toString("utf8");
      let command = null; try { command = JSON.parse(body)?.command ?? null; } catch {}
      if (command === "chat_list") {
        response.writeHead(200, { "content-type": "application/json", "x-paige-conversation-scope": accountScope });
        return response.end("[]");
      }
      const event = { version: "2.0", routeKey: "POST /api/ask/v1/commands", rawPath: "/api/ask/v1/commands",
        headers: { "content-type": request.headers["content-type"], "idempotency-key": request.headers["idempotency-key"] },
        body, requestContext: { stage: "$default", http: { method: request.method }, authorizer: { lambda: authority } } };
      const result = await handler(event);
      if (state.dropResponse) { state.dropResponse = false; return response.destroy(); }
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
    });
    server.listen(0, "127.0.0.1", () => resolve({ origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((d) => { server.closeAllConnections?.(); server.close(d); }) }));
  });
}

const sessionStorage = () => { const v = new Map(); return { getItem: (k) => v.get(k) ?? null, setItem: (k, x) => v.set(k, String(x)), removeItem: (k) => v.delete(k) }; };
const messageCount = async (store) => (await store.listConversations(actor)).reduce((n, c) => n + c.messageCount, 0);

test("a lost acknowledgment reconciles the same operation without a second inference", async () => {
  const provider = simulatedProvider(); const ps = await provider.listen();
  const store = createConversationStore();
  const handler = createInferenceHandler({ readApiKey: async () => "k", baseUrl: ps.origin, ...store, privacyQualified: () => true });
  const state = { dropResponse: false };
  const app = await gateway(handler, store, state);
  const fetchImpl = (path, options) => fetch(`${app.origin}${path}`, options);
  try {
    const web = loadWeb(fetchImpl, sessionStorage());
    await web.webHostAdapter.invoke("chat_list");
    const first = await web.webHostAdapter.invoke("ask_send", { request: { message: "First" }, expectedHostedScope: accountScope });
    assert.match(first.turn_id, /^[0-9a-f-]{36}$/);
    assert.ok(await waitFor(async () => (await messageCount(store)) >= 2), "first turn stored");
    assert.equal(provider.requests.length, 1);

    // The second turn is stored server-side but its receipt is lost in transit.
    state.dropResponse = true;
    await assert.rejects(() => web.webHostAdapter.invoke("ask_send", { request: { message: "Second" }, expectedHostedScope: accountScope }));
    assert.ok(await waitFor(async () => provider.requests.length >= 2 && (await messageCount(store)) >= 4), "second turn stored despite lost receipt");
    // Automatic retry of the SAME message reconciles the original operation.
    const replay = await web.webHostAdapter.invoke("ask_send", { request: { message: "Second" }, expectedHostedScope: accountScope });
    assert.match(replay.turn_id, /^[0-9a-f-]{36}$/);
    assert.equal(provider.requests.length, 2, "no second inference for the reconciled operation");
  } finally { await ps.close(); await app.close(); }
});

test("a refused acceptance drops the claim; explicit resubmission is a new operation", async () => {
  const provider = simulatedProvider(); const ps = await provider.listen();
  const store = createConversationStore();
  let denyAccept = true;
  const handler = createInferenceHandler({ readApiKey: async () => "k", baseUrl: ps.origin, ...store, privacyQualified: () => true,
    acceptTurn: async (turn) => { if (denyAccept) { denyAccept = false; return false; } return store.acceptTurn(turn); } });
  const app = await gateway(handler, store, { dropResponse: false });
  const fetchImpl = (path, options) => fetch(`${app.origin}${path}`, options);
  try {
    const web = loadWeb(fetchImpl, sessionStorage());
    await web.webHostAdapter.invoke("chat_list");
    // First submission cannot be durably accepted -> refused, claim dropped, no inference.
    await assert.rejects(() => web.webHostAdapter.invoke("ask_send", { request: { message: "Hello" }, expectedHostedScope: accountScope }),
      (error) => { assert.match(error.message, /operation_state_unavailable|could not accept|operation/i); return true; });
    assert.equal(provider.requests.length, 0, "a refused acceptance made no inference call");
    // Explicit resubmission: a new operation, exactly one new call.
    const second = await web.webHostAdapter.invoke("ask_send", { request: { message: "Hello" }, expectedHostedScope: accountScope });
    assert.match(second.turn_id, /^[0-9a-f-]{36}$/);
    assert.ok(await waitFor(async () => provider.requests.length >= 1 && (await messageCount(store)) >= 2));
    assert.equal(provider.requests.length, 1, "only the deliberate resubmission generated a response");
  } finally { await ps.close(); await app.close(); }
});
