import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { createInferenceHandler } from "./handler.mjs";
import { createConversationStore, deriveTitle, verifyConversationAdapter } from "./store.mjs";

const actor = "34950f76-4ec8-4ee1-8f60-b74ca9157619";
const authority = { productionScope: "org/ask-paige/ask-paige/production", productionActor: actor, productionSession: "a".repeat(64) };

function event(body, key = crypto.randomUUID()) {
  return {
    version: "2.0", routeKey: "POST /api/ask/v1/commands", rawPath: "/api/ask/v1/commands",
    headers: { "content-type": "application/json", "idempotency-key": key }, body,
    requestContext: { stage: "$default", http: { method: "POST" }, authorizer: { lambda: authority } },
  };
}
const send = (chatId, message) => event(JSON.stringify({ command: "ask_send", args: { chatId, message } }));

function provider(reply = ["Hello", " owner"]) {
  return new Promise((resolve) => {
    const requests = [];
    const server = createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      requests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      response.writeHead(200, { "content-type": "text/event-stream" });
      for (const part of reply) response.write(`data: ${JSON.stringify({ model: "meta/muse-ember-1.1:free", choices: [{ delta: { content: part } }] })}\n\n`);
      response.write(`data: ${JSON.stringify({ model: "meta/muse-ember-1.1:free", choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 5 } })}\n\n`);
      response.end("data: [DONE]\n\n");
    });
    server.listen(0, "127.0.0.1", () => resolve({ origin: `http://127.0.0.1:${server.address().port}`, requests, close: () => new Promise((d) => { server.closeAllConnections?.(); server.close(d); }) }));
  });
}

function harness(server, overrides = {}) {
  const store = createConversationStore();
  const handle = createInferenceHandler({ readApiKey: async () => "k", baseUrl: server.origin, ...store, privacyQualified: () => true, ...overrides });
  return { handle, store };
}

test("the reference adapter passes the production contract verification", async () => {
  const failure = await verifyConversationAdapter(createConversationStore());
  assert.equal(failure, null, failure ?? "adapter verification must pass");
});

test("a durable turn returns a permanent chatId reused by the follow-up with context", async () => {
  const server = await provider();
  try {
    const { handle, store } = harness(server);
    const first = await handle(send(null, "Hello PAIGE, what is 2 + 2?"));
    assert.equal(first.statusCode, 202, first.body);
    await first.generation;
    const firstBody = JSON.parse(first.body);
    assert.match(firstBody.chat_id, /^[0-9a-f-]{36}$/, "new chat receives a permanent ID");

    const second = await handle(send(firstBody.chat_id, "Now add 3."));
    assert.equal(second.statusCode, 202, second.body);
    await second.generation;
    assert.equal(JSON.parse(second.body).chat_id, firstBody.chat_id);

    // The follow-up request carries the stored history (system + prior user + prior assistant + new user).
    assert.deepEqual(server.requests[1].messages.map((m) => m.role), ["system", "user", "assistant", "user"]);
    assert.equal(server.requests[1].messages[2].content, "Hello owner", "the stored reply is the follow-up's context");

    const history = await store.readHistory({ actor, chatId: firstBody.chat_id });
    assert.equal(history.length, 4, "both turns are durably stored");
    const listing = await store.listConversations(actor);
    assert.equal(listing.length, 1);
    assert.equal(listing[0].messageCount, 4);
  } finally { await server.close(); }
});

test("an interrupted save reconciles across handler instances with one inference", async () => {
  const server = await provider();
  try {
    const store = createConversationStore();
    let deny = true;
    const wire = { ...store, privacyQualified: () => true,
      recordTurn: async (turn) => (deny ? false : store.recordTurn(turn)) };
    const key = crypto.randomUUID();
    const failing = createInferenceHandler({ readApiKey: async () => "k", baseUrl: server.origin, ...wire });
    const first = await failing(send(null, "Hello"), key);
    await first.generation;
    deny = false;
    const recovering = createInferenceHandler({ readApiKey: async () => "k", baseUrl: server.origin, ...wire });
    const result = await recovering(send(null, "Hello"), key);
    assert.equal(result.statusCode, 202, result.body);
    assert.equal(server.requests.length, 1, "recovery never repeats inference");
  } finally { await server.close(); }
});

test("cross-identity isolation is enforced end to end", async () => {
  const server = await provider();
  try {
    const { handle } = harness(server);
    const first = await handle(send(null, "Private"));
    await first.generation;
    const chatId = JSON.parse(first.body).chat_id;
    const foreign = { ...send(chatId, "Let me in"),
      requestContext: { stage: "$default", http: { method: "POST" },
        authorizer: { lambda: { ...authority, productionActor: "99999999-8888-4777-a666-555555555555" } } } };
    const denied = await handle(foreign);
    assert.equal([403, 503].includes(denied.statusCode), true, denied.body);
    assert.equal(server.requests.length, 1, "no inference for the foreign identity");
  } finally { await server.close(); }
});

test("conversation titles are short, stable and honest", () => {
  assert.equal(deriveTitle("Hello PAIGE, what is 2 + 2?"), "Hello PAIGE, what is 2 + 2?");
  assert.equal(deriveTitle("  ".repeat(10)), "New conversation");
  const long = deriveTitle("x".repeat(60));
  assert.equal(long.length, 46);
  assert.match(long, /…$/);
});
