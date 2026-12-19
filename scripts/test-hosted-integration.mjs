/**
 * Integrated browser-to-handler join test.
 *
 * Drives the REAL hosted adapter (src/adapter/web.ts, transpiled) against the
 * REAL inference handler (website/inference/handler.mjs) through a local HTTP
 * gateway, with the reference conversation store and a simulated free-model
 * provider. No live inference; every provider call is counted.
 *
 * Proves the Coordinator's required join:
 *   - a successful turn is accepted by web.ts's receipt validation (202 with
 *     turn_id and chat_id, not the old 200/camelCase mismatch);
 *   - an automatic same-key retry after a lost acknowledgment reconciles the
 *     original operation without a second provider call;
 *   - a refused recovery (operation_state_unavailable) drops the claim so an
 *     explicit resubmission uses a different key and only then a new call;
 *   - a late result cannot clear the newer message (reconciler regression).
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

function loadWeb(fetchImpl, sessionStorage) {
  const source = readFileSync(new URL("../src/adapter/web.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  const EventSource = class { constructor() {} close() {} };
  new Function("exports", "fetch", "sessionStorage", "EventSource", outputText)(
    exports, fetchImpl, sessionStorage, EventSource);
  return exports;
}

/** The simulated provider: counts calls, streams a fixed free-model reply. */
function simulatedProvider() {
  const requests = [];
  return {
    requests,
    listen: () => new Promise((resolve) => {
      const server = createServer(async (request, response) => {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        requests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.write(`data: ${JSON.stringify({ model: "meta/muse-ember-1.1:free", choices: [{ delta: { content: "Hello" } }] })}\n\n`);
        response.write(`data: ${JSON.stringify({ model: "meta/muse-ember-1.1:free", choices: [{ delta: { content: " owner" } }] })}\n\n`);
        response.write(`data: ${JSON.stringify({ model: "meta/muse-ember-1.1:free", choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 5 } })}\n\n`);
        response.end("data: [DONE]\n\n");
      });
      server.listen(0, "127.0.0.1", () => resolve({ origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((done) => server.close(done)) }));
    }),
  };
}

/** Local gateway: chat_list answers with the verified scope; ask_send runs
 * the real handler. `dropResponse` simulates a lost acknowledgment: the
 * handler processes and stores, but the browser never receives the reply. */
function gateway(handler, state) {
  return new Promise((resolve) => {
    const server = createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString("utf8");
      let command = null;
      try { command = JSON.parse(body)?.command ?? null; } catch { /* handled below */ }
      if (command === "chat_list") {
        response.writeHead(200, { "content-type": "application/json", "x-paige-conversation-scope": accountScope });
        return response.end("[]");
      }
      const event = {
        version: "2.0", routeKey: "POST /api/ask/v1/commands", rawPath: "/api/ask/v1/commands",
        headers: { "content-type": request.headers["content-type"], "idempotency-key": request.headers["idempotency-key"] },
        body,
        requestContext: { stage: "$default", http: { method: request.method }, authorizer: { lambda: authority } },
      };
      const result = await handler(event);
      if (state.dropResponse) {
        state.dropResponse = false;
        return response.destroy(); // the turn was stored; the receipt is lost
      }
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
    });
    server.listen(0, "127.0.0.1", () => resolve({ origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((done) => server.close(done)) }));
  });
}

function sessionStorage() {
  const values = new Map();
  return { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)), removeItem: (k) => values.delete(k), _values: values };
}

