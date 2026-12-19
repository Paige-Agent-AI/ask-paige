/**
 * Durable ordered conversation event log + the hosted SSE contract.
 *
 * The browser adapter (src/adapter/web.ts) follows an accepted turn over
 * EventSource at GET /api/ask/v1/events?chat_id=&intent_id=. It expects:
 *   - incremental text as named "ask-delta" events carrying
 *     { turn_id, chat_id, seq, text };
 *   - a terminal event NAMED by state (FINAL, INTERRUPTED, REFUSED,
 *     WITHHELD, LIMIT_REACHED) whose SSE id is the assistant row id (UUID)
 *     and whose data is { role: "assistant", turn_id: <rowId>,
 *     thread_id: <chatId>, interactive_intent_id: <acceptedTurnId> }.
 *
 * Events are append-only and ordered per conversation so a reconnecting
 * browser can resume from its Last-Event-ID without re-running inference.
 */
export const TERMINAL_STATES = ["FINAL", "REFUSED", "WITHHELD", "INTERRUPTED", "LIMIT_REACHED"];
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

/** Reference in-memory event log; the production adapter persists the same shape.
 * `initialEvents` rehydrates a durable log after a service restart; ordering and
 * cursors continue from the persisted sequence (never renumbered). */
export function createEventLog({ now = Date.now, initialEvents = [] } = {}) {
  const events = []; // { seq, name, data, chatId, turnId, at }
  let seq = 0;
  for (const entry of initialEvents) {
    if (!entry || !Number.isSafeInteger(entry.seq) || entry.seq <= seq) continue;
    events.push({ ...entry });
    seq = entry.seq;
  }
  return Object.freeze({
    appendEvent: async ({ name, data, chatId, turnId }) => {
      if (typeof name !== "string" || !uuid.test(chatId ?? "") || !uuid.test(turnId ?? "")) return false;
      const entry = { seq: ++seq, name, data, chatId, turnId, at: now() };
      events.push(entry);
      return entry.seq;
    },
    /** Ordered events for one actor's conversation/turn, optionally after a cursor. */
    readEvents: async ({ actor, chatId, turnId, after = 0, owns }) => {
      if (typeof owns === "function" && !owns(actor, chatId)) return null; // cross-identity refusal
      return events
        .filter((entry) => entry.chatId === chatId && (turnId == null || entry.turnId === turnId) && entry.seq > after)
        .map((entry) => ({ ...entry }));
    },
    _events: events,
  });
}

/** Format one log entry as the SSE frame the hosted adapter consumes. */
export function sseFrame(entry) {
  if (TERMINAL_STATES.includes(entry.name)) {
    // The adapter validates lastEventId === data.turn_id (the assistant row id).
    const rowId = entry.data?.turn_id;
    return `id: ${rowId}\nevent: ${entry.name}\ndata: ${JSON.stringify(entry.data)}\n\n`;
  }
  return `id: ${entry.seq}\nevent: ${entry.name}\ndata: ${JSON.stringify(entry.data)}\n\n`;
}

/** Parse a Last-Event-ID header into a numeric delta cursor (terminal ids are UUIDs). */
export function cursorFromLastEventId(value) {
  if (typeof value !== "string") return 0;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}
