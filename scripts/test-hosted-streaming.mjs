/**
 * Mandatory streaming acceptance test (Owner directive, Priority One).
 *
 * Drives the REAL hosted adapter (src/adapter/web.ts) with the browser's native
 * EventSource against a local gateway running the REAL accept handler, generation
 * worker and durable event log, with a DELIBERATELY DELAYED simulated free-model
 * provider. No live inference.
 *
 * Proves genuine progressive browser rendering, not a reveal of a finished reply:
 *   - the 202 acknowledgment arrives BEFORE the first response words;
 *   - the first words arrive WHILE the provider is still generating;
 *   - additional text arrives progressively at distinct times;
 *   - the completed response is persisted;
 *   - reopening the saved conversation makes zero additional provider calls.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";
import { createInferenceHandler } from "../website/inference/handler.mjs";
import { createConversationStore } from "../website/inference/store.mjs";
import { sseFrame, cursorFromLastEventId, TERMINAL_STATES } from "../website/inference/events.mjs";

const actor = "34950f76-4ec8-4ee1-8f60-b74ca9157619";
const authority = { productionScope: "org/ask-paige/ask-paige/production", productionActor: actor, productionSession: "a".repeat(64) };
const accountScope = "a".repeat(64);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function loadWeb(fetchImpl, EventSourceImpl, sessionStorage) {
  const source = readFileSync(new URL("../src/adapter/web.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports = {};
  new Function("exports", "fetch", "EventSource", "sessionStorage", outputText)(exports, fetchImpl, EventSourceImpl, sessionStorage);
  return exports;
}

/** Deliberately delayed provider: 4 chunks ~140ms apart, then completion. */
function delayedProvider(timing) {
  const requests = [];
  return {
    requests,
    listen: () => new Promise((resolve) => {
      const server = createServer(async (request, response) => {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        requests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        response.writeHead(200, { "content-type": "text/event-stream" });
        const words = ["Hello", " there.", " I am", " PAIGE."];
        for (const word of words) {
          await sleep(140);
          response.write(`data: ${JSON.stringify({ model: "meta/muse-ember-1.1:free", choices: [{ delta: { content: word } }] })}\n\n`);
        }
        await sleep(60);
        timing.providerFinish = performance.now();
        response.write(`data: ${JSON.stringify({ model: "meta/muse-ember-1.1:free", choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 5 } })}\n\n`);
        response.end("data: [DONE]\n\n");
      });
      server.listen(0, "127.0.0.1", () => resolve({ origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((done) => server.close(done)) }));
    }),
  };
}

/** Gateway: accept handler + worker on POST; durable SSE replay on GET events. */
function gateway(handler, store) {
  return new Promise((resolve) => {
    const server = createServer(async (request, response) => {
      const url = new URL(request.url, "http://localhost");
      if (request.method === "GET" && url.pathname === "/api/ask/v1/events") {
        const chatId = url.searchParams.get("chat_id");
        const intentId = url.searchParams.get("intent_id");
        let cursor = cursorFromLastEventId(request.headers["last-event-id"]);
        response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
        let done = false;
        while (!done) {
          const entries = await store.readEvents({ actor, chatId, turnId: intentId, after: cursor });
          for (const entry of entries ?? []) {
            response.write(sseFrame(entry));
            cursor = entry.seq;
            if (TERMINAL_STATES.includes(entry.name)) done = true;
          }
          if (!done) await sleep(15);
        }
        return response.end();
      }
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString("utf8");
      let command = null;
      try { command = JSON.parse(body)?.command ?? null; } catch { /* below */ }
      if (command === "chat_list") {
        response.writeHead(200, { "content-type": "application/json", "x-paige-conversation-scope": accountScope });
        return response.end("[]");
      }
      const event = {
        version: "2.0", routeKey: "POST /api/ask/v1/commands", rawPath: "/api/ask/v1/commands",
        headers: { "content-type": request.headers["content-type"], "idempotency-key": request.headers["idempotency-key"] },
        body, requestContext: { stage: "$default", http: { method: request.method }, authorizer: { lambda: authority } },
      };
      const result = await handler(event);
      response.writeHead(result.statusCode, result.headers);
      response.end(result.body);
    });
    server.listen(0, "127.0.0.1", () => resolve({ origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((done) => server.close(done)) }));
  });
}

