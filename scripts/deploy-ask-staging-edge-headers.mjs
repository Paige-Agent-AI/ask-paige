/**
 * Align the staging CloudFront distribution with the Ask edge contract:
 * injects the shared conversation edge header at the events/commands origins
 * (production pattern; value stays in protected distribution config, never in
 * reports). Idempotent. Run after deploy-ask-staging-postcreate.mjs.
 */
import { spawnSync } from "node:child_process";
const aws = (args) => {
  const r = spawnSync("aws", [...args, "--profile", "PAIGECLOUD", "--output", "json"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`aws ${args.join(" ")}: ${r.stderr || r.stdout}`);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
};
const dist = aws(["cloudfront", "list-distributions"]).DistributionList.Items.find((d) => (d.Comment ?? "").includes("ask-paige-staging-edge"));
if (!dist) throw new Error("staging distribution not found");
const cfgOut = aws(["cloudfront", "get-distribution-config", "--id", dist.Id]);
const etag = cfgOut.ETag;
const cfg = cfgOut.DistributionConfig;
const edgeList = aws(["secretsmanager", "list-secrets", "--region", "us-east-2"]).SecretList.find((s) => s.Name === "paige-cloud/staging-ask-conversation-edge");
const edge = aws(["secretsmanager", "get-secret-value", "--region", "us-east-2", "--secret-id", edgeList.ARN]).SecretString;
const edgeValue = edge.trim();
for (const origin of cfg.Origins.Items) {
  if (origin.Id === "events" || origin.Id === "commands") {
    origin.CustomHeaders = { Quantity: 2, Items: [
      { HeaderName: "x-paige-cloud-conversation-edge", HeaderValue: edgeValue },
      { HeaderName: "x-paige-cloud-hosted-origin", HeaderValue: `https://${dist.DomainName}` },
    ] };
  }
}
const res = aws(["cloudfront", "update-distribution", "--id", dist.Id, "--if-match", etag, "--distribution-config", JSON.stringify(cfg)]);
console.log(JSON.stringify({ distribution: dist.Id, status: res.Distribution.Status, edgeHeaderOrigins: ["events", "commands"] }));
