/**
 * Hosted inference ACCEPT handler (server-side only, Lambda proxy integration).
 *
 * Contract: POST /api/ask/v1/commands with { command: "ask_send",
 * args: { chatId: string|null, message: string } } and an Idempotency-Key.
 * Authority comes only from the API Gateway authorizer context.
 *
 * Streaming architecture (resolves the generate-before-acknowledge defect):
 *   1. Durably claim the operation and persist the accepted user turn.
 *   2. Acknowledge immediately with HTTP 202 { turn_id, chat_id } so the
 *      browser can begin following the conversation BEFORE generation ends.
 *   3. Dispatch generation to the worker (async in production), which streams
 *      ordered "ask-delta" events and a terminal event to the durable log.
 * The model is fixed to PAIGE Auto inside the inference service; the browser
 * never supplies a model, actor or scope.
 */
import { InferenceError, PAIGE_AUTO } from "./service.mjs";
import { createGenerationWorker } from "./worker.mjs";
import { verifiedSessionExpiry } from "./memory-turn.mjs";

const commandsPath = "/api/ask/v1/commands";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const digest = /^[a-f0-9]{64}$/;
const maxMessageBytes = 8 * 1024;
const headers = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };

function json(statusCode, data) {
  return { statusCode, headers: { ...headers, "content-type": "application/json; charset=utf-8" }, body: JSON.stringify(data) };
}

/** The hosted browser receipt: HTTP 202 with snake_case turn_id/chat_id. */
function accepted(turn) {
  return json(202, { turn_id: turn.turnId, chat_id: turn.chatId, model: PAIGE_AUTO,
    served: turn.served ?? null, usage: turn.usage ?? null });
}

