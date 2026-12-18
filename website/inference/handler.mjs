/**
 * Hosted inference handler (server-side only, Lambda proxy integration).
 *
 * Contract: POST /api/ask/v1/commands with { command: "ask_send",
 * args: { chatId: string|null, message: string } } and an Idempotency-Key.
 * Authority comes only from the API Gateway authorizer context; the browser
 * never supplies an actor, scope or model. The model is fixed to PAIGE Auto
 * (`openrouter/free`) inside the inference service.
 *
 * The handler is pure with respect to the environment: the AWS entry point
 * (`aws.mjs`) injects secret custody, and tests inject a local provider.
 */
import { InferenceError, PAIGE_AUTO, createInferenceService, createOpenRouterProvider } from "./service.mjs";

const commandsPath = "/api/ask/v1/commands";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const digest = /^[a-f0-9]{64}$/;
const maxMessageBytes = 8 * 1024;
const headers = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };

function json(statusCode, data) {
  return { statusCode, headers: { ...headers, "content-type": "application/json; charset=utf-8" }, body: JSON.stringify(data) };
}

export function createInferenceHandler({ readApiKey, baseUrl, fetchImpl, clock = Date.now, replayWindowMs = 120_000 }) {
  if (typeof readApiKey !== "function") throw new TypeError("A server-side credential reader is required.");
  // Bounded in-process replay guard. Durable duplicate prevention belongs to
  // the conversation store's idempotency record; this closes the same-warm
  // -instance window without pretending to be durable.
  const seen = new Map();

  return async function handle(event) {
    const request = event?.requestContext;
    const authority = request?.authorizer?.lambda;
    const method = request?.http?.method;
    if (event?.version !== "2.0" || method !== "POST" || event?.rawPath !== commandsPath ||
        event?.routeKey !== `POST ${commandsPath}` || request?.stage !== "$default" ||
        typeof authority?.productionScope !== "string" || !uuid.test(authority.productionActor ?? "") ||
        !digest.test(authority.productionSession ?? "")) {
      return json(404, { error: "not_found" });
    }

    const idempotencyKey = event.headers?.["idempotency-key"];
    if (!uuid.test(idempotencyKey ?? "")) return json(400, { error: "idempotency_key_required" });
    const now = clock();
    for (const [key, entry] of seen) if (now - entry.at > replayWindowMs) seen.delete(key);
    if (seen.has(idempotencyKey)) return json(409, { error: "duplicate_request" });
    seen.set(idempotencyKey, { at: now });

    let command;
    try { command = JSON.parse(event.body ?? ""); } catch { return json(400, { error: "invalid_request" }); }
    const args = command?.args;
    if (command?.command !== "ask_send" || !args || typeof args !== "object" ||
        typeof args.message !== "string" || !args.message.trim() || Buffer.byteLength(args.message) > maxMessageBytes ||
        (args.chatId !== null && args.chatId !== undefined && !uuid.test(args.chatId ?? ""))) {
      return json(400, { error: "invalid_request" });
    }

    try {
      const apiKey = await readApiKey();
      const provider = createOpenRouterProvider({ apiKey, baseUrl, fetchImpl });
      const service = createInferenceService({ provider, clock });
      let reply = "";
      let served = null;
      let usage = null;
      for await (const chunk of service.respond({
        messages: [{ role: "user", content: args.message }],
        conversationId: args.chatId ?? null,
        actorId: authority.productionActor,
      })) {
        if (chunk.type === "delta") reply += chunk.text;
        else if (chunk.type === "done") { served = chunk.served; usage = chunk.usage; }
      }
      return json(200, { chatId: args.chatId ?? null, model: PAIGE_AUTO, served, usage, reply });
    } catch (error) {
      const code = error instanceof InferenceError ? error.code : "provider_error";
      const status = code === "free_capacity_unavailable" ? 429 : code === "cancelled" ? 499
        : code === "free_only_policy" ? 400 : code === "timeout" ? 504 : 503;
      return json(status, { error: code, message: error instanceof InferenceError ? error.message : "Inference is unavailable." });
    }
  };
}
