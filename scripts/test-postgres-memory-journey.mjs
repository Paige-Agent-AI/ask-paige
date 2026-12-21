// Run only in the original Memory fixture's disposable local PostgreSQL database.
// The caller supplies the original Memory TS file and original Accounts/Registry SQL.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { createReviewedPostgresClient } from "../website/owner-auth/reviewed-postgres.mjs";
import { createReviewedContextReader } from "../website/inference/reviewed-context.mjs";

const { PGPORT, PGUSER, ASK_MEMORY_TEST_DATABASE: database, ASK_MEMORY_TEST_DATA_DIRECTORY: expectedDirectory } = process.env;
if (!/^knowledge_publish_test_[a-f0-9]{32}$/.test(database ?? "") || !expectedDirectory || !/^\d+$/.test(PGPORT ?? "") ||
    PGUSER !== "knowledge_test") throw new Error("Expected the disposable original Memory fixture");
const args = ["-X","-qAt","-h","127.0.0.1","-p", PGPORT,"-U", PGUSER,"-d",database,"-v","ON_ERROR_STOP=1"];
function query(sql, parameters = {}) {
  const variables = Object.entries(parameters).flatMap(([k,v]) => ["-v", k + "=" + v]);
  return execFileSync("psql", [...args, ...variables], { input: sql + "\n", encoding: "utf8",
    timeout: 20000, env: { ...process.env, PGOPTIONS:"", PGSERVICE:undefined, PGCLIENTENCODING:"UTF8" } }).trim();
}
assert.equal(realpathSync(query("SHOW data_directory;")), realpathSync(expectedDirectory));
const [sourcePath, cloudSql] = process.argv.slice(2);
const source = readFileSync(sourcePath);
const sha = text => createHash("sha256").update(text).digest("hex");
assert.equal(sha(source), "b261e8d88d5211075cea144a3f084ed9a2d5bed8afa9ce53c2b3197e8fe7bb4b");
const { outputText } = ts.transpileModule(source.toString(), { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } });
const reviewed = await import("data:text/javascript;base64," + Buffer.from(outputText).toString("base64"));
query("CREATE ROLE paige_cloud_account_runtime NOLOGIN;");
for (const name of ["001-accounts.sql", "002-registry.sql"]) query(readFileSync(join(cloudSql, name), "utf8"));
query(readFileSync(new URL("../website/owner-auth/sql/017-ask-customer-registration.sql", import.meta.url),"utf8"));
query("GRANT USAGE ON SCHEMA cloud_accounts TO authenticated; GRANT EXECUTE ON FUNCTION cloud_accounts.find_verified_identity(text,text), cloud_accounts.registry_list_applications(uuid,uuid,text) TO authenticated;");
const issuer = "https://identity.example.test";
const org = randomUUID(), customer = randomUUID(), other = randomUUID(), tenant = "00000000-0000-0000-0000-000000000001";
query("INSERT INTO cloud_accounts.accounts(id,identity_issuer,identity_subject,email) VALUES (:'a',:'issuer','customer-a','a@example.test'),(:'b',:'issuer','customer-b','b@example.test'); INSERT INTO cloud_accounts.organizations VALUES (:'org',:'a','Fixture organization');",{a:customer,b:other,org,issuer});
for (const [subject, actor] of [["customer-a",customer],["customer-b",other]]) {
  const assigned = query("SELECT cloud_accounts.register_ask_customer(:'issuer',:'subject',:'email',:'org','workspace','example','production');",
    {issuer,subject,email:subject+"@example.test",org});
  assert.equal(assigned, actor);
  query("INSERT INTO auth.users(id) VALUES (:'actor'); INSERT INTO public.profiles VALUES (:'actor',:'tenant'); INSERT INTO public.test_members VALUES (:'actor',:'tenant',true); INSERT INTO public.tenant_members(user_id,tenant_id,status,role) VALUES (:'actor',:'tenant','active','member');", {actor,tenant});
}
const { verifyMemoryAccountLock } = await import("./test-memory-account-lock.mjs");
await verifyMemoryAccountLock({ query, args, issuer, customer, other });
const deployment = {organization:org,project:"workspace",application:"example",environment:"production"};
const document = randomUUID();
const sourceText = "We chose a pilot because review time is limited. Start with the decision. Finish the draft on Friday.";
query("INSERT INTO public.tenant_knowledge_docs(id,tenant_id,title,content,record_state) VALUES(:'doc',:'tenant','Pilot notes',:'content','canonical');", {doc:document,tenant,content:sourceText});
const reference = { contractVersion:1, tenantId:tenant, documentId:document, revision:1, contentSha256:sha(sourceText) };
function native(actor, subject, target=deployment, mappedTenant=tenant) {
  return createReviewedPostgresClient({identity:{issuer,subject},deployment:target,tenant:mappedTenant,
    async executeSelected({sql,parameters}) {
      // Fixture-only. The host owns approved source/project selections. Each
      // call opens a new connection so JavaScript memory cannot supply the record.
      const result=query("BEGIN; SET LOCAL ROLE authenticated; SET LOCAL test.actor = :'caller';\n"+
        sql.replace(/(?<!:):([A-Za-z][A-Za-z0-9_]*)/g, ":'$1'")+"; COMMIT;",{...parameters,caller:actor});
      return result ? JSON.parse(result) : null;
    }});
}
const client = native(customer,"customer-a");
const scope = {actorId:customer,tenantId:tenant,isCurrent:()=>true};
const intent = randomUUID();
const save = (intentId,content,supersedes) => reviewed.saveReviewedPaigeMemory(client,scope,{intentId,content,
  memoryType:"decision",sourceReference:reference,sourceQuote:sourceText,...(supersedes?{supersedes}:{})});
