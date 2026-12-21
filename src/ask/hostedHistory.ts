import { originalId, type AcceptedTurn, type HostedReply } from "../adapter/web";
import type { Chat, ChatListResult, ChatMessage } from "../types/chats";

const savedChatSelection = "paige.hosted.selected-conversation";
const replyGuards = new Map<string, Map<string, HostedReply | null>>();

function guardsFor(chatId: string): Map<string, HostedReply | null> {
  const active = replyGuards.get(chatId);
  if (active) return active;
  const guards = new Map<string, HostedReply | null>();
  try {
    const records: unknown = JSON.parse(sessionStorage.getItem(`${savedChatSelection}.${chatId}`) ?? "null");
    if (Array.isArray(records)) {
      for (const record of records) {
        if (!Array.isArray(record) || typeof record[0] !== "string" || !originalId.test(record[0])) continue;
        const reply = record[1] as HostedReply | null;
        if (reply === null || (reply?.chat_id === chatId && reply.turn_id === record[0]
          && typeof reply.rowId === "string" && originalId.test(reply.rowId)
          && ["FINAL", "REFUSED", "WITHHELD", "INTERRUPTED", "LIMIT_REACHED"].includes(reply.state))) {
          guards.set(record[0], reply);
        }
      }
    }
  } catch {
    /* Existing server authorization still controls every history read. */
  }
  replyGuards.set(chatId, guards);
  return guards;
}

export function guardHostedReply(turn: AcceptedTurn, reply: HostedReply | null = null): void {
  const guards = guardsFor(turn.chat_id);
  guards.set(turn.turn_id, reply);
  try {
    sessionStorage.setItem(`${savedChatSelection}.${turn.chat_id}`, JSON.stringify([...guards]));
  } catch {
    /* Keep the guard in memory when session storage is unavailable. */
  }
}

export function pendingHostedReply(chatId: string): AcceptedTurn | null {
  const latest = [...guardsFor(chatId)].pop();
  return latest?.[1] === null ? { chat_id: chatId, turn_id: latest[0] } : null;
}

