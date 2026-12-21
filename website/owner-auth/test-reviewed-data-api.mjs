import { test } from "node:test";
import assert from "node:assert/strict";
import { createEnterpriseMemoryOpener } from "./enterprise-memory.mjs";
import { createReviewedDataApiClient } from "./reviewed-data-api.mjs";

const actor = "aaaaaaaa-bbbb-4ccc-8ddd-000000000001", tenant = "aaaaaaaa-bbbb-4ccc-8ddd-000000000002";
function fixture(state) {
  const seen=[];
  const tx="transaction-one", database={resourceArn:"database-test",secretArn:"role-test",database:"local"};
  const client=createReviewedDataApiClient({
    identity:{issuer:"test",subject:"ordinary-user"},deployment:{organization:tenant,project:"registry",application:"consumer",environment:"production"},
    tenant,database,
    authorizeTransaction:async request=>{
      seen.push(["authorize",request]);
      const bound=structuredClone(request);
      if (state==="wrong-tx") bound.transactionId="other";
      if (state==="wrong-tenant") bound.tenant=actor;
      if (state==="wrong-project") bound.deployment.project="foreign";
      if (state==="wrong-subject") bound.identity.subject="other";
      if (state==="wrong-operation") bound.operation="other";
      let checks=0;
      return {bound,authorized:state!=="denied",current:async()=>++checks===1 || state!=="revoked",
        confirmDisclosure:async original=>{
          seen.push(["confirm"]);
          if (state==="unreachable") throw new Error("Source unavailable");
          if (state==="replaced") original.argumentsDigest="different";
          return {bound:original,disclosureAllowed:state!=="withdrawn",state:state==="pending"?"pending":"committed"};
        }};
    },
    transport:{
      begin:async()=>{seen.push(["begin"]);return {transactionId:tx};},
      execute:async query=>{seen.push(["execute",query]);return {records:[[{stringValue:JSON.stringify({actorId:actor,tenantId:tenant})}]]};},
      commit:async()=>{seen.push(["commit"]);if(state==="lost")throw Error("Lost ACK");},
      rollback:async()=>{seen.push(["rollback"]);},
    },
  });
  return {client,seen,names:()=>seen.map(([name])=>name)};
}
test("selected Data API operation uses one transaction and bound parameters",async()=>{
  const f=fixture();
  assert.deepEqual(await f.client.getScope(),{actorId:actor,tenantId:tenant});
  assert.deepEqual(f.names(),["begin","authorize","execute","commit","confirm"]);
  const query=f.seen[2][1];
  assert.equal(query.transactionId,f.seen[1][1].transactionId);
  assert.ok(query.parameters.some(p=>p.name==="subject" && p.value.stringValue==="ordinary-user"));
  assert.ok(!query.sql.includes("ordinary-user"));
});
for (const state of ["denied","wrong-tx","wrong-tenant","wrong-project","wrong-subject","wrong-operation","revoked","lost"]) test("selected transaction closes safely: "+state,async()=>{
  const f=fixture(state);
  await assert.rejects(f.client.getScope());
  assert.deepEqual(f.names(),state==="lost"?["begin","authorize","execute","commit"]:
    state==="revoked"?["begin","authorize","execute","rollback"]:["begin","authorize","rollback"]);
});
test("unknown RPC or caller override is refused before opening any transaction",async()=>{
  const f=fixture();
  for (const name of ["toString","legacy_save","get_paige_memory"])
    await assert.rejects(f.client.rpc(name,{p_user_id:actor,p_review:{expected_actor:actor,expected_tenant:tenant}}));
  assert.deepEqual(f.names(),[]);
});
for (const state of ["pending","replaced","withdrawn","unreachable"]) test("completed database call withholds disclosure: "+state,async()=>{
  const f=fixture(state);
  await assert.rejects(f.client.getScope());
  assert.deepEqual(f.names(),["begin","authorize","execute","commit","confirm"]);
});

test("switching workspaces during an authorization read withholds the old catalog", async () => {
  let active = true;
  let catalogReads = 0;
  const open = createEnterpriseMemoryOpener({
    reviewed: {},
    resolve: async () => ({
      client: {},
      scope: { isCurrent: () => active },
      authorized: async () => { active = false; return true; },
      catalog: async () => { catalogReads++; return { scopes: [], selections: [] }; },
    }),
  });
  const port = await open({ issuer: "test", subject: "ordinary-user" });
  await assert.rejects(port.list(), /Scope unavailable/);
  assert.equal(catalogReads, 0);
});
