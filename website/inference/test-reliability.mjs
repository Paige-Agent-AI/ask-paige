/**
 * Reliability regression evidence (Coordinator reviews of 05bb594 and 25ee31d):
 *  - worker loss after claim but before inference recovers (lease takeover);
 *  - a slow provider + lease expiry never duplicates inference (durable attempt
 *    start + heartbeat + stale-worker fence);
 *  - concurrent redelivery during a live lease is suppressed (one terminal);
 *  - an uncertain turn (attempt started) is never silently regenerated;
 *  - a lost terminal event recovers WITHOUT manual worker invocation (read path);
 *  - a temporary claim failure produces a visible outcome, not a silent stall;
 *  - the streaming events role accepts both cookie representations and denies
 *    anonymous requests with a REAL HTTP 401;
 *  - the adapter verifier requires the full recovery contract;
 *  - conversations survive a genuine service restart via durable journaling.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createGenerationWorker } from "./worker.mjs";
import { createConversationStore, verifyConversationAdapter } from "./store.mjs";
import { composeAwsInference } from "./aws.mjs";
import { TERMINAL_STATES } from "./events.mjs";

const actor = "34950f76-4ec8-4ee1-8f60-b74ca9157619";
const scope = "org/ask-paige/ask-paige/production";
const session = "a".repeat(64);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Simulated free provider. `stallMs` delays AFTER response headers, before the
 * first text (the review's slow-provider case); `pauseMs` delays after the first
 * committed delta. `gate` holds the first delta until released. */
function provider({ stallMs = 0, pauseMs = 0, gate = null, midGate = null } = {}) {
  return new Promise((resolve) => {
    const requests = [];
    const server = createServer(async (request, response) => {
      const chunks = []; for await (const c of request) chunks.push(c);
      requests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      response.writeHead(200, { "content-type": "text/event-stream" });
      if (stallMs) await sleep(stallMs);
      if (gate) await gate;
      const words = ["Hello", " there.", " I am", " PAIGE."];
      for (let i = 0; i < words.length; i++) {
        response.write(`data: ${JSON.stringify({ model: "meta/muse-ember-1.1:free", choices: [{ delta: { content: words[i] } }] })}\n\n`);
        if (i === 0 && pauseMs) await sleep(pauseMs);
        else await sleep(20);
        if (i === 0 && midGate) await midGate;
      }
      response.write(`data: ${JSON.stringify({ model: "meta/muse-ember-1.1:free", choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 5 } })}\n\n`);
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
const tracked = (store) => {
  const events = [];
  return { events, ports: { ...store, appendEvent: async (e) => { const seq = await store.appendEvent(e); if (seq) events.push(e); return seq; } } };
};

test("worker loss after claim but before inference recovers via lease takeover", async () => {
  const server = await provider();
  try {
    let clock = 1000;
    const store = createConversationStore({ now: () => clock, leaseMs: 5000 });
    const { events, ports } = tracked(store);
    const t = await acceptedTurn(store);
    // First worker claims then is lost BEFORE any attempt (no beginAttempt).
    assert.equal(await store.claimGeneration({ turnId: t.turnId, actor, now: clock, leaseMs: 5000 }), "fresh");
    // A redelivery while the lease is live is suppressed (active worker).
    assert.equal(await store.claimGeneration({ turnId: t.turnId, actor, now: clock + 1000, leaseMs: 5000 }), "already");
    // After the lease expires (worker lost, no attempt), takeover is allowed.
    clock += 6000;
    const worker = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
    const outcome = await worker(ctx(t));
    assert.equal(outcome, "FINAL");
    assert.equal(server.requests.length, 1, "the recovered worker made exactly one inference");
    assert.equal(terminals(events).filter((e) => e.name === "FINAL").length, 1);
  } finally { await server.close(); }
});

test("a slow provider with a live heartbeat never duplicates inference on redelivery", async () => {
  let release; const gate = new Promise((r) => { release = r; });
  const server = await provider({ gate });
  try {
    const store = createConversationStore({ leaseMs: 150 });
    const { events, ports } = tracked(store);
    const t = await acceptedTurn(store);
    const worker1 = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports, heartbeatMs: 30 });
    const run1 = worker1(ctx(t));
    await sleep(60); // worker1 holds the response headers; heartbeat keeps lease live
    const worker2 = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports, heartbeatMs: 30 });
    const outcome2 = await worker2(ctx(t));
    assert.equal(outcome2, "already", "live-lease redelivery is suppressed");
    assert.equal(server.requests.length, 1, "no second provider call while the owner is alive");
    release();
    assert.equal(await run1, "FINAL");
    assert.equal(server.requests.length, 1);
    assert.equal(terminals(events).length, 1, "one definitive outcome");
    assert.equal(terminals(events)[0].name, "FINAL");
  } finally { release?.(); await server.close(); }
});

test("a dead worker mid-attempt is never regenerated; the stale terminal is refused", async () => {
  let release; const gate = new Promise((r) => { release = r; });
  const server = await provider({ gate });
  try {
    const store = createConversationStore({ leaseMs: 100 });
    const { events, ports } = tracked(store);
    // worker1 cannot heartbeat (simulates a lost/stuck worker after attempt start).
    const deadPorts = { ...ports, renewLease: async () => false };
    const t = await acceptedTurn(store);
    const worker1 = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...deadPorts, heartbeatMs: 20 });
    const run1 = worker1(ctx(t));
    await sleep(160); // lease expired AFTER the durable attempt start
    const worker2 = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports, watchMs: 150 });
    const outcome2 = await worker2(ctx(t));
    assert.equal(outcome2, "uncertain", "post-attempt expiry never authorizes takeover");
    assert.equal(server.requests.length, 1, "exactly one provider call despite lease expiry");
    assert.equal(terminals(events).length, 1);
    assert.equal(terminals(events)[0].name, "WITHHELD", "truthful bounded outcome while the attempt is unconfirmed");
    release(); // the original attempt finally completes and saves
    assert.equal(await run1, "already", "the stale worker's conflicting FINAL is refused atomically");
    assert.equal(server.requests.length, 1);
    assert.equal(terminals(events).length, 1, "still exactly one definitive terminal");
    const saved = await store.readConversation(actor, t.chatId);
    assert.ok(saved.messages.some((m) => m.role === "assistant"), "the completed reply remains recoverable in history");
  } finally { release?.(); await server.close(); }
});

