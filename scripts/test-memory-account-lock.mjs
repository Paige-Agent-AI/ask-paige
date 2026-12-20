// Use only inside the existing disposable PostgreSQL integration fixture.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";

export async function verifyMemoryAccountLock({ query, args, issuer, customer, other }) {
  const install = readFileSync(new URL("../website/owner-auth/sql/prepare-reviewed-memory-access.sql", import.meta.url), "utf8");
  query("BEGIN;\n" + install + "\nCOMMIT;");
  const organization = randomUUID();
  query("INSERT INTO cloud_accounts.organizations SELECT :'org', :'actor', 'Memory lock test';",
    { org: organization, actor: other });
  query("SELECT cloud_accounts.register_ask_customer(:'issuer','customer-a','customer-a@example.test',:'org','ask-paige','ask-paige','production');",
    { issuer, org: organization });
  query("INSERT INTO ask_memory_access.installation VALUES(true, :'issuer', :'org');", { issuer, org: organization });
  const lookup = "SELECT ask_memory_access.lock_registered_customer(:'issuer',:'subject',:'actor');";
  const principal = { issuer, subject: "customer-a", actor: customer };
  assert.equal(query(lookup, principal), customer);
  for (const mismatch of [{ actor: other }, { issuer: "unrecognized" }, { subject: "customer-b" }])
    assert.equal(query(lookup, { ...principal, ...mismatch }), "");
  const exposure = query("SELECT has_schema_privilege('authenticated','ask_memory_access','USAGE'), has_function_privilege('authenticated','ask_memory_access.lock_registered_customer(text,text,uuid)','EXECUTE');");
  assert.equal(exposure, "f|f");

  const bind = Object.entries(principal).flatMap(([key, value]) => ["-v", key + "=" + value]);
  const holding = spawn("psql", [...args, ...bind], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  const closed = once(holding, "exit");
  const lines = createInterface({ input: holding.stdout });
  const ready = once(lines, "line", { signal: AbortSignal.timeout(8000) });
  try {
    holding.stdin.write("BEGIN;\n" + lookup + "\n");
    assert.deepEqual(await ready, [customer]);
    assert.throws(() => query("SET lock_timeout='300ms'; UPDATE cloud_accounts.memberships SET revoked_at=now() WHERE account_id=:'actor' AND organization_id=:'org';",
      { actor: customer, org: organization }), /lock timeout/i);
  } finally {
    holding.stdin.end("ROLLBACK;\n");
    lines.close();
    await closed;
  }
  query("UPDATE cloud_accounts.memberships SET revoked_at=now() WHERE account_id=:'actor' AND organization_id=:'org';", { actor: customer, org: organization });
  assert.equal(query(lookup, principal), "");
  console.log("Account scope lock passed concurrent revocation, subsequent denial, wrong identities and closed runtime access.");
}
