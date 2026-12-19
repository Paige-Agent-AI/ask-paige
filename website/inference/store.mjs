/**
 * Durable operation and conversation storage adapter.
 *
 * This is the exact contract the production conversation service must
 * implement for hosted inference. The AWS entry point injects a concrete
 * adapter; absent one, the handler fails closed. The in-file store below is
 * the reference implementation for tests and for verifying a candidate
 * adapter behaves identically.
 */
import { createHash } from "node:crypto";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function recordKey({ actor, chatId }) {
  return `${actor}:${chatId ?? "new"}`;
}

export function createConversationStore({ now = Date.now } = {}) {
  const operations = new Map(); // idempotencyKey -> { actor, state, turn, response }
  const conversations = new Map(); // chatId -> { actor, created, messages }
  const held = new Map(); // operationId -> held reply

  const serializeTurn = (turn) => ({
    turnId: turn.turnId,
    chatId: turn.chatId,
    model: "openrouter/free",
    served: turn.served ?? null,
    usage: turn.usage ?? null,
    reply: turn.assistant,
  });

  return Object.freeze({
    /** Identity-scoped operation claim: fresh | prior(saved/held) | conflict. */
    claimOperation: async ({ idempotencyKey, actor, chatId }) => {
      if (!uuid.test(idempotencyKey ?? "") || !uuid.test(actor ?? "")) return "unavailable";
      const existing = operations.get(idempotencyKey);
      if (!existing) {
        operations.set(idempotencyKey, { actor, chatId, state: "pending" });
        return "fresh";
      }
      if (existing.actor !== actor) return "conflict";
      if (existing.state === "saved") return { state: "prior", saved: true, response: existing.response };
      return { state: "prior", saved: false, turn: held.get(idempotencyKey)?.turn ?? null,
        response: held.get(idempotencyKey)?.response ?? null };
    },

    /** Durable history for the actor's chat; never crosses identities. */
    readHistory: async ({ actor, chatId }) => {
      const conversation = conversations.get(chatId);
      if (!conversation) return [];
      if (conversation.actor !== actor) throw new Error("conversation_access_denied");
      return conversation.messages.map(({ role, content }) => ({ role, content }));
    },

    /** Incremental publication is transport-specific; storage only finalizes. */
    recordTurn: async (turn) => {
      if (!uuid.test(turn.turnId ?? "") || !uuid.test(turn.actor ?? "")) return false;
      const operation = operations.get(turn.idempotencyKey);
      if (!operation || operation.actor !== turn.actor) return false;
      if (operation.state === "saved") return true;
      const conversation = conversations.get(turn.chatId) ??
        { actor: turn.actor, created: now(), messages: [] };
      if (conversation.actor !== turn.actor) return false;
      conversation.messages.push({ role: "user", content: turn.user, at: now() });
      conversation.messages.push({ role: "assistant", content: turn.assistant, at: now() });
      conversations.set(turn.chatId, conversation);
      operation.state = "saved";
      operation.response = serializeTurn({ ...turn, chatId: turn.chatId });
      held.delete(turn.idempotencyKey);
      return true;
    },

    /** Hold a generated reply when the save fails, keyed by operation. */
    holdReply: async (turn) => {
      if (!uuid.test(turn.idempotencyKey ?? "")) return false;
      held.set(turn.idempotencyKey, { turn, response: serializeTurn(turn) });
      return true;
    },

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

    _operations: operations, _conversations: conversations, _held: held,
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
  return null; // all checks passed
}
