/** Run a read/provision SQL statement against the isolated staging Accounts DB via
 * Data API. Usage: node scripts/staging-accounts-sql.mjs "<SQL>". Prints result rows
 * only; never prints credentials. Staging-only; no production effect. */
import { spawnSync } from "node:child_process";
const aws = (args) => {
  const r = spawnSync("aws", [...args, "--profile", "PAIGECLOUD", "--region", "us-east-2", "--output", "json"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
};
const admin = process.argv.includes("--admin");
const sql = process.argv[2];
if (!sql) { console.error("usage: node staging-accounts-sql.mjs \"<SQL>\" [--admin]"); process.exit(1); }
const resourceArn = "arn:aws:rds:us-east-2:915087794461:cluster:paige-cloud-staging-accounts";
let secretArn;
if (admin) {
  secretArn = aws(["rds", "describe-db-clusters", "--db-cluster-identifier", "paige-cloud-staging-accounts"]).DBClusters[0].MasterUserSecret.SecretArn;
} else {
  secretArn = aws(["secretsmanager", "list-secrets"]).SecretList.find((s) => s.Name === "paige-cloud/staging-runtime-login").ARN;
}
const out = aws(["rds-data", "execute-statement", "--resource-arn", resourceArn, "--secret-arn", secretArn, "--database", "paige_cloud", "--sql", sql]);
const cell = (c) => c.isNull ? null : (c.stringValue ?? c.longValue ?? c.booleanValue ?? c.doubleValue ?? JSON.stringify(c));
console.log(JSON.stringify((out.records ?? []).map((r) => r.map(cell)), null, 1));