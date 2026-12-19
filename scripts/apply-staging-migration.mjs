/** Apply an additive Accounts migration to the isolated staging DB (provisioner path).
 * Usage: node scripts/apply-staging-migration.mjs <file.sql>. Staging-only. */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
const aws = (args) => {
  const r = spawnSync("aws", [...args, "--profile", "PAIGECLOUD", "--region", "us-east-2", "--output", "json"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
};
const file = process.argv[2];
const src = readFileSync(file, "utf8");
const start = src.indexOf("CREATE OR REPLACE");
const end = src.indexOf("$$;", start) + 3;
const fn = src.slice(start, end);
const revoke = src.match(/REVOKE EXECUTE[^\n]+/)?.[0];
const grant = src.match(/GRANT EXECUTE[^\n]+/)?.[0];
const statements = [fn, revoke, grant].filter(Boolean);
const admin = aws(["rds", "describe-db-clusters", "--db-cluster-identifier", "paige-cloud-staging-accounts"]).DBClusters[0].MasterUserSecret.SecretArn;
for (const s of statements) {
  aws(["rds-data", "execute-statement", "--resource-arn", "arn:aws:rds:us-east-2:915087794461:cluster:paige-cloud-staging-accounts",
    "--secret-arn", admin, "--database", "paige_cloud", "--sql", s]);
}
console.log(JSON.stringify({ applied: statements.length }));