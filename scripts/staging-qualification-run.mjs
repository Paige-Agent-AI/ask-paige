/** Run the headless staging qualification with custody-held identities.
 * Credentials are read from Secrets Manager into child env only; never printed. */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const aws = (args) => {
  const r = spawnSync("aws", [...args, "--profile", "PAIGECLOUD", "--region", "us-east-2", "--output", "json"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  return JSON.parse(r.stdout);
};
const list = aws(["secretsmanager", "list-secrets"]).SecretList;
const creds = (frag) => {
  const s = list.find((x) => x.Name.includes(frag));
  if (!s) throw new Error(`secret not found: ${frag}`);
  return JSON.parse(aws(["secretsmanager", "get-secret-value", "--secret-id", s.ARN]).SecretString);
};
const a = creds("staging-ask-owner");
const b = creds("staging-ask-other");
const base = "https://dzckkyrt71wtk.cloudfront.net";
const r = spawnSync("node", [fileURLToPath(new URL("./staging-qualification.mjs", import.meta.url))], {
  encoding: "utf8",
  env: {
    ...process.env,
    STAGING_BASE_URL: base,
    STAGING_ALLOWED_ORIGINS: base,
    STAGING_EMAIL: a.email, STAGING_PASSWORD: a.password,
    STAGING_EMAIL_B: b.email, STAGING_PASSWORD_B: b.password,
    STAGING_WORKER_FUNCTION: "ask-paige-staging-edge-worker",
    AWS_PROFILE: "PAIGECLOUD",
  },
});
console.log(r.stdout);
if (r.stderr) console.error(r.stderr);
process.exit(r.status ?? 1);