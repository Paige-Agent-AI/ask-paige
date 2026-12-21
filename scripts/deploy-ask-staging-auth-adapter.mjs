/** Republish the Ask auth adapter and repoint the staging authorizer (idempotent). */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
const build = process.env.ASK_STAGING_BUILD ?? path.join(process.env.TEMP ?? "/tmp", "opencode", "ask-staging-build");
const aws = (args) => {
  const r = spawnSync("aws", [...args, "--profile", "PAIGECLOUD", "--region", "us-east-2", "--output", "json"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`aws ${args.join(" ")}: ${r.stderr || r.stdout}`);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
};
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${cmd}: ${r.stderr || r.stdout}`);
  return r.stdout;
};
run("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path '${build}\\auth-adapter\\*' -DestinationPath '${build}\\auth-adapter.zip' -Force`]);
const buf = readFileSync(path.join(build, "auth-adapter.zip"));
const sha = createHash("sha256").update(buf).digest("hex");
const b64 = createHash("sha256").update(buf).digest("base64");
const ver = aws(["s3api", "put-object", "--bucket", "paige-cloud-customer-zero-artifacts-artifacts-ncciq1oiqdup", "--key", `staging-conversation/${sha}.zip`, "--body", path.join(build, "auth-adapter.zip"), "--checksum-sha256", b64]).VersionId;
aws(["lambda", "update-function-code", "--function-name", "ask-paige-staging-auth-adapter", "--s3-bucket", "paige-cloud-customer-zero-artifacts-artifacts-ncciq1oiqdup", "--s3-key", `staging-conversation/${sha}.zip`, "--s3-object-version", ver]);
await new Promise((r) => setTimeout(r, 12000));
const pv = aws(["lambda", "publish-version", "--function-name", "ask-paige-staging-auth-adapter"]).Version;
aws(["apigatewayv2", "update-authorizer", "--api-id", "lhm8ejeemk", "--authorizer-id", "2ccoxu", "--authorizer-type", "REQUEST", "--authorizer-payload-format-version", "1.0", "--authorizer-result-ttl-in-seconds", "0", "--identity-source", "$request.header.Cookie", "--authorizer-uri", `arn:aws:apigateway:us-east-2:lambda:path/2015-03-31/functions/arn:aws:lambda:us-east-2:915087794461:function:ask-paige-staging-auth-adapter:${pv}/invocations`]);
try {
  aws(["lambda", "add-permission", "--function-name", "ask-paige-staging-auth-adapter", "--qualifier", pv, "--statement-id", `apigw-adapter-v${pv}`, "--action", "lambda:InvokeFunction", "--principal", "apigateway.amazonaws.com", "--source-arn", "arn:aws:execute-api:us-east-2:915087794461:lhm8ejeemk/authorizers/*"]);
} catch (e) { if (!/ResourceConflictException/.test(String(e.message))) throw e; }
console.log(JSON.stringify({ published: pv, sha }));
