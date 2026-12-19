import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { createInferenceHandler } from "./handler.mjs";

const actor = "34950f76-4ec8-4ee1-8f60-b74ca9157619";
const key = "0f0e0d0c-0b0a-4908-8706-050403020100";
const authority = { productionScope: "org/ask-paige/ask-paige/production", productionActor: actor, productionSession: "a".repeat(64) };

function event(overrides = {}) {
  return {
    version: "2.0",
    routeKey: "POST /api/ask/v1/commands",
    rawPath: "/api/ask/v1/commands",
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
      if (hold) return; // keep the stream open for cancellation
      response.write(`data: ${JSON.stringify({ model, choices: [{ delta: {} }], usage: { prompt_tokens: 5, completion_tokens: 2 } })}\n\n`);
      response.end("data: [DONE]\n\n");
    });
    server.listen(0, "127.0.0.1", () => resolve({
      origin: `http://127.0.0.1:${server.address().port}`, requests,
      close: () => new Promise((done) => server.close(done)),
    }));
  });
}

function ports(overrides = {}) {
  const operations = new Map();
  const turns = [];
  const deltas = [];
  return {
    turns, deltas,
    claimOperation: async ({ idempotencyKey, actor: claimed }) => {
      const existing = operations.get(idempotencyKey);
      if (!existing) { operations.set(idempotencyKey, { actor: claimed }); return "fresh"; }
      return existing.actor === claimed ? "prior" : "conflict";
    },
    readHistory: async () => [{ role: "user", content: "Earlier question" }, { role: "assistant", content: "Earlier answer" }],
    publishDelta: async (chunk) => { deltas.push(chunk.text); },
    recordTurn: async (turn) => { turns.push(turn); return true; },
    privacyQualified: () => true,
    turnId: () => "11111111-2222-4333-8444-555555555555",
    ...overrides,
  };
}

test("only an authorized, well-formed Ask command reaches inference", async () => {
  const server = await provider();
  try {
    const handle = createInferenceHandler({ readApiKey: async () => "server-key", baseUrl: server.origin });
    for (const bad of [
      event({ requestContext: { stage: "$default", http: { method: "POST" } } }),
      event({ rawPath: "/api/ask/v1/events", routeKey: "GET /api/ask/v1/events", requestContext: { stage: "$default", http: { method: "GET" }, authorizer: { lambda: authority } } }),
      event({ requestContext: { stage: "$default", http: { method: "POST" }, authorizer: { lambda: { ...authority, productionActor: "foreign" } } } }),
      event({ requestContext: { stage: "$default", http: { method: "POST" }, authorizer: { lambda: { ...authority, productionSession: "short" } } } }),
    ]) {
      assert.equal((await handle(bad)).statusCode, 404);
    }
    assert.equal(server.requests.length, 0, "no unauthorized request may reach the provider");
  } finally {
    await server.close();
  }
});

test("a genuine turn carries bounded history, streams deltas and records the turn", async () => {
  const server = await provider();
  try {
    const p = ports();
    const handle = createInferenceHandler({ readApiKey: async () => "server-key", baseUrl: server.origin, ...p });
    const result = await handle(event());
    assert.equal(result.statusCode, 202, result.body);
    const body = JSON.parse(result.body);
    assert.match(body.turn_id, /^[0-9a-f]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/, "the hosted adapter's required receipt field");
    assert.equal(body.model, "openrouter/free");
    assert.equal(body.served, "meta/muse-ember-1.1:free");
    assert.deepEqual(body.usage, { prompt_tokens: 5, completion_tokens: 2 });
    assert.equal(server.requests[0].body.model, "openrouter/free");
    assert.deepEqual(server.requests[0].body.messages.map((m) => m.role), ["system", "user", "assistant", "user"]);
    assert.match(server.requests[0].body.messages[0].content, /You are PAIGE/,
      "PAIGE's identity leads the request and cannot be replaced by a client message");
    assert.equal(server.requests[0].body.messages.at(-1).content, "Hello PAIGE");
    assert.deepEqual(p.deltas, ["Hello", " owner"]);
    assert.equal(p.turns.length, 1);
    assert.match(body.chat_id, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, "a new chat receives a permanent ID");
    assert.equal(p.turns[0].chatId, body.chat_id, "the saved turn uses the returned conversation ID");
    assert.equal(p.turns[0].assistant, "Hello owner");
    assert.equal(p.turns[0].user, "Hello PAIGE");
    assert.equal(p.turns[0].actor, actor);
    assert.equal(p.turns[0].idempotencyKey, key);
  } finally {
    await server.close();
  }
});

