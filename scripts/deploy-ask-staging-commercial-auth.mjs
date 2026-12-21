/** Deploy the commercial self-service auth to the STAGING owner-auth function and
 * publish the full-lifecycle account page. Staging-only; production via candidate/assurance. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, cpSync, mkdirSync, rmSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const build = process.env.ASK_STAGING_BUILD ?? path.join(process.env.TEMP ?? "/tmp", "opencode", "ask-staging-build");
const aws = (args) => {
  const r = spawnSync("aws", [...args, "--profile", "PAIGECLOUD", "--region", "us-east-2", "--output", "json"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
};
const pkg = path.join(build, "commercial-auth-pkg");
rmSync(pkg, { recursive: true, force: true });
mkdirSync(pkg, { recursive: true });
for (const f of ["service.mjs", "commercial.mjs", "memory.mjs", "enterprise-memory.mjs", "reviewed-postgres.mjs", "reviewed-data-api.mjs", "commercial-aws.mjs", "aws.mjs", "workspace.html", "workspace-return.mjs"]) {
  cpSync(path.join(root, "website", "owner-auth", f), path.join(pkg, f));
}
cpSync(path.join(root, "website", "owner-auth", "voice"), path.join(pkg, "voice"), { recursive: true });
cpSync(path.join(build, "owner-auth-pkg", "node_modules"), path.join(pkg, "node_modules"), { recursive: true });
for (const scope of ["@aws-sdk", "@smithy"]) {
  const src = path.join(build, "ask-inf-pkg", "node_modules", scope);
  if (existsSync(src)) cpSync(src, path.join(pkg, "node_modules", scope), { recursive: true, force: true });
}
cpSync(path.join(build, "owner-auth-pkg", "package.json"), path.join(pkg, "package.json"));
const zip = path.join(build, "commercial-auth.zip");
spawnSync("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path '${pkg}\\*' -DestinationPath '${zip}' -Force`], { encoding: "utf8" });
const buf = readFileSync(zip);
const sha = createHash("sha256").update(buf).digest("hex");
const b64 = createHash("sha256").update(buf).digest("base64");
const ver = aws(["s3api", "put-object", "--bucket", "paige-cloud-customer-zero-artifacts-artifacts-ncciq1oiqdup", "--key", `staging-conversation/${sha}.zip`, "--body", zip, "--checksum-sha256", b64]).VersionId;
const fn = "ask-paige-staging-edge-owner-auth";
aws(["lambda", "update-function-code", "--function-name", fn, "--s3-bucket", "paige-cloud-customer-zero-artifacts-artifacts-ncciq1oiqdup", "--s3-key", `staging-conversation/${sha}.zip`, "--s3-object-version", ver]);
for (let i = 0; i < 30; i++) {
  const st = aws(["lambda", "get-function-configuration", "--function-name", fn, "--query", "LastUpdateStatus", "--output", "text"]);
  if (st === "Successful") break;
  await new Promise((r) => setTimeout(r, 3000));
}
const cfg = aws(["lambda", "get-function-configuration", "--function-name", fn]);
const vars = { ...(cfg.Environment?.Variables ?? {}) };
const dbSecret = aws(["secretsmanager", "list-secrets"]).SecretList.find((s) => s.Name === "paige-cloud/staging-runtime-login").ARN;
Object.assign(vars, {
  CLOUD_DB_CLUSTER_ARN: "arn:aws:rds:us-east-2:915087794461:cluster:paige-cloud-staging-accounts",
  CLOUD_DB_RUNTIME_SECRET_ARN: dbSecret, CLOUD_DB_NAME: "paige_cloud",
  ASK_SCOPE_ORG: "02f4a05a-6a93-4c6c-a7f2-a78ec4c0bdc7", ASK_SCOPE_PROJECT: "ask-paige", ASK_SCOPE_APPLICATION: "ask-paige", ASK_SCOPE_ENVIRONMENT: "production",
});
aws(["lambda", "update-function-configuration", "--function-name", fn, "--handler", "commercial-aws.handler", "--environment", JSON.stringify({ Variables: vars })]);
// Publish the full-lifecycle account page to the staging site.
const stack = aws(["cloudformation", "describe-stacks", "--stack-name", "ask-paige-staging-edge"]).Stacks[0];
const out = Object.fromEntries(stack.Outputs.map((o) => [o.OutputKey, o.OutputValue]));
aws(["s3api", "put-object", "--bucket", out.SiteBucketName, "--key", "account.html", "--body", path.join(root, "website", "pages", "account-commercial.html"), "--content-type", "text/html; charset=utf-8", "--checksum-algorithm", "SHA256"]);
const dist = aws(["cloudfront", "list-distributions"]).DistributionList.Items.find((d) => d.DomainName === out.StagingDomain);
if (dist) aws(["cloudfront", "create-invalidation", "--distribution-id", dist.Id, "--paths", "/account.html"]);
console.log(JSON.stringify({ sha, handler: "commercial-aws.handler", accountPage: true }));