const initial = await save(intent,"We chose a pilot because review time is limited.");
assert.equal(initial.status,"present");
const turn = {actor:customer,scope:"test-workspace",session:"a".repeat(64),chatId:randomUUID()};
const entry = { actor:customer,tenant,project:"pilot",application:"example",intent,memoryId:initial.memoryId,updatedAt:initial.updatedAt,sourceLabel:"Pilot notes" };
async function recall(selection,project="pilot",chatId=randomUUID()) {
  const next={...turn,chatId};
  return createReviewedContextReader({
    authorize:async()=>({...next,version:1,chat:chatId,tenant,application:"example",project,recall:true,temporary:false,purpose:"conversation-reply",providerContextAllowed:true,selections:[selection]}),
    current:async()=>true,inspect:(_,selectedIntent)=>reviewed.inspectReviewedPaigeMemory(native(customer,"customer-a"),scope,selectedIntent),
  })(next);
}
assert.equal((await recall(entry))[0].content,initial.content);
assert.equal((await recall(entry))[0].source,"Pilot notes");
assert.deepEqual(await recall(entry,"another"),[]);
assert.deepEqual(await native(other,"customer-b").getScope(), {actorId:other,tenantId:tenant});
const foreign = await reviewed.inspectReviewedPaigeMemory(native(other,"customer-b"),{...scope,actorId:other},intent);
assert.equal(foreign.status,"absent_at_read");
for (const bad of [native(other,"customer-a"),native(customer,"unknown"),native(customer,"customer-a",{...deployment,organization:randomUUID()}),
  native(customer,"customer-a",{...deployment,application:"other"}),native(customer,"customer-a",{...deployment,project:"other"}),
  native(customer,"customer-a",{...deployment,environment:"other"}),native(customer,"customer-a",deployment,randomUUID())])
  await assert.rejects(bad.getScope());
const replacementIntent=randomUUID();
const corrected=await save(replacementIntent,"Finish the draft on Friday.",{memoryId:initial.memoryId,updatedAt:initial.updatedAt});
assert.deepEqual(await recall(entry),[]);
const changed={...entry,intent:replacementIntent,memoryId:corrected.memoryId,updatedAt:corrected.updatedAt};
assert.equal((await recall(changed))[0].content,"Finish the draft on Friday.");
await reviewed.forgetReviewedPaigeMemory(client,scope,{memoryId:corrected.memoryId,updatedAt:corrected.updatedAt});
assert.deepEqual(await recall(changed),[]);
query("UPDATE cloud_accounts.memberships SET revoked_at=now() WHERE account_id=:'actor' AND organization_id=:'org';", {actor:customer,org});
await assert.rejects(client.getScope());
assert.equal(query("SELECT count(*) FROM public.tenant_knowledge_docs WHERE id=:'doc';",{doc:document}),"1");
console.log("PostgreSQL PASS: two registered customers, independent connections, decision and source, exact grants, cross-chat recall, correction, forgetting and revocation.");