test("durable reconciliation prevents a second inference for the same operation", async () => {
  const server = await provider();
  try {
    const handle = createInferenceHandler({ readApiKey: async () => "server-key", baseUrl: server.origin, ...ports() });
    assert.equal((await handle(event())).statusCode, 202);
    const duplicate = await handle(event());
    assert.equal(duplicate.statusCode, 409);
    assert.equal(JSON.parse(duplicate.body).error, "duplicate_request");
    assert.equal(server.requests.length, 1, "one operation, one inference request");
  } finally {
    await server.close();
  }
});

test("an operation key claimed by another identity is refused", async () => {
  const server = await provider();
  try {
    const handle = createInferenceHandler({ readApiKey: async () => "server-key", baseUrl: server.origin, ...ports() });
    await handle(event());
    const other = event({ requestContext: { stage: "$default", http: { method: "POST" },
      authorizer: { lambda: { ...authority, productionActor: "11111111-2222-4333-8444-555555555555" } } } });
    const conflict = await handle(other);
    assert.equal(conflict.statusCode, 403);
    assert.equal(JSON.parse(conflict.body).error, "operation_identity_conflict");
    assert.equal(server.requests.length, 1);
  } finally {
    await server.close();
  }
});

test("unavailable operation state fails closed without inference", async () => {
  const server = await provider();
  try {
    const handle = createInferenceHandler({ readApiKey: async () => "k", baseUrl: server.origin,
      ...ports({ claimOperation: async () => "unavailable" }) });
    const result = await handle(event());
    assert.equal(result.statusCode, 503);
    assert.equal(JSON.parse(result.body).error, "operation_state_unavailable");
    assert.equal(server.requests.length, 0);
  } finally {
    await server.close();
  }
});

test("privacy is enforced before any content is transmitted", async () => {
  const server = await provider();
  try {
    for (const privacyQualified of [() => false, async () => false, () => "pending", async () => undefined,
      () => { throw new Error("privacy service down"); }]) {
      const handle = createInferenceHandler({ readApiKey: async () => "k", baseUrl: server.origin,
        ...ports({ privacyQualified }) });
      const result = await handle(event({ headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() } }));
      assert.equal(result.statusCode, 503);
      assert.equal(JSON.parse(result.body).error, "privacy_unqualified");
    }
    assert.equal(server.requests.length, 0, "no content leaves the process before an explicit true");
  } finally {
    await server.close();
  }
});