export function readHostedChatSelection(): string | null {
  try {
    const id = sessionStorage.getItem(savedChatSelection);
    return id && originalId.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function rememberHostedChatSelection(id: string | null): void {
  try {
    if (id && originalId.test(id)) sessionStorage.setItem(savedChatSelection, id);
    else if (id === null) sessionStorage.removeItem(savedChatSelection);
  } catch {
    /* The authenticated conversation index still supplies a selection. */
  }
}

type ReadTurns = (id: string) => Promise<unknown>;

export async function readHostedChatList(
  summaries: unknown[], readTurns: ReadTurns | null, preferredId: string | null, expected?: HostedReply,
): Promise<ChatListResult> {
  const seen = new Set<string>();
  const chats: Chat[] = summaries.map((item) => {
    const row = item as {
      id?: string; title?: string | null; updated_at?: string; is_archived?: boolean; message_count?: number;
      temporary?: boolean;
    } | null;
    if (typeof row?.id !== "string" || !originalId.test(row.id) || seen.has(row.id)
      || (row.title !== null && typeof row.title !== "string") || typeof row.is_archived !== "boolean"
      || typeof row.updated_at !== "string" || !Number.isFinite(Date.parse(row.updated_at))
      || (row.temporary !== undefined && typeof row.temporary !== "boolean")
      || typeof row.message_count !== "number" || !Number.isSafeInteger(row.message_count) || row.message_count < 0) {
      throw new Error("Saved conversations are unavailable.");
    }
    seen.add(row.id);
    return {
      id: row.id, title: row.title || "Conversation", updated_at: Date.parse(row.updated_at),
      archived: row.is_archived, message_count: row.message_count,
      ...(row.temporary === true ? { temporary: true } : {}),
      project_roots: [], messages: [], execution: [], recorded_turn_ids: [],
    };
  });

  const selected = chats.find((chat) => chat.id === (expected?.chat_id ?? preferredId));
  // Only FINAL receipts and provisional WITHHELD guards expect a saved reply;
  // INTERRUPTED / REFUSED / LIMIT_REACHED saved nothing and must not demand a row.
  const expectsSavedReply = expected && (expected.state === "FINAL" || expected.state === "WITHHELD");
  if (expectsSavedReply && (!selected || !readTurns)) throw new Error("The saved reply couldn’t be confirmed in this conversation.");
  if (!readTurns) return { chats, active_id: null };
  const current = selected ?? chats.find((chat) => !chat.archived);
  if (current) current.messages = decodeHostedMessages(await readTurns(current.id), current.id, expected);
  const guard = current && [...guardsFor(current.id).values()].pop();
  // Only guards that expect a saved reply (FINAL receipt, or a provisional
  // WITHHELD awaiting confirmation) can be "unconfirmed". INTERRUPTED / REFUSED /
  // LIMIT_REACHED saved nothing: their terminal notice is the truthful outcome.
  const expectsSaved = guard && (guard.state === "FINAL" || guard.state === "WITHHELD");
  return { chats, active_id: current?.id ?? null,
    ...(expectsSaved && !current?.messages.some((message) => message.turn_id === guard.rowId) ? { reply_unconfirmed: true } : {}) };
}

export function decodeHostedMessages(value: unknown, chatId: string, expected?: HostedReply): ChatMessage[] {
  if (!Array.isArray(value)) throw new Error("The saved conversation could not be loaded.");
  const expectsSavedReply = expected && (expected.state === "FINAL" || expected.state === "WITHHELD");
  const guards = guardsFor(chatId);
  const terminalRows = new Map<string, HostedReply>();
  for (const reply of guards.values()) if (reply) terminalRows.set(reply.rowId, reply);
  if (expected) terminalRows.set(expected.rowId, expected);
  let verifiedReply = false;
  let lastSequence = 0;
  const messages: ChatMessage[] = [];
  for (const item of value) {
    const row = item as {
      id?: string; seq?: number; role?: string; content?: string;
      interactive_intent_id?: string | null; interactive_terminal_state?: string | null;
    } | null;
    if (typeof row?.id !== "string" || !originalId.test(row.id) || typeof row.content !== "string"
      || typeof row.seq !== "number" || !Number.isSafeInteger(row.seq) || row.seq <= lastSequence
      || (row.role !== "user" && row.role !== "assistant" && row.role !== "system")) {
      throw new Error("The saved conversation could not be loaded.");
    }
    lastSequence = row.seq;
    if (row.role === "assistant") {
      const byIntent = expected && expected.turn_id === row.interactive_intent_id ? expected
        : row.interactive_intent_id ? guards.get(row.interactive_intent_id) : undefined;
      let guard = terminalRows.get(row.id) ?? byIntent;
      // Late confirmation: a provisional WITHHELD guard (an unconfirmed attempt)
      // is resolved by durable history when the saved FINAL row for the same
      // intent is present. The completed event stream is never reopened; the
      // conversation history is authoritative for confirmed content, and the
      // resolved guard is persisted so every later read explains the same state.
      if (guard && guard.state === "WITHHELD" && row.interactive_terminal_state === "FINAL"
        && guard.chat_id === chatId && guard.turn_id === row.interactive_intent_id && row.content.trim()) {
        guard = { ...guard, rowId: row.id, state: "FINAL" };
        guardHostedReply({ chat_id: chatId, turn_id: guard.turn_id }, guard);
        terminalRows.set(row.id, guard);
        if (expected && expected.turn_id === guard.turn_id) expected = guard;
      }
      if (guard !== undefined) {
        if (!guard || guard.chat_id !== chatId || guard.rowId !== row.id || guard.turn_id !== row.interactive_intent_id
          || guard.state !== row.interactive_terminal_state
          || (guard.state === "FINAL" && !row.content.trim())) continue;
        if (guard === expected) verifiedReply = true;
      }
    }
    if (row.role !== "system" && row.content) {
      messages.push({ role: row.role, text: row.content, turn_id: row.role === "assistant" ? row.id : undefined });
    }
  }
  if (expectsSavedReply && !verifiedReply) throw new Error("The saved reply couldn’t be confirmed in this conversation.");
  return messages;
}
