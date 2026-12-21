/**
 * AWS composition for hosted inference (server-side only).
 *
 * Three runtime roles, one provider boundary:
 *   - handler        POST /api/ask/v1/commands  -> durably accept + confirm
 *                    durable dispatch + 202, then generation runs asynchronously.
 *   - workerHandler  async invocation           -> claims execution exactly-once,
 *                    streams the provider, publishes ordered ask-delta + terminal
 *                    events, persists the turn.
 *   - eventsHandler  GET /api/ask/v1/events     -> authenticated SSE replay from
 *                    the durable event log with Last-Event-ID reconnection and
 *                    bounded termination.
 *
 * ROUTING REQUIREMENT (Cloud OpenCode, ANT-169): genuine incremental delivery
 * requires the events route to use a Lambda function URL with RESPONSE_STREAM
 * invoke mode behind CloudFront. API Gateway HTTP API Lambda proxy BUFFERS the
 * response and cannot stream SSE. A function URL does NOT supply API Gateway
 * authorizer context, so eventsHandler verifies the owner session itself via the
 * injected verifySession port (the Cloud ask-owner-session authorizer logic).
 *
 * The OpenRouter credential is read only here from Secrets Manager and never
 * returned, logged or placed in the web bundle. The model is fixed to PAIGE Auto.
 * Durable storage ports come from the Cloud shared-service adapter at composition.
 */
import { createInferenceHandler } from "./handler.mjs";
import { createReviewedContextReader } from "./reviewed-context.mjs";
import { createConsentBoundRecall } from "./consented-context.mjs";
import { createGenerationWorker } from "./worker.mjs";
import { sseFrame, cursorFromLastEventId, TERMINAL_STATES } from "./events.mjs";

let cachedKey;

export async function readApiKey() {
  if (cachedKey) return cachedKey;
  const arn = process.env.INFERENCE_SECRET_ARN;
  if (!arn) throw new Error("The inference credential is not configured.");
  const { SecretsManagerClient, GetSecretValueCommand } = await import("@aws-sdk/client-secrets-manager");
  const secrets = new SecretsManagerClient({ maxAttempts: 1 });
  const result = await secrets.send(new GetSecretValueCommand({ SecretId: arn }), { abortSignal: AbortSignal.timeout(4000) });
  if (typeof result.SecretString !== "string" || !result.SecretString.trim()) throw new Error("The inference credential is unavailable.");
  cachedKey = result.SecretString.trim();
  return cachedKey;
}

/**
 * Compose the three runtime roles from the durable storage adapter.
 * `store` implements claimOperation/acceptTurn/claimGeneration/readHistory/
 * recordTurn/holdReply/appendEvent/readEvents/listConversations/readConversation
 * plus the recovery contract generationState/beginAttempt/renewLease (durable
 * attempt start, lease fencing, atomic terminals, read-path reconciliation).
 * `verifySession(cookieHeader)` resolves the authenticated owner identity for the
 * streaming events route (function URL has no API Gateway authorizer context).
 */
export function composeAwsInference(store, {
  baseUrl = process.env.INFERENCE_BASE_URL,
  workerFunctionName = process.env.WORKER_FUNCTION_NAME,
  verifySession = async () => null,
  eventsMaxMs = 120_000,
  reviewedMemory,
  consentedMemory,
  memoryTurn,
  accountAllowed,
} = {}) {
  const privacyQualified = () => process.env.INFERENCE_PRIVACY_QUALIFIED === "true";

  // Accept role: dispatch generation to the worker Lambda. `ack` is the durable
  // Invoke-Event acknowledgment (resolves only once AWS has queued the job);
  // a rejection surfaces as dispatch_unavailable so the message is never lost.
  const invokeWorker = (context) => {
    if (!workerFunctionName) return { ack: Promise.reject(new Error("worker not configured")), done: undefined };
    const ack = (async () => {
      const { LambdaClient, InvokeCommand } = await import("@aws-sdk/client-lambda");
      const lambda = new LambdaClient({ maxAttempts: 1 });
      await lambda.send(new InvokeCommand({
        FunctionName: workerFunctionName, InvocationType: "Event", Payload: Buffer.from(JSON.stringify(context)),
      }));
    })();
    return { ack, done: undefined };
  };
  const handler = createInferenceHandler({ readApiKey, baseUrl, ...store, privacyQualified, startGeneration: invokeWorker, accountAllowed,
    ...(memoryTurn ? { acceptTurn: memoryTurn.acceptTurn, memoryEligible: true } : {}) });

  // Worker role: exactly-once generation for an accepted operation context.
  if (consentedMemory && reviewedMemory) throw new Error("Ambiguous Memory recall configuration");
  const readReviewedContext = consentedMemory ? createConsentBoundRecall(consentedMemory) :
    reviewedMemory ? createReviewedContextReader(reviewedMemory) : undefined;
  const worker = createGenerationWorker({ readApiKey, baseUrl, ...store, readReviewedContext, accountAllowed });
  const workerHandler = async (context) => worker(context);

  // Events role: authenticated SSE replay (wrap with awslambda.streamifyResponse).
  const eventsHandler = async (event, responseStream) => {
    // A Lambda function URL v2 event may carry cookies as an array OR a cookie
    // header string; accept both representations and normalize for the verifier.
    const headerCookie = event?.headers?.cookie ?? event?.headers?.Cookie ?? "";
    const cookie = headerCookie || (Array.isArray(event?.cookies) ? event.cookies.join("; ") : "");
    const identity = await verifySession(cookie).catch(() => null);
    if (!identity?.actor) {
      responseStream.setStatus?.(401);
      responseStream.setContentType("application/json");
      responseStream.write(JSON.stringify({ error: "unauthorized" }));
      return responseStream.end();
    }
    const query = event?.queryStringParameters ?? {};
    const chatId = query.chat_id;
    const turnId = query.intent_id;
    const lastEventId = event?.headers?.["last-event-id"] ?? event?.headers?.["Last-Event-ID"];
    let cursor = cursorFromLastEventId(lastEventId);
    responseStream.setContentType("text/event-stream");
    const deadline = Date.now() + eventsMaxMs;
    let done = false;
    let disconnected = false;
    responseStream.on?.("error", () => { disconnected = true; });
    while (!done && !disconnected && Date.now() < deadline) {
      const entries = await store.readEvents({ actor: identity.actor, chatId, turnId, after: cursor });
      // null = ownership refusal (distinct from an owned-but-empty log): deny honestly.
      if (entries === null) {
        responseStream.setStatus?.(403);
        responseStream.setContentType("application/json");
        responseStream.write(JSON.stringify({ error: "conversation_access_denied" }));
        return responseStream.end();
      }
      for (const entry of entries ?? []) {
        responseStream.write(sseFrame(entry));
        cursor = entry.seq;
        if (TERMINAL_STATES.includes(entry.name)) done = true;
      }
      if (!done && !disconnected) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    // Bounded termination: a missing terminal event never holds the stream open
    // indefinitely; the browser reconnects with its Last-Event-ID cursor.
    responseStream.end();
  };

  return { handler, workerHandler, eventsHandler };
}
