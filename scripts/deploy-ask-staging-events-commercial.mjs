/** Redeploy the staging streaming-events function with commercial (membership-based)
 * eligibility so self-registered customers receive live reply updates. Staging-only. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, cpSync, rmSync, mkdirSync } from "node:fs";
import path from "node:path";
const build = process.env.ASK_STAGING_BUILD ?? path.join(process.env.TEMP ?? "/tmp", "opencode", "ask-staging-build");
const aws = (args) => {
  const r = spawnSync("aws", [...args, "--profile", "PAIGECLOUD", "--region", "us-east-2", "--output", "json"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
};
const fn = "paige-cloud-staging-ask-streaming-events";
const pkg = path.join(build, "events-pkg");
rmSync(pkg, { recursive: true, force: true });
cpSync(path.join(build, "auth-adapter"), pkg, { recursive: true });
const evFile = path.join(pkg, "ask-events-runtime.mjs");
let src = readFileSync(evFile, "utf8");
const before = "isEligible: email => email === ownerEmail, sessionFingerprintKey,";
const after = "isEligible: env.ASK_COMMERCIAL === \"true\" ? () => true : (email => email === ownerEmail), sessionFingerprintKey,";
if (!src.includes(before)) throw new Error("events eligibility anchor not found");
src = src.replace(before, after);
writeFileSync(evFile, src);
const zip = path.join(build, "events-commercial.zip");
spawnSync("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path '${pkg}\\*' -DestinationPath '${zip}' -Force`], { encoding: "utf8" });
const buf = readFileSync(zip);
const sha = createHash("sha256").update(buf).digest("hex");
const b64 = createHash("sha256").update(buf).digest("base64");
const ver = aws(["s3api", "put-object", "--bucket", "paige-cloud-customer-zero-artifacts-artifacts-ncciq1oiqdup", "--key", `staging-conversation/${sha}.zip`, "--body", zip, "--checksum-sha256", b64]).VersionId;
const cfg = aws(["lambda", "get-function-configuration", "--function-name", fn]);
aws(["lambda", "update-function-code", "--function-name", fn, "--s3-bucket", "paige-cloud-customer-zero-artifacts-artifacts-ncciq1oiqdup", "--s3-key", `staging-conversation/${sha}.zip`, "--s3-object-version", ver]);
for (let i = 0; i < 30; i++) { const st = aws(["lambda", "get-function-configuration", "--function-name", fn, "--query", "LastUpdateStatus", "--output", "text"]); if (st === "Successful") break; await new Promise((r) => setTimeout(r, 3000)); }
const vars = { ...(cfg.Environment?.Variables ?? {}), ASK_COMMERCIAL: "true" };
aws(["lambda", "update-function-configuration", "--function-name", fn, "--environment", JSON.stringify({ Variables: vars })]);
for (let i = 0; i < 30; i++) { const st = aws(["lambda", "get-function-configuration", "--function-name", fn, "--query", "LastUpdateStatus", "--output", "text"]); if (st === "Successful") break; await new Promise((r) => setTimeout(r, 3000)); }
const pv = aws(["lambda", "publish-version", "--function-name", fn]).Version;
aws(["lambda", "update-alias", "--function-name", fn, "--name", "streaming", "--function-version", pv]);
console.log(JSON.stringify({ sha, published: pv, handler: cfg.Handler }));