test("redelivery during a live lease after the first delta emits no conflicting terminal", async () => {
  const server = await provider({ pauseMs: 300 });
  try {
    const store = createConversationStore();
    const { events, ports } = tracked(store);
    const t = await acceptedTurn(store);
    const worker1 = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
    const run1 = worker1(ctx(t));
    await sleep(120); // first delta committed; worker1 paused mid-stream, lease live
    const worker2 = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
    assert.equal(await worker2(ctx(t)), "already", "duplicate work suppressed during the live lease");
    assert.equal(terminals(events).length, 0, "no premature terminal from the redelivery");
    assert.equal(await run1, "FINAL");
    assert.equal(server.requests.length, 1);
    assert.deepEqual(terminals(events).map((e) => e.name), ["FINAL"], "ask-delta … FINAL only, one outcome");
  } finally { await server.close(); }
});

test("an uncertain turn (attempt started, lease expired) is never silently regenerated", async () => {
  const server = await provider();
  try {
    let clock = 1000;
    const store = createConversationStore({ now: () => clock, leaseMs: 5000 });
    const { events, ports } = tracked(store);
    const t = await acceptedTurn(store);
    await store.claimGeneration({ turnId: t.turnId, actor, now: clock, leaseMs: 5000 });
    assert.ok(await store.beginAttempt({ turnId: t.turnId, actor, now: clock, leaseMs: 5000 }), "attempt start recorded");
    await store.appendEvent({ name: "ask-delta", data: { turn_id: t.turnId, chat_id: t.chatId, seq: 1, text: "partial" }, chatId: t.chatId, turnId: t.turnId });
    clock += 6000; // lease expired after the attempt started
    const worker = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports, watchMs: 120 });
    const outcome = await worker(ctx(t));
    assert.equal(outcome, "uncertain");
    assert.equal(server.requests.length, 0, "no regeneration of an uncertain turn");
    assert.equal(terminals(events).at(-1).name, "WITHHELD", "a truthful recoverable outcome is visible");
    assert.equal(terminals(events).length, 1);
  } finally { await server.close(); }
});

