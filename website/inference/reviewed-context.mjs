/**
 * Consume selected, confirmed memories from the original reviewed Memory service.
 * The host resolves a current account, tenant, application, project and consent
 * from the authenticated turn. There is no browser-selected identity or memory ID.
 * "current" must reject departure and return, revocation, and changed selections.
 * Inspect uses the original inspectReviewedPaigeMemory adapter for each intent.
 */
const MAX_ITEMS = 8;
const MAX_BYTES = 2000;
const uuid = value => typeof value === "string" &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const nonempty = value => typeof value === "string" && value.trim().length > 0;
const scoped = (selection, grant) => selection.actor === grant.actor &&
  selection.tenant === grant.tenant && selection.application === grant.application &&
  (selection.project === null || selection.project === grant.project);

const recognizedKinds = new Set(["preference", "operating_preference", "decision", "commitment", "open_loop", "known_context", "fact"]);

export function createReviewedContextReader({ authorize, inspect, current, inspectExternal }) {
  return async function readContext(turn) {
    const grant = await authorize(turn);
    if (!grant || grant.version !== 1 || grant.recall !== true || grant.temporary !== false ||
        grant.actor !== turn.actor || grant.scope !== turn.scope || grant.chat !== turn.chatId ||
        !/^[0-9a-f]{64}$/.test(turn.session ?? "") || grant.session !== turn.session ||
        grant.purpose !== "conversation-reply" || grant.providerContextAllowed !== true ||
        !uuid(grant.actor) || !uuid(grant.tenant) || !nonempty(grant.application) ||
        !(grant.project === null || nonempty(grant.project)) || !Array.isArray(grant.selections)) return [];
    const mode = grant.memoryMode === undefined ? "paige" : grant.memoryMode;
    if (!["external", "paige", "hybrid"].includes(mode)) return [];
    const items = [];
    const seen = new Set();
    for (const entry of grant.selections.slice(0, MAX_ITEMS)) {
      if (!entry || !scoped(entry, grant) || !uuid(entry.intent) || !uuid(entry.memoryId) ||
          !nonempty(entry.updatedAt)) continue;
      if (await current(grant) !== true) return [];
      const external = [entry.connection, entry.sourceId, entry.revision].some(value => value !== undefined);
      if (external ? mode === "paige" : mode === "external") continue;
      const key = JSON.stringify([external ? entry.connection : null, entry.memoryId]);
      if (seen.has(key)) continue;
      let item;
      if (external) {
        if (typeof inspectExternal !== "function" || !nonempty(entry.connection) ||
            !Array.isArray(grant.readConnections) || !grant.readConnections.includes(entry.connection) ||
            !Array.isArray(grant.modelConnections) || !grant.modelConnections.includes(entry.connection) ||
            !nonempty(entry.sourceId) || !nonempty(entry.revision)) continue;
        try { item = await inspectExternal(grant, entry); } catch { continue; }
        if (!item || item.connection !== entry.connection || item.sourceId !== entry.sourceId ||
            item.revision !== entry.revision || item.permission !== "current") continue;
      } else {
        item = await inspect(grant, entry.intent);
      }
      if (item?.status !== "present" || item.sourceState !== "current" || item.eligibleForContext !== true ||
          item.memoryId !== entry.memoryId || item.updatedAt !== entry.updatedAt ||
          item.review?.expected_actor !== grant.actor || item.review?.expected_tenant !== grant.tenant ||
          item.review?.intent_id !== entry.intent || !nonempty(item.content) || item.content.length > MAX_BYTES) continue;
      const fact = { content: item.content, updatedAt: item.updatedAt };
      if (recognizedKinds.has(item.memoryType)) fact.kind = item.memoryType;
      if (nonempty(entry.sourceLabel) && entry.sourceLabel.length <= 100) fact.source = entry.sourceLabel;
      if (Buffer.byteLength(JSON.stringify([...items, fact])) > MAX_BYTES) continue;
      items.push(fact);
      seen.add(key);
    }
    return await current(grant) === true ? items : [];
  };
}
