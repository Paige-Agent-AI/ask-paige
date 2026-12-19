/** Server-side probe: sign in via raw http (Origin preserved), then invoke the
 * auth adapter with the real session to read the deny reason. No secrets printed. */
import { spawnSync } from "node:child_process";
import http from "node:http";
import https from "node:https";
const aws = (args) => {
  const r = spawnSync("aws", [...args, "--profile", "PAIGECLOUD", "--region", "us-east-2", "--output", "json"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  return JSON.parse(r.stdout);
};
const list = aws(["secretsmanager", "list-secrets"]).SecretList;
const arn = list.find((s) => s.Name === "paige-cloud/staging-ask-qualification-staging-ask-owner").ARN;
const creds = JSON.parse(aws(["secretsmanager", "get-secret-value", "--secret-id", arn]).SecretString);
const body = JSON.stringify({ email: creds.email, password: creds.password });
const cookie = await new Promise((resolve, reject) => {
  const req = https.request({ hostname: "dzckkyrt71wtk.cloudfront.net", path: "/api/ask-owner/auth/sign-in", method: "POST", headers: { "content-type": "application/json", origin: "https://dzckkyrt71wtk.cloudfront.net", "content-length": Buffer.byteLength(body) } }, (res) => {
    const sc = res.headers["set-cookie"] ?? [];
    const c = sc.map((x) => x.split(";")[0]).find((x) => x.startsWith("__Host-ask-owner-session="));
    res.resume();
    resolve(c ?? "");
  });
  req.on("error", reject);
  req.end(body);
});
if (!cookie) { console.log(JSON.stringify({ signin: "no cookie" })); process.exit(1); }
const edgeArn = list.find((s) => s.Name === "paige-cloud/staging-ask-conversation-edge").ARN;
const edgeKey = aws(["secretsmanager", "get-secret-value", "--secret-id", edgeArn]).SecretString.trim();
const event = {
  type: "REQUEST", version: "1.0",
  routeKey: "POST /api/ask/v1/commands", rawPath: "/api/ask/v1/commands", rawQueryString: "",
  routeArn: "arn:aws:execute-api:us-east-2:915087794461:lhm8ejeemk/$default/POST/api/ask/v1/commands",
  headers: { cookie, origin: "https://dzckkyrt71wtk.cloudfront.net", "x-paige-cloud-hosted-origin": "https://dzckkyrt71wtk.cloudfront.net", "x-paige-cloud-conversation-edge": edgeKey },
  cookies: [cookie],
  requestContext: { apiId: "lhm8ejeemk", domainName: "lhm8ejeemk.execute-api.us-east-2.amazonaws.com", stage: "$default", routeKey: "POST /api/ask/v1/commands", http: { method: "POST", path: "/api/ask/v1/commands" } },
  body: JSON.stringify({ command: "ask_status" }),
};
import { writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
const evPath = path.join(tmpdir(), "ask-probe-event.json");
const outPath = path.join(tmpdir(), "ask-probe-out.json");
writeFileSync(evPath, JSON.stringify(event));
const out = spawnSync("aws", ["lambda", "invoke", "--profile", "PAIGECLOUD", "--region", "us-east-2", "--function-name", "arn:aws:lambda:us-east-2:915087794461:function:ask-paige-staging-auth-adapter:3", "--payload", "fileb://" + evPath, outPath, "--output", "json"], { encoding: "utf8" });
const res = JSON.parse(readFileSync(outPath, "utf8"));
console.log(JSON.stringify({ effect: res.policyDocument?.Statement?.[0]?.Effect, denyReason: res.context?.denyReason ?? null, principal: res.principalId }));
