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

export function createConversationStore({ now = Date.now, leaseMs: storeLeaseMs = 30_000, journal = null } = {}) {
  const operations = new Map(); // idempotencyKey -> { actor, state, turn, response }
  const conversations = new Map(); // chatId -> { actor, created, messages }
  const held = new Map(); // operationId -> held reply
  const accepted = new Map(); // turnId -> { user, chatId, actor }
  const cancelPending = new Map(); // turnId -> actor (cancel requested before claim)
  // turnId -> { actor, state: generating|saved, leaseExpires, hasProgress,
  //             attemptStarted, attempt, terminal }
  const generation = new Map();
  const persisted = typeof journal?.read === "function" ? journal.read() : null;
  if (persisted) {
    for (const [k, v] of persisted.operations ?? []) operations.set(k, v);
    for (const [k, v] of persisted.conversations ?? []) conversations.set(k, v);
    for (const [k, v] of persisted.held ?? []) held.set(k, v);
    for (const [k, v] of persisted.accepted ?? []) accepted.set(k, v);
    for (const [k, v] of persisted.cancelPending ?? []) cancelPending.set(k, v);
    for (const [k, v] of persisted.generation ?? []) generation.set(k, v);
  }
  const log = createEventLog({ now, initialEvents: persisted?.events ?? [] });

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

  /** THE atomic terminal operation, shared by EVERY writer (worker publish and
   * read-path reconciliation/reconnection). Check-and-set runs synchronously with
   * the ordered append (no await between them), so concurrent readers/writers can
   * never commit two terminals for one turn. Returns the append promise or null. */
  const commitTerminal = (entry) => {
    if (!uuid.test(entry.chatId ?? "") || !uuid.test(entry.turnId ?? "")) return null;
    const state = generation.get(entry.turnId);
    if (state?.terminal) return null;
    // Cancellation won: the only definitive outcome left is INTERRUPTED.
    if (state?.cancelRequested && entry.name !== "INTERRUPTED") return null;
    if (log._events.some((e) => e.turnId === entry.turnId && TERMINAL_STATES.includes(e.name))) return null;
    const pending = log.appendEvent(entry); // async fn body runs synchronously: ordered append
    if (state) state.terminal = entry.name; // set in the same synchronous section
    return pending;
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

    /** Exactly-once generation claim with lease fencing and durable attempt start.
     *  - saved / terminal committed -> already (one definitive outcome; never re-infer)
     *  - live lease                 -> already (an active worker owns it; suppress duplicates)
     *  - attempt started + expired  -> uncertain (an external attempt may have gone out;
     *                                  NEVER automatic takeover, never silent regeneration)
     *  - no attempt + expired lease -> fresh (pre-execution worker loss; safe takeover)
     *  - accepted / unclaimed       -> fresh
     *  A takeover increments the attempt epoch; beginAttempt fences stale workers. */
    claimGeneration: async ({ turnId, actor, now = Date.now(), leaseMs = storeLeaseMs }) => {
      if (!uuid.test(turnId ?? "") || !uuid.test(actor ?? "")) return "unavailable";
      const acceptedTurn = accepted.get(turnId);
      if (!acceptedTurn) return "unavailable";
      if (acceptedTurn.actor !== actor) return "conflict";
      const existing = generation.get(turnId);
      if (existing) {
        if (existing.state === "saved" || existing.terminal) return "already";
        if (existing.actor !== actor) return "conflict";
        if (existing.leaseExpires > now) return "already"; // live lease: suppress duplicate work
        if (existing.attemptStarted) return "uncertain"; // attempt may have started: no takeover
        existing.attempt += 1;
        existing.leaseExpires = now + leaseMs; // pre-execution loss: take over
        return "fresh";
      }
      generation.set(turnId, { actor, state: "generating", leaseExpires: now + leaseMs,
        hasProgress: false, attemptStarted: false, attempt: 1, terminal: null,
        cancelRequested: cancelPending.get(turnId) === actor });
      cancelPending.delete(turnId);
      const operation = [...operations.values()].find((op) => op.turnId === turnId);
      if (operation) operation.state = "generating";
      return "fresh";
    },

    /** Durably record the START of the external provider attempt BEFORE making it.
     * Returns the attempt epoch, or false when this worker no longer owns the turn
     * (stale-worker fence: exactly one beginAttempt can succeed per attempt epoch).
     * Once an attempt started, lease expiry can never authorize a second inference. */
    beginAttempt: async ({ turnId, actor, now = Date.now(), leaseMs = storeLeaseMs }) => {
      const state = generation.get(turnId);
      if (!state || state.state !== "generating" || state.actor !== actor) return false;
      if (state.attemptStarted || state.terminal) return false;
      state.attemptStarted = true;
      state.leaseExpires = now + leaseMs;
      return state.attempt;
    },

    /** Heartbeat: a live worker renewing its lease proves it is still executing, so
     * a slow provider never looks like a lost worker. False once saved/terminal. */
    renewLease: async ({ turnId, actor, now = Date.now(), leaseMs = storeLeaseMs }) => {
      const state = generation.get(turnId);
      if (!state || state.state !== "generating" || state.actor !== actor || state.terminal) return false;
      state.leaseExpires = now + leaseMs;
      return true;
    },

    /** Owner-requested interruption: durable cancel flag the running worker polls.
     * A cancel arriving before the worker claims is remembered and inherited by
     * the claim, so the attempt never starts. False once saved/terminal or for a
     * foreign actor (never crosses identities). */
    requestCancel: async ({ turnId, actor }) => {
      if (!uuid.test(turnId ?? "") || !uuid.test(actor ?? "")) return false;
      const acceptedTurn = accepted.get(turnId);
      if (!acceptedTurn || acceptedTurn.actor !== actor) return false;
      const state = generation.get(turnId);
      if (state) {
        if (state.state !== "generating" || state.actor !== actor || state.terminal) return false;
        state.cancelRequested = true;
        return true;
      }
      cancelPending.set(turnId, actor);
      return true;
    },

    /** Generation state for recovery decisions (terminal re-emit, uncertainty). */
    generationState: async (turnId) => {
      const state = generation.get(turnId);
      if (!state) return null;
      let rowId = null;
      for (const conversation of conversations.values()) {
        const assistant = conversation.messages.find((m) => m.role === "assistant" && m.turnId === turnId);
        if (assistant) { rowId = assistant.rowId ?? null; break; }
      }
      return { state: state.state, hasProgress: state.hasProgress, attemptStarted: state.attemptStarted,
        terminal: state.terminal ?? null, rowId, leaseExpires: state.leaseExpires,
        cancelRequested: state.cancelRequested === true };
    },

    /** Durable history for the actor's chat; never crosses identities. */
    readHistory: async ({ actor, chatId }) => {
      const conversation = conversations.get(chatId);
      if (!conversation) return [];
      if (conversation.actor !== actor) throw new Error("conversation_access_denied");
      return conversation.messages.map(({ role, content }) => ({ role, content }));
    },

    /** Persist the confirmed assistant reply; idempotent per operation.
     * ATOMIC cancel-vs-completion decision point: a cancel requested before this
     * synchronous save section wins (save refused); once saved, cancellation is
     * too late (requestCancel refuses). No await between check and save. */
    recordTurn: async (turn) => {
      if (!uuid.test(turn.turnId ?? "") || !uuid.test(turn.actor ?? "")) return false;
      const operation = operations.get(turn.idempotencyKey);
      if (!operation || operation.actor !== turn.actor) return false;
      if (operation.state === "saved") return true;
      if (generation.get(turn.turnId)?.cancelRequested) return false; // cancellation won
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
      generation.set(turn.turnId, { ...(generation.get(turn.turnId) ?? {}), actor: turn.actor, state: "saved" });
      held.delete(turn.idempotencyKey);
      return true;
    },

    /** Hold a generated reply when the save fails, keyed by operation. */
    holdReply: async (turn) => {
      if (!uuid.test(turn.idempotencyKey ?? "")) return false;
      held.set(turn.idempotencyKey, { turn, response: serializeTurn(turn) });
      return true;
    },

    /** Ordered event log for progressive delivery and reconnection.
     * Terminal recording is ATOMIC and IDEMPOTENT: the first terminal committed
     * for a turn is its one definitive outcome; any later terminal append for
     * the same turn is refused (false), so concurrent redelivery can never
     * produce conflicting terminals. */
    appendEvent: async (entry) => {
      if (TERMINAL_STATES.includes(entry.name)) {
        const pending = commitTerminal(entry);
        return pending ? await pending : false;
      }
      // A definitive terminal CLOSES the stream: later deltas for that turn are
      // refused atomically. An accepted cancellation closes it the same way.
      // Confirmed late replies survive via recordTurn/history, never by reopening
      // a completed event stream.
      const gen = generation.get(entry.turnId);
      if (entry.name === "ask-delta" && (gen?.terminal || gen?.cancelRequested)) return false;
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

    /** Read-path reconciliation: a saved turn whose terminal event was lost is
     * completed automatically here (on reconnect/read), WITHOUT any manual worker
     * invocation and without re-inference. Bounded to the requested turn; the
     * atomic terminal rule guarantees exactly one FINAL even under concurrency. */
    readEvents: async (query) => {
      if (typeof owns === "function" && !owns(query?.actor, query?.chatId)) return null; // refuse before any mutation
      const state = query?.turnId ? generation.get(query.turnId) : null;
      if (state?.state === "saved" && !state.terminal) {
        let rowId = null;
        for (const conversation of conversations.values()) {
          const assistant = conversation.messages.find((m) => m.role === "assistant" && m.turnId === query.turnId);
          if (assistant) { rowId = assistant.rowId ?? null; break; }
        }
        // Same atomic terminal operation as the worker: concurrent reconnects
        // commit exactly one FINAL (check-and-set is synchronous).
        commitTerminal({ name: "FINAL", chatId: query.chatId, turnId: query.turnId,
          data: { role: "assistant", turn_id: rowId ?? query.turnId, thread_id: query.chatId, interactive_intent_id: query.turnId } });
      }
      return log.readEvents({ ...query, owns });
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

    _operations: operations, _conversations: conversations, _held: held, _log: log, _generation: generation,

    /** Serializable durable state for journaling / service-restart rehydration. */
    _snapshot: () => ({
      operations: [...operations], conversations: [...conversations], held: [...held],
      accepted: [...accepted], generation: [...generation], cancelPending: [...cancelPending],
      events: log._events.map((e) => ({ ...e })),
    }),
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
    "holdReply", "appendEvent", "readEvents", "listConversations", "readConversation",
    "generationState", "beginAttempt", "renewLease", "requestCancel"]) {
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

  // --- Concurrency + recovery contract (Coordinator review ea001095) ---
  const key4 = crypto.randomUUID();
  const chat4 = "42345678-1234-4234-8234-123456789abc";
  const turn4 = crypto.randomUUID();
  const base4 = { turnId: turn4, idempotencyKey: key4, chatId: chat4, actor };
  if (await store.claimOperation({ idempotencyKey: key4, actor, chatId: chat4 }) !== "fresh") return "conc claim: not fresh";
  if (await store.acceptTurn({ ...base4, user: "Concurrent", state: "generating" }) !== true) return "conc accept: failed";
  if (await store.claimGeneration({ turnId: turn4, actor }) !== "fresh") return "conc generation: not fresh";
  // Live lease suppresses duplicate work (no second worker, no conflicting terminal).
  if (await store.claimGeneration({ turnId: turn4, actor }) !== "already") return "conc: live lease not suppressed";
  // Durable attempt start fences stale workers: exactly one beginAttempt succeeds.
  const epoch = await store.beginAttempt({ turnId: turn4, actor });
  if (!Number.isInteger(epoch) || epoch < 1) return "beginAttempt: no epoch returned";
  if (await store.beginAttempt({ turnId: turn4, actor }) !== false) return "beginAttempt: stale worker not fenced";
  if (await store.renewLease({ turnId: turn4, actor }) !== true) return "renewLease: live worker not renewed";
  // Once an attempt started, lease expiry must NOT authorize takeover/regeneration.
  const future = Date.now() + 10 * 60_000;
  if (await store.claimGeneration({ turnId: turn4, actor, now: future }) !== "uncertain") return "conc: post-attempt expiry allowed takeover";
  // Pre-attempt loss (no beginAttempt) is the ONLY safe automatic takeover.
  const key5 = crypto.randomUUID();
  const chat5 = "52345678-1234-4234-8234-123456789abc";
  const turn5 = crypto.randomUUID();
  const base5 = { turnId: turn5, idempotencyKey: key5, chatId: chat5, actor };
  await store.claimOperation({ idempotencyKey: key5, actor, chatId: chat5 });
  await store.acceptTurn({ ...base5, user: "Lost pre-attempt", state: "generating" });
  if (await store.claimGeneration({ turnId: turn5, actor }) !== "fresh") return "takeover: first claim not fresh";
  if (await store.claimGeneration({ turnId: turn5, actor, now: future }) !== "fresh") return "takeover: pre-attempt expiry not recoverable";
  // Atomic idempotent terminal: one turn, one definitive outcome.
  await store.recordTurn({ ...base4, user: "Concurrent", assistant: "Concurrent reply", served: "meta/muse-ember-1.1:free", usage: { prompt_tokens: 1 } });
  const termData = { role: "assistant", turn_id: turn4, thread_id: chat4, interactive_intent_id: turn4 };
  const firstTerminal = await store.appendEvent({ name: "FINAL", data: termData, chatId: chat4, turnId: turn4 });
  if (!firstTerminal) return "terminal: first append failed";
  if (await store.appendEvent({ name: "WITHHELD", data: termData, chatId: chat4, turnId: turn4 }) !== false) return "terminal: conflicting second terminal accepted";
  const genState = await store.generationState(turn4);
  if (genState?.terminal !== "FINAL") return "generationState: terminal not recorded";
  // Read-path recovery: a saved turn with a lost terminal completes on reconnect,
  // without any manual worker invocation and without re-inference.
  const key6 = crypto.randomUUID();
  const chat6 = "62345678-1234-4234-8234-123456789abc";
  const turn6 = crypto.randomUUID();
  const base6 = { turnId: turn6, idempotencyKey: key6, chatId: chat6, actor };
  await store.claimOperation({ idempotencyKey: key6, actor, chatId: chat6 });
  await store.acceptTurn({ ...base6, user: "Recover", state: "generating" });
  await store.claimGeneration({ turnId: turn6, actor });
  await store.recordTurn({ ...base6, user: "Recover", assistant: "Recovered reply", served: "meta/muse-ember-1.1:free", usage: { prompt_tokens: 1 } });
  const recovered = await store.readEvents({ actor, chatId: chat6, turnId: turn6, after: 0 });
  if (!Array.isArray(recovered) || !recovered.some((e) => e.name === "FINAL")) return "recovery: saved turn terminal not reconciled on read";
  const recoveredAgain = await store.readEvents({ actor, chatId: chat6, turnId: turn6, after: 0 });
  if (recoveredAgain.filter((e) => e.name === "FINAL").length !== 1) return "recovery: terminal duplicated on second read";

  // --- Event ordering: ONE atomic terminal across ALL writers; closed stream ---
  // Concurrent reconnection readers must commit exactly one durable FINAL.
  const key7 = crypto.randomUUID();
  const chat7 = "72345678-1234-4234-8234-123456789abc";
  const turn7 = crypto.randomUUID();
  const base7 = { turnId: turn7, idempotencyKey: key7, chatId: chat7, actor };
  await store.claimOperation({ idempotencyKey: key7, actor, chatId: chat7 });
  await store.acceptTurn({ ...base7, user: "Concurrent readers", state: "generating" });
  await store.claimGeneration({ turnId: turn7, actor });
  await store.beginAttempt({ turnId: turn7, actor });
  await store.recordTurn({ ...base7, user: "Concurrent readers", assistant: "Late but confirmed", served: "meta/muse-ember-1.1:free", usage: { prompt_tokens: 1 } });
  await Promise.all([
    store.readEvents({ actor, chatId: chat7, turnId: turn7, after: 0 }),
    store.readEvents({ actor, chatId: chat7, turnId: turn7, after: 0 }),
  ]);
  const afterConcurrentReads = await store.readEvents({ actor, chatId: chat7, turnId: turn7, after: 0 });
  if (afterConcurrentReads.filter((e) => e.name === "FINAL").length !== 1) return "ordering: concurrent reconnects committed duplicate FINAL";
  // Concurrent terminal writers (worker completion vs recovery): one definitive outcome.
  const key8 = crypto.randomUUID();
  const chat8 = "82345678-1234-4234-8234-123456789abc";
  const turn8 = crypto.randomUUID();
  const base8 = { turnId: turn8, idempotencyKey: key8, chatId: chat8, actor };
  await store.claimOperation({ idempotencyKey: key8, actor, chatId: chat8 });
  await store.acceptTurn({ ...base8, user: "Concurrent writers", state: "generating" });
  await store.claimGeneration({ turnId: turn8, actor });
  const term8 = { role: "assistant", turn_id: turn8, thread_id: chat8, interactive_intent_id: turn8 };
  const writes = await Promise.all([
    store.appendEvent({ name: "FINAL", data: term8, chatId: chat8, turnId: turn8 }),
    store.appendEvent({ name: "WITHHELD", data: term8, chatId: chat8, turnId: turn8 }),
  ]);
  if (writes.filter((w) => w).length !== 1) return "ordering: concurrent terminal writers both committed";
  // A definitive terminal closes the stream: later deltas are refused atomically.
  if (await store.appendEvent({ name: "ask-delta", data: { turn_id: turn8, chat_id: chat8, seq: 1, text: "late" }, chatId: chat8, turnId: turn8 }) !== false) return "ordering: delta accepted after definitive terminal";
  const log8 = await store.readEvents({ actor, chatId: chat8, turnId: turn8, after: 0 });
  if (!TERMINAL_STATES.includes(log8.at(-1)?.name)) return "ordering: terminal is not the last event";
  // A confirmed late reply is preserved through history, not by reopening the stream.
  if (await store.recordTurn({ ...base8, user: "Concurrent writers", assistant: "Confirmed late reply", served: "meta/muse-ember-1.1:free", usage: { prompt_tokens: 1 } }) !== true) return "ordering: late reply not preserved";
  const history8 = await store.readHistory({ actor, chatId: chat8 });
  if (history8.at(-1)?.content !== "Confirmed late reply") return "ordering: late reply missing from history";
  const log8b = await store.readEvents({ actor, chatId: chat8, turnId: turn8, after: 0 });
  if (log8b.length !== log8.length) return "ordering: completed stream reopened by late save";
  // Owner interruption: durable cancel flag while generating; refused after terminal.
  const key9 = crypto.randomUUID();
  const chat9 = "a3345678-1234-4234-8234-123456789abc";
  const turn9 = crypto.randomUUID();
  const base9 = { turnId: turn9, idempotencyKey: key9, chatId: chat9, actor };
  await store.claimOperation({ idempotencyKey: key9, actor, chatId: chat9 });
  await store.acceptTurn({ ...base9, user: "Cancel me", state: "generating" });
  await store.claimGeneration({ turnId: turn9, actor });
  if (await store.requestCancel({ turnId: turn9, actor }) !== true) return "cancel: not accepted while generating";
  if (await store.requestCancel({ turnId: turn9, actor: other }) !== false) return "cancel: identity not enforced";
  if ((await store.generationState(turn9))?.cancelRequested !== true) return "cancel: flag not visible to worker";
  // Cancellation won: deltas, completion and non-INTERRUPTED terminals are refused.
  if (await store.appendEvent({ name: "ask-delta", data: { turn_id: turn9, chat_id: chat9, seq: 1, text: "late" }, chatId: chat9, turnId: turn9 }) !== false) return "cancel: delta accepted after won cancellation";
  if (await store.recordTurn({ ...base9, user: "Cancel me", assistant: "must not save", served: "meta/muse-ember-1.1:free", usage: { prompt_tokens: 1 } }) !== false) return "cancel: completion saved after won cancellation";
  if (await store.appendEvent({ name: "FINAL", data: { role: "assistant", turn_id: turn9, thread_id: chat9, interactive_intent_id: turn9 }, chatId: chat9, turnId: turn9 }) !== false) return "cancel: FINAL accepted after won cancellation";
  await store.appendEvent({ name: "INTERRUPTED", data: { role: "assistant", turn_id: turn9, thread_id: chat9, interactive_intent_id: turn9 }, chatId: chat9, turnId: turn9 });
  if (await store.requestCancel({ turnId: turn9, actor }) !== false) return "cancel: accepted after definitive terminal";
  // Completion won: cancellation reports too late and the completed reply stands.
  const key10 = crypto.randomUUID();
  const chat10 = "b3345678-1234-4234-8234-123456789abc";
  const turn10 = crypto.randomUUID();
  const base10 = { turnId: turn10, idempotencyKey: key10, chatId: chat10, actor };
  await store.claimOperation({ idempotencyKey: key10, actor, chatId: chat10 });
  await store.acceptTurn({ ...base10, user: "Finish first", state: "generating" });
  await store.claimGeneration({ turnId: turn10, actor });
  if (await store.recordTurn({ ...base10, user: "Finish first", assistant: "Completed reply", served: "meta/muse-ember-1.1:free", usage: { prompt_tokens: 1 } }) !== true) return "cancel race: completion failed";
  if (await store.requestCancel({ turnId: turn10, actor }) !== false) return "cancel race: cancellation not reported too late";
  if (!await store.appendEvent({ name: "FINAL", data: { role: "assistant", turn_id: turn10, thread_id: chat10, interactive_intent_id: turn10 }, chatId: chat10, turnId: turn10 })) return "cancel race: FINAL refused after completion won";

  return null; // all checks passed
}