test("a lost terminal recovers on reconnect WITHOUT manual worker invocation", async () => {
  const server = await provider();
  try {
    const store = createConversationStore();
    const { events, ports } = tracked(store);
    let failTerminal = true;
    const failingPorts = { ...ports, appendEvent: async (e) => {
      if (failTerminal && TERMINAL_STATES.includes(e.name)) return false; // durable write fails
      return ports.appendEvent(e);
    } };
    const t = await acceptedTurn(store);
    const worker = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...failingPorts, terminalRetries: 2, retryDelayMs: 10 });
    const outcome = await worker(ctx(t));
    assert.equal(outcome, "terminal_pending", "the worker never reports FINAL on a failed write");
    assert.equal((await store.generationState(t.turnId)).state, "saved");
    assert.equal(terminals(events).length, 0, "terminal write failed");
    // The browser reconnects (read path): recovery is automatic, no worker run.
    const reconnected = await store.readEvents({ actor, chatId: t.chatId, turnId: t.turnId, after: 0 });
    assert.ok(reconnected.some((e) => e.name === "FINAL"), "FINAL reconciled from the saved turn on read");
    assert.equal(server.requests.length, 1, "one provider call; recovery never re-infers");
    const again = await store.readEvents({ actor, chatId: t.chatId, turnId: t.turnId, after: 0 });
    assert.equal(again.filter((e) => e.name === "FINAL").length, 1, "recovery is idempotent");
    failTerminal = false;
  } finally { await server.close(); }
});

