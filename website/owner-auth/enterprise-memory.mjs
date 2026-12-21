/**
 * Bind the existing reviewed Memory API to an already authorized project or
 * personal scope. The host supplies an authenticated, grant-enforcing RPC client
 * and Knowledge-backed selections. No credentials or selections come from a UI.
 * Missing original source/catalog capabilities leave management unavailable.
 */
import { createReviewedDataApiClient } from "./reviewed-data-api.mjs";

export function createEnterpriseMemoryOpener({ resolve, reviewed }) {
  return async function openMemory(identity) {
    const binding = await resolve(identity);
    if (!binding) return null;
    const { scope } = binding;
    const client = binding.client ?? createReviewedDataApiClient({ ...binding.dataApi, identity,
      deployment: binding.deployment, tenant: scope.tenantId });
    async function current() {
      if (scope.isCurrent() !== true || await binding.authorized() !== true) return false;
      return scope.isCurrent() === true;
    }
    async function selected(query) {
      if (!await current()) throw new Error("Scope unavailable");
      const catalog = await binding.catalog(query);
      // Explicit external-only storage cannot silently write into native Memory.
      if (catalog.destination !== undefined && catalog.destination !== "paige")
        throw new Error("Customer-selected destination unavailable");
      if (!Array.isArray(catalog.selections) || catalog.selections.length > 100) throw new Error("Incomplete catalog");
      return catalog;
    }
    async function readSelection(selection) {
      if (!await current()) throw new Error("Scope changed");
      const record = await reviewed.inspectReviewedPaigeMemory(client, scope, selection.intent);
      if (record.status !== "present" || record.sourceState !== "current" || !record.eligibleForContext) return null;
      if (record.memoryId !== selection.id || record.updatedAt !== selection.updatedAt ||
          record.review.source_reference.documentId !== selection.documentId) throw new Error("Changed selection");
      return { id: record.memoryId, intent: selection.intent, updatedAt: record.updatedAt, content: record.content,
        kind: record.memoryType, scope: selection.scope, application: selection.application, source: selection.source, reason: selection.reason };
    }
    async function list(cursor) {
      const { scopes, selections, nextCursor } = await selected({ cursor });
      const items = [];
      for (const selection of selections) {
        const item = await readSelection(selection);
        if (item) items.push(item);
      }
      if (!await current()) throw new Error("Scope changed");
      return { scopes, items, nextCursor };
    }
    async function readItem(intent) {
      const { selections } = await selected({ intent });
      const selection = selections.find(item => item.intent === intent);
      const item = selection && await readSelection(selection);
      if (!await current()) throw new Error("Scope changed");
      return item ?? null;
    }
    async function inspectOperation(command, { observeOnly = false } = {}) {
      if (!await current()) return null;
      // The catalog must resolve this exact intent under the CURRENT application,
      // project and subject. Never infer completion from an empty list or a match on text.
      const operation = await binding.lookupOperation?.(command.intent, { recover: true, observeOnly, command });
      if (!operation || operation.scope !== command.scope || operation.action !== command.operation ||
          operation.intent !== command.intent || (command.operation !== "save" &&
          (operation.target !== command.id || operation.previous !== command.updatedAt))) return null;
      if (operation.status === "closed_without_effect" && operation.terminalVerified === true && await current()) {
        return { state: "closed_without_effect", verified: true, intent: command.intent, scope: command.scope,
          operation: command.operation, target: operation.target, previous: operation.previous };
      }
      const selectionIntent = command.operation === "forget" ? operation.originalIntent : command.intent;
      const record = await reviewed.inspectReviewedPaigeMemory(client, scope, selectionIntent);
      const verified = command.operation === "forget"
        ? operation.selectionVerified === true && record.status === "retired" && record.memoryId === command.id
        : record.status === "present" && record.sourceState === "current" && record.eligibleForContext &&
          record.review.source_reference.documentId === operation.documentId &&
          (command.operation !== "correct" || (record.review.supersedes?.memory_id === command.id &&
            record.review.supersedes?.updated_at === command.updatedAt));
      if (!verified || !await current()) return null;
      return { state: "completed", verified: true, intent: command.intent, scope: command.scope,
        operation: command.operation, target: operation.target, previous: operation.previous };
    }
    async function apply(command) {
      const catalog = await selected(command.itemIntent ? { intent: command.itemIntent } : undefined);
      const old = catalog.selections.find(s => s.id === command.id && s.updatedAt === command.updatedAt &&
        (!command.itemIntent || s.intent === command.itemIntent));
      if (command.action !== "save" && !old) throw new Error("Selection changed");
      if (command.action === "forget") {
        // Reserve the selected original intent/version in the existing scoped
        // operation service BEFORE the writer. A replay only inspects the target.
        const reference = { action: "forget", intent: command.intent, scope: old.scope,
          target: old.id, previous: old.updatedAt, originalIntent: old.intent };
        if (binding.prepareRetirement) {
          const retirementClient = await binding.prepareRetirement(reference, old);
          if (!await current()) throw new Error("Scope changed");
          const result = await reviewed.forgetReviewedPaigeMemory(retirementClient, scope, {
            memoryId: old.id, updatedAt: old.updatedAt });
          return { intent: command.intent, id: result.memoryId, verified: result.status === "retired" };
        }
        const claim = await binding.reserveRetirement(reference);
        const original = await binding.lookupOperation(command.intent);
        if (!original || original.selectionVerified !== true ||
            !Object.entries(reference).every(([key, value]) => original[key] === value) ||
            !await current()) throw new Error("Retirement selection unconfirmed");
        if (claim !== "fresh") {
          const settled = await inspectOperation({ operation: "forget", intent: command.intent,
            scope: old.scope, id: old.id, updatedAt: old.updatedAt });
          return { intent: command.intent, id: old.id, verified: settled?.state === "completed" };
        }
        const result = await reviewed.forgetReviewedPaigeMemory(client, scope, {
          memoryId: old.id, updatedAt: old.updatedAt });
        return { intent: command.intent, id: result.memoryId, verified: result.status === "retired" };
      }
      const destination = command.action === "save" ? command.scope : old.scope;
      if (!catalog.scopes.some(s => s.id === destination)) throw new Error("Scope unavailable");
      // This original service must durably bind the same intent to its source
      // and destination. Replays may not create another Knowledge document.
      const source = await binding.prepareSource({ intent: command.intent, scope: destination,
        content: command.content, ...(command.kind ? { kind: command.kind } : {}),
        previous: old ? { id: old.id, updatedAt: old.updatedAt, intent: old.intent, kind: old.kind } : null });
      if (!await current() || source.scope !== destination || source.intent !== command.intent ||
          (command.kind && source.memoryType !== command.kind) || source.quote !== command.content || source.reference?.tenantId !== scope.tenantId) throw new Error("Source changed");
      const record = await reviewed.saveReviewedPaigeMemory(client, scope, { intentId: command.intent,
        memoryType: source.memoryType, content: command.content, sourceReference: source.reference,
        sourceQuote: source.quote, ...(old ? { supersedes: { memoryId: old.id, updatedAt: old.updatedAt } } : {}) });
      return { intent: command.intent, id: record.memoryId,
        verified: record.status === "present" && record.sourceState === "current" && record.eligibleForContext === true };
    }
    return { isCurrent: current, list, readItem, apply, inspectOperation };
  };
}
