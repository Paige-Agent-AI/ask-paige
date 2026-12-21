import assert from "node:assert/strict";
import { test } from "node:test";
import { loadHostedMemory } from "./memory-aws.mjs";
import { createHostedMemory } from "./memory-runtime.mjs";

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

test("automatic recovery observes an active write without cancelling it and settles only a proven result", async () => {
  const issuer = "https://fixtures.example.test";
  const organization = crypto.randomUUID();
  const actor = crypto.randomUUID();
  const intent = crypto.randomUUID();
  const command = { operation: "correct", intent, scope: "personal", id: crypto.randomUUID(),
    updatedAt: "2026-12-21T00:00:00.000Z" };
  const reference = { action: command.operation, intent, scope: command.scope, target: command.id,
    previous: command.updatedAt };
  const admission = { intent, reference, binding: { source: intent }, resolution: null };
  const choice = { organization, tenant: organization, actor, workingProject: null, application: "ask-paige",
    environment: "production", allowSave: true, allowReply: true };
  const asRow = value => ({ records: [[value === null ? { isNull: true } : typeof value === "boolean"
    ? { booleanValue: value } : { stringValue: typeof value === "string" ? value : JSON.stringify(value) }]] });
  let nativeOutcome = null;
  let observations = 0;
  let settlements = 0;
  let cancelTransactions = 0;
  const service = createHostedMemory({ issuer, organization,
    database: { resourceArn: "fixture", secretArn: "fixture", database: "fixture" },
    reviewed: { inspectReviewedPaigeMemory() {}, saveReviewedPaigeMemory() {}, forgetReviewedPaigeMemory() {} },
    execute: async sql => {
      if (sql.includes("read_workspace")) return asRow({ selected: true, project: null, projects: [] });
      if (sql.includes("read_consent")) return asRow(choice);
      if (sql.includes("hosted_admissions")) return asRow([admission]);
      if (sql.includes("settle_hosted_admission")) {
        assert.equal(nativeOutcome, "committed");
        settlements++;
        admission.resolution = nativeOutcome;
        return asRow(true);
      }
      assert.fail("Unexpected Accounts call");
    },
    transport: {
      async execute({ sql }) {
        assert.match(sql, /observe_memory_write/);
        observations++;
        return asRow(nativeOutcome);
      },
      async begin() {
        cancelTransactions++;
        throw new Error("Cancellation unavailable in this fixture");
      },
    },
  });
  const port = await service.enterpriseMemory.resolve({ issuer, subject: "owner-fixture" });
  const check = () => port.lookupOperation(intent, { recover: true, observeOnly: true, command });
  assert.equal(await check(), null);
  assert.equal(observations, 1);
  assert.equal(settlements, 0);
  assert.equal(cancelTransactions, 0);
  nativeOutcome = "committed";
  assert.equal(await port.lookupOperation(intent, { recover: true, observeOnly: true,
    command: { ...command, updatedAt: "2026-12-22T00:00:00.000Z" } }), null);
  assert.equal(observations, 1);
  assert.equal((await check()).status, "committed");
  assert.equal(observations, 2);
  assert.equal(settlements, 1);
});
