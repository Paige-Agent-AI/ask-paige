import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import {
  createInferenceService, createOpenRouterProvider, isFreeModel, InferenceError, PAIGE_AUTO,
} from "./service.mjs";

const messages = [{ role: "user", content: "Hello PAIGE" }];

function sseServer(handler) {
  return new Promise((resolve) => {
    const requests = [];
    const server = createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString("utf8");
      requests.push({ url: request.url, headers: request.headers, body: body ? JSON.parse(body) : null });
      handler(request, response, requests.at(-1));
    });
    server.listen(0, "127.0.0.1", () => resolve({
      origin: `http://127.0.0.1:${server.address().port}`,
      requests,
      close: () => new Promise((done) => server.close(done)),
    }));
  });
}

const streamReply = (response, { model = "double/alpha:free", parts = ["Hello", " from", " the double"], usage = null } = {}) => {
  response.writeHead(200, { "content-type": "text/event-stream" });
  for (const part of parts) {
    response.write(`data: ${JSON.stringify({ model, choices: [{ delta: { content: part } }] })}\n\n`);
  }
  if (usage) response.write(`data: ${JSON.stringify({ model, choices: [{ delta: {} }], usage })}\n\n`);
  response.end("data: [DONE]\n\n");
};

async function collect(service, options) {
  const events = [];
  for await (const event of service.respond(options)) events.push(event);
  return events;
}

test("the same service streams through any OpenAI-compatible provider", async () => {
  const first = await sseServer((request, response) => streamReply(response));
  const second = await sseServer((request, response) => streamReply(response, { model: "other/beta:free", parts: ["Hello", " from", " the double"] }));
  try {
    const results = [];
    for (const server of [first, second]) {
      const provider = createOpenRouterProvider({ apiKey: "test-key", baseUrl: server.origin + "/v1" });
      const service = createInferenceService({ provider });
      const events = await collect(service, { messages });
      results.push(events.map((event) => event.type === "delta" ? event.text : "").join(""));
    }
    assert.deepEqual(results, ["Hello from the double", "Hello from the double"]);
    for (const server of [first, second]) {
      const request = server.requests[0];
      assert.equal(request.url, "/v1/chat/completions");
      assert.equal(request.headers.authorization, "Bearer test-key");
      assert.equal(request.body.model, PAIGE_AUTO);
      assert.equal(request.body.stream, true);
      assert.deepEqual(request.body.stream_options, { include_usage: true });
      assert.deepEqual(request.body.plugins, []);
      assert.equal(request.body.tools, undefined);
      assert.equal(request.body.provider, undefined);
    }
    assert.notEqual(first.origin, second.origin, "the two providers are genuinely different endpoints");
  } finally {
    await first.close();
    await second.close();
  }
});

test("free-only policy refuses paid models before any request", async () => {
  const server = await sseServer((request, response) => streamReply(response));
  try {
    const provider = createOpenRouterProvider({ apiKey: "k", baseUrl: server.origin });
    assert.throws(() => createInferenceService({ provider, model: "openai/gpt-5.4" }), { code: "free_only_policy" });
    assert.throws(() => createInferenceService({ provider, model: "openrouter/auto" }), { code: "free_only_policy" });
    assert.throws(() => createInferenceService({ provider, model: "z-ai/glm-5.3:free" }), { code: "free_only_policy" },
      "an alternative :free model is not the authorized PAIGE Auto route");
    const service = createInferenceService({ provider });
    for (const model of ["anthropic/claude-sonnet-4.6", "z-ai/glm-5.3:free", "openrouter/auto"]) {
      await assert.rejects(async () => {
        for await (const _ of provider.stream({ model, messages })) { /* none */ }
      }, { code: "free_only_policy" }, model);
    }
    assert.equal(server.requests.length, 0, "no non-authorized request may leave the process");
    for (const free of [PAIGE_AUTO, "z-ai/glm-5.3:free"]) assert.ok(isFreeModel(free));
    for (const paid of ["openai/gpt-5.4", "openrouter/auto", "openrouter/free-pro"]) assert.ok(!isFreeModel(paid));
  } finally {
    await server.close();
  }
});

test("a provider that reports a non-free served model stops the turn", async () => {
  const server = await sseServer((request, response) => streamReply(response, { model: "openai/gpt-5.4" }));
  try {
    const provider = createOpenRouterProvider({ apiKey: "k", baseUrl: server.origin });
    const service = createInferenceService({ provider });
    await assert.rejects(() => collect(service, { messages }), { code: "free_only_policy" });
  } finally {
    await server.close();
  }
});

