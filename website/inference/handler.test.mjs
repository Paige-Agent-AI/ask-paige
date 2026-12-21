import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { createInferenceHandler } from "./handler.mjs";
import { createConversationStore } from "./store.mjs";
import { TERMINAL_STATES } from "./events.mjs";

const actor = "34950f76-4ec8-4ee1-8f60-b74ca9157619";
const key = "0f0e0d0c-0b0a-4908-8706-050403020100";
const authority = { productionScope: "org/ask-paige/ask-paige/production", productionActor: actor, productionSession: "a".repeat(64) };

function event(overrides = {}) {
  return {
    version: "2.0", routeKey: "POST /api/ask/v1/commands", rawPath: "/api/ask/v1/commands",
    headers: { "content-type": "application/json", "idempotency-key": key },
    body: JSON.stringify({ command: "ask_send", args: { chatId: null, message: "Hello PAIGE" } }),
    requestContext: { stage: "$default", http: { method: "POST" }, authorizer: { lambda: authority } },
    ...overrides,
  };
}

function provider({ reply = ["Hello", " owner"], status = 200, model = "meta/muse-ember-1.1:free", hold = false } = {}) {
  return new Promise((resolve) => {
    const requests = [];
    const server = createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      requests.push({ headers: request.headers, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
      if (status !== 200) { response.writeHead(status, { "content-type": "application/json" }); return response.end(JSON.stringify({ error: { code: status } })); }
      response.writeHead(200, { "content-type": "text/event-stream" });
      for (const part of reply) response.write(`data: ${JSON.stringify({ model, choices: [{ delta: { content: part } }] })}\n\n`);
      if (hold) return;
      response.write(`data: ${JSON.stringify({ model, choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 2 } })}\n\n`);
      response.end("data: [DONE]\n\n");
    });
    server.listen(0, "127.0.0.1", () => resolve({ origin: `http://127.0.0.1:${server.address().port}`, requests, close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(done); }) }));
  });
}

/** Reference store + captured deltas/turns/events; generation runs in-process. */
function harness(server, overrides = {}) {
  const store = createConversationStore();
  const deltas = [];
  const turns = [];
  const events = [];
  const ports = {
    ...store,
    appendEvent: async (entry) => { events.push(entry); if (entry.name === "ask-delta") deltas.push(entry.data.text); return store.appendEvent(entry); },
    recordTurn: async (turn) => { turns.push(turn); return store.recordTurn(turn); },
    privacyQualified: () => true,
    turnId: () => "11111111-2222-4333-8444-555555555555",
    ...overrides,
  };
  const handle = createInferenceHandler({ readApiKey: async () => "server-key", baseUrl: server.origin, ...ports });
  return { handle, store, deltas, turns, events };
}

const terminalOf = (events) => events.find((entry) => TERMINAL_STATES.includes(entry.name));

test("only an authorized, well-formed Ask command reaches inference", async () => {
  const server = await provider();
  try {
    const { handle } = harness(server);
    for (const bad of [
      event({ requestContext: { stage: "$default", http: { method: "POST" } } }),
      event({ rawPath: "/api/ask/v1/events", routeKey: "GET /api/ask/v1/events", requestContext: { stage: "$default", http: { method: "GET" }, authorizer: { lambda: authority } } }),
      event({ requestContext: { stage: "$default", http: { method: "POST" }, authorizer: { lambda: { ...authority, productionActor: "foreign" } } } }),
      event({ requestContext: { stage: "$default", http: { method: "POST" }, authorizer: { lambda: { ...authority, productionSession: "short" } } } }),
    ]) {
      assert.equal((await handle(bad)).statusCode, 404);
    }
    assert.equal(server.requests.length, 0, "no unauthorized request may reach the provider");
  } finally { await server.close(); }
});

test("a genuine turn is acknowledged early, carries history+persona, streams deltas and persists", async () => {
  const server = await provider();
  try {
    const { handle, deltas, turns, events } = harness(server);
    const result = await handle(event());
    assert.equal(result.statusCode, 202, result.body);
    const body = JSON.parse(result.body);
    assert.match(body.turn_id, /^[0-9a-f-]{36}$/);
    assert.match(body.chat_id, /^[0-9a-f-]{36}$/, "a new chat receives a permanent ID");
    await result.generation; // generation completes asynchronously after the ack
    assert.equal(server.requests[0].body.model, "openrouter/free");
    assert.deepEqual(server.requests[0].body.messages.map((m) => m.role), ["system", "user", "system"]);
    assert.match(server.requests[0].body.messages[0].content, /You are PAIGE/);
    assert.match(server.requests[0].body.messages.at(-1).content, /Identity reminder: you are PAIGE/);
    assert.deepEqual(deltas, ["Hello", " owner"]);
    assert.equal(turns.length, 1);
    assert.equal(turns[0].chatId, body.chat_id);
    assert.equal(turns[0].assistant, "Hello owner");
    assert.equal(terminalOf(events).name, "FINAL");
  } finally { await server.close(); }
});

