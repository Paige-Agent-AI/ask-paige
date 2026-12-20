/** Provision a personal staging identity through the supported Accounts workflow.
 * Owner-authorized 2026-12-19 (personal experience + membership grant). Staging only.
 *
 * Modes:
 *   create <email> <displayName> <secretName>  — Cognito user + verified identity + membership + grant + secret
 *   grant  <email>                             — add membership + grant to an existing Cognito/account
 *
 * Credentials are written ONLY to Secrets Manager; never printed, never in repo/Linear.
 */
import { spawnSync } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
const aws = (args) => {
  const r = spawnSync("aws", [...args, "--profile", "PAIGECLOUD", "--region", "us-east-2", "--output", "json"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
};
const POOL = "us-east-2_jXAjAdTj5";
const ISSUER = `https://cognito-idp.us-east-2.amazonaws.com/${POOL}`;
const ORG = "02f4a05a-6a93-4c6c-a7f2-a78ec4c0bdc7";
const PROJECT = "ask-paige";
const resourceArn = "arn:aws:rds:us-east-2:915087794461:cluster:paige-cloud-staging-accounts";
const adminSecret = aws(["rds", "describe-db-clusters", "--db-cluster-identifier", "paige-cloud-staging-accounts"]).DBClusters[0].MasterUserSecret.SecretArn;
const runtimeSecret = aws(["secretsmanager", "list-secrets"]).SecretList.find((s) => s.Name === "paige-cloud/staging-runtime-login").ARN;
const sqlParams = (statement, params, admin) => aws(["rds-data", "execute-statement", "--resource-arn", resourceArn,
  "--secret-arn", admin ? adminSecret : runtimeSecret, "--database", "paige_cloud", "--sql", statement, "--parameters", JSON.stringify(params)]);
const val = (out) => out?.records?.[0]?.[0]?.stringValue ?? null;
const T = (name, s) => ({ name, value: { stringValue: s } });
const U = (name, s) => ({ name, value: { stringValue: s }, typeHint: "UUID" });

function strongPassword() {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ", lower = "abcdefghijkmnopqrstuvwxyz", digit = "23456789", symbol = "!@#$%^&*_-+=";
  const all = upper + lower + digit + symbol;
  const chars = [upper[randomInt(upper.length)], lower[randomInt(lower.length)], digit[randomInt(digit.length)], symbol[randomInt(symbol.length)]];
  while (chars.length < 24) chars.push(all[randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) { const j = randomInt(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join("");
}

const [mode, email, display, secretName] = process.argv.slice(2);
if (!mode || !email) { console.error("usage: create <email> <display> <secretName> | grant <email>"); process.exit(1); }

const soft = (args, okCodes) => {
  const r = spawnSync("aws", [...args, "--profile", "PAIGECLOUD", "--region", "us-east-2", "--output", "json"], { encoding: "utf8" });
  if (r.status === 0) return r.stdout.trim() ? JSON.parse(r.stdout) : null;
  if (okCodes.some((c) => (r.stderr || "").includes(c))) return null;
  throw new Error(r.stderr || r.stdout);
};
let sub;
if (mode === "create") {
  const password = strongPassword();
  soft(["cognito-idp", "admin-create-user", "--user-pool-id", POOL, "--username", email,
    "--user-attributes", `Name=email,Value=${email}`, "Name=email_verified,Value=true",
    "--temporary-password", password, "--message-action", "SUPPRESS"], ["UsernameExistsException"]);
  aws(["cognito-idp", "admin-set-user-password", "--user-pool-id", POOL, "--username", email, "--password", password, "--permanent"]);
  const user = aws(["cognito-idp", "admin-get-user", "--user-pool-id", POOL, "--username", email]);
  sub = user.UserAttributes.find((a) => a.Name === "sub").Value;
  // Supported verified-identity recording (runtime role).
  const rec = sqlParams("SELECT cloud_accounts.record_verified_identity(:issuer, :sub, :email)", [
    { name: "issuer", value: { stringValue: ISSUER } }, { name: "sub", value: { stringValue: sub } }, { name: "email", value: { stringValue: email } },
  ], false);
  const accountId = val(rec);
  if (display) sqlParams("SELECT cloud_accounts.update_display_name(:actor, :name)", [U("actor", accountId), T("name", display)], false);
  // Provisioner membership + project grant (owner-authorized bootstrap path).
  sqlParams("INSERT INTO cloud_accounts.memberships (organization_id, account_id, role) VALUES (:org, :actor, 'owner') ON CONFLICT (organization_id, account_id) DO NOTHING", [U("org", ORG), U("actor", accountId)], true);
  sqlParams("INSERT INTO cloud_accounts.registry_grants (organization_id, project_id, account_id, role) VALUES (:org, :project, :actor, 'owner') ON CONFLICT DO NOTHING", [U("org", ORG), T("project", PROJECT), U("actor", accountId)], true);
  const created = soft(["secretsmanager", "create-secret", "--name", secretName, "--secret-string", JSON.stringify({ email, password })], ["ResourceExistsException"]);
  if (!created) aws(["secretsmanager", "put-secret-value", "--secret-id", secretName, "--secret-string", JSON.stringify({ email, password })]);
  console.log(JSON.stringify({ mode, email, sub, accountId, secretName, passwordStored: true }));
} else if (mode === "grant") {
  const user = aws(["cognito-idp", "admin-get-user", "--user-pool-id", POOL, "--username", email]);
  sub = user.UserAttributes.find((a) => a.Name === "sub").Value;
  const accountId = val(sqlParams("SELECT cloud_accounts.find_verified_identity(:issuer, :sub)", [T("issuer", ISSUER), T("sub", sub)], false));
  if (!accountId) { console.error("no verified account for " + email); process.exit(1); }
  sqlParams("INSERT INTO cloud_accounts.memberships (organization_id, account_id, role) VALUES (:org, :actor, 'owner') ON CONFLICT (organization_id, account_id) DO NOTHING", [U("org", ORG), U("actor", accountId)], true);
  sqlParams("INSERT INTO cloud_accounts.registry_grants (organization_id, project_id, account_id, role) VALUES (:org, :project, :actor, 'owner') ON CONFLICT DO NOTHING", [U("org", ORG), T("project", PROJECT), U("actor", accountId)], true);
  console.log(JSON.stringify({ mode, email, sub, accountId, granted: true }));
} else { console.error("unknown mode"); process.exit(1); }