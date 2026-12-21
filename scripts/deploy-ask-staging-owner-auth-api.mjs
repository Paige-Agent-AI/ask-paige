/**
 * Switch the staging distribution's owner-auth origin from the Lambda function
 * URL (OAC POST signing proved unreliable for sign-in POSTs) to the supported
 * API Gateway HTTP API proxy pattern (API fr3shwi19d, ANY /{proxy+}).
 * Idempotent. Run after the owner-auth API exists.
 */
import { spawnSync } from "node:child_process";
const aws = (args) => {
  const r = spawnSync("aws", [...args, "--profile", "PAIGECLOUD", "--output", "json"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`aws ${args.join(" ")}: ${r.stderr || r.stdout}`);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
};
const apiId = process.env.OWNER_AUTH_API_ID ?? "fr3shwi19d";
const dist = aws(["cloudfront", "list-distributions"]).DistributionList.Items.find((d) => (d.Comment ?? "").includes("ask-paige-staging-edge"));
const cfgOut = aws(["cloudfront", "get-distribution-config", "--id", dist.Id]);
const cfg = cfgOut.DistributionConfig;
const oa = cfg.Origins.Items.find((o) => o.Id === "owner-auth");
oa.DomainName = `${apiId}.execute-api.us-east-2.amazonaws.com`;
delete oa.OriginAccessControlId;
oa.CustomOriginConfig = { OriginProtocolPolicy: "https-only", OriginSslProtocols: { Quantity: 1, Items: ["TLSv1.2"] }, HTTPSPort: 443, HTTPPort: 80, OriginReadTimeout: 30, OriginKeepaliveTimeout: 5 };
oa.CustomHeaders = { Quantity: 0 };
cfg.DefaultCacheBehavior.TargetOriginId = "owner-auth";
for (const b of cfg.CacheBehaviors.Items) {
  if (b.PathPattern === "/app/*" || b.PathPattern === "/api/ask-owner/*") b.TargetOriginId = "owner-auth";
}
const res = aws(["cloudfront", "update-distribution", "--id", dist.Id, "--if-match", cfgOut.ETag, "--distribution-config", JSON.stringify(cfg)]);
console.log(JSON.stringify({ distribution: dist.Id, status: res.Distribution.Status, ownerAuthOrigin: oa.DomainName }));
