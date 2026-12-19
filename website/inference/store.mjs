/**
 * Durable operation and conversation storage adapter (reference implementation).
 *
 * This is the exact contract the production conversation service must
 * implement for hosted inference. The AWS entry point injects a concrete
 * adapter; absent one, the handler fails closed. The in-file store below is
 * the reference implementation for tests and for verifying a candidate
 * adapter behaves identically.
 *
 * Streaming additions: acceptTurn durably records the accepted user message
 * before acknowledgment; appendEvent/readEvents form the ordered event log
 * the worker publishes to and the SSE endpoint replays from.
 */
import { createEventLog, TERMINAL_STATES } from "./events.mjs";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export function createConversationStore({ now = Date.now, leaseMs: storeLeaseMs = 30_000 } = {}) {
  const operations = new Map(); // idempotencyKey -> { actor, state, turn, response }
  const conversations = new Map(); // chatId -> { actor, created, messages }
  const held = new Map(); // operationId -> held reply
  const accepted = new Map(); // turnId -> { user, chatId, actor }
  const generation = new Map(); // turnId -> { actor, state: generating|saved }
  const log = createEventLog({ now });

  const serializeTurn = (turn) => ({
    turnId: turn.turnId,
    chatId: turn.chatId,
    model: "openrouter/free",
    served: turn.served ?? null,
    usage: turn.usage ?? null,
    reply: turn.assistant,
  });

  const owns = (actor, chatId) => {
    const conversation = conversations.get(chatId);
    return Boolean(conversation) && conversation.actor === actor;
  };

  return Object.freeze({
    /** Identity-scoped operation claim: fresh | prior(saved/generating/held) | conflict. */
    claimOperation: async ({ idempotencyKey, actor, chatId }) => {
      if (!uuid.test(idempotencyKey ?? "") || !uuid.test(actor ?? "")) return "unavailable";
      const existing = operations.get(idempotencyKey);
      if (!existing) {
        operations.set(idempotencyKey, { actor, chatId, state: "pending" });
        return "fresh";
      }
      if (existing.actor !== actor) return "conflict";
      if (existing.state === "saved") return { state: "prior", saved: true, response: existing.response };
      // A held reply (failed save) is recoverable: return it for reconciliation.
      const heldEntry = held.get(idempotencyKey);
      if (heldEntry) return { state: "prior", saved: false, turn: heldEntry.turn, response: heldEntry.response };
      // Accepted but still generating: replay the ORIGINAL receipt and preserve
      // the key through uncertainty (never report unavailable for live work).
      if (existing.turnId && (existing.state === "accepted" || existing.state === "generating")) {
        return { state: "prior", saved: false, generating: true, turnId: existing.turnId, chatId: existing.chatId,
          user: accepted.get(existing.turnId)?.user ?? "" };
      }
      return { state: "prior", saved: false, turn: null, response: null };
    },

    /** Durably accept the user's message before the 202 acknowledgment. */
    acceptTurn: async (turn) => {
      if (!uuid.test(turn.turnId ?? "") || !uuid.test(turn.actor ?? "") || !uuid.test(turn.chatId ?? "")) return false;
      const operation = operations.get(turn.idempotencyKey);
      if (!operation || operation.actor !== turn.actor) return false;
      const conversation = conversations.get(turn.chatId) ?? { actor: turn.actor, created: now(), messages: [] };
      if (conversation.actor !== turn.actor) return false;
      if (!accepted.has(turn.turnId)) {
        conversation.messages.push({ role: "user", content: turn.user, at: now(), turnId: turn.turnId, rowId: crypto.randomUUID() });
        conversations.set(turn.chatId, conversation);
        accepted.set(turn.turnId, { user: turn.user, chatId: turn.chatId, actor: turn.actor });
      }
      operation.state = "accepted";
      operation.turnId = turn.turnId;
      operation.chatId = turn.chatId;
      return true;
    },

    /** Exactly-once generation claim with a lease and progress tracking.
     *  - saved                  -> already (completed; never re-infer)
     *  - generating + progress  -> uncertain (provider started; never silently regenerate)
     *  - generating + live lease-> already (an active worker owns it)
     *  - generating + expired   -> fresh (pre-execution worker loss; safe takeover)
     *  - accepted / unclaimed   -> fresh
     *  Redelivery never duplicates inference for a turn that already progressed. */
    claimGeneration: async ({ turnId, actor, now = Date.now(), leaseMs = storeLeaseMs }) => {
      if (!uuid.test(turnId ?? "") || !uuid.test(actor ?? "")) return "unavailable";
      const acceptedTurn = accepted.get(turnId);
      if (!acceptedTurn) return "unavailable";
      if (acceptedTurn.actor !== actor) return "conflict";
      const existing = generation.get(turnId);
      if (existing) {
        if (existing.state === "saved") return "already";
        if (existing.actor !== actor) return "conflict";
        if (existing.hasProgress) return "uncertain";
        if (existing.leaseExpires > now) return "already";
        existing.leaseExpires = now + leaseMs; // pre-execution loss: take over
        return "fresh";
      }
      generation.set(turnId, { actor, state: "generating", leaseExpires: now + leaseMs, hasProgress: false });
      const operation = [...operations.values()].find((op) => op.turnId === turnId);
      if (operation) operation.state = "generating";
      return "fresh";
    },

    /** Generation state for recovery decisions (terminal re-emit, uncertainty). */
    generationState: async (turnId) => {
      const state = generation.get(turnId);
      if (!state) return null;
      const terminal = log._events.some((e) => e.turnId === turnId && TERMINAL_STATES.includes(e.name));
      let rowId = null;
      for (const conversation of conversations.values()) {
        const assistant = conversation.messages.find((m) => m.role === "assistant" && m.turnId === turnId);
        if (assistant) { rowId = assistant.rowId ?? null; break; }
      }
      return { state: state.state, hasProgress: state.hasProgress, terminal, rowId };
    },

    /** Durable history for the actor's chat; never crosses identities. */
    readHistory: async ({ actor, chatId }) => {
      const conversation = conversations.get(chatId);
      if (!conversation) return [];
      if (conversation.actor !== actor) throw new Error("conversation_access_denied");
      return conversation.messages.map(({ role, content }) => ({ role, content }));
    },

    /** Persist the confirmed assistant reply; idempotent per operation. */
    recordTurn: async (turn) => {
      if (!uuid.test(turn.turnId ?? "") || !uuid.test(turn.actor ?? "")) return false;
      const operation = operations.get(turn.idempotencyKey);
      if (!operation || operation.actor !== turn.actor) return false;
      if (operation.state === "saved") return true;
      const conversation = conversations.get(turn.chatId) ?? { actor: turn.actor, created: now(), messages: [] };
      if (conversation.actor !== turn.actor) return false;
      // The user message is normally persisted by acceptTurn; support direct
      // recordTurn (verifier/recovery) by ensuring it exists exactly once.
      if (!accepted.has(turn.turnId)) {
        conversation.messages.push({ role: "user", content: turn.user, at: now(), turnId: turn.turnId });
      }
      conversation.messages.push({ role: "assistant", content: turn.assistant, at: now(),
        turnId: turn.turnId, rowId: turn.rowId ?? null });
      conversations.set(turn.chatId, conversation);
      operation.state = "saved";
      operation.response = serializeTurn({ ...turn, chatId: turn.chatId });
      generation.set(turn.turnId, { actor: turn.actor, state: "saved" });
      held.delete(turn.idempotencyKey);
      return true;
    },

    /** Hold a generated reply when the save fails, keyed by operation. */
    holdReply: async (turn) => {
      if (!uuid.test(turn.idempotencyKey ?? "")) return false;
      held.set(turn.idempotencyKey, { turn, response: serializeTurn(turn) });
      return true;
    },

    /** Ordered event log for progressive delivery and reconnection. */
    appendEvent: async (entry) => {
      const seq = await log.appendEvent(entry);
      // A published delta proves the provider started: mark progress and refresh
      // the generation lease so a lost worker is distinguishable from an active one.
      if (seq && entry.name === "ask-delta") {
        const state = generation.get(entry.turnId);
        if (state && state.state === "generating") {
          state.hasProgress = true;
          state.leaseExpires = now() + storeLeaseMs;
        }
      }
      return seq;
    },
    readEvents: (query) => log.readEvents({ ...query, owns }),

    /** Owned-chat listing for the sidebar. */
    listConversations: async (actor) => {
      const rows = [];
      for (const [chatId, conversation] of conversations) {
        if (conversation.actor !== actor) continue;
        const last = conversation.messages.at(-1);
        rows.push({ chatId, created: conversation.created,
          title: deriveTitle(conversation.messages.find((m) => m.role === "user")?.content ?? ""),
          messageCount: conversation.messages.length, updated: last?.at ?? conversation.created });
      }
      return rows.sort((a, b) => b.updated - a.updated);
    },

    /** Read one chat, enforcing ownership. */
    readConversation: async (actor, chatId) => {
      const conversation = conversations.get(chatId);
      if (!conversation || conversation.actor !== actor) return null;
      return { chatId, created: conversation.created, messages: conversation.messages };
    },

    _operations: operations, _conversations: conversations, _held: held, _log: log,
  });
}

