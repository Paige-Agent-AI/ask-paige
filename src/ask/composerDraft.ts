/**
 * Composer draft persistence across reloads.
 *
 * Drafts are per-conversation and per-verified-hosted-scope so one account's
 * text can never surface in another account's workspace. Storage is the
 * browser's session storage: the draft lives for this tab, matching the
 * existing website-entry draft lifetime, and never leaves the browser.
 * Every failure falls back to the in-memory draft rather than losing input.
 */
const prefix = "paige.composer-draft.v1";
const maxLength = 20_000;

export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function composerDraftKey(scope: string | null, chatId: string | null): string {
  return `${prefix}.${scope ?? "local"}.${chatId ?? "new"}`;
}

export function readComposerDraft(storage: DraftStorage, key: string): string {
  try {
    const value = storage.getItem(key);
    return typeof value === "string" && value.length <= maxLength ? value : "";
  } catch {
    return "";
  }
}

export function writeComposerDraft(storage: DraftStorage, key: string, value: string): void {
  try {
    if (!value || value.length > maxLength) storage.removeItem(key);
    else storage.setItem(key, value);
  } catch {
    // The in-memory draft still applies when storage is unavailable.
  }
}

export function clearComposerDraft(storage: DraftStorage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // Nothing to recover: the draft was already sent.
  }
}

/**
 * Remove every persisted draft from this tab. Called when the owner session
 * ends so text can never survive into another account's sign-in on the same tab.
 */
export function clearComposerDrafts(storage: Pick<Storage, "length" | "key" | "removeItem">): void {
  try {
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (typeof key === "string" && key.startsWith(`${prefix}.`)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {
    // Storage unavailable: no persisted draft can be read either.
  }
}
