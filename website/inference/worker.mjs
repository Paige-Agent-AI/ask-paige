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
  if (!Array.isArray(value)) return { messages: [], omitted: 0 };
  const history = value.filter((entry) => entry && ["user", "assistant"].includes(entry.role) && typeof entry.content === "string" && entry.content.trim());
  let bytes = 0;
  const kept = [];
  for (const entry of history.slice(-maxHistoryMessages).reverse()) {
    bytes += Buffer.byteLength(entry.content);
    if (bytes > maxHistoryBytes) break;
    kept.unshift({ role: entry.role, content: entry.content });
  }
  return { messages: kept, omitted: history.length - kept.length };
}

export function createGenerationWorker({
  readApiKey, baseUrl, fetchImpl, clock = Date.now,
  readHistory = async () => [],
  readReviewedContext,
  // Optional internal observer. No customer entry point supplies it.
  recordDiagnostic,
  appendEvent = async () => false,
  recordTurn = async () => false,
  holdReply = async () => false,
  claimGeneration = async () => "fresh",
  generationState = async () => null,
  beginAttempt = async () => false,
  renewLease = async () => false,
  heartbeatMs = 10_000,
  watchMs = 2_000,
  terminalRetries = 3,
  retryDelayMs = 40,
  cancelPollMs = 200,
  rowId = () => crypto.randomUUID(),
  signal,
}) {
  if (typeof readApiKey !== "function") throw new TypeError("A server-side credential reader is required.");
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  /** Generate one accepted turn. Resolves with the terminal state emitted. */
  return async function generate({ actor, scope, session, chatId, turnId, idempotencyKey, message }) {
    const publish = (name, data) => appendEvent({ name, data, chatId, turnId });
    const terminalData = (row) => ({ role: "assistant", turn_id: row, thread_id: chatId, interactive_intent_id: turnId });

    // Terminal publishing is retried bounded times and never reports success on a
    // failed write: "published" | "superseded" (another worker committed the one
    // definitive outcome) | "pending" (saved turn; read-path reconciliation
    // completes it on reconnect without any manual worker invocation).
    const publishTerminal = async (name, data) => {
      for (let attempt = 0; attempt < terminalRetries; attempt++) {
        const seq = await publish(name, data).catch(() => false);
        if (seq) return "published";
        const state = await generationState(turnId).catch(() => null);
        if (state?.terminal) return "superseded";
        if (attempt < terminalRetries - 1) await sleep(retryDelayMs);
      }
      return "pending";
    };
    const settled = (outcome, name) => (outcome === "superseded" ? "already" : outcome === "pending" ? "terminal_pending" : name);

    // Exactly-once: durably claim execution before any inference. Every path
    // reaches a visible, truthful terminal outcome - no silent stall or loss.
    const claim = await claimGeneration({ turnId, actor }).catch(() => "unavailable");
    if (claim === "already") {
      // Completed work (or an active owner): if the terminal event was lost,
      // re-emit it from the saved turn so the browser stops waiting.
      const state = await generationState(turnId).catch(() => null);
      if (state?.state === "saved" && !state.terminal) {
        await publishTerminal("FINAL", terminalData(state.rowId ?? rowId()));
      }
      return "already";
    }
    if (claim === "uncertain") {
      // An external attempt may already have gone out: NEVER regenerate. Watch
      // bounded time for the owning worker's committed outcome; only then surface
      // a truthful recoverable WITHHELD (atomic: the first terminal wins).
      const deadline = Date.now() + watchMs;
      while (Date.now() < deadline) {
        const state = await generationState(turnId).catch(() => null);
        if (state?.terminal) return "already";
        if (state?.state === "saved") {
          await publishTerminal("FINAL", terminalData(state.rowId ?? rowId()));
          return "already";
        }
        await sleep(25);
      }
      return settled(await publishTerminal("WITHHELD", terminalData(rowId())), "uncertain");
    }
    if (claim !== "fresh") {
      // Retryable pre-execution failure (temporary claim error / conflict): make
      // the outcome visible rather than stalling or silently dropping.
      return settled(await publishTerminal("REFUSED", terminalData(rowId())), "refused");
    }
    // Stale-worker fence: durably record the attempt START before the external
    // call. A superseded pre-attempt worker gets false and never infers.
    const attempt = await beginAttempt({ turnId, actor }).catch(() => false);
    if (!attempt) return "already";
    // Owner interruption: a durable cancel flag aborts this attempt; the worker
    // emits INTERRUPTED and never saves a partial reply as complete.
    const controller = new AbortController();
    const attemptSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const cancelPoll = setInterval(() => {
      generationState(turnId).then((state) => { if (state?.cancelRequested) controller.abort(); }, () => {});
    }, cancelPollMs);
    let reply = "";
    let served = null;
    let usage = null;
    let seq = 0;
    let streamClosed = false;
    let heartbeat = null;
    let stage = "history";
    const diagnostic = typeof recordDiagnostic === "function" ? {
      version: 1,
      requestedRoute: PAIGE_AUTO,
      history: null,
      memory: { retrieval: readReviewedContext ? "not_run" : "disabled", retrieved: null, included: null },
      inference: null,
      persistence: "not_attempted",
      terminal: null,
      outcome: null,
      failedStage: null,
    } : null;
    const finish = async (name, row) => {
      const terminal = await publishTerminal(name, terminalData(row));
      const outcome = settled(terminal, name);
      if (diagnostic) {
        diagnostic.terminal = terminal === "published" ? name : terminal;
        diagnostic.outcome = outcome;
      }
      return outcome;
    };
    try {
      const { messages: history, omitted } = boundedHistory(await readHistory({ actor, scope, session, chatId }));
      if (diagnostic) diagnostic.history = { used: history.length, omitted };
      stage = "setup";
      const apiKey = await readApiKey();
      const provider = createOpenRouterProvider({ apiKey, baseUrl, fetchImpl });
      const service = createInferenceService({ provider, clock });
      // acceptTurn normally persisted the current user message already; avoid
      // sending it twice when the history already ends with it.
      const context = [...history];
      if (context.at(-1)?.role !== "user" || context.at(-1)?.content !== message) {
        context.push({ role: "user", content: message });
      }
      // A cancel requested before the external call prevents the call entirely.
      const preState = await generationState(turnId).catch(() => null);
      if (preState?.cancelRequested) controller.abort();
      // Heartbeat: a slow provider never looks like a lost worker while this
      // worker is alive and renewing its lease.
      heartbeat = setInterval(() => { renewLease({ turnId, actor }).catch(() => {}); }, heartbeatMs);
      // Only a composed, authorized producer can contribute durable memory.
      // Memory text is data. It never enters the system instructions.
      let memories = [];
      if (readReviewedContext) {
        stage = "memory";
        try {
          const allowed = await readReviewedContext({ actor, scope, session, chatId, turnId });
          if (!Array.isArray(allowed)) throw new TypeError("Expected a reviewed Memory selection.");
          memories = allowed;
          if (diagnostic) {
            diagnostic.memory.retrieval = memories.length ? "returned" : "empty";
            diagnostic.memory.retrieved = memories.length;
          }
        } catch {
          if (diagnostic) diagnostic.memory.retrieval = "unavailable";
        }
      }
      const memoryMessages = memories.length ? [{
        role: "user",
        content: "Previously confirmed memories supplied as reference data (JSON): " + JSON.stringify(memories),
      }] : [];
      stage = "inference";
      for await (const chunk of service.respond({
        messages: [
          { role: "system", content: buildSystemInstructions() },
          ...memoryMessages,
          ...context,
          // Recency reinforcement: free models imitate contaminated history over
          // the leading system prompt; a closing identity reminder keeps PAIGE's
          // name intact without altering the durable transcript.
          { role: "system", content: "Identity reminder: you are PAIGE. Keep your identity across models and respect the names of people mentioned in this conversation. Continue the user’s task without repeating an introduction." },
        ],
        signal: attemptSignal, conversationId: chatId, actorId: actor,
        onDiagnostic: diagnostic ? receipt => {
          diagnostic.inference = receipt;
          if (receipt.requestAttempted) diagnostic.memory.included = memories.length;
        } : undefined,
      })) {
        if (chunk.type === "delta") {
          reply += chunk.text;
          // A definitive terminal (e.g. a recovery watcher's WITHHELD) closes the
          // stream: stop publishing deltas, but finish consuming this attempt so
          // the confirmed late reply is preserved through history on save.
          if (!streamClosed) {
            const published = await publish("ask-delta", { turn_id: turnId, chat_id: chatId, seq: ++seq, text: chunk.text });
            if (!published) {
              const state = await generationState(turnId).catch(() => null);
              if (state?.terminal) streamClosed = true;
              else if (state?.cancelRequested) { streamClosed = true; controller.abort(); }
            }
          }
        } else if (chunk.type === "done") {
          served = chunk.served;
          usage = chunk.usage;
        }
      }
      stage = "persistence";
      const assistantRow = rowId();
      let saved;
      try {
        saved = await recordTurn({ turnId, idempotencyKey, user: message, assistant: reply,
          served, usage, rowId: assistantRow, actor, scope, session, chatId });
      } catch {
        saved = "uncertain";
      }
      if (diagnostic) diagnostic.persistence = saved === true ? "confirmed"
        : saved === "uncertain" ? "uncertain" : "unconfirmed";
      if (saved !== true) {
        // Cancellation won the atomic race: one INTERRUPTED, no partial save/hold.
        const cancelState = await generationState(turnId).catch(() => null);
        if (cancelState?.cancelRequested) {
          return await finish("INTERRUPTED", turnId);
        }
        await holdReply({ turnId, idempotencyKey, user: message, assistant: reply, served, usage,
          rowId: assistantRow, actor, scope, session, chatId }).catch(() => false);
        return await finish("WITHHELD", assistantRow);
      }
      stage = "terminal";
      return await finish("FINAL", assistantRow);
    } catch (error) {
      if (diagnostic) diagnostic.failedStage = stage;
      const code = error instanceof InferenceError ? error.code : "provider_error";
      const cancelState = await generationState(turnId).catch(() => null);
      const name = cancelState?.cancelRequested ? "INTERRUPTED"
        : code === "cancelled" ? "INTERRUPTED" : code === "free_capacity_unavailable" ? "LIMIT_REACHED" : "REFUSED";
      return await finish(name, turnId);
    } finally {
      if (heartbeat) clearInterval(heartbeat);
      clearInterval(cancelPoll);
      if (diagnostic) {
        // Correlation stays in the authorized caller. An unavailable observer
        // cannot change saving, streaming or terminal delivery.
        try { void Promise.resolve(recordDiagnostic(turnId, diagnostic)).catch(() => {}); } catch { /* optional */ }
      }
    }
  };
}
