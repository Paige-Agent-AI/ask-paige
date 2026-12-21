/**
 * Client-side operation reconciliation for the hosted conversation.
 *
 * The browser must distinguish two different user actions that previously
 * collapsed into one ambiguous retry:
 *
 *   - Automatic reconciliation of the SAME operation (same Idempotency-Key,
 *     same chat, same message, same account scope). The server owns recovery:
 *     it re-checks durable status and either replays the stored reply or
 *     finishes the held save. PAIGE never regenerates a response for the
 *     same operation.
 *
 *   - Deliberate resubmission AFTER recovery was refused. The draft is
 *     preserved, the user is told plainly what happened, and only their
 *     explicit new submission generates a new operation with a new key.
 *
 * Claims are scoped to the exact account scope, chat, operation and message.
 * Creation time is preserved across replays so the reconciliation window is
 * measured from when the user first sent the message. A late result from an
 * old operation can never clear a newer one.
 */
const pendingKey = "paige.ask.pending-operation.v1";
const staleAfterMs = 15 * 60 * 1000;

const sameOperation = (stored, candidate) =>
  stored && candidate
  && stored.key === candidate.key
  && stored.message === candidate.message
  && (stored.chatId ?? null) === (candidate.chatId ?? null)
  && (stored.scope ?? null) === (candidate.scope ?? null);

export function createOperationReconciler({ storage = safeStorage(), clock = Date.now, uuid = () => crypto.randomUUID() } = {}) {
  const read = () => {
    try {
      const raw = storage.getItem(pendingKey);
      if (!raw) return null;
      const value = JSON.parse(raw);
      if (typeof value?.key !== "string" || typeof value?.message !== "string" || !Number.isFinite(value.createdAt)) return null;
      if (clock() - value.createdAt > staleAfterMs) { storage.removeItem(pendingKey); return null; }
      return value;
    } catch {
      return null; // storage unavailable: nothing to reconcile, no draft lost
    }
  };
  const write = (operation) => {
    try { storage.setItem(pendingKey, JSON.stringify(operation)); } catch { /* keep going in memory */ }
  };
  const clear = () => {
    try { storage.removeItem(pendingKey); } catch { /* nothing retained */ }
  };

  return Object.freeze({
    /** Begin an operation for a deliberate submission. */
    begin(message, { chatId = null, scope = null } = {}) {
      const operation = { key: uuid(), message, chatId: chatId ?? null, scope: scope ?? null, createdAt: clock() };
      write(operation);
      return operation;
    },
    /** The pending operation, if one is still reconcilable. */
    pending() { return read(); },
    /** Finish cleanly - only for the exact operation the server confirmed. */
    commit(operation) {
      if (operation && !sameOperation(read(), operation)) return false; // a newer submission owns the claim
      clear();
      return true;
    },
    /**
     * Automatic replay of the SAME operation: same key, chat, scope, message,
     * still inside the window measured from the original creation time.
     */
    replay(operation) {
      const stored = read();
      if (!stored || !operation || typeof operation.key !== "string") return null;
      if (stored.key !== operation.key) return null;
      if (stored.message !== operation.message) return null;
      if ((stored.chatId ?? null) !== (operation.chatId ?? null)) return null;
      if ((stored.scope ?? null) !== (operation.scope ?? null)) return null;
      return { ...stored }; // createdAt preserved: the window does not extend by retrying
    },
    /** Recovery refused and nothing is recoverable: keep the draft, drop the claim. */
    abandon() { clear(); },
    /** A deliberate new submission after a refused recovery. */
    resubmit(message, { chatId = null, scope = null } = {}) {
      clear();
      return this.begin(message, { chatId, scope });
    },
  });
}

function safeStorage() {
  try {
    const probe = "__paige_probe__";
    globalThis.sessionStorage.setItem(probe, "1");
    globalThis.sessionStorage.removeItem(probe);
    return globalThis.sessionStorage;
  } catch {
    const values = new Map();
    return {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, String(value)); },
      removeItem: (key) => { values.delete(key); },
    };
  }
}
