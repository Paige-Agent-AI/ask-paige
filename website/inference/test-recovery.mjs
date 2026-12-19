import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { createInferenceHandler } from "./handler.mjs";
import { createConversationStore } from "./store.mjs";
import { TERMINAL_STATES } from "./events.mjs";

const actor = "34950f76-4ec8-4ee1-8f60-b74ca9157619";
const authority = { productionScope: "org/ask-paige/ask-paige/production", productionActor: actor, productionSession: "a".repeat(64) };

function event(key = crypto.randomUUID(), message = "Hello") {
  return {
    version: "2.0", routeKey: "POST /api/ask/v1/commands", rawPath: "/api/ask/v1/commands",
    headers: { "content-type": "application/json", "idempotency-key": key },
    body: JSON.stringify({ command: "ask_send", args: { chatId: null, message } }),
    requestContext: { stage: "$default", http: { method: "POST" }, authorizer: { lambda: authority } },
  };
}

function provider() {
  return new Promise((resolve) => {
    const requests = [];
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
    server.listen(0, "127.0.0.1", () => resolve({ origin: `http://127.0.0.1:${server.address().port}`, requests, close: () => new Promise((d) => { server.closeAllConnections?.(); server.close(d); }) }));
  });
}

function harness(server, overrides = {}) {
  const store = createConversationStore();
  const events = [];
  const ports = {
    ...store,
    appendEvent: async (entry) => { events.push(entry); return store.appendEvent(entry); },
    privacyQualified: () => true,
    turnId: () => crypto.randomUUID(),
    ...overrides,
  };
  const handle = createInferenceHandler({ readApiKey: async () => "k", baseUrl: server.origin, ...ports });
  return { handle, store, events };
}
const terminalOf = (events) => events.find((entry) => TERMINAL_STATES.includes(entry.name))?.name;

test("an uncertain recordTurn throw holds the reply and recovers with one inference", async () => {
  const server = await provider();
  try {
    let deny = true;
    const { handle, store, events } = harness(server, {
      recordTurn: async (turn) => { if (deny) throw new Error("connection reset"); return store.recordTurn(turn); },
    });
    const key = crypto.randomUUID();
    const first = await handle(event(key));
    await first.generation;
    assert.equal(terminalOf(events), "WITHHELD", "the uncertain write withheld the reply");
    deny = false;
    const second = await handle(event(key)); // same key reconciles the held reply
    assert.equal(second.statusCode, 202, second.body);
    assert.equal(server.requests.length, 1, "recovery never repeats inference");
  } finally { await server.close(); }
});

test("a failed save with a failed hold is honest; a new key is a new operation", async () => {
  const server = await provider();
  try {
    let deny = true;
    const { handle, store, events } = harness(server, {
      recordTurn: async (turn) => (deny ? false : store.recordTurn(turn)),
      holdReply: async () => false,
    });
    const key = crypto.randomUUID();
    const first = await handle(event(key));
    await first.generation;
    assert.equal(terminalOf(events), "WITHHELD");
    // Same-key retry replays the original receipt and preserves the key; the
    // worker redelivery is claimed exactly-once, so no second inference occurs.
    const retry = await handle(event(key));
    assert.equal(retry.statusCode, 202, retry.body);
    assert.equal(JSON.parse(retry.body).turn_id, JSON.parse(first.body).turn_id, "original receipt preserved");
    assert.equal(server.requests.length, 1, "no second inference for the same operation");
    // Deliberate resubmission with a NEW key is a genuinely new operation.
    deny = false;
    const fresh = await handle(event(crypto.randomUUID()));
    await fresh.generation;
    assert.equal(fresh.statusCode, 202);
    assert.equal(server.requests.length, 2, "the new key made exactly one new inference");
  } finally { await server.close(); }
});

test("a lost acknowledgment after a successful save replays without inference", async () => {
  const server = await provider();
  try {
    const { handle } = harness(server);
    const key = crypto.randomUUID();
    const first = await handle(event(key));
    await first.generation;
    assert.equal(first.statusCode, 202);
    const replay = await handle(event(key)); // fresh handler would behave identically
    assert.equal(replay.statusCode, 202);
    assert.equal(JSON.parse(replay.body).turn_id, JSON.parse(first.body).turn_id);
    assert.equal(server.requests.length, 1, "replay made no inference call");
  } finally { await server.close(); }
});

test("cancellation emits INTERRUPTED and records no completed turn", async () => {
  const server = await provider();
  const controller = new AbortController();
  try {
    const { handle, store, events } = harness(server, { signal: controller.signal });
    const result = await handle(event());
    controller.abort();
    await result.generation;
    assert.equal(terminalOf(events), "INTERRUPTED");
    const history = await store.readHistory({ actor, chatId: JSON.parse(result.body).chat_id });
    assert.ok(!history.some((m) => m.role === "assistant"), "an interrupted turn is not recorded as complete");
  } finally { await server.close(); }
});