test("the acknowledgment precedes generation completion (no generate-before-ack)", async () => {
  const server = await provider({ hold: true }); // provider never finishes on its own
  const controller = new AbortController();
  try {
    const { handle } = harness(server, { signal: controller.signal });
    const result = await handle(event());
    assert.equal(result.statusCode, 202, "acknowledged while the provider is still generating");
    assert.ok(result.generation && typeof result.generation.then === "function");
    controller.abort();
    await result.generation.catch(() => {});
  } finally { await server.close(); }
});

test("durable reconciliation replays a saved operation without a second inference", async () => {
  const server = await provider();
  try {
    const { handle } = harness(server);
    const first = await handle(event());
    await first.generation;
    const duplicate = await handle(event());
    assert.equal(duplicate.statusCode, 202, "the saved operation replays its receipt");
    assert.equal(JSON.parse(duplicate.body).turn_id, JSON.parse(first.body).turn_id);
    assert.equal(server.requests.length, 1, "one operation, one inference request");
  } finally { await server.close(); }
});

test("an operation key claimed by another identity is refused", async () => {
  const server = await provider();
  try {
    const { handle } = harness(server);
    await (await handle(event())).generation;
    const other = event({ requestContext: { stage: "$default", http: { method: "POST" },
      authorizer: { lambda: { ...authority, productionActor: "11111111-2222-4333-8444-555555555555" } } } });
    const conflict = await handle(other);
    assert.equal(conflict.statusCode, 403);
    assert.equal(JSON.parse(conflict.body).error, "operation_identity_conflict");
    assert.equal(server.requests.length, 1);
  } finally { await server.close(); }
});

test("unavailable operation state fails closed without inference", async () => {
  const server = await provider();
  try {
    const { handle } = harness(server, { claimOperation: async () => "unavailable" });
    const result = await handle(event());
    assert.equal(result.statusCode, 503);
    assert.equal(JSON.parse(result.body).error, "operation_state_unavailable");
    assert.equal(server.requests.length, 0);
  } finally { await server.close(); }
});

test("privacy is enforced before any content is transmitted", async () => {
  const server = await provider();
  try {
    for (const privacyQualified of [() => false, async () => false, () => "pending", async () => undefined, () => { throw new Error("down"); }]) {
      const { handle } = harness(server, { privacyQualified });
      const result = await handle(event({ headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() } }));
      assert.equal(result.statusCode, 503);
      assert.equal(JSON.parse(result.body).error, "privacy_unqualified");
    }
    assert.equal(server.requests.length, 0, "no content leaves before an explicit true");
  } finally { await server.close(); }
});

test("a failed save holds the reply and emits WITHHELD, recoverable without re-inference", async () => {
  const server = await provider();
  try {
    let deny = true;
    const { handle, store, events } = harness(server, { recordTurn: async (turn) => (deny ? false : store.recordTurn(turn)) });
    const first = await handle(event());
    await first.generation;
    assert.equal(terminalOf(events).name, "WITHHELD");
    deny = false;
    const second = await handle(event()); // same key reconciles the held reply
    assert.equal(second.statusCode, 202, second.body);
    assert.equal(server.requests.length, 1, "recovery never repeats inference");
  } finally { await server.close(); }
});

test("free capacity exhaustion emits LIMIT_REACHED and preserves the message", async () => {
  const server = await provider({ status: 429 });
  try {
    const { handle, events } = harness(server);
    const result = await handle(event());
    assert.equal(result.statusCode, 202);
    await result.generation;
    assert.equal(terminalOf(events).name, "LIMIT_REACHED");
  } finally { await server.close(); }
});

test("credential failure is reported without leaking custody details", async () => {
  const server = await provider();
  try {
    const { handle, events } = harness(server, { readApiKey: async () => { throw new Error("getSecretValue denied for arn:aws:secretsmanager:secret:xyz"); } });
    const result = await handle(event({ headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() } }));
    assert.equal(result.statusCode, 202); // accept succeeds; the worker reads the credential
    await result.generation;
    assert.equal(terminalOf(events).name, "REFUSED");
    assert.ok(!JSON.stringify(events).includes("arn:aws"), "provider internals never reach the event log");
  } finally { await server.close(); }
});

test("reviewed memory reaches only reference data and a saved turn replays without another read", async () => {
  const server = await provider();
  try {
    let reads = 0;
    const { handle, turns } = harness(server, { readReviewedContext: async (turn) => {
      assert.equal(turn.actor, actor);
      assert.equal(turn.session, authority.productionSession);
      reads++;
      return [{ content: "Use pilot questions.", updatedAt: "2026-12-01T00:00:00Z" }];
    } });
    const response = await handle(event());
    await response.generation;
    const messages = server.requests[0].body.messages;
    assert.equal(messages.filter(m => m.content.includes("Use pilot questions.")).length, 1);
    assert.ok(messages.some(m => m.role === "user" && m.content.includes("Use pilot questions.")));
    assert.equal(turns[0].user, "Hello PAIGE");
    assert.equal((await handle(event())).statusCode, 202);
    assert.equal(reads, 1);
    assert.equal(server.requests.length, 1);
  } finally { await server.close(); }
});
