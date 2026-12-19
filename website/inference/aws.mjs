/**
 * AWS composition for hosted inference (server-side only).
 *
 * Three runtime roles, one provider boundary:
 *   - handler        POST /api/ask/v1/commands  -> durably accept + 202, then
 *                    dispatch generation asynchronously (never awaits it).
 *   - workerHandler  async invocation           -> streams the provider, publishes
 *                    ordered ask-delta + terminal events, persists the turn.
 *   - eventsHandler  GET /api/ask/v1/events     -> SSE replay from the durable
 *                    event log with Last-Event-ID reconnection.
 *
 * ROUTING REQUIREMENT (route to Cloud OpenCode via ANT-169): genuine incremental
 * delivery requires the events route to use a Lambda function URL with
 * RESPONSE_STREAM invoke mode behind CloudFront. API Gateway HTTP API Lambda
 * proxy integration BUFFERS the whole response and cannot stream SSE; the
 * accept/worker roles work through the existing HTTP API, but the events role
 * must be served by a response-streaming function URL.
 *
 * The OpenRouter credential is read only here from Secrets Manager and never
 * returned, logged or placed in the web bundle. The model is fixed to PAIGE Auto.
 * The durable storage ports are supplied by the Cloud shared-service adapter
 * (ask-conversation-store-aws.mjs, Cloud 2fe272c) at deployment composition.
 */
import { SecretsManagerClient, GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";
import { LambdaClient, InvokeCommand } from "@aws-sdk/client-lambda";
import { createInferenceHandler } from "./handler.mjs";
import { createGenerationWorker } from "./worker.mjs";
import { sseFrame, cursorFromLastEventId, TERMINAL_STATES } from "./events.mjs";

const secrets = new SecretsManagerClient({ maxAttempts: 1 });
const lambda = new LambdaClient({ maxAttempts: 1 });
let cachedKey;

export async function readApiKey() {
  if (cachedKey) return cachedKey;
  const arn = process.env.INFERENCE_SECRET_ARN;
  if (!arn) throw new Error("The inference credential is not configured.");
  const result = await secrets.send(new GetSecretValueCommand({ SecretId: arn }), { abortSignal: AbortSignal.timeout(4000) });
  if (typeof result.SecretString !== "string" || !result.SecretString.trim()) throw new Error("The inference credential is unavailable.");
  cachedKey = result.SecretString.trim();
  return cachedKey;
}

/**
 * Compose the three runtime roles from the durable storage adapter.
 * `store` implements claimOperation/acceptTurn/readHistory/recordTurn/holdReply/
 * appendEvent/readEvents/listConversations/readConversation (Cloud adapter).
 */
export function composeAwsInference(store, { baseUrl = process.env.INFERENCE_BASE_URL, workerFunctionName = process.env.WORKER_FUNCTION_NAME } = {}) {
  const privacyQualified = () => process.env.INFERENCE_PRIVACY_QUALIFIED === "true";

  // Accept role: dispatch generation to the worker Lambda without awaiting it.
  const invokeWorker = (context) => {
    if (!workerFunctionName) throw new Error("The generation worker is not configured.");
    return lambda.send(new InvokeCommand({
      FunctionName: workerFunctionName, InvocationType: "Event", Payload: Buffer.from(JSON.stringify(context)),
    })).then(() => undefined).catch(() => undefined);
  };
  const handler = createInferenceHandler({ readApiKey, baseUrl, ...store, privacyQualified, startGeneration: invokeWorker });

  // Worker role: run generation for an accepted operation context.
  const worker = createGenerationWorker({ readApiKey, baseUrl, ...store });
  const workerHandler = async (context) => worker(context);

  // Events role: SSE replay (wrap with awslambda.streamifyResponse at deploy).
  const eventsHandler = async (event, responseStream) => {
    const authority = event?.requestContext?.authorizer?.lambda;
    const query = event?.queryStringParameters ?? {};
    const chatId = query.chat_id;
    const turnId = query.intent_id;
    let cursor = cursorFromLastEventId(event?.headers?.["last-event-id"]);
    responseStream.setContentType("text/event-stream");
    let done = false;
    while (!done) {
      const entries = await store.readEvents({ actor: authority?.productionActor, chatId, turnId, after: cursor });
      for (const entry of entries ?? []) {
        responseStream.write(sseFrame(entry));
        cursor = entry.seq;
        if (TERMINAL_STATES.includes(entry.name)) done = true;
      }
      if (!done) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    responseStream.end();
  };

  return { handler, workerHandler, eventsHandler };
}
