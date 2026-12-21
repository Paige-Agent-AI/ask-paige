import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const pool = "us-east-2_fixture";
const identity = { issuer: "https://cognito-idp.us-east-2.amazonaws.com/" + pool, subject: "fixture-subject" };
const intent = "aaaaaaaa-bbbb-4ccc-8ddd-000000000001";
const org = "aaaaaaaa-bbbb-4ccc-8ddd-000000000002";
const origin = "https://ask.test";
const appClient = "fixture-app";
const workerArn = "arn:aws:lambda:us-east-2:111111111111:function:ask-paige-prod-worker:7";
const clusterArn = "arn:aws:rds:us-east-2:111111111111:cluster:fixture";
const memorySecret = "arn:aws:secretsmanager:us-east-2:111111111111:secret:fixture-memory";
const scalar = value => ({ records: [[typeof value === "boolean" ? { booleanValue: value } : { stringValue: value }]] });

class Command {
  constructor(input) { this.input = input; }
}
class BeginTransactionCommand extends Command {}
class CommitTransactionCommand extends Command {}
class RollbackTransactionCommand extends Command {}

function installFixture(t) {
  const state = { withdrawn: false, retired: false, settled: false, dispatches: [], retires: 0, settlements: 0, generations: [] };
  const transactions = new Map();
  const selection = { actor: org, app: "ask-paige", environment: "production" };
  let next = 0;

  class RDSDataClient {
    async send(command) {
      const { sql, database, secretArn, transactionId, parameters = [] } = command.input;
      assert.equal(secretArn, memorySecret);
      const values = Object.fromEntries(parameters.map(({ name, value }) => [name, value.isNull ? null : value.stringValue ?? value.longValue]));
      if (database === "paige_cloud") {
        if (Object.hasOwn(values, "subject")) assert.equal(values.issuer, identity.issuer);
        if (sql.includes("is_withdrawn(")) return scalar(state.withdrawn && values.subject === identity.subject);
        if (sql.includes("begin_account_withdrawal(")) {
          assert.equal(values.subject, identity.subject);
          state.withdrawn = true;
          return {};
        }
        assert.equal(state.withdrawn, true);
        if (sql.includes("hosted_withdrawal_batch(")) {
          assert.equal(values.subject, identity.subject);
          assert.equal(values.after, null);
          assert.equal(values.limit, 4);
          return scalar(JSON.stringify(state.settled ? [] : [intent]));
        }
        assert.equal(values.intent, intent);
        if (sql.includes("issue_hosted_cleanup(")) {
          assert.equal(values.subject, identity.subject);
          return scalar(JSON.stringify({ body: values.phase, mac: "fixture-proof", selection }));
        }
        assert.match(sql, /settle_hosted_admission\(/);
        assert.deepEqual(JSON.parse(values.selection), selection);
        assert.equal(values.state, "retired");
        assert.equal(state.retired, true);
        state.settled = true;
        state.settlements++;
        return scalar(true);
      }

      assert.equal(database, "paige_enterprise_memory");
      if (command instanceof BeginTransactionCommand) {
        assert.equal(state.withdrawn, true);
        const id = String(++next);
        transactions.set(id, {});
        return { transactionId: id };
      }
      const transaction = transactions.get(transactionId);
      assert.ok(transaction);
      if (command instanceof RollbackTransactionCommand) {
        transactions.delete(transactionId);
        return {};
      }
      if (command instanceof CommitTransactionCommand) {
        assert.equal(transaction.closed, true);
        transactions.delete(transactionId);
        if (transaction.phase === "retire") {
          assert.equal(state.retired, false);
          state.retired = true;
          state.retires++;
          throw new Error("fixture lost the committed retirement acknowledgement");
        }
        return {};
      }
      if (sql.includes("pg_current_xact_id()")) return scalar(JSON.stringify({ xid: transactionId, pid: 1 }));
      if (sql.includes("open_memory_context(")) {
        assert.equal(values.mac, "fixture-proof");
        transaction.phase = values.body;
        return scalar(true);
      }
      if (sql.includes("close_memory_context(")) {
        transaction.closed = true;
        return scalar(true);
      }
      assert.match(sql, /run_hosted_cleanup\(/);
      if (transaction.phase === "cancel") return scalar("committed");
      if (transaction.phase === "observe") return scalar(state.retired ? "retired" : "present");
      assert.equal(transaction.phase, "retire");
      return scalar("retired");
    }
  }

  class LambdaClient {
    async send(command) {
      assert.equal(command.input.FunctionName, workerArn);
      assert.equal(command.input.InvocationType, "Event");
      state.dispatches.push(JSON.parse(command.input.Payload));
      throw new Error("fixture rejected the first dispatch before the worker received it");
    }
  }
  class SSMClient {
    async send() { return { Parameter: { Type: "SecureString", Value: "fixture-secret" } }; }
  }
  class CognitoIdentityProviderClient {
    async send({ input }) {
      assert.equal(typeof input.AccessToken, "string", "only current-user lookup is expected");
      return { UserAttributes: Object.entries({ sub: identity.subject, email: "fixture@example.test", email_verified: "true" })
        .map(([Name, Value]) => ({ Name, Value })) };
    }
  }
  const unreachable = () => assert.fail("unexpected fixture effect");
  const commands = names => Object.fromEntries(names.map(name => [name, Command]));
  const modules = {
    "@aws-sdk/client-cognito-identity-provider": { CognitoIdentityProviderClient, ...commands([
      "GetUserCommand", "InitiateAuthCommand", "RespondToAuthChallengeCommand", "RevokeTokenCommand", "SignUpCommand",
      "ConfirmSignUpCommand", "ResendConfirmationCodeCommand", "ForgotPasswordCommand", "ConfirmForgotPasswordCommand", "DeleteUserCommand",
    ]) },
    "@aws-sdk/client-rds-data": { RDSDataClient, ExecuteStatementCommand: Command, BeginTransactionCommand, CommitTransactionCommand, RollbackTransactionCommand },
    "@aws-sdk/client-ssm": { GetParameterCommand: Command, SSMClient },
    "@aws-sdk/client-lambda": { InvokeCommand: Command, LambdaClient },
    "./cloud-adapter/ask-conversation-store.mjs": { createAskConversationStore: () => ({
      acceptTurn: unreachable,
      async claimGeneration(input) { state.generations.push(input); return "already"; },
      generationState: async () => ({ terminal: true }),
    }) },
    "./cloud-adapter/ask-conversation-store-aws.mjs": { createDataApiExecutor: () => unreachable },
    "./paige-memory-review-service.mjs": { inspectReviewedPaigeMemory: unreachable, saveReviewedPaigeMemory: unreachable, forgetReviewedPaigeMemory: unreachable },
  };

  const name = "ask-withdrawal-redrive-test";
  const key = Symbol.for(name);
  globalThis[key] = modules;
  const hook = registerHooks({ resolve(specifier, context, nextResolve) {
    if (!Object.hasOwn(modules, specifier)) return nextResolve(specifier, context);
    const names = Object.keys(modules[specifier]).join(", ");
    const source = `export const { ${names} } = globalThis[Symbol.for(${JSON.stringify(name)})][${JSON.stringify(specifier)}];`;
    return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true };
  } });
  const env = {
    ASK_HOSTED_MEMORY_ENABLED: "false", ASK_MEMORY_ACCOUNT_GUARD: "true", ASK_MEMORY_ISSUER: identity.issuer,
    ASK_SCOPE_ORG: org, ASK_OWNER_ORIGIN: origin, ASK_MEMORY_CLEANUP_WORKER: workerArn,
    COGNITO_CLIENT_ID: appClient, COGNITO_SECRET_PARAMETER: "fixture", COGNITO_USER_POOL: pool, AWS_REGION: "us-east-2",
    CLOUD_DB_CLUSTER_ARN: clusterArn, CLOUD_DB_RUNTIME_SECRET_ARN: "fixture-accounts", CLOUD_DB_NAME: "paige_cloud",
    CLOUD_ASK_DB_SECRET_ARN: "fixture-conversation", ASK_MEMORY_DB_NAME: "paige_enterprise_memory", ASK_MEMORY_DB_SECRET_ARN: memorySecret,
  };
  const previous = Object.fromEntries(Object.keys(env).map(name => [name, process.env[name]]));
  Object.assign(process.env, env);
  t.after(() => {
    hook.deregister();
    delete globalThis[key];
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  return state;
}

test("the protected worker reopens the same withdrawal after dispatch rejection, cookie loss and restart", async t => {
  const state = installFixture(t);
  const warnings = t.mock.method(console, "warn", () => {});
  const { handler } = await import("../owner-auth/commercial-aws.mjs");
  const { worker } = await import("./lambda.mjs?original");
  const event = { kind: "ask-memory-withdrawal", identity };
  const request = (endpoint, method, cookies = []) => ({
    rawPath: "/api/ask-owner/auth/" + endpoint, requestContext: { http: { method } }, headers: { origin }, cookies,
  });
  const token = "header." + Buffer.from(JSON.stringify({ iss: identity.issuer, sub: identity.subject,
    client_id: appClient, token_use: "access" })).toString("base64url") + ".signature";
  const cookie = "__Host-ask-owner-session=" + token;

  await assert.rejects(worker(event), /withdrawal is unconfirmed/);
  assert.equal(state.retires, 0);
  assert.equal(state.settlements, 0);
  assert.equal((await handler(request("session", "GET", [cookie]))).statusCode, 204);
  const closed = await handler(request("delete", "POST", [cookie]), { awsRequestId: "fixture-request-id" });
  assert.equal(closed.statusCode, 202);
  assert.deepEqual(JSON.parse(closed.body), { status: "account_closed_cleanup_pending" });
  assert.ok(closed.cookies.every(value => value.includes("Max-Age=0")));
  assert.deepEqual(state.dispatches, [event]);
  assert.deepEqual(warnings.mock.calls.map(call => JSON.parse(call.arguments[0])), [
    { event: "ask_memory_cleanup_dispatch_unconfirmed", requestId: "fixture-request-id" },
  ]);
  assert.equal((await handler(request("session", "GET", [cookie]))).statusCode, 401);
  assert.equal((await handler(request("delete", "POST"))).statusCode, 401);
  assert.equal(state.retires, 0);

  const [original] = state.dispatches;
  await assert.rejects(worker({ ...original, identity: { ...identity, subject: "another-fixture-subject" } }), /withdrawal is unconfirmed/);
  await assert.rejects(worker(original), /cleanup is pending/);
  assert.equal(state.retires, 1);
  assert.equal(state.settlements, 0);

  const { worker: restarted } = await import("./lambda.mjs?restart");
  assert.deepEqual(await restarted(original), { status: "withdrawal_reconciled", settled: 1 });
  assert.deepEqual(await restarted(original), { status: "withdrawal_reconciled", settled: 0 });
  assert.equal(state.retires, 1);
  assert.equal(state.settlements, 1);
  assert.equal(state.dispatches.length, 1);

  const ordinary = { turnId: intent, actor: org };
  assert.equal(await restarted(ordinary), "already");
  process.env.ASK_MEMORY_ACCOUNT_GUARD = "false";
  const { worker: disabled } = await import("./lambda.mjs?disabled");
  await assert.rejects(disabled(original), /recovery is unavailable/);
  assert.equal(await disabled(ordinary), "already");
  assert.deepEqual(state.generations, [ordinary, ordinary]);
});
