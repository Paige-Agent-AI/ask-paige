/**
 * Hosted inference handler (server-side only, Lambda proxy integration).
 *
 * Contract: POST /api/ask/v1/commands with { command: "ask_send",
 * args: { chatId: string|null, message: string } } and an Idempotency-Key.
 * Authority comes only from the API Gateway authorizer context; the browser
 * never supplies an actor, scope or model. The model is fixed to PAIGE Auto.
 *
 * Every effectful dependency is an injected port so the durable behaviour is
 * testable here and implemented by the shared conversation service:
 *   claimOperation  durable, identity-scoped idempotency reconciliation
 *   readHistory     authenticated conversation history for this actor
 *   publishDelta    incremental delivery to the hosted event stream
 *   recordTurn      durable storage of the user message and assistant reply
 *   privacyQualified whether the provider's data terms are qualified
 * Absent ports fail closed: nothing is transmitted or reported as saved.
 */
import { InferenceError, PAIGE_AUTO, createInferenceService, createOpenRouterProvider } from "./service.mjs";
import { buildSystemInstructions } from "./persona.mjs";

const commandsPath = "/api/ask/v1/commands";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const digest = /^[a-f0-9]{64}$/;
const maxMessageBytes = 8 * 1024;
const maxHistoryMessages = 40;
const maxHistoryBytes = 48 * 1024;
const headers = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };

function json(statusCode, data) {
  return { statusCode, headers: { ...headers, "content-type": "application/json; charset=utf-8" }, body: JSON.stringify(data) };
}

/** The hosted browser contract: an accepted turn is acknowledged with HTTP 202
 * carrying { turn_id, chat_id } (snake_case), exactly what web.ts validates.
 * Deltas are published during generation; this receipt confirms the stored turn. */
function accepted(turn) {
  return json(202, { turn_id: turn.turnId, chat_id: turn.chatId, model: PAIGE_AUTO,
    served: turn.served ?? null, usage: turn.usage ?? null });
}

function boundedHistory(value) {
  if (!Array.isArray(value)) return null;
  const history = value.filter((entry) => entry && ["user", "assistant"].includes(entry.role) && typeof entry.content === "string" && entry.content.trim());
  let bytes = 0;
  const kept = [];
  for (const entry of history.slice(-maxHistoryMessages).reverse()) {
    bytes += Buffer.byteLength(entry.content);
    if (bytes > maxHistoryBytes) break;
    kept.unshift({ role: entry.role, content: entry.content });
  }
  return kept;
}

export function createInferenceHandler({
  readApiKey, baseUrl, fetchImpl, clock = Date.now,
  claimOperation = async () => "unavailable",
  holdReply = async () => false,
  readHistory = async () => [],
  publishDelta = async () => {},
  recordTurn = async () => false,
  privacyQualified = () => false,
  turnId = () => crypto.randomUUID(),
  conversationId = () => crypto.randomUUID(),
  signal,
}) {
  if (typeof readApiKey !== "function") throw new TypeError("A server-side credential reader is required.");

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

    let command;
    try { command = JSON.parse(event.body ?? ""); } catch { return json(400, { error: "invalid_request" }); }
    const args = command?.args;
    if (command?.command !== "ask_send" || !args || typeof args !== "object" ||
        typeof args.message !== "string" || !args.message.trim() || Buffer.byteLength(args.message) > maxMessageBytes ||
        (args.chatId !== null && args.chatId !== undefined && !uuid.test(args.chatId ?? ""))) {
      return json(400, { error: "invalid_request" });
    }

    const identity = Object.freeze({ actor: authority.productionActor, scope: authority.productionScope,
      session: authority.productionSession, chatId: args.chatId ?? conversationId() });

    // Durable, identity-scoped reconciliation replaces an in-memory guess.
    let claim;
    try {
      claim = await claimOperation({ idempotencyKey, ...identity, at: clock() });
    } catch {
      return json(503, { error: "operation_state_unavailable" });
    }
    if (claim === "conflict") return json(403, { error: "operation_identity_conflict" });
    if (claim === "prior") return json(409, { error: "duplicate_request" });
    if (claim !== "fresh") {
      // A held reply from an interrupted save is reconciled by operation id:
      // finish the save and replay it, never call the model again.
      if (claim?.state === "prior") {
        if (claim.saved === true && claim.response) return accepted(claim.response);
        if (claim.turn) {
          const saved = await recordTurn(claim.turn).catch(() => false);
          if (saved === true && claim.response) return accepted(claim.response);
        }
      }
      return json(503, { error: "operation_state_unavailable" });
    }

    // Privacy is qualified before any content leaves the process. Only an
    // explicit resolved `true` admits the request.
    let privacy;
    try {
      privacy = await privacyQualified(PAIGE_AUTO);
    } catch {
      privacy = "rejected";
    }
    if (privacy !== true) {
      return json(503, { error: "privacy_unqualified",
        message: "The free model's data terms are not qualified yet. Your message was not sent." });
    }

    let history = [];
    try {
      history = boundedHistory(await readHistory({ ...identity })) ?? [];
    } catch {
      return json(503, { error: "history_unavailable" });
    }

    const current = turnId();
    let reply = "";
    let served = null;
    let usage = null;
    try {
      const apiKey = await readApiKey();
      const provider = createOpenRouterProvider({ apiKey, baseUrl, fetchImpl });
      const service = createInferenceService({ provider, clock });
      for await (const chunk of service.respond({
        messages: [{ role: "system", content: buildSystemInstructions() }, ...history,
          { role: "user", content: args.message }],
        signal,
        conversationId: identity.chatId,
        actorId: identity.actor,
      })) {
        if (chunk.type === "delta") {
          reply += chunk.text;
          await publishDelta({ turnId: current, chatId: identity.chatId, actor: identity.actor, text: chunk.text });
        } else if (chunk.type === "done") {
          served = chunk.served;
          usage = chunk.usage;
        }
      }
      // Durable finalize: the turn is saved or held; a crash between the two is
      // reconciled by operation id on retry. An uncertain write (throw) or a
      // failed save+hold is reported honestly - never as a completed turn and
      // never with a promise storage cannot keep.
      let saved;
      try {
        saved = await recordTurn({ turnId: current, idempotencyKey, user: args.message, assistant: reply,
          served, usage, ...identity });
      } catch {
        saved = "uncertain";
      }
      if (saved !== true) {
        let held = false;
        try {
          held = await holdReply({ turnId: current, idempotencyKey, user: args.message, assistant: reply,
            served, usage, ...identity }) === true;
        } catch {
          held = false;
        }
        if (held) {
          return json(503, { error: "turn_not_saved",
            message: "The reply could not be saved. Retry with the same message to finish saving it." });
        }
        if (saved === "uncertain") {
          return json(503, { error: "save_uncertain",
            message: "Saving the reply was interrupted. Retry with the same message; PAIGE will not repeat the model call." });
        }
        return json(503, { error: "turn_not_saved",
          message: "The reply could not be stored. Retry with the same message." });
      }
      return accepted({ turnId: current, chatId: identity.chatId, served, usage });
    } catch (error) {
      const code = error instanceof InferenceError ? error.code : "provider_error";
      if (code === "cancelled") return json(499, { error: "cancelled" });
      const status = code === "free_capacity_unavailable" ? 429
        : code === "free_only_policy" ? 400
        : code === "timeout" ? 504 : 503;
      return json(status, { error: code,
        message: error instanceof InferenceError ? error.message : "Inference is unavailable. Your message is kept." });
    }
  };
}
