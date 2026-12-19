/**
 * Post-create configuration for the AskPAIGE staging edge stack
 * (ask-paige-staging-edge). Completes what CloudFormation cannot express without
 * circular dependencies: API Gateway invoke permissions, REQUEST authorizer,
 * integration/route/stage, runtime origin alignment (including the existing
 * streaming events function), and static workspace asset upload.
 *
 * Run: node scripts/deploy-ask-staging-postcreate.mjs
 * Requires: PAIGECLOUD profile; stack ask-paige-staging-edge CREATE_COMPLETE.
 * Idempotent: re-running reconciles permissions/routes/envs/assets.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const build = process.env.ASK_STAGING_BUILD ?? path.join(process.env.TEMP ?? "/tmp", "opencode", "ask-staging-build");
const region = "us-east-2";
const profile = "PAIGECLOUD";
const aws = (args) => {
  const r = spawnSync("aws", [...args, "--profile", profile, "--region", region, "--output", "json"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`aws ${args.join(" ")} failed: ${r.stderr || r.stdout}`);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// 1. Wait for stack.
let stack;
for (let i = 0; i < 60; i++) {
  stack = aws(["cloudformation", "describe-stacks", "--stack-name", "ask-paige-staging-edge"]).Stacks[0];
  if (stack.StackStatus === "CREATE_COMPLETE") break;
  if (/FAILED|ROLLBACK/.test(stack.StackStatus)) throw new Error(`stack ${stack.StackStatus}: ${stack.StackStatusReason}`);
  await wait(10_000);
}
if (stack.StackStatus !== "CREATE_COMPLETE") throw new Error("stack not complete in time");
const out = Object.fromEntries(stack.Outputs.map((o) => [o.OutputKey, o.OutputValue]));
const domain = out.StagingDomain;
const origin = `https://${domain}`;
const bucket = out.SiteBucketName;
const apiId = out.CommandsApiEndpoint.match(/https:\/\/([a-z0-9]+)\./)[1];
const gatewayName = out.GatewayFunctionName;
const acceptName = out.AcceptFunctionName;
const workerName = out.WorkerFunctionName;
const ownerAuthName = out.OwnerAuthFunctionName;
const authorizerName = "ask-paige-staging-edge-authorizer";
const accountId = "915087794461";
const fnArn = (n) => `arn:aws:lambda:${region}:${accountId}:function:${n}`;
console.log(JSON.stringify({ domain, bucket, apiId, gatewayName, acceptName, workerName, ownerAuthName }));

// 2. API Gateway invoke permissions (account-scoped source, exact API).
for (const fn of [gatewayName, authorizerName]) {
  const sid = `apigw-${fn}`;
  try {
    aws(["lambda", "add-permission", "--function-name", fn, "--statement-id", sid, "--action", "lambda:InvokeFunction",
      "--principal", "apigateway.amazonaws.com", "--source-arn", `arn:aws:execute-api:${region}:${accountId}:${apiId}/*/*/*`]);
  } catch (e) {
    if (!/ResourceConflictException/.test(String(e.message))) throw e;
  }
}
try {
  aws(["lambda", "add-permission", "--function-name", authorizerName, "--statement-id", "apigw-authorizer-invoker",
    "--action", "lambda:InvokeFunction", "--principal", "apigateway.amazonaws.com",
    "--source-arn", `arn:aws:execute-api:${region}:${accountId}:${apiId}/authorizers/*`]);
} catch (e) {
  if (!/ResourceConflictException/.test(String(e.message))) throw e;
}

// 3. Authorizer + integration + route + stage (idempotent by lookup).
const authorizers = aws(["apigatewayv2", "get-authorizers", "--api-id", apiId]).Items;
let authorizerId = authorizers.find((a) => a.Name === "ask-owner-session")?.AuthorizerId;
if (!authorizerId) {
  authorizerId = aws(["apigatewayv2", "create-authorizer", "--api-id", apiId, "--name", "ask-owner-session",
    "--authorizer-type", "REQUEST", "--authorizer-payload-format-version", "2.0", "--authorizer-result-ttl-in-seconds", "0",
    "--identity-source", "$request.header.Cookie",
    "--authorizer-uri", `arn:aws:apigateway:${region}:lambda:path/2015-03-31/functions/${fnArn(authorizerName)}/invocations`]).AuthorizerId;
}
// The authorizer envelope check requires a published version (not $LATEST).
const authVersion = aws(["lambda", "publish-version", "--function-name", authorizerName]).Version;
aws(["apigatewayv2", "update-authorizer", "--api-id", apiId, "--authorizer-id", authorizerId,
  "--authorizer-type", "REQUEST", "--authorizer-payload-format-version", "2.0",
  "--authorizer-result-ttl-in-seconds", "0", "--identity-source", "$request.header.Cookie",
  "--authorizer-uri", `arn:aws:apigateway:${region}:lambda:path/2015-03-31/functions/${fnArn(authorizerName)}:${authVersion}/invocations`]);
try {
  aws(["lambda", "add-permission", "--function-name", authorizerName, "--qualifier", authVersion,
    "--statement-id", `apigw-authorizer-v${authVersion}`, "--action", "lambda:InvokeFunction",
    "--principal", "apigateway.amazonaws.com", "--source-arn", `arn:aws:execute-api:${region}:${accountId}:${apiId}/authorizers/*`]);
} catch (e) {
  if (!/ResourceConflictException/.test(String(e.message))) throw e;
}
const integrations = aws(["apigatewayv2", "get-integrations", "--api-id", apiId]).Items;
let integrationId = integrations.find((i) => i.IntegrationUri === fnArn(gatewayName))?.IntegrationId;
if (!integrationId) {
  integrationId = aws(["apigatewayv2", "create-integration", "--api-id", apiId, "--integration-type", "AWS_PROXY",
    "--integration-uri", fnArn(gatewayName), "--payload-format-version", "2.0"]).IntegrationId;
}
// The gateway envelope check requires a published version (not $LATEST).
const gwVersion = aws(["lambda", "publish-version", "--function-name", gatewayName]).Version;
aws(["apigatewayv2", "update-integration", "--api-id", apiId, "--integration-id", integrationId,
  "--integration-uri", `${fnArn(gatewayName)}:${gwVersion}`]);
try {
  aws(["lambda", "add-permission", "--function-name", gatewayName, "--qualifier", gwVersion,
    "--statement-id", `apigw-gateway-v${gwVersion}`, "--action", "lambda:InvokeFunction",
    "--principal", "apigateway.amazonaws.com", "--source-arn", `arn:aws:execute-api:${region}:${accountId}:${apiId}/*/*/*`]);
} catch (e) {
  if (!/ResourceConflictException/.test(String(e.message))) throw e;
}
const routes = aws(["apigatewayv2", "get-routes", "--api-id", apiId]).Items;
if (!routes.find((r) => r.RouteKey === "POST /api/ask/v1/commands")) {
  aws(["apigatewayv2", "create-route", "--api-id", apiId, "--route-key", "POST /api/ask/v1/commands",
    "--authorization-type", "CUSTOM", "--authorizer-id", authorizerId, "--target", `integrations/${integrationId}`]);
}
const stages = aws(["apigatewayv2", "get-stages", "--api-id", apiId]).Items;
if (!stages.find((s) => s.StageName === "$default")) {
  aws(["apigatewayv2", "create-stage", "--api-id", apiId, "--stage-name", "$default", "--auto-deploy"]);
}

// 4. Runtime origin/client alignment.
const setEnv = (name, updates) => {
  const cfg = aws(["lambda", "get-function-configuration", "--function-name", name]);
  const vars = { ...(cfg.Environment?.Variables ?? {}), ...updates };
  aws(["lambda", "update-function-configuration", "--function-name", name, "--environment", JSON.stringify({ Variables: vars })]);
};
setEnv(ownerAuthName, { ASK_OWNER_ORIGIN: origin });
setEnv(authorizerName, { ASK_OWNER_ORIGIN: origin, ASK_OWNER_FUNCTION_ARN: fnArn(authorizerName) });
setEnv(gatewayName, { ASK_CONVERSATION_API_ID: apiId, ASK_CONVERSATION_ORIGIN: origin, ASK_CONVERSATION_FUNCTION_ARN: fnArn(gatewayName), ASK_INFERENCE_FUNCTION_NAME: acceptName, ASK_OWNER_SCOPE_ORGANIZATION: process.env.STAGING_SCOPE_ORG ?? "02f4a05a-6a93-4c6c-a7f2-a78ec4c0bdc7" });
setEnv("paige-cloud-staging-ask-streaming-events", { ASK_CONVERSATION_ORIGIN: origin, ASK_OWNER_CLIENT_ID: process.env.STAGING_BROWSER_CLIENT_ID ?? "30p0nvocc7c5ojjhm49f2vce63" });

// 5. Static workspace assets (verified production sign-in page + built dist assets).
const put = (key, file, type) => aws(["s3api", "put-object", "--bucket", bucket, "--key", key, "--body", file, "--content-type", type, "--checksum-algorithm", "SHA256"]);
const staticDir = path.join(build, "static");
const mime = { ".html": "text/html; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".woff2": "font/woff2", ".png": "image/png", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8" };
for (const f of readdirSync(staticDir)) put(f, path.join(staticDir, f), mime[path.extname(f)] ?? "application/octet-stream");
const assetsDir = path.join(root, "dist", "assets");
for (const f of readdirSync(assetsDir)) put(`app/assets/${f}`, path.join(assetsDir, f), mime[path.extname(f)] ?? "application/octet-stream");
console.log(JSON.stringify({ configured: true, stagingUrl: `${origin}/app/`, signInUrl: `${origin}/account.html` }, null, 2));