test("exhausted free capacity is reported and the message is preserved", async () => {
  const server = await sseServer((request, response) => {
    response.writeHead(429, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: { code: 429, message: "rate limited" } }));
  });
  try {
    const provider = createOpenRouterProvider({ apiKey: "super-secret", baseUrl: server.origin });
    const service = createInferenceService({ provider });
    await assert.rejects(() => collect(service, { messages }), (error) => {
      assert.equal(error.code, "free_capacity_unavailable");
      assert.match(error.message, /message is kept/);
      assert.ok(!error.message.includes("super-secret"), "the credential never appears in an error");
      return true;
    });
  } finally {
    await server.close();
  }
});

test("cancellation stops the stream promptly", async () => {
  const server = await sseServer((request, response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(`data: ${JSON.stringify({ model: "double/alpha:free", choices: [{ delta: { content: "first" } }] })}\n\n`);
    // never finishes on its own
  });
  try {
    const controller = new AbortController();
    const provider = createOpenRouterProvider({ apiKey: "k", baseUrl: server.origin });
    const service = createInferenceService({ provider });
    const seen = [];
    await assert.rejects(async () => {
      for await (const event of service.respond({ messages, signal: controller.signal })) {
        seen.push(event.text);
        controller.abort();
      }
    }, (error) => ["cancelled", "provider_error"].includes(error.code));
    assert.deepEqual(seen, ["first"]);
  } finally {
    await server.close();
  }
});

test("a silent provider times out instead of hanging the workspace", async () => {
  const server = await sseServer(() => { /* never answers */ });
  try {
    const provider = createOpenRouterProvider({ apiKey: "k", baseUrl: server.origin, timeoutMs: 400 });
    const service = createInferenceService({ provider });
    await assert.rejects(() => collect(service, { messages }), { code: "timeout" });
  } finally {
    await server.close();
  }
});

test("inadmissible context is refused with a bounded error", async () => {
  const provider = { async *stream() { /* must never run */ } };
  const service = createInferenceService({ provider });
  for (const bad of [undefined, [], [{ role: "tool", content: "x" }], [{ role: "user", content: "   " }],
    [{ role: "user", content: 42 }], Array.from({ length: 61 }, () => ({ role: "user", content: "x" }))]) {
    await assert.rejects(() => collect(service, { messages: bad }), { code: "invalid_request" });
  }
  await assert.rejects(() => collect(service, { messages: [{ role: "user", content: "x".repeat(70_000) }] }),
    { code: "invalid_request" });
});

test("usage and served model are reported without content leakage", async () => {
  const usage = { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 };
  const server = await sseServer((request, response) => streamReply(response, { usage }));
  try {
    const provider = createOpenRouterProvider({ apiKey: "k", baseUrl: server.origin });
    const service = createInferenceService({ provider, clock: (() => { let t = 0; return () => (t += 5); })() });
    const events = await collect(service, { messages, conversationId: "chat-1", actorId: "actor-1" });
    const done = events.at(-1);
    assert.equal(done.type, "done");
    assert.equal(done.text, "Hello from the double");
    assert.equal(done.served, "double/alpha:free");
    assert.deepEqual(done.usage, usage);
    assert.equal(done.conversationId, "chat-1");
    assert.equal(done.actorId, "actor-1");
    assert.ok(done.elapsedMs > 0);
  } finally {
    await server.close();
  }
});

test("EOF without a completion signal is an interrupted answer, never a finished turn", async () => {
  const server = await sseServer((request, response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(`data: ${JSON.stringify({ model: "double/alpha:free", choices: [{ delta: { content: "partial" } }] })}\n\n`);
    response.end(); // no finish_reason, no [DONE]
  });
  try {
    const provider = createOpenRouterProvider({ apiKey: "k", baseUrl: server.origin });
    const service = createInferenceService({ provider });
    const seen = [];
    await assert.rejects(async () => {
      for await (const event of service.respond({ messages })) seen.push(event.text);
    }, { code: "interrupted" });
    assert.deepEqual(seen, ["partial"]);
  } finally {
    await server.close();
  }
});

test("malformed and error SSE lines are handled honestly", async () => {
  const server = await sseServer((request, response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(": keep-alive comment\n\n");
    response.write("data: not-json\n\n");
    response.write(`data: ${JSON.stringify({ model: "double/alpha:free", choices: [{ delta: { role: "assistant" } }] })}\n\n`);
    response.write(`data: ${JSON.stringify({ error: { code: 500, message: "boom" } })}\n\n`);
    response.end("data: [DONE]\n\n");
  });
  try {
    const provider = createOpenRouterProvider({ apiKey: "k", baseUrl: server.origin });
    const service = createInferenceService({ provider });
    await assert.rejects(() => collect(service, { messages }), (error) => {
      assert.equal(error.code, "provider_error");
      assert.ok(!error.message.includes("boom"), "provider text is not forwarded verbatim");
      return true;
    });
  } finally {
    await server.close();
  }
});
