/**
 * Generation worker for an accepted hosted turn.
 *
 * Runs AFTER the operation has been durably accepted and acknowledged (202).
 * It streams the provider's response, publishing each incremental chunk as an
 * ordered "ask-delta" event so the browser renders progressively while the
 * provider is still generating. On completion it persists the confirmed turn
 * and emits the terminal FINAL event; interruption and failure emit their own
 * terminal states and never record a partial answer as complete.
 *
 * Every effect is an injected port so the worker is testable in-process and
 * deployable as an async Lambda invocation without changing its contract.
 */
import { InferenceError, PAIGE_AUTO, createInferenceService, createOpenRouterProvider } from "./service.mjs";
import { buildSystemInstructions } from "./persona.mjs";

const maxHistoryMessages = 40;
const maxHistoryBytes = 48 * 1024;

function boundedHistory(value) {
  if (!Array.isArray(value)) return [];
  const history = value.filter((entry) => entry && ["user", "assistant"].includes(entry.role) && typeof entry.content === "string" && entry.content.trim());
  let bytes = 0;
  const kept = [];
  for (const entry of history.slice(-maxHistoryMessages).reverse()) {
    bytes += Buffer.byteLength(entry.content);
    if (bytes > maxHistoryBytes) break;
    kept.unshift({ role: entry.role, content: entry.content });
  }
  return kept;
}

export function createGenerationWorker({
  readApiKey, baseUrl, fetchImpl, clock = Date.now,
  readHistory = async () => [],
  appendEvent = async () => false,
  recordTurn = async () => false,
  holdReply = async () => false,
  claimGeneration = async () => "fresh",
  generationState = async () => null,
  rowId = () => crypto.randomUUID(),
  signal,
}) {
  if (typeof readApiKey !== "function") throw new TypeError("A server-side credential reader is required.");

  /** Generate one accepted turn. Resolves with the terminal state emitted. */
  return async function generate({ actor, scope, session, chatId, turnId, idempotencyKey, message }) {
    const publish = (name, data) => appendEvent({ name, data, chatId, turnId });
    const terminalData = (row) => ({ role: "assistant", turn_id: row, thread_id: chatId, interactive_intent_id: turnId });

    // Exactly-once: durably claim execution before any inference. Every path
    // reaches a visible, truthful terminal outcome - no silent stall or loss.
    const claim = await claimGeneration({ turnId, actor }).catch(() => "unavailable");
    if (claim === "already") {
      // Completed work: if the terminal event was lost, re-emit it from the
      // saved turn so the browser stops waiting (terminal-write recovery).
      const state = await generationState(turnId).catch(() => null);
      if (state?.state === "saved" && !state.terminal) {
        await publish("FINAL", terminalData(state.rowId ?? rowId()));
      }
      return "already";
    }
    if (claim === "uncertain") {
      // The provider may already have run; never silently regenerate. Surface a
      // truthful recoverable outcome and keep the draft recoverable.
      await publish("WITHHELD", terminalData(rowId()));
      return "uncertain";
    }
    if (claim !== "fresh") {
      // Retryable pre-execution failure (temporary claim error / conflict): make
      // the outcome visible rather than stalling or silently dropping.
      await publish("REFUSED", terminalData(rowId()));
      return "refused";
    }
    let reply = "";
    let served = null;
    let usage = null;
    let seq = 0;
    try {
      const history = boundedHistory(await readHistory({ actor, scope, session, chatId }));
      const apiKey = await readApiKey();
      const provider = createOpenRouterProvider({ apiKey, baseUrl, fetchImpl });
      const service = createInferenceService({ provider, clock });
      // acceptTurn normally persisted the current user message already; avoid
      // sending it twice when the history already ends with it.
      const context = [...history];
      if (context.at(-1)?.role !== "user" || context.at(-1)?.content !== message) {
        context.push({ role: "user", content: message });
      }
      for await (const chunk of service.respond({
        messages: [{ role: "system", content: buildSystemInstructions() }, ...context],
        signal, conversationId: chatId, actorId: actor,
      })) {
        if (chunk.type === "delta") {
          reply += chunk.text;
          await publish("ask-delta", { turn_id: turnId, chat_id: chatId, seq: ++seq, text: chunk.text });
        } else if (chunk.type === "done") {
          served = chunk.served;
          usage = chunk.usage;
        }
      }
      const assistantRow = rowId();
      let saved;
      try {
        saved = await recordTurn({ turnId, idempotencyKey, user: message, assistant: reply,
          served, usage, rowId: assistantRow, actor, scope, session, chatId });
      } catch {
        saved = "uncertain";
      }
      if (saved !== true) {
        await holdReply({ turnId, idempotencyKey, user: message, assistant: reply, served, usage,
          rowId: assistantRow, actor, scope, session, chatId }).catch(() => false);
        await publish("WITHHELD", { role: "assistant", turn_id: assistantRow, thread_id: chatId, interactive_intent_id: turnId });
        return "WITHHELD";
      }
      await publish("FINAL", { role: "assistant", turn_id: assistantRow, thread_id: chatId, interactive_intent_id: turnId });
      return "FINAL";
    } catch (error) {
      const code = error instanceof InferenceError ? error.code : "provider_error";
      if (code === "cancelled") {
        await publish("INTERRUPTED", { role: "assistant", turn_id: turnId, thread_id: chatId, interactive_intent_id: turnId });
        return "INTERRUPTED";
      }
      if (code === "free_capacity_unavailable") {
        await publish("LIMIT_REACHED", { role: "assistant", turn_id: turnId, thread_id: chatId, interactive_intent_id: turnId });
        return "LIMIT_REACHED";
      }
      await publish("REFUSED", { role: "assistant", turn_id: turnId, thread_id: chatId, interactive_intent_id: turnId });
      return "REFUSED";
    }
  };
}
