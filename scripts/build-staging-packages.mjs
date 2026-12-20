/**
 * Build the staging deployment packages for the integrated hosted conversation
 * (Ask inference roles + Cloud conversation/events roles). Local tooling only:
 * produces ZIPs + checksums in the session temp dir and prints the exact
 * `aws s3api put-object` commands for the approved artifact bucket. No AWS
 * mutation happens here; upload/deploy are separate, authority-gated steps.
 *
 * Run: node scripts/build-staging-packages.mjs
 * Env: CLOUD_REPO (default isolated integration worktree), ASK_STAGING_BUILD dir.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cloudRepo = process.env.CLOUD_REPO ?? "C:\\Users\\tonig\\.codex\\worktrees\\ask-hosted-integration\\canonical-paige-cloud";
const build = process.env.ASK_STAGING_BUILD ?? path.join(process.env.TEMP ?? "/tmp", "opencode", "ask-staging-build");
const cloudAccounts = path.join(cloudRepo, "owner-view", "aws-accounts");
const run = (cmd, args) => {
  const exe = process.platform === "win32" && cmd === "npm" ? "npm.cmd" : cmd;
  const r = spawnSync(exe, args, { encoding: "utf8", shell: process.platform === "win32" && cmd === "npm" });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed: ${r.stderr || r.stdout}`);
  return r.stdout;
};
mkdirSync(build, { recursive: true });

// --- Ask inference package (accept + worker over the Cloud adapter) ---
const askDir = path.join(build, "ask-inference");
mkdirSync(path.join(askDir, "cloud-adapter"), { recursive: true });
for (const f of ["aws.mjs", "handler.mjs", "worker.mjs", "service.mjs", "diagnostics.mjs", "persona.mjs", "reviewed-context.mjs", "events.mjs", "lambda.mjs"]) {
  cpSync(path.join(root, "website", "inference", f), path.join(askDir, f));
}
for (const f of ["ask-conversation-store.mjs", "ask-conversation-store-aws.mjs"]) {
  cpSync(path.join(cloudAccounts, f), path.join(askDir, "cloud-adapter", f));
}
writeFileSync(path.join(askDir, "package.json"), JSON.stringify({
  name: "ask-inference-staging", private: true, type: "module",
  dependencies: {
    "@aws-sdk/client-lambda": "3.1178.0",
    "@aws-sdk/client-secrets-manager": "3.1178.0",
    "@aws-sdk/client-rds-data": "3.1178.0",
  },
}, null, 2));
run("npm", ["install", "--prefix", askDir, "--no-audit", "--no-fund"]);

// --- Cloud conversation + events package (all entries, lockfile deps) ---
const cloudDir = path.join(build, "cloud-conversation");
mkdirSync(cloudDir, { recursive: true });
for (const f of ["ask-conversation-runtime.mjs", "ask-gateway.mjs", "ask-events-runtime.mjs", "ask-owner-authorizer.mjs",
  "ask-owner-session.mjs", "cognito-sign-in.mjs", "production-conversation-subject.mjs",
  "ask-conversation-store.mjs", "ask-conversation-store-aws.mjs", "runtime.mjs", "handler.mjs",
  "package.json", "package-lock.json"]) {
  if (existsSync(path.join(cloudAccounts, f))) cpSync(path.join(cloudAccounts, f), path.join(cloudDir, f));
}
cpSync(path.join(cloudAccounts, "node_modules"), path.join(cloudDir, "node_modules"), { recursive: true });

// --- ZIP + checksums + content verification + history preservation ---
const shaOf = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const report = [];
const history = path.join(build, "history");
mkdirSync(history, { recursive: true });
for (const [name, dir] of [["ask-inference", askDir], ["cloud-conversation", cloudDir]]) {
  const zip = path.join(build, `${name}.zip`);
  if (existsSync(zip)) {
    const oldSha = shaOf(zip);
    const preserved = path.join(history, `${name}-${oldSha}.zip`);
    if (!existsSync(preserved)) cpSync(zip, preserved); // preserve prior artifacts for rollback
  }
  if (existsSync(zip)) run("powershell", ["-NoProfile", "-Command", `Remove-Item '${zip}'`]);
  run("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path '${dir}\\*' -DestinationPath '${zip}'`]);
  const buf = readFileSync(zip);
  const sha = createHash("sha256").update(buf).digest("hex");
  const b64 = createHash("sha256").update(buf).digest("base64");
  const entries = readdirSync(dir).filter((f) => f !== "node_modules");
  const adapterFile = name === "ask-inference" ? path.join(dir, "cloud-adapter", "ask-conversation-store.mjs") : path.join(dir, "ask-conversation-store.mjs");
  const sdk = (pkg) => {
    const p = path.join(dir, "node_modules", pkg, "package.json");
    return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")).version : null;
  };
  report.push({
    name, zip, bytes: buf.length, sha256: sha, checksumBase64: b64,
    artifactKey: `staging-conversation/${sha}.zip`,
    contents: entries,
    adapterSha256: shaOf(adapterFile),
    sdkVersions: { lambda: sdk("@aws-sdk/client-lambda"), rdsData: sdk("@aws-sdk/client-rds-data"), secrets: sdk("@aws-sdk/client-secrets-manager"), cognito: sdk("@aws-sdk/client-cognito-identity-provider"), jwtVerify: sdk("aws-jwt-verify") },
    nodeModulePackages: existsSync(path.join(dir, "node_modules")) ? readdirSync(path.join(dir, "node_modules")).filter((d) => !d.startsWith(".")).length : 0,
  });
}
const askAdapter = report.find((r) => r.name === "ask-inference").adapterSha256;
const cloudAdapter = report.find((r) => r.name === "cloud-conversation").adapterSha256;
console.log(JSON.stringify({
  build, cloudRevision: run("git", ["-C", cloudRepo, "rev-parse", "HEAD"]).trim(),
  askRevision: run("git", ["-C", root, "rev-parse", "HEAD"]).trim(),
  compatible: askAdapter === cloudAdapter,
  packages: report,
  preservedHistory: readdirSync(history),
  uploadCommands: report.map((p) => `aws s3api put-object --profile PAIGECLOUD --region us-east-2 --bucket <ArtifactBucket> --key ${p.artifactKey} --body "${p.zip}" --checksum-sha256 ${p.checksumBase64}`),
}, null, 2));
