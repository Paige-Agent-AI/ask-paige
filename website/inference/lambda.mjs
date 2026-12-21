/**
 * AWS Lambda entry for the Ask inference roles (accept + worker), composed over
 * the CLOUD shared conversation adapter. Packaging copies the Cloud adapter
 * modules (ask-conversation-store.mjs, ask-conversation-store-aws.mjs at the
 * recorded Cloud SHA) into ./cloud-adapter/ beside this file; the reference
 * in-memory store is NEVER used in deployed roles.
 *
 * Handlers:
 *   lambda.accept  — POST /api/ask/v1/commands (API Gateway authorizer context):
 *                    durable accept + confirmed dispatch + 202 receipt.
 *   lambda.worker  — async invocation: exactly-once generation, progressive
 *                    ask-delta + one atomic terminal, cancel poll + heartbeat.
 * The streaming events role is the Cloud-owned ask-events-runtime (function URL
 * RESPONSE_STREAM); Ask's eventsHandler remains the reference contract.
 *
 * Env: CLOUD_DB_CLUSTER_ARN, CLOUD_DB_RUNTIME_SECRET_ARN, CLOUD_DB_NAME,
 *      WORKER_FUNCTION_NAME (accept role), INFERENCE_SECRET_ARN,
 *      INFERENCE_BASE_URL, INFERENCE_PRIVACY_QUALIFIED.
 */
import { composeAwsInference } from "./aws.mjs";
import { createAskConversationStore } from "./cloud-adapter/ask-conversation-store.mjs";
import { createDataApiExecutor } from "./cloud-adapter/ask-conversation-store-aws.mjs";

const store = createAskConversationStore({
  execute: createDataApiExecutor({
    resourceArn: process.env.CLOUD_DB_CLUSTER_ARN,
    secretArn: process.env.CLOUD_DB_RUNTIME_SECRET_ARN,
    database: process.env.CLOUD_DB_NAME || "paige_cloud",
  }),
});

const memoryEnabled = process.env.ASK_HOSTED_MEMORY_ENABLED === "true";
const memory = memoryEnabled || process.env.ASK_MEMORY_ACCOUNT_GUARD === "true" ?
  await (await import("../owner-auth/memory-aws.mjs")).loadHostedMemory({ acceptWithoutMemory: store.acceptTurn }) : null;
const { handler, workerHandler } = composeAwsInference(store, {
  baseUrl: process.env.INFERENCE_BASE_URL || "https://openrouter.ai/api/v1",
  workerFunctionName: process.env.WORKER_FUNCTION_NAME,
  ...(memoryEnabled ? { memoryTurn: memory.turn, consentedMemory: memory.consentedMemory } : {}),
  accountAllowed: memory?.accountAllowed,
});

export const accept = handler;
export async function worker(input, execution) {
  if (input?.kind !== "ask-memory-withdrawal") return workerHandler(input);
  if (!memory) throw new Error("Ask Memory recovery is unavailable");
  let after = null;
  let settled = 0;
  do {
    if (execution?.getRemainingTimeInMillis?.() < 9_000) throw new Error("Ask Memory cleanup is pending");
    const progress = await memory.reconcileWithdrawal(input.identity, { after, limit: 4 });
    if (progress.pending) throw new Error("Ask Memory cleanup is pending");
    settled += progress.settled;
    after = progress.next;
  } while (after !== null);
  return { status: "withdrawal_reconciled", settled };
}