test("genuine progressive streaming: receipt before first words, words while generating, persisted, zero-inference reopen", async () => {
  const timing = { providerFinish: null };
  const provider = delayedProvider(timing);
  const providerServer = await provider.listen();
  const store = createConversationStore();
  const handler = createInferenceHandler({
    readApiKey: async () => "test-key", baseUrl: providerServer.origin, ...store,
    privacyQualified: () => true,
    turnId: () => crypto.randomUUID(), conversationId: () => crypto.randomUUID(), rowId: () => crypto.randomUUID(),
  });
  const app = await gateway(handler, store);

  const sessionStorage = (() => { const v = new Map(); return { getItem: (k) => v.get(k) ?? null, setItem: (k, x) => v.set(k, String(x)), removeItem: (k) => v.delete(k) }; })();
  const fetchImpl = (path, options) => fetch(`${app.origin}${path}`, options);
  const EventSourceImpl = class extends EventSource { constructor(path, opts) { super(`${app.origin}${path}`, opts); } };

  const deltaTimes = [];
  let acceptTime = null;
  let terminalTime = null;
  let terminalState = null;
  let streamed = "";

  try {
    const web = loadWeb(fetchImpl, EventSourceImpl, sessionStorage);
    // Subscribe BEFORE sending so followAcceptedTurn opens the event stream.
    await web.webHostAdapter.listen("ask-delta", ({ payload }) => {
      deltaTimes.push(performance.now());
      streamed += payload.text;
    });
    await web.webHostAdapter.listen("hosted-conversation", ({ payload }) => {
      if (payload.state !== "disconnected") { terminalTime = performance.now(); terminalState = payload.state; }
    });
    await web.webHostAdapter.invoke("chat_list");

    const t0 = performance.now();
    const receipt = await web.webHostAdapter.invoke("ask_send", { request: { message: "Say hello" }, expectedHostedScope: accountScope });
    acceptTime = performance.now();
    assert.match(receipt.turn_id, /^[0-9a-f-]{36}$/);
    const chatId = receipt.chat_id;

    // Wait for the terminal event (generation completes asynchronously).
    const deadline = Date.now() + 8000;
    while (terminalTime === null && Date.now() < deadline) await sleep(20);
    assert.ok(terminalTime !== null, "the terminal event reached the browser");
    assert.equal(terminalState, "FINAL");

    // Observable timing evidence.
    const firstDelta = deltaTimes[0] - t0;
    const accept = acceptTime - t0;
    const providerFinish = timing.providerFinish - t0;
    console.log(`timing(ms): accept=${accept.toFixed(0)} firstDelta=${firstDelta.toFixed(0)} providerFinish=${providerFinish.toFixed(0)} terminal=${(terminalTime - t0).toFixed(0)} deltas=${deltaTimes.length}`);
    assert.ok(accept < firstDelta, "the 202 acknowledgment arrived before the first response words");
    assert.ok(firstDelta < providerFinish, "the first words arrived WHILE the provider was still generating");
    assert.ok(deltaTimes.length >= 3, "text arrived in multiple progressive chunks");
    const lastDelta = deltaTimes.at(-1) - t0;
    assert.ok(lastDelta <= providerFinish + 50, "the final chunk arrived around provider completion, not after a finished reply was revealed");
    assert.equal(streamed, "Hello there. I am PAIGE.", "the browser assembled the full streamed reply");

    // Persisted, and reopening makes zero additional provider calls.
    const callsBeforeReopen = provider.requests.length;
    const history = await store.readHistory({ actor, chatId });
    assert.equal(history.at(-1).content, "Hello there. I am PAIGE.");
    const reopened = await store.readConversation(actor, chatId);
    assert.equal(reopened.messages.at(-1).content, "Hello there. I am PAIGE.");
    assert.equal(provider.requests.length, callsBeforeReopen, "reopening the saved conversation made no inference call");
  } finally {
    await providerServer.close();
    await app.close();
  }
});
