// One instance per mounted desktop workspace. The native account owns both the
// text and its opaque revision. Neither is copied to browser storage or Chat.
type Key = string | null;
type Snapshot = { revision: string; body: string };
type Request = { kind: "read" } | ({ kind: "save" } & Snapshot);
type Exchange = (chatId: Key, request: Request) => Promise<Snapshot>;
type Receipt = { chat_id: Key; composer_revision?: string };

function validRevision(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value) && value !== "0".repeat(64);
}

// Shared by the hook before activating a turn and by the draft store before
// consuming text. A New chat only accepts a newly allocated native chat ID.
export function confirmsComposerSend(key: Key, prior: string, result: Receipt | null):
    result is {chat_id: string; composer_revision: string} {
  return !!result && typeof result.chat_id === "string"
    && (key === null ? /^chat-[0-9a-f]+-[0-9]+$/.test(result.chat_id) : result.chat_id === key)
    && validRevision(result.composer_revision) && result.composer_revision !== prior;
}
type Entry = {
  body: string;
  edit: number;
  saved?: Snapshot;
  temporary: boolean;
  writing?: Promise<void>;
  sending?: boolean;
  error?: string;
};

function validText(body: string) {
  return typeof body === "string" && body.length <= 48_000 && !body.includes("\0")
    && (body.length <= 24_000 || Array.from(body).length <= 24_000);
}

