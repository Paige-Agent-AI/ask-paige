// Run against the original enterprise source retained in its owning checkout.
// Pass the path to paige-memory-review-service.ts. No network, credentials or model calls.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import { createReviewedContextReader } from "../website/inference/reviewed-context.mjs";
const path = process.argv[2];
if (!path) throw new Error("Pass the pinned enterprise reviewed Memory source file.");
const bytes = await readFile(path);
assert.equal(createHash("sha256").update(bytes).digest("hex"), "b261e8d88d5211075cea144a3f084ed9a2d5bed8afa9ce53c2b3197e8fe7bb4b");
const { outputText } = ts.transpileModule(bytes.toString(), { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022,
} });
const { saveReviewedPaigeMemory: save, inspectReviewedPaigeMemory: inspect,
  forgetReviewedPaigeMemory: forget } = await import("data:text/javascript;base64," + Buffer.from(outputText).toString("base64"));

// This double replaces only the enterprise RPC server. Authority and projection
// checks in the imported enterprise and Ask consumers execute unmodified.
const actor = crypto.randomUUID(), tenant = crypto.randomUUID(), chatId = crypto.randomUUID();
const scope = { actorId: actor, tenantId: tenant, isCurrent: () => true };
const rows = new Map();
let seq = 0;
const calls = [];
const client = {
  getScope: async () => scope,
  async rpc(name, args) {
    calls.push(name);
    const review = args.p_review;
    assert.equal(review.expected_actor, actor);
    assert.equal(review.expected_tenant, tenant);
    const selected = rows.get(review.memory_id) ??
      [...rows.values()].find(row => row.metadata.reviewed_save.intent_id === review.intent_id);
    if (name === "record_paige_memory") {
      if (review.supersedes) {
        const old = rows.get(review.supersedes.memory_id);
        assert.equal(old.updated_at, review.supersedes.updated_at);
        old.is_active = false;
      }
      const id = crypto.randomUUID(), stamp = new Date(1800000000000 + ++seq).toISOString();
      rows.set(id, { id, content: args.p_content, memory_type: args.p_memory_type, created_at: stamp, updated_at: stamp,
        source_thread_id: null, is_active: true, metadata: { confirmation_state: "confirmed", confirmed_by: actor,
        confirmed_at: stamp, audience: "owner_personal", reviewed_request_sha256: "c".repeat(64), reviewed_save: review } });
      return { data: id, error: null };
    }
    if (name === "forget_paige_memory") {
      assert.equal(selected.updated_at, review.expected_updated_at);
      selected.is_active = false;
      return { data: { status: "retired", memory_id: selected.id, verified_readback: true,
        replayed: false, effect: "retired_now" }, error: null };
    }
    assert.equal(name, "get_paige_memory");
    let data = { tenant_id: tenant, status: "absent", eligible_for_context: false };
    if (selected) data = selected.is_active ? { tenant_id: tenant, status: "present", source_state: "current",
      eligible_for_context: true, memory: selected } : { tenant_id: tenant, status: "retired", eligible_for_context: false,
      memory: { id: selected.id, is_active: false, content: null, updated_at: selected.updated_at,
        metadata: { confirmation_state: "retired" } } };
    return { data, error: null };
  },
};
const turn = { actor, scope: "fixture-scope", session: "a".repeat(64), chatId };
function consumer(app, entry, project = "pilot") {
  return createReviewedContextReader({
    authorize: async () => ({ version: 1, actor, tenant, scope: turn.scope, chat: chatId,
      purpose: "conversation-reply", providerContextAllowed: true, session: turn.session,
      recall: true, temporary: false, application: app, project, selections: [entry] }),
    inspect: (_, intent) => inspect(client, scope, intent), current: async () => true,
  })(turn);
}
async function remember(content, supersedes) {
  const intentId = crypto.randomUUID();
  const result = await save(client, scope, { intentId, content, memoryType: "preference",
    sourceReference: { contractVersion: 1, tenantId: tenant, documentId: crypto.randomUUID(), revision: 1,
      contentSha256: createHash("sha256").update(content).digest("hex") },
    sourceQuote: content, ...(supersedes ? { supersedes } : {}) });
  return { intent: intentId, memoryId: result.memoryId, updatedAt: result.updatedAt,
    actor, tenant, application: "product-one", project: "pilot" };
}
const first = await remember("Begin with the decision.");
assert.equal((await consumer("product-one", first))[0].content, "Begin with the decision.");
const atFence = calls.length;
assert.deepEqual(await consumer("product-two", first), []);
assert.deepEqual(await consumer("product-one", first, "other-project"), []);
assert.equal(calls.length, atFence);
const second = await remember("Lead with one question.", { memoryId: first.memoryId, updatedAt: first.updatedAt });
assert.deepEqual(await consumer("product-one", first), []);
assert.equal((await consumer("product-one", second))[0].content, "Lead with one question.");
const consentedSecondConsumer = { ...second, application: "product-two" };
assert.equal((await consumer("product-two", consentedSecondConsumer))[0].content, "Lead with one question.");
await forget(client, scope, { memoryId: second.memoryId, updatedAt: second.updatedAt });
assert.deepEqual(await consumer("product-one", second), []);
assert.deepEqual(await consumer("product-two", consentedSecondConsumer), []);
console.log("Pinned enterprise + product consumer passed save, source inspection, correction, project and app isolation, separate fixture consent, retirement.");

