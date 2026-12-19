import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { createInferenceHandler } from "./handler.mjs";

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
    server.listen(0, "127.0.0.1", () => resolve({ origin: `http://127.0.0.1:${server.address().port}`, requests, close: () => new Promise((d) => server.close(d)) }));
  });
}

/** Store that counts every port call so retries are provably single-inference. */
function probeStore(mode) {
  const calls = { record: 0, hold: 0, claim: 0 };
  const saved = new Map();
  const held = new Map();
  return {
    calls, saved, held,
    claimOperation: async ({ idempotencyKey, actor: claimed, chatId }) => {
      calls.claim++;
      if (saved.has(idempotencyKey)) return { state: "prior", saved: true, response: saved.get(idempotencyKey) };
      if (held.has(idempotencyKey)) return { state: "prior", saved: false, turn: held.get(idempotencyKey).turn, response: held.get(idempotencyKey).response };
      if (mode.conflict) return "conflict";
      if (mode.claimed?.has(idempotencyKey)) return "unavailable";
      mode.claimed?.add(idempotencyKey);
      return "fresh";
    },
    readHistory: async () => [],
    recordTurn: mode.recordThrows
      ? async () => { calls.record++; throw new Error("connection reset"); }
      : async (turn) => {
          calls.record++;
          if (mode.record === "fail-once" && calls.record === 1) return false;
          const response = { turnId: turn.turnId, chatId: turn.chatId, model: "openrouter/free",
            served: turn.served, usage: turn.usage, reply: turn.assistant };
          saved.set(turn.idempotencyKey, response);
          return true;
        },
    holdReply: mode.holdThrows
      ? async () => { calls.hold++; throw new Error("hold write failed"); }
      : async (turn) => {
          calls.hold++;
          if (mode.hold === false) return false;
          held.set(turn.idempotencyKey, { turn,
            response: { turnId: turn.turnId, chatId: turn.chatId, model: "openrouter/free",
              served: turn.served, usage: turn.usage, reply: turn.assistant } });
          return true;
        },
    privacyQualified: () => true,
    turnId: () => "11111111-2222-4333-8444-555555555555",
  };
}

function make(server, store) {
  return createInferenceHandler({ readApiKey: async () => "k", baseUrl: server.origin, ...store });
}

test("an uncertain recordTurn throw is held and recovers with one inference", async () => {
  const server = await provider();
  try {
    const mode = { recordThrows: true, hold: true };
    const store = probeStore(mode);
    const key = crypto.randomUUID();
    const failing = make(server, store);
    const first = await failing(event(key));
    assert.equal(first.statusCode, 503);
    assert.equal(JSON.parse(first.body).error, "turn_not_saved");
    assert.equal(store.calls.record, 1);
    assert.equal(store.calls.hold, 1, "the reply was held before the error surfaced");
    assert.ok(store.held.has(key));

    // Fresh instance, the throw is resolved, the hold is reconciled.
    mode.recordThrows = false;
    mode.hold = true;
    const store2 = { ...store, saved: new Map(store.saved), held: new Map(store.held), calls: store.calls };
    store2.recordTurn = async (turn) => {
      store2.calls.record++;
      const response = { turnId: turn.turnId, chatId: turn.chatId, model: "openrouter/free",
        served: turn.served, usage: turn.usage, reply: turn.assistant };
      store2.saved.set(turn.idempotencyKey, response);
      return true;
    };
    const recovering = make(server, store2);
    const second = await recovering(event(key));
    assert.equal(second.statusCode, 202, second.body);
    assert.match(JSON.parse(second.body).turn_id, /^[0-9a-f-]{36}$/);
    assert.equal(server.requests.length, 1, "recovery never repeats inference");
    assert.equal(store2.calls.record, 2, "the save was reconciled from the held reply");
  } finally {
    await server.close();
  }
});

test("a failed save with a failed hold is reported honestly, never as retryable-if-hungry", async () => {
  const server = await provider();
  try {
    const mode = { record: "fail-once", hold: false, claimed: new Set() };
    const store = probeStore(mode);
    const key = crypto.randomUUID();
    const handle = make(server, store);
    const first = await handle(event(key));
    assert.equal(first.statusCode, 503);
    const body = JSON.parse(first.body);
    assert.equal(body.error, "turn_not_saved");
    assert.equal(store.calls.hold, 1, "the hold was attempted");
    assert.ok(!store.held.has(key), "nothing was held");
    assert.ok(!store.saved.has(key), "nothing was saved");
    // The same operation key cannot silently regenerate: the claim is
    // already taken, so an automatic retry reconciles instead of inferring.
    const second = await handle(event(key));
    assert.equal(second.statusCode, 503, second.body);
    assert.equal(JSON.parse(second.body).error, "operation_state_unavailable");
    assert.equal(server.requests.length, 1, "no second inference for the same operation");
    // A deliberate resubmission uses a NEW key and is a genuinely new operation.
    const third = await handle(event(crypto.randomUUID()));
    assert.equal(third.statusCode, 202, third.body);
    assert.match(JSON.parse(third.body).turn_id, /^[0-9a-f-]{36}$/);
    assert.equal(server.requests.length, 2, "the new key made exactly one new inference");
    assert.equal(store.calls.record, 2, "the deliberate resubmission completed the save");
  } finally {
    await server.close();
  }
});

test("a hold that throws is still reported honestly with no duplicate inference", async () => {
  const server = await provider();
  try {
    const mode = { recordThrows: false, record: "fail-once", holdThrows: true, claimed: new Set() };
    const store = probeStore(mode);
    const key = crypto.randomUUID();
    const handle = make(server, store);
    const first = await handle(event(key));
    assert.equal(first.statusCode, 503);
    assert.equal(JSON.parse(first.body).error, "turn_not_saved");
    assert.equal(store.calls.hold, 1);
    // The same key reconciles rather than inferring again.
    const second = await handle(event(key));
    assert.equal(second.statusCode, 503, second.body);
    assert.equal(JSON.parse(second.body).error, "operation_state_unavailable");
    assert.equal(server.requests.length, 1, "no duplicate inference for the same operation");
    // Deliberate resubmission with a new key is a new operation.
    const third = await handle(event(crypto.randomUUID()));
    assert.equal(third.statusCode, 202, third.body);
    assert.equal(server.requests.length, 2, "the new key made exactly one new inference");
  } finally {
    await server.close();
  }
});

test("a lost acknowledgment after a successful save replays without inference", async () => {
  const server = await provider();
  try {
    const store = probeStore({});
    const key = crypto.randomUUID();
    const first = make(server, store);
    assert.equal((await first(event(key))).statusCode, 202);
    // Fresh instance, saved state only: the retry must replay the stored response.
    const store2 = probeStore({});
    store2.saved.set(key, { turnId: "11111111-2222-4333-8444-555555555555", chatId: null,
      model: "openrouter/free", served: "meta/muse-ember-1.1:free", usage: { prompt_tokens: 5 }, reply: "Hello owner" });
    const second = make(server, store2);
    const replay = await second(event(key));
    assert.equal(replay.statusCode, 202, replay.body);
    assert.match(JSON.parse(replay.body).turn_id, /^[0-9a-f-]{36}$/);
    assert.equal(server.requests.length, 1);
  } finally {
    await server.close();
  }
});
