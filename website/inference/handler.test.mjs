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

function provider({ reply = ["Hello", " owner"], status = 200, model = "meta/muse-ember-1.1:free" } = {}) {
  return new Promise((resolve) => {
    const requests = [];
    const server = createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      requests.push({ headers: request.headers, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
      if (status !== 200) { response.writeHead(status, { "content-type": "application/json" }); return response.end(JSON.stringify({ error: { code: status } })); }
      response.writeHead(200, { "content-type": "text/event-stream" });
      for (const part of reply) response.write(`data: ${JSON.stringify({ model, choices: [{ delta: { content: part } }] })}\n\n`);
      response.write(`data: ${JSON.stringify({ model, choices: [{ delta: {} }], usage: { prompt_tokens: 5, completion_tokens: 2 } })}\n\n`);
      response.end("data: [DONE]\n\n");
    });
    server.listen(0, "127.0.0.1", () => resolve({
      origin: `http://127.0.0.1:${server.address().port}`, requests,
      close: () => new Promise((done) => server.close(done)),
    }));
  });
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

test("a genuine Free Auto turn returns the reply, served model and usage", async () => {
  const server = await provider();
  try {
    const handle = createInferenceHandler({ readApiKey: async () => "server-key", baseUrl: server.origin });
    const result = await handle(event());
    assert.equal(result.statusCode, 200);
    const body = JSON.parse(result.body);
    assert.equal(body.reply, "Hello owner");
    assert.equal(body.model, "openrouter/free");
    assert.equal(body.served, "meta/muse-ember-1.1:free");
    assert.deepEqual(body.usage, { prompt_tokens: 5, completion_tokens: 2 });
    assert.equal(server.requests.length, 1);
    assert.equal(server.requests[0].body.model, "openrouter/free");
    assert.equal(server.requests[0].headers.authorization, "Bearer server-key");
  } finally {
    await server.close();
  }
});

test("duplicate submissions never issue a second provider request", async () => {
  const server = await provider();
  try {
    const handle = createInferenceHandler({ readApiKey: async () => "server-key", baseUrl: server.origin });
    assert.equal((await handle(event())).statusCode, 200);
    const duplicate = await handle(event());
    assert.equal(duplicate.statusCode, 409);
    assert.equal(JSON.parse(duplicate.body).error, "duplicate_request");
    assert.equal(server.requests.length, 1, "one key, one inference request");
    const missing = await handle(event({ headers: { "content-type": "application/json" } }));
    assert.equal(missing.statusCode, 400);
    assert.equal(JSON.parse(missing.body).error, "idempotency_key_required");
  } finally {
    await server.close();
  }
});

test("malformed commands are refused before any inference", async () => {
  const server = await provider();
  try {
    const handle = createInferenceHandler({ readApiKey: async () => "server-key", baseUrl: server.origin });
    for (const body of ["not json", JSON.stringify({ command: "chat_list", args: {} }),
      JSON.stringify({ command: "ask_send", args: { message: "  " } }),
      JSON.stringify({ command: "ask_send", args: { chatId: "foreign", message: "x" } }),
      JSON.stringify({ command: "ask_send", args: { message: "x".repeat(9_000) } })]) {
      const result = await handle(event({ body, headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() } }));
      assert.equal(result.statusCode, 400, body.slice(0, 60));
    }
    assert.equal(server.requests.length, 0);
  } finally {
    await server.close();
  }
});

test("exhausted free capacity keeps the message and never substitutes a service", async () => {
  const server = await provider({ status: 429 });
  try {
    const handle = createInferenceHandler({ readApiKey: async () => "server-key", baseUrl: server.origin });
    const result = await handle(event());
    assert.equal(result.statusCode, 429);
    const body = JSON.parse(result.body);
    assert.equal(body.error, "free_capacity_unavailable");
    assert.match(body.message, /message is kept/);
    assert.equal(server.requests.length, 1);
  } finally {
    await server.close();
  }
});

test("credential failure is reported without leaking custody details", async () => {
  const handle = createInferenceHandler({ readApiKey: async () => { throw new Error("getSecretValue denied for arn:aws:secretsmanager:secret:xyz"); }, baseUrl: "http://127.0.0.1:9" });
  const result = await handle(event({ headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() } }));
  assert.equal(result.statusCode, 503);
  const body = JSON.parse(result.body);
  assert.equal(body.error, "provider_error");
  assert.ok(!result.body.includes("arn:aws"), "provider internals never reach the client");
});
