/**
 * Reliability regression evidence (Coordinator review of 05bb594):
 *  - worker loss after claim but before inference recovers (lease takeover);
 *  - an uncertain turn (provider started) is never silently regenerated;
 *  - a lost terminal event is re-emitted from the saved turn;
 *  - a temporary claim failure produces a visible outcome, not a silent stall;
 *  - the streaming events role accepts both cookie representations and denies
 *    anonymous requests with an explicit status;
 *  - the adapter verifier requires held-reply recovery (all ten functions).
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { createGenerationWorker } from "./worker.mjs";
import { createConversationStore, verifyConversationAdapter } from "./store.mjs";
import { composeAwsInference } from "./aws.mjs";
import { TERMINAL_STATES } from "./events.mjs";

const actor = "34950f76-4ec8-4ee1-8f60-b74ca9157619";
const scope = "org/ask-paige/ask-paige/production";
const session = "a".repeat(64);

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

async function acceptedTurn(store, { message = "Hello", chatId = "52345678-1234-4234-8234-123456789abc" } = {}) {
  const key = crypto.randomUUID();
  const turnId = crypto.randomUUID();
  await store.claimOperation({ idempotencyKey: key, actor, chatId });
  await store.acceptTurn({ turnId, idempotencyKey: key, chatId, actor, user: message, state: "generating" });
  return { key, turnId, chatId, message };
}
const ctx = (t) => ({ actor, scope, session, chatId: t.chatId, turnId: t.turnId, idempotencyKey: t.key, message: t.message });
const terminals = (events) => events.filter((e) => TERMINAL_STATES.includes(e.name));

test("worker loss after claim but before inference recovers via lease takeover", async () => {
  const server = await provider();
  try {
    let clock = 1000;
    const store = createConversationStore({ now: () => clock, leaseMs: 5000 });
    const events = [];
    const ports = { ...store, appendEvent: async (e) => { events.push(e); return store.appendEvent(e); } };
    const t = await acceptedTurn(store);
    // First worker claims then is lost BEFORE any inference (no progress).
    assert.equal(await store.claimGeneration({ turnId: t.turnId, actor, now: clock, leaseMs: 5000 }), "fresh");
    // A redelivery while the lease is live is suppressed (active worker).
    assert.equal(await store.claimGeneration({ turnId: t.turnId, actor, now: clock + 1000, leaseMs: 5000 }), "already");
    // After the lease expires (worker lost, no progress), takeover is allowed.
    clock += 6000;
    const worker = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
    const outcome = await worker(ctx(t));
    assert.equal(outcome, "FINAL");
    assert.equal(server.requests.length, 1, "the recovered worker made exactly one inference");
    assert.equal(terminals(events).filter((e) => e.name === "FINAL").length, 1);
  } finally { await server.close(); }
});

test("an uncertain turn (provider started) is never silently regenerated", async () => {
  const server = await provider();
  try {
    const store = createConversationStore();
    const events = [];
    const ports = { ...store, appendEvent: async (e) => { events.push(e); return store.appendEvent(e); } };
    const t = await acceptedTurn(store);
    await store.claimGeneration({ turnId: t.turnId, actor });
    // The provider started: a delta was published, then the worker was lost.
    await store.appendEvent({ name: "ask-delta", data: { turn_id: t.turnId, chat_id: t.chatId, seq: 1, text: "partial" }, chatId: t.chatId, turnId: t.turnId });
    const worker = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
    const outcome = await worker(ctx(t));
    assert.equal(outcome, "uncertain");
    assert.equal(server.requests.length, 0, "no regeneration of an uncertain turn");
    assert.equal(terminals(events).at(-1).name, "WITHHELD", "a truthful recoverable outcome is visible");
  } finally { await server.close(); }
});

test("a lost terminal event is re-emitted from the saved turn on redelivery", async () => {
  const server = await provider();
  try {
    const store = createConversationStore();
    const events = [];
    let dropTerminal = true;
    const ports = { ...store,
      appendEvent: async (e) => { if (dropTerminal && TERMINAL_STATES.includes(e.name)) return false; events.push(e); return store.appendEvent(e); } };
    const t = await acceptedTurn(store);
    const worker = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
    await worker(ctx(t)); // saves the turn but the FINAL write fails
    assert.equal((await store.generationState(t.turnId)).state, "saved");
    assert.equal(terminals(events).length, 0, "terminal was lost");
    dropTerminal = false;
    const redelivery = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
    const outcome = await redelivery(ctx(t));
    assert.equal(outcome, "already");
    assert.equal(server.requests.length, 1, "no re-inference");
    assert.equal(terminals(events).filter((e) => e.name === "FINAL").length, 1, "terminal recovered from the saved turn");
  } finally { await server.close(); }
});

test("a temporary claim failure produces a visible outcome, not a silent stall", async () => {
  const server = await provider();
  try {
    const store = createConversationStore();
    const events = [];
    const ports = { ...store, appendEvent: async (e) => { events.push(e); return store.appendEvent(e); },
      claimGeneration: async () => { throw new Error("temporary claim error"); } };
    const t = await acceptedTurn(store);
    const worker = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
    const outcome = await worker(ctx(t));
    assert.equal(outcome, "refused");
    assert.equal(server.requests.length, 0);
    assert.equal(terminals(events).at(-1).name, "REFUSED", "the outcome is visible and truthful");
  } finally { await server.close(); }
});

test("the events role accepts both cookie representations and denies anonymous explicitly", async () => {
  const store = createConversationStore();
  const t = await acceptedTurn(store);
  await store.appendEvent({ name: "FINAL", data: { role: "assistant", turn_id: t.turnId, thread_id: t.chatId, interactive_intent_id: t.turnId }, chatId: t.chatId, turnId: t.turnId });
  const { eventsHandler } = composeAwsInference(store, {
    verifySession: async (cookie) => (cookie.includes("owner-session") ? { actor } : null), eventsMaxMs: 1000 });

  // Representation 1: cookie header string.
  let headerFrames = "";
  await eventsHandler({ headers: { cookie: "__Host-ask-owner-session=owner-session" }, queryStringParameters: { chat_id: t.chatId, intent_id: t.turnId } },
    { setContentType() {}, write: (c) => { headerFrames += c; }, end() {}, on() {} });
  assert.match(headerFrames, /event: FINAL/);

  // Representation 2: Lambda URL v2 cookies array, no cookie header.
  let arrayFrames = "";
  await eventsHandler({ cookies: ["__Host-ask-owner-session=owner-session"], queryStringParameters: { chat_id: t.chatId, intent_id: t.turnId } },
    { setContentType() {}, write: (c) => { arrayFrames += c; }, end() {}, on() {} });
  assert.match(arrayFrames, /event: FINAL/);

  // Anonymous: explicit 401 denial.
  let status = null; let denial = "";
  await eventsHandler({ headers: {}, queryStringParameters: { chat_id: t.chatId, intent_id: t.turnId } },
    { setStatus: (s) => { status = s; }, setContentType() {}, write: (c) => { denial += c; }, end() {}, on() {} });
  assert.equal(status, 401);
  assert.match(denial, /unauthorized/);
});

test("the adapter verifier requires held-reply recovery (all ten functions)", async () => {
  assert.equal(await verifyConversationAdapter(createConversationStore()), null);
  const withoutHold = createConversationStore();
  const broken = { ...withoutHold, holdReply: undefined };
  const failure = await verifyConversationAdapter(broken);
  assert.match(failure, /holdReply/, "removing holdReply must fail verification");
});