test("a held reply is reconciled across fresh instances with one inference", async () => {
  const server = await provider();
  try {
    const operations = new Map();
    const turns = [];
    const store = {
      claimOperation: async ({ idempotencyKey, actor: claimed }) => {
        const existing = operations.get(idempotencyKey);
        if (!existing) { operations.set(idempotencyKey, { actor: claimed, state: "pending" }); return "fresh"; }
        if (existing.actor !== claimed) return "conflict";
        if (existing.state === "saved") return { state: "prior", saved: true, response: existing.response };
        return { state: "prior", saved: false, turn: existing.turn, response: existing.response };
      },
      holdReply: async (turn) => {
        const entry = operations.get(turn.idempotencyKey);
        entry.turn = turn;
        entry.response = { turnId: turn.turnId, chatId: turn.chatId, model: "openrouter/free",
          served: turn.served, usage: turn.usage, reply: turn.assistant };
        return true;
      },
      recordTurn: async (turn) => {
        if (compact.recordTurn === false) return false;
        turns.push(turn);
        const entry = operations.get(turn.idempotencyKey);
        entry.state = "saved";
        entry.response = { turnId: turn.turnId, chatId: turn.chatId, model: "openrouter/free",
          served: turn.served, usage: turn.usage, reply: turn.assistant };
        return true;
      },
    };
    const compact = { recordTurn: false };
    const first = createInferenceHandler({ readApiKey: async () => "k", baseUrl: server.origin,
      ...ports({ ...store, turnId: () => "11111111-2222-4333-8444-555555555555" }) });
    const failed = await first(event());
    assert.equal(failed.statusCode, 503);
    assert.equal(JSON.parse(failed.body).error, "turn_not_saved");

    compact.recordTurn = true;
    const second = createInferenceHandler({ readApiKey: async () => "k", baseUrl: server.origin, ...ports({ ...store }) });
    const recovered = await second(event());
    assert.equal(recovered.statusCode, 202, recovered.body);
    assert.equal(JSON.parse(recovered.body).turn_id, "11111111-2222-4333-8444-555555555555");
    assert.equal(server.requests.length, 1, "recovery never repeats inference");
    assert.equal(turns.length, 1, "exactly one saved turn");

    const replay = await second(event());
    assert.equal(replay.statusCode, 202);
    assert.equal(JSON.parse(replay.body).turn_id, "11111111-2222-4333-8444-555555555555");
    assert.equal(server.requests.length, 1);
  } finally {
    await server.close();
  }
});

test("history failure and unsaved turns are reported, never silently dropped", async () => {
  const server = await provider();
  try {
    const noHistory = createInferenceHandler({ readApiKey: async () => "k", baseUrl: server.origin,
      ...ports({ readHistory: async () => { throw new Error("db down"); } }) });
    assert.equal((await noHistory(event())).statusCode, 503);
    const unsaved = createInferenceHandler({ readApiKey: async () => "k", baseUrl: server.origin,
      ...ports({ recordTurn: async () => false }) });
    const result = await unsaved(event({ headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() } }));
    assert.equal(result.statusCode, 503);
    assert.equal(JSON.parse(result.body).error, "turn_not_saved");
  } finally {
    await server.close();
  }
});

test("free capacity exhaustion preserves the message and substitutes nothing", async () => {
  const server = await provider({ status: 429 });
  try {
    const handle = createInferenceHandler({ readApiKey: async () => "k", baseUrl: server.origin, ...ports() });
    const result = await handle(event());
    assert.equal(result.statusCode, 429);
    const body = JSON.parse(result.body);
    assert.equal(body.error, "free_capacity_unavailable");
    assert.match(body.message, /message is kept/);
  } finally {
    await server.close();
  }
});

test("cancellation stops the stream and records no completed turn", async () => {
  const server = await provider({ reply: ["first", " second"], hold: true });
  try {
    const controller = new AbortController();
    const p = ports({ publishDelta: async (chunk) => { if (chunk.text === "first") controller.abort(); } });
    const handle = createInferenceHandler({ readApiKey: async () => "k", baseUrl: server.origin, signal: controller.signal, ...p });
    const result = await handle(event());
    assert.equal(result.statusCode, 499);
    assert.equal(JSON.parse(result.body).error, "cancelled");
    assert.equal(p.turns.length, 0, "an interrupted turn is not recorded as complete");
  } finally {
    await server.close();
  }
});

test("credential failure is reported without leaking custody details", async () => {
  const handle = createInferenceHandler({ readApiKey: async () => { throw new Error("getSecretValue denied for arn:aws:secretsmanager:secret:xyz"); }, baseUrl: "http://127.0.0.1:9", ...ports() });
  const result = await handle(event({ headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() } }));
  assert.equal(result.statusCode, 503);
  assert.ok(!result.body.includes("arn:aws"), "provider internals never reach the client");
});
