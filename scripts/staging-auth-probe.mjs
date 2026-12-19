/**
 * Server-side authenticated staging probe. Reads the qualification secret and
 * signs in over HTTPS, keeping the session cookie inside this process only.
 * Reports statuses (never credentials/cookies) for: commands via CloudFront,
 * commands direct to the API, and the events stream first frames.
 */
import { spawnSync } from "node:child_process";
const aws = (args) => {
  const r = spawnSync("aws", [...args, "--profile", "PAIGECLOUD", "--region", "us-east-2", "--output", "json"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  return JSON.parse(r.stdout);
};
const list = aws(["secretsmanager", "list-secrets"]).SecretList;
const arn = list.find((s) => s.Name === "paige-cloud/staging-ask-qualification-staging-ask-owner").ARN;
const creds = JSON.parse(aws(["secretsmanager", "get-secret-value", "--secret-id", arn]).SecretString);
const base = "https://dzckkyrt71wtk.cloudfront.net";
const signin = await fetch(`${base}/api/ask-owner/auth/sign-in`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ email: creds.email, password: creds.password }), redirect: "manual" });
const setCookie = signin.headers.get("set-cookie") ?? "";
const cookie = setCookie.split(",").map((c) => c.split(";")[0].trim()).filter((c) => c.startsWith("__Host-ask-owner-session=")).join("; ");
const out = { signin: signin.status, cookieCaptured: Boolean(cookie) };
const cmd = (url) => fetch(url, { method: "POST", headers: { "content-type": "application/json", cookie, origin: base }, body: JSON.stringify({ command: "ask_status" }) }).then(async (r) => ({ s: r.status, b: (await r.text()).slice(0, 160) }));
out.viaCloudFront = await cmd(`${base}/api/ask/v1/commands`);
out.directApi = await cmd("https://lhm8ejeemk.execute-api.us-east-2.amazonaws.com/api/ask/v1/commands");
const ev = await fetch(`${base}/api/ask/v1/events?chat_id=00000000-0000-4000-8000-000000000000&intent_id=00000000-0000-4000-8000-000000000000`, { headers: { cookie } });
out.events = { s: ev.status, b: (await ev.text()).slice(0, 160) };
console.log(JSON.stringify(out, null, 1));
