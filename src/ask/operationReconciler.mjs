/**
 * Client-side operation reconciliation for the hosted conversation.
 *
 * The browser must distinguish two different user actions that previously
 * collapsed into one ambiguous retry:
 *
 *   - Automatic reconciliation of the SAME operation (same Idempotency-Key).
 *     The server owns recovery: it re-checks durable status and either
 *     replays the stored reply or finishes the held save. PAIGE never
 *     regenerates a response for the same operation.
 *
 *   - Deliberate resubmission AFTER recovery was refused. The draft is
 *     preserved, the user is told plainly what happened, and only their
 *     explicit new submission generates a new operation with a new key.
 *
 * This module is pure and testable; the adapter wires it to real transport.
 */
const pendingKey = "paige.ask.pending-operation.v1";
const staleAfterMs = 15 * 60 * 1000;

export function createOperationReconciler({ storage = safeStorage(), clock = Date.now, uuid = () => crypto.randomUUID() } = {}) {
  const read = () => {
    try {
      const raw = storage.getItem(pendingKey);
      if (!raw) return null;
      const value = JSON.parse(raw);
      if (typeof value?.key !== "string" || typeof value?.message !== "string" || !Number.isFinite(value.at)) return null;
      if (clock() - value.at > staleAfterMs) { storage.removeItem(pendingKey); return null; }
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
    begin(message, chatId = null) {
      const operation = { key: uuid(), message, chatId, at: clock() };
      write(operation);
      return operation;
    },
    /** The pending operation, if one is still reconcilable. */
    pending() { return read(); },
    /** Finish cleanly: the server accepted and stored the turn. */
    commit() { clear(); },
    /** Automatic replay of the SAME operation: same key, same message, still fresh. */
    replay(operation) {
      if (!operation || typeof operation.key !== "string") return null;
      const stored = read();
      if (!stored || stored.key !== operation.key || stored.message !== operation.message) return null;
      const refreshed = { ...stored, at: clock() };
      write(refreshed);
      return refreshed;
    },
    /** Recovery refused and nothing is recoverable: keep the draft, drop the claim. */
    abandon() { clear(); },
    /** A deliberate new submission after a refused recovery. */
    resubmit(message, chatId = null) {
      clear();
      return this.begin(message, chatId);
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
