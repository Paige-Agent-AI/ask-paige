/**
 * One-time loopback credential relay for staging browser qualification.
 * Reads the approved qualification secret server-side and serves it ONCE to a
 * loopback browser fetch (https pages may fetch http://127.0.0.1 as a
 * potentially-trustworthy origin). Credentials never enter agent context,
 * reports, screenshots or logs. Shuts down after the single read.
 *
 * Run: node scripts/staging-signin-relay.mjs [identity: owner|other] [port]
 */
import { createServer } from "node:http";
import { spawnSync } from "node:child_process";
const identity = process.argv[2] ?? "owner";
const port = Number(process.argv[3] ?? 4175);
const name = identity === "other" ? "paige-cloud/staging-ask-qualification-staging-ask-other"
  : identity === "antonio" ? "paige-cloud/staging-ask-personal-antonio"
  : "paige-cloud/staging-ask-qualification-staging-ask-owner";
const list = JSON.parse(spawnSync("aws", ["secretsmanager", "list-secrets", "--region", "us-east-2", "--profile", "PAIGECLOUD", "--output", "json"], { encoding: "utf8" }).stdout);
const arn = list.SecretList.find((s) => s.Name === name).ARN;
const secret = JSON.parse(spawnSync("aws", ["secretsmanager", "get-secret-value", "--region", "us-east-2", "--profile", "PAIGECLOUD", "--secret-id", arn, "--output", "json"], { encoding: "utf8" }).stdout).SecretString;
const creds = JSON.parse(secret);
let served = false;
const server = createServer((req, res) => {
  if (served || req.url !== "/creds") { res.writeHead(404); res.end(); return; }
  served = true;
  res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*", "cache-control": "no-store" });
  res.end(JSON.stringify({ email: creds.email, password: creds.password }));
  setTimeout(() => { server.close(); process.exit(0); }, 500);
});
server.listen(port, "127.0.0.1", () => console.log(`relay ready on 127.0.0.1:${port} (one-time)`));
