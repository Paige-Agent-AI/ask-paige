/**
 * AWS entry point for hosted inference.
 *
 * The OpenRouter credential lives in Secrets Manager and is read only here,
 * inside the inference runtime. It is never returned, logged or placed in the
 * web bundle. The customer-facing route is fixed to PAIGE Auto.
 */
import { SecretsManagerClient, GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";
import { createInferenceHandler } from "./handler.mjs";

const client = new SecretsManagerClient({ maxAttempts: 1 });
let cached;

async function readApiKey() {
  if (cached) return cached;
  const arn = process.env.INFERENCE_SECRET_ARN;
  if (!arn) throw new Error("The inference credential is not configured.");
  const result = await client.send(new GetSecretValueCommand({ SecretId: arn }), { abortSignal: AbortSignal.timeout(4000) });
  if (typeof result.SecretString !== "string" || !result.SecretString.trim()) {
    throw new Error("The inference credential is unavailable.");
  }
  cached = result.SecretString.trim();
  return cached;
}

export const handler = createInferenceHandler({ readApiKey, baseUrl: process.env.INFERENCE_BASE_URL });
