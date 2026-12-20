/** Deploy the built hosted workspace assets to the authorized staging site bucket
 * and invalidate CloudFront. Staging only; never touches production. No secrets. */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const aws = (args) => {
  const r = spawnSync("aws", [...args, "--profile", "PAIGECLOUD", "--region", "us-east-2", "--output", "json"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`aws ${args.join(" ")}: ${r.stderr || r.stdout}`);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
};
const stack = aws(["cloudformation", "describe-stacks", "--stack-name", "ask-paige-staging-edge"]).Stacks[0];
const out = Object.fromEntries(stack.Outputs.map((o) => [o.OutputKey, o.OutputValue]));
const bucket = out.SiteBucketName;
const domain = out.StagingDomain;
const dist = aws(["cloudfront", "list-distributions"]).DistributionList.Items.find((d) => d.DomainName === domain);
const mime = { ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml", ".html": "text/html; charset=utf-8" };
const assetsDir = path.join(root, "dist", "assets");
const keys = [];
for (const f of readdirSync(assetsDir)) {
  const key = `app/assets/${f}`;
  aws(["s3api", "put-object", "--bucket", bucket, "--key", key, "--body", path.join(assetsDir, f), "--content-type", mime[path.extname(f)] ?? "application/octet-stream", "--checksum-algorithm", "SHA256"]);
  keys.push(`/${key}`);
}
if (dist) {
  aws(["cloudfront", "create-invalidation", "--distribution-id", dist.Id, "--paths", "/app/assets/*", "/app/"]);
}
console.log(JSON.stringify({ bucket, distribution: dist?.Id ?? null, uploaded: keys, url: `https://${domain}/app/` }));