export function createNativeComposerDrafts(exchange: Exchange) {
  const entries = new Map<Key, Entry>();
  const listeners = new Set<() => void>();
  let version = 0;
  let identityLost = false;
  const publish = () => {
    version++;
    listeners.forEach(listener => listener());
  };
  const entry = (key: Key, temporary = false) => {
    let item = entries.get(key);
    if (!item || item.temporary !== temporary) {
      // Replace the object, not just its fields. A read or save for the
      // previous mode must never pick up a queued Temporary edit.
      item = { body: "", edit: 0, temporary };
      entries.set(key, item);
    }
    return item;
  };
  const body = (key: Key, temporary = false) => {
    const item = entries.get(key);
    return !identityLost && item?.temporary === temporary ? item.body : "";
  };
  const submitted = (key: Key, temporary = false) => {
    const item = entry(key, temporary);
    const { edit, body } = item;
    // Matching the characters alone would lose a new edit with identical text.
    return () => entries.get(key) === item && item.edit === edit && item.body === body;
  };

  // Start the first IPC immediately. Keep only the newest edit while the
  // previous revision is in flight. Never rebase a refused save on a fresh read.
  const sync = (key: Key, item: Entry): Promise<void> => {
    if (item.writing) return item.writing;
    let handled = item.edit;
    const run = async () => {
      try {
        while (entries.get(key) === item) {
          handled = item.edit;
          const request: Request = item.saved
            ? { kind: "save", revision: item.saved.revision, body: item.body }
            : { kind: "read" };
          if (request.kind === "save") {
            if (request.body === item.saved?.body && !item.error) break;
            if (!validText(request.body)) {
              item.error = "Draft not saved. Use up to 24,000 characters without null characters.";
              break;
            }
          }
          const result = await exchange(key, request);
          if (entries.get(key) !== item) return;
          if (!result || !validRevision(result.revision)
            || !validText(result.body) || (request.kind === "save" &&
              (request.body !== result.body || request.revision === result.revision))) {
            throw Error("Invalid draft receipt");
          }
          // The editors wait for the initial read. Also protect a first pin
          // or a raced edit that got here before that read was acknowledged.
          if (request.kind === "read" && item.edit && result.body) {
            item.error = "Couldn’t save this text over a different draft. Copy it before reopening this chat.";
            break;
          }
          item.saved = result;
          item.error = undefined;
          if (!item.edit) item.body = result.body;
          if (item.body === result.body) break;
        }
      } catch (error) {
        if (entries.get(key) !== item) return;
        // Native review_account explicitly rejects a changed account. An
        // opaque revision alone cannot authorize reuse of cached plaintext.
        if (error === "Reopen the original account to restore drafts.") {
          identityLost = true;
          entries.clear();
          publish();
          return;
        }
        item.error = item.edit
          ? "Couldn’t save this draft. Copy any text you need before reopening. An earlier draft may still be saved."
          : "Couldn’t open the saved draft. Check your account and reopen this chat.";
      }
    };
    item.writing = run().then(() => {
      item.writing = undefined;
      if (entries.get(key) !== item) return;
      if (item.edit !== handled) return sync(key, item);
      publish();
    });
    return item.writing;
  };
  const open = (key: Key, temporary = false) => {
    if (identityLost) return;
    if (temporary) {
      entry(key, true);
      return;
    }
    const item = entry(key);
    if (!item.saved || item.error) return sync(key, item);
    return item.writing;
  };
  const change = (key: Key, text: string, temporary = false) => {
    if (identityLost) return;
    const item = entry(key, temporary);
    item.body = text;
    item.edit++;
    const pending = temporary || item.sending ? undefined : sync(key, item);
    publish();
    return pending;
  };
  // A confirmed new project/team chat can take ownership of its unsent
  // text. Keep the original until the destination acknowledges the write.
  const settled = async (key: Key) => {
    const item = entries.get(key);
    while (item?.writing) await item.writing;
    return !identityLost && entries.get(key) === item && !item?.error && !item?.sending
      && (!item || item.temporary || item.saved?.body === item.body);
  };
  const adoptNew = async (id: string) => {
    const text = body(null);
    if (!text) return true;
    if (entries.has(id)) return false;
    const current = submitted(null);
    const target = entry(id);
    await change(id, text);
    if (!current() || entries.get(id) !== target || !target.saved || target.error) return false;
    await change(null, "");
    return !body(null) && await settled(null);
  };
  // Consume the exact saved revision in the same native transaction that
  // appends the user message. Never issue a second clear after acceptance.
  async function submit<T extends Receipt>(
    key: Key, expected: string, start: (revision: string) => Promise<T | null>,
  ): Promise<T | null> {
    const item = entries.get(key);
    const edit = item?.edit;
    if (!item?.saved || item.temporary || !expected.trim() || !(await settled(key)) ||
        entries.get(key) !== item || item.body !== expected || item.saved.body !== expected
        || item.edit !== edit || item.writing || item.sending || item.error) {
      throw Error("Nothing was sent. Check that your draft has been saved and try again.");
    }
    const original = item.saved.revision;
    item.sending = true;
    try {
      const result = await start(original);
      if (!result || entries.get(key) !== item) return null;
      if (!confirmsComposerSend(key, original, result)) {
        item.error = "Draft removal couldn’t be confirmed. Check the conversation before sending again.";
        return null;
      }
      item.saved = { revision: result.composer_revision, body: "" };
      if (item.edit === edit) item.body = "";
      return result;
    } finally {
      item.sending = false;
      if (entries.get(key) === item) {
        if (!item.error && item.edit !== edit) void sync(key, item);
        publish();
      }
    }
  }
  return {
    body, open, change, adoptNew, settled, submit,
    ready(key: Key, temporary = false) {
      const item = entries.get(key);
      return !identityLost && (temporary || (!!item?.saved && !item.temporary));
    },
    pending(key: Key) {
      const item = entries.get(key);
      return !!item?.writing && !!item.edit;
    },
    capture(key: Key, temporary = false, expected = body(key, temporary)) {
      const current = submitted(key, temporary);
      return () => {
        if (current() && expected && body(key, temporary) === expected) return change(key, "", temporary);
      };
    },
    error(key: Key) {
      return identityLost ? "Drafts are locked. Reopen PAIGE with the original account." : entries.get(key)?.error;
    },
    retryable(key: Key) { return !identityLost && !!entries.get(key)?.error; },
    forget(key: Key) { entries.delete(key); publish(); },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    snapshot: () => version,
  };
}