test("a temporary claim failure produces a visible outcome, not a silent stall", async () => {
  const server = await provider();
  try {
    const store = createConversationStore();
    const { events, ports } = tracked(store);
    const failing = { ...ports, claimGeneration: async () => { throw new Error("temporary claim error"); } };
    const t = await acceptedTurn(store);
    const worker = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...failing });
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

test("REAL HTTP: anonymous streaming request gets 401; authenticated resumes by Last-Event-ID", async () => {
  const store = createConversationStore();
  const t = await acceptedTurn(store);
  const seq1 = await store.appendEvent({ name: "ask-delta", data: { turn_id: t.turnId, chat_id: t.chatId, seq: 1, text: "Hello" }, chatId: t.chatId, turnId: t.turnId });
  await store.appendEvent({ name: "ask-delta", data: { turn_id: t.turnId, chat_id: t.chatId, seq: 2, text: " owner" }, chatId: t.chatId, turnId: t.turnId });
  await store.appendEvent({ name: "FINAL", data: { role: "assistant", turn_id: t.turnId, thread_id: t.chatId, interactive_intent_id: t.turnId }, chatId: t.chatId, turnId: t.turnId });
  const { eventsHandler } = composeAwsInference(store, {
    verifySession: async (cookie) => (cookie.includes("=other-session") ? { actor: "99999999-8888-4777-a666-555555555555" } : cookie.includes("owner-session") ? { actor } : null), eventsMaxMs: 1000 });
  const http = createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const stream = {
      setStatus: (s) => { res.statusCode = s; },
      setContentType: (type) => { res.setHeader("content-type", type); },
      write: (chunk) => res.write(chunk),
      end: () => res.end(),
      on: (ev, cb) => res.on(ev, cb),
    };
    eventsHandler({ headers: req.headers, queryStringParameters: Object.fromEntries(url.searchParams) }, stream);
  });
  await new Promise((r) => http.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${http.address().port}`;
  const query = `chat_id=${t.chatId}&intent_id=${t.turnId}`;
  try {
    const anonymous = await fetch(`${origin}/api/ask/v1/events?${query}`);
    assert.equal(anonymous.status, 401, "real HTTP 401 for anonymous streaming");
    assert.match(await anonymous.text(), /unauthorized/);

    const authenticated = await fetch(`${origin}/api/ask/v1/events?${query}`, { headers: { cookie: "__Host-ask-owner-session=owner-session" } });
    assert.equal(authenticated.status, 200);
    assert.match(authenticated.headers.get("content-type"), /text\/event-stream/);
    const body = await authenticated.text();
    assert.match(body, /event: ask-delta/);
    assert.match(body, /event: FINAL/);
    assert.ok(body.indexOf("ask-delta") < body.indexOf("FINAL"));

    const resumed = await fetch(`${origin}/api/ask/v1/events?${query}`, { headers: { cookie: "__Host-ask-owner-session=owner-session", "last-event-id": String(seq1) } });
    const resumedBody = await resumed.text();
    assert.ok(!resumedBody.includes('"text":"Hello"'), "cursor reconnect does not replay consumed deltas");
    assert.match(resumedBody, /event: FINAL/);

    // Cross-identity: an authenticated foreign identity is denied honestly (403),
    // never served a 200-empty stream or any of the owner's frames.
    const foreign = await fetch(`${origin}/api/ask/v1/events?${query}`, { headers: { cookie: "__Host-ask-owner-session=other-session" } });
    assert.equal(foreign.status, 403, "cross-identity event stream denied with 403");
    assert.match(await foreign.text(), /conversation_access_denied/);
  } finally { await new Promise((d) => { http.closeAllConnections?.(); http.close(d); }); }
});

test("the adapter verifier requires the full recovery contract", async () => {
  assert.equal(await verifyConversationAdapter(createConversationStore()), null);
  for (const fn of ["holdReply", "generationState", "beginAttempt", "renewLease"]) {
    const broken = { ...createConversationStore(), [fn]: undefined };
    const failure = await verifyConversationAdapter(broken);
    assert.match(failure, new RegExp(fn), `removing ${fn} must fail verification`);
  }
});

test("concurrent reconnects and worker completion commit exactly one durable FINAL", async () => {
  const server = await provider();
  try {
    const store = createConversationStore();
    const { ports } = tracked(store);
    const t = await acceptedTurn(store);
    await store.claimGeneration({ turnId: t.turnId, actor });
    await store.beginAttempt({ turnId: t.turnId, actor });
    // Saved turn whose terminal write was lost: readers AND a redelivered worker
    // all try to complete it simultaneously.
    await store.recordTurn({ ...ctx(t), user: t.message, assistant: "Hello there. I am PAIGE.", served: "meta/muse-ember-1.1:free", usage: { prompt_tokens: 5 }, rowId: crypto.randomUUID() });
    const worker = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
    const outcomes = await Promise.all([
      store.readEvents({ actor, chatId: t.chatId, turnId: t.turnId, after: 0 }),
      store.readEvents({ actor, chatId: t.chatId, turnId: t.turnId, after: 0 }),
      worker(ctx(t)),
    ]);
    assert.equal(outcomes[2], "already", "the redelivered worker never re-infers");
    assert.equal(server.requests.length, 0, "recovery made zero provider calls");
    const log = await store.readEvents({ actor, chatId: t.chatId, turnId: t.turnId, after: 0 });
    assert.equal(log.filter((e) => e.name === "FINAL").length, 1, "one durable terminal across concurrent readers and worker");
    assert.equal(log.at(-1).name, "FINAL");
  } finally { await server.close(); }
});

test("late deltas after a definitive terminal are refused; the late reply survives in history", async () => {
  let release; const midGate = new Promise((r) => { release = r; });
  const server = await provider({ midGate });
  try {
    const store = createConversationStore({ leaseMs: 100 });
    const { events, ports } = tracked(store);
    const deadPorts = { ...ports, renewLease: async () => false };
    const t = await acceptedTurn(store);
    const worker1 = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...deadPorts, heartbeatMs: 20 });
    const run1 = worker1(ctx(t));
    await sleep(160); // first delta committed; owner held mid-stream, lease expired
    const worker2 = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports, watchMs: 150 });
    assert.equal(await worker2(ctx(t)), "uncertain");
    const terminalSeq = store._log._events.find((e) => e.turnId === t.turnId && TERMINAL_STATES.includes(e.name))?.seq;
    assert.ok(terminalSeq, "definitive WITHHELD committed");
    release(); // the original attempt resumes AFTER the definitive terminal
    assert.equal(await run1, "already", "the late worker's conflicting terminal is refused");
    assert.equal(server.requests.length, 1, "one provider call");
    const log = store._log._events.filter((e) => e.turnId === t.turnId);
    assert.equal(log.filter((e) => TERMINAL_STATES.includes(e.name)).length, 1, "one definitive terminal");
    assert.equal(log.at(-1).name, "WITHHELD", "the terminal remains the last event");
    assert.ok(!log.some((e) => e.name === "ask-delta" && e.seq > terminalSeq), "no deltas after the definitive terminal");
    assert.ok(log.some((e) => e.name === "ask-delta" && e.seq < terminalSeq), "pre-terminal deltas preserved");
    const history = await store.readConversation(actor, t.chatId);
    assert.equal(history.messages.at(-1).content, "Hello there. I am PAIGE.", "confirmed late reply preserved through history");
    const reopened = await store.readEvents({ actor, chatId: t.chatId, turnId: t.turnId, after: 0 });
    assert.equal(reopened.length, log.length, "the completed stream was not reopened");
    assert.equal(terminals(events).length, 1);
  } finally { release?.(); await server.close(); }
});

test("owner cancel interrupts the attempt without saving a partial reply", async () => {
  const server = await provider({ pauseMs: 1500 });
  try {
    const store = createConversationStore();
    const { events, ports } = tracked(store);
    const t = await acceptedTurn(store);
    const worker = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
    const run = worker(ctx(t));
    await sleep(300); // first delta committed; generation in flight
    assert.equal(await store.requestCancel({ turnId: t.turnId, actor }), true);
    assert.equal(await run, "INTERRUPTED");
    assert.equal(server.requests.length, 1);
    assert.deepEqual(terminals(events).map((e) => e.name), ["INTERRUPTED"], "one truthful interrupted outcome");
    const history = await store.readConversation(actor, t.chatId);
    assert.equal(history.messages.length, 1, "no partial reply saved as complete");
    assert.equal(history.messages[0].role, "user");
    // Recovery: a follow-up turn generates normally after the interruption.
    const t2 = await acceptedTurn(store, { message: "After cancel", chatId: t.chatId });
    const worker2 = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
    assert.equal(await worker2(ctx(t2)), "FINAL");
    assert.equal(server.requests.length, 2);
  } finally { await server.close(); }
});

test("a cancel requested before the worker claims prevents the provider call", async () => {
  const server = await provider();
  try {
    const store = createConversationStore();
    const { events, ports } = tracked(store);
    const t = await acceptedTurn(store);
    assert.equal(await store.requestCancel({ turnId: t.turnId, actor }), true, "cancel accepted in the accept→claim window");
    const worker = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
    assert.equal(await worker(ctx(t)), "INTERRUPTED");
    assert.equal(server.requests.length, 0, "the cancelled attempt never reached the provider");
    assert.deepEqual(terminals(events).map((e) => e.name), ["INTERRUPTED"]);
  } finally { await server.close(); }
});

test("cancellation wins against a fast provider at the default poll (atomic rule)", async () => {
  const server = await provider(); // default delays: completes well inside one 200ms poll
  try {
    const store = createConversationStore();
    const { events, ports } = tracked(store);
    const t = await acceptedTurn(store);
    const worker = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
    const run = worker(ctx(t));
    // Immediately after the first ask-delta is stored, request cancellation.
    const start = Date.now();
    while (!store._log._events.some((e) => e.turnId === t.turnId && e.name === "ask-delta") && Date.now() - start < 3000) await sleep(5);
    assert.equal(await store.requestCancel({ turnId: t.turnId, actor }), true);
    assert.equal(await run, "INTERRUPTED", "cancellation wins even though the provider finished before the next poll");
    assert.equal(server.requests.length, 1);
    assert.deepEqual(terminals(events).map((e) => e.name), ["INTERRUPTED"], "one INTERRUPTED, no FINAL");
    const cancelSeq = store._log._events.find((e) => e.turnId === t.turnId && e.name === "INTERRUPTED").seq;
    assert.ok(!store._log._events.some((e) => e.turnId === t.turnId && e.name === "ask-delta" && e.seq > cancelSeq), "no deltas after the won cancellation");
    const history = await store.readConversation(actor, t.chatId);
    assert.equal(history.messages.length, 1, "user message preserved; no assistant reply saved");
    assert.equal(history.messages[0].role, "user");
    // Reopen: the closed stream stays closed and truthful.
    const reopened = await store.readEvents({ actor, chatId: t.chatId, turnId: t.turnId, after: 0 });
    assert.equal(reopened.at(-1).name, "INTERRUPTED");
    assert.equal(reopened.filter((e) => e.name === "FINAL").length, 0);
    assert.equal(await store.requestCancel({ turnId: t.turnId, actor }), false, "cancel after terminal is too late");
  } finally { await server.close(); }
});

test("completion winning the race reports cancellation as too late (default poll)", async () => {
  const server = await provider();
  try {
    const store = createConversationStore();
    const { events, ports } = tracked(store);
    const t = await acceptedTurn(store);
    const worker = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
    assert.equal(await worker(ctx(t)), "FINAL");
    assert.equal(await store.requestCancel({ turnId: t.turnId, actor }), false, "completion already won: too late");
    assert.deepEqual(terminals(events).map((e) => e.name), ["FINAL"]);
    const history = await store.readConversation(actor, t.chatId);
    assert.equal(history.messages.length, 2, "the completed reply stands");
    const reopened = await store.readEvents({ actor, chatId: t.chatId, turnId: t.turnId, after: 0 });
    assert.equal(reopened.at(-1).name, "FINAL");
    assert.equal(reopened.filter((e) => e.name === "INTERRUPTED").length, 0);
  } finally { await server.close(); }
});

test("conversations survive a genuine service restart via durable journaling", async () => {
  const server = await provider();
  const dir = mkdtempSync(path.join(tmpdir(), "ask-restart-"));
  const file = path.join(dir, "state.json");
  const journal = {
    read: () => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null),
    write: (state) => writeFileSync(file, JSON.stringify(state)),
  };
  try {
    const storeA = createConversationStore({ journal });
    const { ports } = tracked(storeA);
    const t = await acceptedTurn(storeA, { message: "Remember me across restart" });
    const worker = createGenerationWorker({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
    assert.equal(await worker(ctx(t)), "FINAL");
    journal.write(storeA._snapshot()); // durable flush, then the process dies
    const callsBefore = server.requests.length;

    // A NEW process rehydrates from durable storage (no shared memory).
    const storeB = createConversationStore({ journal });
    const conversation = await storeB.readConversation(actor, t.chatId);
    assert.equal(conversation.messages.length, 2, "user + assistant survive the restart");
    assert.equal(conversation.messages[1].content, "Hello there. I am PAIGE.");
    const replay = await storeB.claimOperation({ idempotencyKey: t.key, actor, chatId: t.chatId });
    assert.equal(replay?.saved, true, "saved receipt replays after restart");
    const events = await storeB.readEvents({ actor, chatId: t.chatId, turnId: t.turnId, after: 0 });
    assert.ok(events.some((e) => e.name === "FINAL"), "terminal event survives the restart");
    const state = await storeB.generationState(t.turnId);
    assert.equal(state.state, "saved");
    assert.equal(state.terminal, "FINAL");
    const list = await storeB.listConversations(actor);
    assert.ok(list.some((row) => row.chatId === t.chatId), "sidebar listing survives the restart");
    assert.equal(server.requests.length, callsBefore, "reopen after restart triggers zero inference");
  } finally { await server.close(); }
});