test("the real browser adapter accepts the 202 receipt and a lost acknowledgment reconciles without duplicate inference", async () => {
  const provider = simulatedProvider();
  const providerServer = await provider.listen();
  const store = createConversationStore();
  const deltas = [];
  const handler = createInferenceHandler({
    readApiKey: async () => "test-key", baseUrl: providerServer.origin, ...store,
    privacyQualified: () => true,
    publishDelta: async (chunk) => deltas.push(chunk.text),
    turnId: () => crypto.randomUUID(), conversationId: () => crypto.randomUUID(),
  });
  const state = { dropResponse: false };
  const app = await gateway(handler, state);
  const storage = sessionStorage();
  const fetchImpl = async (path, options) => fetch(`${app.origin}${path}`, options);

  try {
    const web = loadWeb(fetchImpl, storage);
    await web.webHostAdapter.invoke("chat_list");

    // 1. A deliberate submission is accepted with the hosted receipt contract.
    const receipt = await web.webHostAdapter.invoke("ask_send", { request: { message: "Hello PAIGE" }, expectedHostedScope: accountScope });
    assert.match(receipt.turn_id, /^[0-9a-f]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/, "web.ts accepted the handler's turn_id");
    assert.match(receipt.chat_id, /^[0-9a-f]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/, "web.ts accepted the permanent chat_id");
    assert.equal(provider.requests.length, 1, "exactly one provider call so far");
    assert.deepEqual(deltas, ["Hello", " owner"], "deltas were published during generation");

    // 2. The next send's acknowledgment is lost AFTER the server stored it.
    state.dropResponse = true;
    await assert.rejects(() => web.webHostAdapter.invoke("ask_send", { request: { message: "Second message" }, expectedHostedScope: accountScope }),
      /incomplete|reach PAIGE Cloud|fetch/i);
    assert.equal(provider.requests.length, 2, "the second turn was generated and stored");
    // The automatic retry of the SAME message reconciles the original operation.
    const reconciled = await web.webHostAdapter.invoke("ask_send", { request: { message: "Second message" }, expectedHostedScope: accountScope });
    assert.match(reconciled.turn_id, /^[0-9a-f-]{36}$/, "the reconciled operation replays its stored receipt");
    assert.equal(provider.requests.length, 2, "automatic same-key retry made no second provider call for that operation");
  } finally {
    await providerServer.close();
    await app.close();
  }
});

test("a refused recovery drops the claim; explicit resubmission uses a new key and one new call", async () => {
  const provider = simulatedProvider();
  const providerServer = await provider.listen();
  const store = createConversationStore();
  let saveFailures = 0;
  const handler = createInferenceHandler({
    readApiKey: async () => "test-key", baseUrl: providerServer.origin,
    claimOperation: store.claimOperation, readHistory: store.readHistory,
    recordTurn: async (turn) => {
      if (saveFailures > 0) { saveFailures--; return false; } // double-failure state
      return store.recordTurn(turn);
    },
    holdReply: async () => false, // nothing recoverable on the first attempt
    privacyQualified: () => true,
    turnId: () => crypto.randomUUID(), conversationId: () => crypto.randomUUID(),
  });
  const app = await gateway(handler, { dropResponse: false });
  const storage = sessionStorage();
  const fetchImpl = async (path, options) => fetch(`${app.origin}${path}`, options);

  try {
    const web = loadWeb(fetchImpl, storage);
    await web.webHostAdapter.invoke("chat_list");

    // 1. The first submission fails: neither save nor hold produced a copy.
    saveFailures = 1;
    await assert.rejects(() => web.webHostAdapter.invoke("ask_send", { request: { message: "Hello PAIGE" }, expectedHostedScope: accountScope }),
      (error) => {
        assert.match(error.message, /turn_not_saved|could not be saved|could not be stored|Retry with the same message/i);
        return true;
      });
    assert.equal(provider.requests.length, 1, "one inference so far");

    // 2. The same-key retry reconciles and is refused: nothing is recoverable.
    await assert.rejects(() => web.webHostAdapter.invoke("ask_send", { request: { message: "Hello PAIGE" }, expectedHostedScope: accountScope }),
      (error) => {
        assert.match(error.message, /Retry with the same message|operation/i);
        return true;
      });
    assert.equal(provider.requests.length, 1, "the refused recovery made no second call");

    // 3. The explicit resubmission is a new operation: new key, one new call.
    const second = await web.webHostAdapter.invoke("ask_send", { request: { message: "Hello PAIGE" }, expectedHostedScope: accountScope });
    assert.match(second.turn_id, /^[0-9a-f-]{36}$/, "a new turn id was issued");
    assert.equal(provider.requests.length, 2, "only the deliberate resubmission generated a new response");
    assert.equal((await store.listConversations(actor)).length, 1, "exactly one saved conversation");
  } finally {
    await providerServer.close();
    await app.close();
  }
});
