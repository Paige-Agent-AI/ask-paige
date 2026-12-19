import assert from "node:assert/strict";
import { test } from "node:test";
import { createConversationStore, deriveTitle, verifyConversationAdapter } from "./store.mjs";
import { createInferenceHandler } from "./handler.mjs";
import { createServer } from "node:http";

const actor = "34950f76-4ec8-4ee1-8f60-b74ca9157619";
const authority = { productionScope: "org/ask-paige/ask-paige/production", productionActor: actor, productionSession: "a".repeat(64) };

function event(body, key = crypto.randomUUID()) {
  return {
    version: "2.0", routeKey: "POST /api/ask/v1/commands", rawPath: "/api/ask/v1/commands",
    headers: { "content-type": "application/json", "idempotency-key": key }, body,
    requestContext: { stage: "$default", http: { method: "POST" }, authorizer: { lambda: authority } },
  };
}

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
    server.listen(0, "127.0.0.1", () => resolve({ origin: `http://127.0.0.1:${server.address().port}`, requests, close: () => new Promise((d) => server.close(d)) }));
  });
}

test("the reference adapter passes the production contract verification", async () => {
  const failure = await verifyConversationAdapter(createConversationStore());
  assert.equal(failure, null, failure ?? "adapter verification must pass");
});

test("a durable adapter-driven turn returns a permanent chatId reused by the follow-up", async () => {
  const server = await provider();
  try {
    const store = createConversationStore();
    const wire = {
      claimOperation: store.claimOperation, readHistory: store.readHistory,
      recordTurn: store.recordTurn, holdReply: store.holdReply,
      privacyQualified: () => true,
    };
    const handle = createInferenceHandler({ readApiKey: async () => "k", baseUrl: server.origin, ...wire });
    const first = await handle(event(JSON.stringify({ command: "ask_send", args: { chatId: null, message: "Hello PAIGE, what is 2 + 2?" } })));
    assert.equal(first.statusCode, 202, first.body);
    const firstBody = JSON.parse(first.body);
    assert.match(firstBody.chat_id, /^[0-9a-f-]{36}$/, "new chat receives a permanent ID");

    const second = await handle(event(JSON.stringify({ command: "ask_send", args: { chatId: firstBody.chat_id, message: "Now add 3." } })));
    assert.equal(second.statusCode, 202, second.body);
    assert.equal(JSON.parse(second.body).chat_id, firstBody.chat_id);

    // Context: the follow-up request must carry the stored history.
    assert.deepEqual(server.requests[1].messages.map((m) => m.role), ["system", "user", "assistant", "user"]);
    assert.equal(server.requests[1].messages[2].content, "Hello owner", "the stored reply is the follow-up's context");

    const history = await store.readHistory({ actor, chatId: firstBody.chat_id });
    assert.equal(history.length, 4, "both turns are durably stored");
    const listing = await store.listConversations(actor);
    assert.equal(listing.length, 1);
    assert.equal(listing[0].messageCount, 4);
  } finally {
    await server.close();
  }
});

test("an interrupted save reconciles across handler instances with one inference", async () => {
  const server = await provider();
  try {
    const store = createConversationStore();
    let denySave = true;
    const wire = {
      claimOperation: store.claimOperation, readHistory: store.readHistory,
      holdReply: store.holdReply,
      recordTurn: async (turn) => (denySave ? false : store.recordTurn(turn)),
      privacyQualified: () => true,
    };
    const key = crypto.randomUUID();
    const failing = createInferenceHandler({ readApiKey: async () => "k", baseUrl: server.origin, ...wire });
    const failed = await failing(event(JSON.stringify({ command: "ask_send", args: { chatId: null, message: "Hello" } }), key));
    assert.equal(failed.statusCode, 503);
    assert.equal(JSON.parse(failed.body).error, "turn_not_saved");

    denySave = false;
    const recovering = createInferenceHandler({ readApiKey: async () => "k", baseUrl: server.origin, ...wire });
    const recovered = await recovering.event ?? event;
    const result = await recovering(event(JSON.stringify({ command: "ask_send", args: { chatId: null, message: "Hello" } }), key));
    assert.equal(result.statusCode, 202, result.body);
    assert.match(JSON.parse(result.body).turn_id, /^[0-9a-f-]{36}$/);
    assert.equal(server.requests.length, 1, "recovery never repeats inference");
  } finally {
    await server.close();
  }
});

test("cross-identity isolation is enforced end to end", async () => {
  const server = await provider();
  try {
    const store = createConversationStore();
    const handle = createInferenceHandler({ readApiKey: async () => "k", baseUrl: server.origin,
      claimOperation: store.claimOperation, readHistory: store.readHistory, recordTurn: store.recordTurn,
      privacyQualified: () => true });
    const first = await handle(event(JSON.stringify({ command: "ask_send", args: { chatId: null, message: "Private" } })));
    const chatId = JSON.parse(first.body).chat_id;
    const foreignEvent = { ...event(JSON.stringify({ command: "ask_send", args: { chatId, message: "Let me in" } })),
      requestContext: { stage: "$default", http: { method: "POST" },
        authorizer: { lambda: { ...authority, productionActor: "99999999-8888-4777-a666-555555555555" } } } };
    const denied = await handle(foreignEvent);
    assert.equal([403, 503].includes(denied.statusCode), true, denied.body);
    assert.equal(server.requests.length, 1, "no inference for the foreign identity");
  } finally {
    await server.close();
  }
});

test("conversation titles are short, stable and honest", () => {
  assert.equal(deriveTitle("Hello PAIGE, what is 2 + 2?"), "Hello PAIGE, what is 2 + 2?");
  assert.equal(deriveTitle("  ".repeat(10)), "New conversation");
  const long = deriveTitle("x".repeat(60));
  assert.equal(long.length, 46);
  assert.match(long, /…$/);
});
