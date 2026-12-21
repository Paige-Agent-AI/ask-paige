/**
 * Product-facing v1 transport. The application issues no database credentials.
 * openMemory resolves the authenticated subject to an original Memory capability.
 * That capability must enforce current app/project membership on EACH operation,
 * including at commit, and verify original producer readback before resolving.
 * A missing binding leaves the resource unavailable.
 */
const opaque = value => typeof value === "string" && /^[a-zA-Z0-9_-]{1,96}$/.test(value);
const version = value => typeof value === "string" && value.length <= 80 && Number.isFinite(Date.parse(value));
const text = (value, limit) => typeof value === "string" && value.trim().length > 0 && value.length <= limit;
const exact = (value, keys) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const operations = ["save","correct","forget"];
const memoryKinds = new Set(["preference", "decision", "commitment", "open_loop", "known_context"]);
const projectSlug = value => typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,47}$/.test(value);
const operationId = value => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
function validReference(input) {
  if (!operations.includes(input.operation) || !opaque(input.scope)) return false;
  const fields = ["version","action","operation","intent","scope"];
  if (Object.hasOwn(input, "observeOnly")) {
    if (input.observeOnly !== true) return false;
    fields.push("observeOnly");
  }
  if (input.operation === "save") return exact(input, fields);
  return exact(input, [...fields,"id","updatedAt"]) && opaque(input.id) && version(input.updatedAt);
}
function validCommand(input) {
  if (!input || input.version !== 1) return false;
  if (input.action === "list") return Object.hasOwn(input, "cursor")
    ? exact(input, ["version","action","cursor"]) && operationId(input.cursor)
    : exact(input, ["version","action"]);
  if (!operationId(input.intent)) return false;
  if (input.action === "reconcile") return validReference(input);
  const kindKeys = Object.hasOwn(input, "kind") ? ["kind"] : [];
  if (kindKeys.length && !memoryKinds.has(input.kind)) return false;
  if (input.action === "save") return exact(input, ["version","action","intent","scope","content", ...kindKeys]) &&
    opaque(input.scope) && text(input.content, 500);
  if (!opaque(input.id) || !version(input.updatedAt)) return false;
  const common = ["version","action","intent","id","updatedAt"];
  if (Object.hasOwn(input, "scope")) {
    if (!opaque(input.scope)) return false;
    common.push("scope");
  }
  if (Object.hasOwn(input, "itemIntent")) {
    if (!operationId(input.itemIntent)) return false;
    common.push("itemIntent");
  }
  if (input.action === "forget") return exact(input, common);
  return input.action === "correct" && exact(input, [...common,"content",...kindKeys]) && text(input.content, 500);
}
function publicList(result) {
  if (!result || !Array.isArray(result.scopes) || !Array.isArray(result.items) ||
      result.scopes.length > 100 || result.items.length > 100 ||
      (result.nextCursor !== undefined && !operationId(result.nextCursor))) throw new Error("Unverified memory view");
  const scopes = result.scopes.map(s => {
    if (!opaque(s.id) || !text(s.label, 120)) throw new Error("Unknown scope");
    return { id: s.id, label: s.label, ...(typeof s.writable === "boolean" ? { writable: s.writable } : {}) };
  });
  const ids = new Set(scopes.map(s => s.id));
  if (ids.size !== scopes.length) throw new Error("Conflicting scopes");
  const items = result.items.map(i => {
    if (!opaque(i.id) || !ids.has(i.scope) || !version(i.updatedAt) || !text(i.content, 500) ||
        !text(i.source, 200) || !text(i.application, 120) || !text(i.reason, 240)) throw new Error("Incomplete source");
    return { id: i.id, scope: i.scope, updatedAt: i.updatedAt, content: i.content,
      ...(operationId(i.intent) ? { intent: i.intent } : {}),
      source: i.source, application: i.application, reason: i.reason, ...(memoryKinds.has(i.kind) ? { kind: i.kind } : {}) };
  });
  if (new Set(items.map(i => i.id)).size !== items.length) throw new Error("Conflicting memories");
  return { version: 1, scopes, items, ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}) };
}
export async function manageMemory({ input, account, expectedAccount, subject, issuer, openMemory, consentStore }) {
  const json = (statusCode, result) => ({
    statusCode, headers: { "Cache-Control": "private, no-store", "Content-Type": "application/json",
      "X-Content-Type-Options": "nosniff", "X-Ask-Workspace-Account": account }, body: JSON.stringify(result),
  });
  if (expectedAccount !== account) return json(403, { status: "denied" });
  if (input?.action === "read-workspace") {
    if (input.version !== 1 || !exact(input, ["version","action"])) return json(400, {status:"invalid"});
    if (!consentStore?.readWorkspace) return json(503, {status:"unavailable"});
    try {
      const workspace = await consentStore.readWorkspace({issuer,subject});
      if (!workspace) return json(403, {status:"denied"});
      if (typeof workspace.selected !== "boolean" || (workspace.project !== null && !projectSlug(workspace.project)) ||
          (!workspace.selected && workspace.project !== null) || !Array.isArray(workspace.projects) ||
          workspace.projects.length > 100) throw new Error("Invalid workspace list");
      const projects = workspace.projects.map(p => {
        if (!projectSlug(p?.id) || !text(p?.name,120)) throw new Error("Invalid workspace entry");
        return {id:p.id,name:p.name};
      });
      if (new Set(projects.map(p=>p.id)).size !== projects.length) throw new Error("Duplicate workspace");
      return json(200, {version:1,selected:workspace.selected,project:workspace.project,projects});
    } catch { return json(503, {status:"unavailable"}); }
  }
  if (input?.action === "read-consent" || input?.action === "change-consent") {
    const changing = input.action === "change-consent";
    const keys = ["version","action","project"];
    if (changing) {
      keys.push("expectedVersion","allowSave","allowReply");
      if (Object.hasOwn(input,"selectWorkspace")) keys.push("selectWorkspace");
    }
    if (input.version !== 1 || !exact(input, keys) || (input.project !== null && !projectSlug(input.project)) ||
        (changing && (typeof input.allowSave !== "boolean" || typeof input.allowReply !== "boolean" ||
          (Object.hasOwn(input,"selectWorkspace") && typeof input.selectWorkspace !== "boolean") ||
          (input.allowReply && !input.allowSave) || (input.expectedVersion !== null &&
          (typeof input.expectedVersion !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.expectedVersion)))))) {
      return json(400, {status:"invalid"});
    }
    if (!consentStore) return json(503, {status:"unavailable"});
    const identity = {issuer,subject,workingProject:input.project};
    try {
      let choice = await consentStore.readConsent(identity);
      if (!choice) return json(403, {status:"denied"});
      if (changing) {
        if (choice.version !== input.expectedVersion) return json(409, {status:"consent_changed"});
        const version = await consentStore.change(identity,input.project,input);
        choice = await consentStore.readConsent(identity);
        if (!choice || choice.version !== version || choice.allowSave !== input.allowSave ||
            choice.allowReply !== input.allowReply) return json(409, {status:"consent_changed"});
        if (input.selectWorkspace === true) {
          const workspace = await consentStore.readWorkspace(identity);
          if (workspace?.selected !== true || workspace.project !== input.project)
            return json(409, {status:"consent_changed"});
        }
      }
      return json(200, {version:1, project:input.project, consentVersion:choice.version,
        allowSave:choice.allowSave, allowReply:choice.allowReply});
    } catch { return json(503, {status:changing?"consent_unconfirmed":"unavailable"}); }
  }
  if (!validCommand(input)) return json(400, { status: "invalid" });
  // Only the verified account's original HTTP attempt can attest a pre-dispatch
  // rejection. Once apply is entered, all failures retain uncertainty.
  function beforeDispatch(statusCode, status) {
    const receipt = operations.includes(input.action) && opaque(input.scope) ? {
      operation: input.action, intent: input.intent, scope: input.scope, state: "closed_without_effect",
      ...(input.action === "save" ? {} : { id: input.id, updatedAt: input.updatedAt }),
    } : undefined;
    return json(statusCode, { status, receipt });
  }
  if (!openMemory) return beforeDispatch(503, "unavailable");
  let writing = false;
  try {
    const port = await openMemory({ issuer, subject });
    if (!port || await port.isCurrent() !== true) return beforeDispatch(403, "denied");
    const before = publicList(await port.list(input.action === "list" ? input.cursor : undefined));
    if (await port.isCurrent() !== true) return beforeDispatch(403, "denied");
    if (input.action === "reconcile") {
      if (!before.scopes.some(scope => scope.id === input.scope)) return json(403, { status: "denied" });
      // A missing item (including an empty list) cannot settle a pending write.
      const result = await port.inspectOperation?.(input, { observeOnly: input.observeOnly === true });
      if (await port.isCurrent() !== true) return json(403, { status: "denied" });
      const resolved = (result?.state === "completed" || result?.state === "closed_without_effect") && result.verified === true &&
        result.intent === input.intent && result.scope === input.scope && result.operation === input.operation &&
        (input.operation === "save" || (result.target === input.id && result.previous === input.updatedAt));
      if (!resolved) return json(202, { status: "pending" });
      const refreshed = publicList(await port.list());
      if (await port.isCurrent() !== true) return json(403, { status: "denied" });
      return json(200, { ...refreshed, settledIntent: input.intent, resolution: result.state });
    }
    if (input.action === "list") return json(200, before);
    async function readItem(intent) {
      const item = await port.readItem(intent);
      return item ? publicList({ scopes: before.scopes, items: [item] }).items[0] : undefined;
    }
    const item = input.itemIntent && port.readItem ? await readItem(input.itemIntent) :
      before.items.find(i => i.id === input.id);
    if (await port.isCurrent() !== true) return beforeDispatch(403, "denied");
    if (input.scope && !before.scopes.some(s => s.id === input.scope)) return beforeDispatch(403, "denied");
    if (input.action !== "forget" && before.scopes.some(scope =>
      scope.id === (input.scope ?? item?.scope) && scope.writable === false)) return beforeDispatch(403, "denied");
    if (input.action !== "save" && (!item || item.id !== input.id ||
        item.updatedAt !== input.updatedAt || (input.scope && item.scope !== input.scope)))
      return beforeDispatch(409, "changed");
    writing = true;
    const receipt = await port.apply(input);
    if (await port.isCurrent() !== true) return json(403, { status: "denied" });
    if (receipt?.verified !== true || receipt.intent !== input.intent || !opaque(receipt.id) ||
        (input.action === "forget" && receipt.id !== input.id)) throw new Error("Missing receipt");
    const after = publicList(await port.list());
    if (await port.isCurrent() !== true) return json(403, { status: "denied" });
    const updated = port.readItem && (input.action !== "forget" || item?.intent)
      ? await readItem(input.action === "forget" ? item.intent : input.intent)
      : after.items.find(i => i.id === receipt.id);
    const superseded = input.action === "correct" && receipt.id !== input.id &&
      (port.readItem && item?.intent ? Boolean(await readItem(item.intent)) : after.items.some(i => i.id === input.id));
    if (await port.isCurrent() !== true) return json(403, { status: "denied" });
    if (input.action === "forget" ? updated : superseded || !updated || updated.id !== receipt.id ||
        updated.scope !== (input.scope ?? item.scope) || updated.content !== input.content || (input.kind && updated.kind !== input.kind) ||
        (input.action === "correct" && updated.updatedAt === input.updatedAt)) throw new Error("Readback mismatch");
    return json(200, after);
  } catch {
    return writing ? json(503, { status: "unconfirmed" }) : beforeDispatch(503, "unavailable");
  }
}
