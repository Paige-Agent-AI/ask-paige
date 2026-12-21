import assert from "node:assert/strict";
import { test } from "node:test";
import { loadHostedMemory } from "./memory-aws.mjs";

test("disabled hosted Memory requires no additional credential or module", async () => {
  assert.equal(await loadHostedMemory({ env: {} }), null);
});

test("Memory activation requires the independent Ask-withdrawal guard", async () => {
  await assert.rejects(loadHostedMemory({ env: { ASK_HOSTED_MEMORY_ENABLED: "true" } }), /requires the account guard/);
  await assert.rejects(loadHostedMemory({ env: { ASK_MEMORY_ACCOUNT_GUARD: "true" } }), /target is incomplete/);
});

test("the Memory role cannot use the shared Accounts credential or database", async () => {
  const env = { ASK_MEMORY_ACCOUNT_GUARD: "true", ASK_HOSTED_MEMORY_ENABLED: "true",
    CLOUD_DB_CLUSTER_ARN: "arn:aws:rds:us-east-2:111111111111:cluster:fixture",
    CLOUD_DB_RUNTIME_SECRET_ARN: "arn:aws:secretsmanager:us-east-2:111111111111:secret:fixture",
    ASK_MEMORY_ISSUER: "https://cognito-idp.us-east-2.amazonaws.com/us-east-2_fixture" };
  await assert.rejects(loadHostedMemory({ env: { ...env, ASK_MEMORY_DB_NAME: "paige_cloud",
    ASK_MEMORY_DB_SECRET_ARN: "arn:aws:secretsmanager:us-east-2:111111111111:secret:another" } }), /target is incomplete/);
  await assert.rejects(loadHostedMemory({ env: { ...env, ASK_MEMORY_DB_NAME: "paige_enterprise_memory",
    ASK_MEMORY_DB_SECRET_ARN: env.CLOUD_DB_RUNTIME_SECRET_ARN } }), /target is incomplete/);
});