/** Short stable conversation title from the first user message. */
export function deriveTitle(text) {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return "New conversation";
  return clean.length > 48 ? clean.slice(0, 45) + "…" : clean;
}

/** Adapter self-verification: the production adapter must pass all checks. */
export async function verifyConversationAdapter(store, { actor = "11111111-2222-4333-8444-555555555555",
  other = "99999999-8888-4777-a666-555555555555" } = {}) {
  const key = crypto.randomUUID();
  const chat = "12345678-1234-4234-8234-123456789abc";
  const turn = { turnId: crypto.randomUUID(), idempotencyKey: key, chatId: chat, actor,
    user: "Hello PAIGE", assistant: "Hello owner", served: "meta/muse-ember-1.1:free", usage: { prompt_tokens: 1 } };

  if (await store.claimOperation({ idempotencyKey: key, actor, chatId: chat }) !== "fresh") return "claim: not fresh";
  if ((await store.claimOperation({ idempotencyKey: key, actor, chatId: chat }))?.state !== "prior") return "claim: not prior on replay";
  if (await store.claimOperation({ idempotencyKey: key, actor: other, chatId: chat }) !== "conflict") return "claim: identity not enforced";
  if (await store.recordTurn(turn) !== true) return "record: failed";
  if (await store.recordTurn(turn) !== true) return "record: not idempotent";
  const history = await store.readHistory({ actor, chatId: chat });
  if (history.length !== 2 || history[0].role !== "user") return "history: wrong shape";
  try {
    await store.readHistory({ actor: other, chatId: chat });
    return "history: cross-identity read was not refused";
  } catch { /* refused, as required */ }
  const list = await store.listConversations(actor);
  if (!Array.isArray(list) || !list.some((row) => row.chatId === chat)) return "list: missing owned chat";
  const foreign = await store.listConversations(other);
  if (Array.isArray(foreign) && foreign.some((row) => row.chatId === chat)) return "list: cross-identity leak";
  const foreignRead = await store.readConversation(other, chat);
  if (foreignRead !== null && foreignRead !== undefined) return "read: cross-identity leak";

  // --- Streaming contract: acceptTurn, exactly-once generation, event log ---
  const key2 = crypto.randomUUID();
  const chat2 = "22345678-1234-4234-8234-123456789abc";
  const turn2 = crypto.randomUUID();
  const base2 = { turnId: turn2, idempotencyKey: key2, chatId: chat2, actor };

  if (await store.claimOperation({ idempotencyKey: key2, actor, chatId: chat2 }) !== "fresh") return "stream claim: not fresh";
  if (await store.acceptTurn({ ...base2, user: "Hi", state: "generating" }) !== true) return "acceptTurn: failed";
  // Retry while generating replays the ORIGINAL receipt and preserves the key.
  const whileGenerating = await store.claimOperation({ idempotencyKey: key2, actor, chatId: chat2 });
  if (whileGenerating?.generating !== true || whileGenerating.turnId !== turn2 || whileGenerating.chatId !== chat2) {
    return "retry-while-generating: original receipt not replayed";
  }
  // Exactly-once generation claim: first fresh, redelivery already, foreign conflict.
  if (await store.claimGeneration({ turnId: turn2, actor }) !== "fresh") return "claimGeneration: not fresh";
  if (await store.claimGeneration({ turnId: turn2, actor }) !== "already") return "claimGeneration: redelivery not idempotent";
  if (await store.claimGeneration({ turnId: turn2, actor: other }) !== "conflict") return "claimGeneration: identity not enforced";
  // Ordered event log with identity isolation.
  const seq1 = await store.appendEvent({ name: "ask-delta", data: { turn_id: turn2, chat_id: chat2, seq: 1, text: "Hello" }, chatId: chat2, turnId: turn2 });
  const seq2 = await store.appendEvent({ name: "ask-delta", data: { turn_id: turn2, chat_id: chat2, seq: 2, text: " owner" }, chatId: chat2, turnId: turn2 });
  if (!(seq2 > seq1)) return "events: not ordered";
  const events = await store.readEvents({ actor, chatId: chat2, turnId: turn2, after: 0 });
  if (!Array.isArray(events) || events.length !== 2 || events[0].data.text !== "Hello") return "events: wrong replay";
  const afterFirst = await store.readEvents({ actor, chatId: chat2, turnId: turn2, after: seq1 });
  if (afterFirst.length !== 1 || afterFirst[0].data.text !== " owner") return "events: cursor reconnect failed";
  const foreignEvents = await store.readEvents({ actor: other, chatId: chat2, turnId: turn2, after: 0 });
  if (foreignEvents !== null && Array.isArray(foreignEvents) && foreignEvents.length) return "events: cross-identity leak";
  // Finalize and confirm the saved receipt replays.
  if (await store.recordTurn({ ...base2, user: "Hi", assistant: "Hello owner", served: "meta/muse-ember-1.1:free", usage: { prompt_tokens: 1 } }) !== true) return "stream record: failed";
  const savedReplay = await store.claimOperation({ idempotencyKey: key2, actor, chatId: chat2 });
  if (savedReplay?.saved !== true || !savedReplay.response) return "saved replay: missing receipt";

  // --- Held-reply recovery: a failed save must be recoverable via holdReply ---
  for (const fn of ["claimOperation", "acceptTurn", "claimGeneration", "readHistory", "recordTurn",
    "holdReply", "appendEvent", "readEvents", "listConversations", "readConversation"]) {
    if (typeof store[fn] !== "function") return `contract: missing ${fn}`;
  }
  const key3 = crypto.randomUUID();
  const chat3 = "32345678-1234-4234-8234-123456789abc";
  const turn3 = crypto.randomUUID();
  const base3 = { turnId: turn3, idempotencyKey: key3, chatId: chat3, actor };
  if (await store.claimOperation({ idempotencyKey: key3, actor, chatId: chat3 }) !== "fresh") return "held claim: not fresh";
  if (await store.acceptTurn({ ...base3, user: "Hold me", state: "generating" }) !== true) return "held accept: failed";
  if (await store.claimGeneration({ turnId: turn3, actor }) !== "fresh") return "held generation: not fresh";
  const heldTurn = { ...base3, user: "Hold me", assistant: "Held reply", served: "meta/muse-ember-1.1:free", usage: { prompt_tokens: 1 } };
  if (await store.holdReply(heldTurn) !== true) return "holdReply: failed to hold";
  // A retry reconciles the held reply into a saved turn without re-inference.
  const heldClaim = await store.claimOperation({ idempotencyKey: key3, actor, chatId: chat3 });
  if (!heldClaim?.turn || heldClaim.turn.assistant !== "Held reply") return "held claim: held turn not returned";
  if (await store.recordTurn(heldClaim.turn) !== true) return "held reconcile: record failed";
  const heldReplay = await store.claimOperation({ idempotencyKey: key3, actor, chatId: chat3 });
  if (heldReplay?.saved !== true || heldReplay.response?.reply !== "Held reply") return "held replay: missing saved receipt";

  return null; // all checks passed
}
