/** Rebuild and redeploy the Ask staging inference package (accept + worker).
 * Idempotent; polls until both code updates report Successful. No secrets printed. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, cpSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
const root = path.resolve(new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const build = process.env.ASK_STAGING_BUILD ?? path.join(process.env.TEMP ?? "/tmp", "opencode", "ask-staging-build");
const cloud = process.env.PAIGE_CLOUD_CANONICAL ?? "C:\\Users\\tonig\\.codex\\worktrees\\ask-hosted-integration\\canonical-paige-cloud";
const aws = (args) => {
  const r = spawnSync("aws", [...args, "--profile", "PAIGECLOUD", "--region", "us-east-2", "--output", "json"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`aws ${args.join(" ")}: ${r.stderr || r.stdout}`);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
};
const pkg = path.join(build, "ask-inf-pkg");
rmSync(pkg, { recursive: true, force: true });
mkdirSync(path.join(pkg, "cloud-adapter"), { recursive: true });
for (const f of ["aws.mjs", "handler.mjs", "worker.mjs", "service.mjs", "diagnostics.mjs", "persona.mjs", "reviewed-context.mjs", "events.mjs", "lambda.mjs", "store.mjs"]) {
  cpSync(path.join(root, "website", "inference", f), path.join(pkg, f));
}
for (const f of ["ask-conversation-store.mjs", "ask-conversation-store-aws.mjs"]) {
  cpSync(path.join(cloud, "owner-view", "aws-accounts", f), path.join(pkg, "cloud-adapter", f));
}
cpSync(path.join(build, "owner-auth-pkg", "node_modules"), path.join(pkg, "node_modules"), { recursive: true });
cpSync(path.join(build, "owner-auth-pkg", "package.json"), path.join(pkg, "package.json"));
cpSync(path.join(build, "owner-auth-pkg", "package-lock.json"), path.join(pkg, "package-lock.json"));
const zip = path.join(build, "ask-inference.zip");
const z = spawnSync("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path '${pkg}\\*' -DestinationPath '${zip}' -Force`], { encoding: "utf8" });
if (z.status !== 0) throw new Error(z.stderr || z.stdout);
const buf = readFileSync(zip);
const sha = createHash("sha256").update(buf).digest("hex");
const b64 = createHash("sha256").update(buf).digest("base64");
const ver = aws(["s3api", "put-object", "--bucket", "paige-cloud-customer-zero-artifacts-artifacts-ncciq1oiqdup", "--key", `staging-conversation/${sha}.zip`, "--body", zip, "--checksum-sha256", b64]).VersionId;
const fns = ["ask-paige-staging-edge-accept", "ask-paige-staging-edge-worker"];
for (const fn of fns) {
  aws(["lambda", "update-function-code", "--function-name", fn, "--s3-bucket", "paige-cloud-customer-zero-artifacts-artifacts-ncciq1oiqdup", "--s3-key", `staging-conversation/${sha}.zip`, "--s3-object-version", ver]);
}
for (const fn of fns) {
  for (let i = 0; i < 30; i++) {
    const st = aws(["lambda", "get-function-configuration", "--function-name", fn, "--query", "LastUpdateStatus", "--output", "text"]);
    if (st === "Successful") break;
    if (st === "Failed") throw new Error(`${fn} code update failed`);
    await new Promise((r) => setTimeout(r, 4000));
  }
}
console.log(JSON.stringify({ sha, versionId: ver, functions: fns }));