// Exercise the product-facing management boundary against the unchanged enterprise
// writer and inspector. The test catalog stands in for authorized Knowledge sources.
const { createEnterpriseMemoryOpener } = await import("../website/owner-auth/enterprise-memory.mjs");
const { manageMemory } = await import("../website/owner-auth/memory.mjs");
const sourceBindings = new Map();
const retirementBindings = new Map();
let onReservation;
const openMemory = createEnterpriseMemoryOpener({
  reviewed: { inspectReviewedPaigeMemory: inspect, saveReviewedPaigeMemory: save, forgetReviewedPaigeMemory: forget },
  resolve: async ({ issuer, subject }) => issuer !== "fixture" || subject !== actor ? null : {
    scope, client, authorized: async () => true,
    catalog: async () => ({ scopes: [{ id: "pilot", label: "Pilot" }], selections:
      [...rows.values()].filter(row => row.is_active && sourceBindings.has(row.metadata.reviewed_save.intent_id)).map(row => {
        const intent = row.metadata.reviewed_save.intent_id, source = sourceBindings.get(intent);
        return { id: row.id, updatedAt: row.updated_at, intent, documentId: source.reference.documentId,
          scope: source.scope, source: "Pilot notes", application: "Fixture", reason: "Explicit save" };
      }) }),
    async reserveRetirement(reference) {
      const existing = retirementBindings.get(reference.intent);
      if (existing) {
        for (const [key, value] of Object.entries(reference)) assert.equal(existing[key], value);
        return "existing";
      }
      const selected = rows.get(reference.target);
      assert.ok(selected.is_active);
      assert.equal(selected.updated_at, reference.previous);
      assert.equal(selected.metadata.reviewed_save.intent_id, reference.originalIntent);
      assert.equal(sourceBindings.get(reference.originalIntent).scope, reference.scope);
      retirementBindings.set(reference.intent, { ...reference, selectionVerified: true });
      if (onReservation) await onReservation();
      return "fresh";
    },
    lookupOperation: async intent => {
      if (retirementBindings.has(intent)) return retirementBindings.get(intent);
      const source = sourceBindings.get(intent);
      if (!source) return null;
      return { intent, scope: source.scope, documentId: source.reference.documentId,
        action: source.previous ? "correct" : "save", target: source.previous?.id, previous: source.previous?.updatedAt };
    },
    prepareSource: async input => {
      if (sourceBindings.has(input.intent)) return sourceBindings.get(input.intent);
      const prepared = { ...input, quote: input.content, memoryType: input.kind ?? "preference",
        reference: { contractVersion: 1, tenantId: tenant, documentId: crypto.randomUUID(), revision: 1,
          contentSha256: createHash("sha256").update(input.content).digest("hex") } };
      sourceBindings.set(input.intent, prepared);
      return prepared;
    },
  },
});
const manage = input => manageMemory({ input: { version: 1, ...input }, account: "account-one",
  expectedAccount: "account-one", subject: actor, issuer: "fixture", openMemory });
const managedIntent = crypto.randomUUID();
const response = await manage({ action: "save", content: "Scope this to Pilot.", scope: "pilot", intent: managedIntent });
const reconciliation = await manage({ action: "reconcile", intent: managedIntent, scope: "pilot", operation: "save" });
assert.equal(reconciliation.statusCode, 200);
assert.equal(JSON.parse(reconciliation.body).settledIntent, managedIntent);
assert.equal(response.statusCode, 200);
const item = JSON.parse(response.body).items[0];
const correctedIntent = crypto.randomUUID();
const correction = await manage({ action: "correct", id: item.id, updatedAt: item.updatedAt, intent: correctedIntent, content: "Update the pilot." });
const lookup = { action: "reconcile", intent: correctedIntent, scope: "pilot", operation: "correct", id: item.id, updatedAt: item.updatedAt };
assert.equal((await manage(lookup)).statusCode, 200);
assert.equal((await manage({ ...lookup, id: crypto.randomUUID() })).statusCode, 202);
assert.equal(correction.statusCode, 200);
const replacement = JSON.parse(correction.body).items[0];
assert.notEqual(replacement.id, item.id);
assert.equal(replacement.content, "Update the pilot.");
const retirement = { action: "forget", id: replacement.id, updatedAt: replacement.updatedAt,
  intent: crypto.randomUUID(), scope: "pilot" };
const recover = { ...retirement, action: "reconcile", operation: "forget" };
const retirements = () => calls.filter(name => name === "forget_paige_memory").length;
const countBefore = retirements();
onReservation = async () => {
  assert.equal((await manage(recover)).statusCode, 202);
  assert.equal(retirements(), countBefore);
};
await manage(retirement); // Original response never reaches the customer.
for (let attempt = 0; attempt < 2; attempt++) {
  const recovered = await manage(recover);
  assert.equal(recovered.statusCode, 200);
  assert.equal(JSON.parse(recovered.body).settledIntent, retirement.intent);
  assert.deepEqual(JSON.parse(recovered.body).items, []);
}
assert.equal((await manage({ ...recover, id: item.id })).statusCode, 202);
assert.equal((await manage({ ...recover, updatedAt: item.updatedAt })).statusCode, 202);
assert.equal((await manage({ ...recover, intent: crypto.randomUUID() })).statusCode, 202);
assert.equal((await manage({ ...recover, scope: "other" })).statusCode, 403);
assert.equal(retirements(), countBefore + 1);
assert.equal(sourceBindings.get(correctedIntent).quote, "Update the pilot.");
console.log("Authenticated management contract joined to original enterprise source for save, supersession, and retire with readback.");
