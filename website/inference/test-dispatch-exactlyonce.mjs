/**
 * Regression evidence for the Coordinator's four findings (ANT-168 review of
 * e43c850 + c2dfa67): reliable async dispatch, exactly-once generation, the
 * extended shared-storage contract, and authenticated streaming events.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { createInferenceHandler } from "./handler.mjs";
import { createGenerationWorker } from "./worker.mjs";
import { createConversationStore, verifyConversationAdapter } from "./store.mjs";
import { composeAwsInference } from "./aws.mjs";
import { TERMINAL_STATES } from "./events.mjs";

const actor = "34950f76-4ec8-4ee1-8f60-b74ca9157619";
const authority = { productionScope: "org/ask-paige/ask-paige/production", productionActor: actor, productionSession: "a".repeat(64) };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function event(key = crypto.randomUUID(), message = "Hello") {
  return { version: "2.0", routeKey: "POST /api/ask/v1/commands", rawPath: "/api/ask/v1/commands",
    headers: { "content-type": "application/json", "idempotency-key": key },
    body: JSON.stringify({ command: "ask_send", args: { chatId: null, message } }),
    requestContext: { stage: "$default", http: { method: "POST" }, authorizer: { lambda: authority } } };
}

function provider() {
  return new Promise((resolve) => {
    const requests = [];
    const server = createServer(async (request, response) => {
      const chunks = []; for await (const c of request) chunks.push(c);
      requests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(`data: ${JSON.stringify({ model: "meta/muse-ember-1.1:free", choices: [{ delta: { content: "Hello owner" }, finish_reason: "stop" }], usage: { prompt_tokens: 5 } })}\n\n`);
      response.end("data: [DONE]\n\n");
    });
    server.listen(0, "127.0.0.1", () => resolve({ origin: `http://127.0.0.1:${server.address().port}`, requests, close: () => new Promise((d) => { server.closeAllConnections?.(); server.close(d); }) }));
  });
}

function harness(server, overrides = {}) {
  const store = createConversationStore();
  const events = [];
  const ports = { ...store, appendEvent: async (e) => { events.push(e); return store.appendEvent(e); }, privacyQualified: () => true, ...overrides };
  const handle = createInferenceHandler({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
  return { handle, store, events };
}
const terminalOf = (events) => events.filter((e) => TERMINAL_STATES.includes(e.name));

// --- Finding 1: reliable asynchronous dispatch ---

test("failed dispatch is honest, preserves the message and key, and retries successfully", async () => {
  const server = await provider();
  try {
    let failDispatch = true;
    const store = createConversationStore();
    const events = [];
    const ports = { ...store, appendEvent: async (e) => { events.push(e); return store.appendEvent(e); }, privacyQualified: () => true };
    const worker = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
    const handle = createInferenceHandler({ readApiKey: async () => "k", baseUrl: server.origin, ...ports,
      startGeneration: (context) => failDispatch
        ? { ack: Promise.reject(new Error("invoke failed")), done: undefined }
        : { ack: Promise.resolve(), done: worker(context) } });
    const key = crypto.randomUUID();
    const first = await handle(event(key));
    assert.equal(first.statusCode, 503);
    assert.equal(JSON.parse(first.body).error, "dispatch_unavailable");
    assert.equal(server.requests.length, 0, "no inference when dispatch failed");
    // The message was durably accepted despite the failed dispatch.
    const owned = await store.listConversations(actor);
    const history = await store.readHistory({ actor, chatId: owned[0].chatId });
    assert.ok(history.some((m) => m.role === "user" && m.content === "Hello"), "the user message was not lost");
    // Retry re-dispatches the accepted work successfully.
    failDispatch = false;
    const retry = await handle(event(key));
    assert.equal(retry.statusCode, 202, retry.body);
    await retry.generation;
    assert.equal(server.requests.length, 1, "the retry dispatched exactly one inference");
  } finally { await server.close(); }
});

test("uncertain dispatch (throw) is treated as recoverable, never lost", async () => {
  const server = await provider();
  try {
    const { handle } = harness(server, { startGeneration: () => { throw new Error("uncertain"); } });
    const result = await handle(event());
    assert.equal(result.statusCode, 503);
    assert.equal(JSON.parse(result.body).error, "dispatch_unavailable");
    assert.equal(server.requests.length, 0);
  } finally { await server.close(); }
});

// --- Finding 2: exactly-once generation across redelivery ---

test("concurrent worker redelivery produces one provider call and one FINAL", async () => {
  const server = await provider();
  try {
    const store = createConversationStore();
    const events = [];
    const ports = { ...store, appendEvent: async (e) => { events.push(e); return store.appendEvent(e); }, privacyQualified: () => true,
      startGeneration: () => ({ ack: Promise.resolve(), done: undefined }) }; // dispatch only; workers run below
    const handle = createInferenceHandler({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
    const key = crypto.randomUUID();
    const accepted = await handle(event(key));
    const context = { actor, scope: authority.productionScope, session: authority.productionSession,
      chatId: JSON.parse(accepted.body).chat_id, turnId: JSON.parse(accepted.body).turn_id, idempotencyKey: key, message: "Hello" };
    // Two fresh workers receive the identical job concurrently.
    const workerA = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
    const workerB = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
    const [a, b] = await Promise.all([workerA(context), workerB(context)]);
    assert.deepEqual([a, b].sort(), ["FINAL", "already"].sort(), "exactly one worker generated, the other skipped");
    assert.equal(server.requests.length, 1, "one provider invocation");
    assert.equal(terminalOf(events).filter((e) => e.name === "FINAL").length, 1, "one completed response");
  } finally { await server.close(); }
});

test("sequential redelivery after completion never re-infers", async () => {
  const server = await provider();
  try {
    const store = createConversationStore();
    const events = [];
    const ports = { ...store, appendEvent: async (e) => { events.push(e); return store.appendEvent(e); }, privacyQualified: () => true };
    const handle = createInferenceHandler({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
    const key = crypto.randomUUID();
    const accepted = await handle(event(key));
    await accepted.generation;
    const context = { actor, scope: authority.productionScope, session: authority.productionSession,
      chatId: JSON.parse(accepted.body).chat_id, turnId: JSON.parse(accepted.body).turn_id, idempotencyKey: key, message: "Hello" };
    const freshWorker = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
    const again = await freshWorker(context); // fresh execution environment, same job
    assert.equal(again, "already");
    assert.equal(server.requests.length, 1, "no duplicate inference on redelivery");
    assert.equal(terminalOf(events).filter((e) => e.name === "FINAL").length, 1);
  } finally { await server.close(); }
});

test("retry before the worker starts replays the original receipt and preserves the key", async () => {
  const server = await provider();
  try {
    let release;
    const gate = new Promise((r) => { release = r; });
    const { handle } = harness(server, {
      startGeneration: (context) => ({ ack: Promise.resolve(), done: (async () => { await gate; return "FINAL"; })() }),
    });
    const key = crypto.randomUUID();
    const first = await handle(event(key));
    assert.equal(first.statusCode, 202);
    // Retry the SAME request before generation completes: original receipt replayed.
    const retry = await handle(event(key));
    assert.equal(retry.statusCode, 202, retry.body);
    assert.equal(JSON.parse(retry.body).turn_id, JSON.parse(first.body).turn_id, "original turn_id preserved");
    assert.equal(JSON.parse(retry.body).chat_id, JSON.parse(first.body).chat_id, "original chat_id preserved");
    release();
    await first.generation;
    assert.equal(server.requests.length, 0, "the gated worker made no provider call yet");
  } finally { await server.close(); }
});

// --- Finding 3: the extended shared-storage contract verifier ---

test("the reference adapter passes the full streaming contract verifier", async () => {
  const failure = await verifyConversationAdapter(createConversationStore());
  assert.equal(failure, null, failure ?? "full contract verification must pass");
});

// --- Finding 4: authenticated streaming events with bounded termination ---

test("the events role refuses anonymous requests and streams ordered events for the owner", async () => {
  const store = createConversationStore();
  const chatId = "32345678-1234-4234-8234-123456789abc";
  const turnId = crypto.randomUUID();
  const key = crypto.randomUUID();
  await store.claimOperation({ idempotencyKey: key, actor, chatId });
  await store.acceptTurn({ turnId, idempotencyKey: key, chatId, actor, user: "Hi", state: "generating" });
  await store.appendEvent({ name: "ask-delta", data: { turn_id: turnId, chat_id: chatId, seq: 1, text: "Hello" }, chatId, turnId });
  await store.appendEvent({ name: "FINAL", data: { role: "assistant", turn_id: turnId, thread_id: chatId, interactive_intent_id: turnId }, chatId, turnId });

  const { eventsHandler } = composeAwsInference(store, {
    verifySession: async (cookie) => (cookie.includes("owner-session") ? { actor } : null),
    eventsMaxMs: 2000,
  });

  // Anonymous: refused.
  let anon = "";
  await eventsHandler({ headers: {}, queryStringParameters: { chat_id: chatId, intent_id: turnId } },
    { setContentType() {}, write: (c) => { anon += c; }, end() {} });
  assert.match(anon, /unauthorized/);

  // Authenticated: ordered incremental frames then bounded termination.
  let frames = "";
  await eventsHandler({ headers: { cookie: "__Host-ask-owner-session=owner-session" }, queryStringParameters: { chat_id: chatId, intent_id: turnId } },
    { setContentType() {}, write: (c) => { frames += c; }, end() {}, on() {} });
  assert.match(frames, /event: ask-delta/);
  assert.match(frames, /event: FINAL/);
  assert.ok(frames.indexOf("ask-delta") < frames.indexOf("FINAL"), "deltas precede the terminal event");
});

test("the events role terminates bounded when no terminal event arrives", async () => {
  const store = createConversationStore();
  const chatId = "42345678-1234-4234-8234-123456789abc";
  const turnId = crypto.randomUUID();
  const key = crypto.randomUUID();
  await store.claimOperation({ idempotencyKey: key, actor, chatId });
  await store.acceptTurn({ turnId, idempotencyKey: key, chatId, actor, user: "Hi", state: "generating" });
  await store.appendEvent({ name: "ask-delta", data: { turn_id: turnId, chat_id: chatId, seq: 1, text: "partial" }, chatId, turnId });
  const { eventsHandler } = composeAwsInference(store, { verifySession: async () => ({ actor }), eventsMaxMs: 200 });
  let ended = false;
  const start = Date.now();
  await eventsHandler({ headers: { cookie: "x" }, queryStringParameters: { chat_id: chatId, intent_id: turnId } },
    { setContentType() {}, write() {}, end() { ended = true; }, on() {} });
  assert.ok(ended, "the stream terminated");
  assert.ok(Date.now() - start < 1500, "bounded termination, not an indefinite hold");
});