export function createInferenceHandler({
  readApiKey, baseUrl, fetchImpl, clock = Date.now,
  claimOperation = async () => "unavailable",
  acceptTurn = async () => false,
  memoryEligible = false,
  accountAllowed,
  claimGeneration = async () => "unavailable",
  generationState = async () => null,
  requestCancel = async () => false,
  beginAttempt = async () => false,
  renewLease = async () => false,
  heartbeatMs = 10_000,
  watchMs = 2_000,
  terminalRetries = 3,
  holdReply = async () => false,
  readHistory = async () => [],
  readReviewedContext,
  appendEvent = async () => false,
  recordTurn = async () => false,
  privacyQualified = () => false,
  turnId = () => crypto.randomUUID(),
  conversationId = () => crypto.randomUUID(),
  rowId = () => crypto.randomUUID(),
  startGeneration,
  signal,
}) {
  if (typeof readApiKey !== "function") throw new TypeError("A server-side credential reader is required.");

  // Default dispatch: durably enqueue (the user turn is already persisted by
  // acceptTurn) and run the worker in-process. `ack` resolves once the job is
  // durably queued; `done` resolves when generation finishes. Production
  // overrides this with an async Lambda invocation whose ack is the durable
  // Invoke-Event acknowledgment. The accept handler awaits ack, never done.
  const worker = createGenerationWorker({ readApiKey, baseUrl, fetchImpl, clock, readHistory, readReviewedContext, accountAllowed,
    appendEvent, recordTurn, holdReply, rowId, signal, claimGeneration, generationState,
    beginAttempt, renewLease, heartbeatMs, watchMs, terminalRetries });
  const dispatch = startGeneration ?? ((context) => ({ ack: Promise.resolve(), done: worker(context) }));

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
    if (accountAllowed) {
      try {
        if (await accountAllowed(authority.productionActor, authority.productionScope) !== true)
          return json(403, { error: "conversation_access_denied" });
      } catch {
        return json(503, { error: "conversation_service_unavailable" });
      }
    }

    let command;
    try { command = JSON.parse(event.body ?? ""); } catch { return json(400, { error: "invalid_request" }); }
    const args = command?.args;
    // Owner-scoped interruption: durably request cancel; the running worker aborts
    // its attempt and emits INTERRUPTED without saving a partial reply as complete.
    if (command?.command === "ask_cancel") {
      const turnId = args?.turnId ?? args?.turn_id;
      if (!uuid.test(turnId ?? "")) return json(400, { error: "invalid_request" });
      const cancelled = await requestCancel({ turnId, actor: authority.productionActor }).catch(() => false);
      return json(200, { cancelled: cancelled === true });
    }
    const idempotencyKey = event.headers?.["idempotency-key"];
    if (!uuid.test(idempotencyKey ?? "")) return json(400, { error: "idempotency_key_required" });
    if (command?.command !== "ask_send" || !args || typeof args !== "object" ||
        typeof args.message !== "string" || !args.message.trim() || Buffer.byteLength(args.message) > maxMessageBytes ||
        (args.chatId !== null && args.chatId !== undefined && !uuid.test(args.chatId ?? ""))) {
      return json(400, { error: "invalid_request" });
    }

    const identity = Object.freeze({ actor: authority.productionActor, scope: authority.productionScope,
      session: authority.productionSession, chatId: args.chatId ?? conversationId() });

    // Durable, identity-scoped reconciliation.
    let claim;
    try {
      claim = await claimOperation({ idempotencyKey, ...identity, at: clock() });
    } catch {
      return json(503, { error: "operation_state_unavailable" });
    }
    if (claim === "conflict") return json(403, { error: "operation_identity_conflict" });
    if (claim === "prior") return json(409, { error: "duplicate_request" });
    if (claim !== "fresh") {
      if (claim?.state === "prior") {
        if (claim.saved === true && claim.response) return accepted(claim.response);
        // Accepted work (generating or dispatch-pending): re-dispatch idempotently
        // (the worker claims execution exactly-once) and replay the ORIGINAL
        // receipt, preserving the key through uncertainty.
        if (claim.generating === true && claim.turnId && claim.chatId) {
          let job;
          try {
            job = dispatch({ ...identity, chatId: claim.chatId, turnId: claim.turnId, idempotencyKey, message: claim.user });
            await job.ack;
          } catch {
            return json(503, { error: "dispatch_unavailable",
              message: "PAIGE accepted your message but could not start the reply yet. Retry to continue." });
          }
          const replay = accepted({ turnId: claim.turnId, chatId: claim.chatId });
          replay.generation = job.done;
          return replay;
        }
        if (claim.turn) {
          const saved = await recordTurn(claim.turn).catch(() => false);
          if (saved === true && claim.response) return accepted(claim.response);
        }
      }
      return json(503, { error: "operation_state_unavailable" });
    }

    // Privacy is qualified before any content leaves the process.
    let privacy;
    try { privacy = await privacyQualified(PAIGE_AUTO); } catch { privacy = "rejected"; }
    if (privacy !== true) {
      return json(503, { error: "privacy_unqualified",
        message: "The free model's data terms are not qualified yet. Your message was not sent." });
    }

    // Durably accept the operation and the user's message BEFORE acknowledging.
    const current = turnId();
    // An extended or temporary chat contract must explicitly qualify this path.
    const ordinarySaved = Object.keys(args).every(key => key === "chatId" || key === "message");
    const sessionUntil = memoryEligible && ordinarySaved ? verifiedSessionExpiry(event, identity.session, clock()) : null;
    const acceptedTurn = await acceptTurn({ turnId: current, idempotencyKey, user: args.message,
      state: "generating", ...identity, ...(sessionUntil ? {sessionUntil} : {}) }).catch(() => false);
    if (acceptedTurn !== true) {
      return json(503, { error: "operation_state_unavailable",
        message: "PAIGE could not accept this message yet. Your draft is kept." });
    }

    // Confirm durable dispatch BEFORE acknowledging. Generation itself runs
    // asynchronously; the browser receives the receipt now and follows
    // incremental events while the provider is still working. A failed or
    // uncertain dispatch never loses the message (already persisted above) and
    // preserves the operation key so a retry re-dispatches the accepted work.
    let job;
    try {
      job = dispatch({ ...identity, turnId: current, idempotencyKey, message: args.message });
      await job.ack;
    } catch {
      return json(503, { error: "dispatch_unavailable",
        message: "PAIGE accepted your message but could not start the reply yet. Retry to continue." });
    }
    const receipt = accepted({ turnId: current, chatId: identity.chatId });
    receipt.generation = job.done; // in-process handle; ignored by API Gateway
    return receipt;
  };
}
