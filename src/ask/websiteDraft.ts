const websiteDraftKey = "ask-paige.public-draft.v1";
const maxDraftAgeMs = 30 * 60 * 1000;
const maxDraftLength = 8_000;
const scopePattern = /^[0-9a-f]{64}$/;

export interface WebsiteDraft {
  text: string;
  stored: string;
  expiresAt: number;
  scope: string | null;
}

export function isWebsiteDraftEntry(search: string): boolean {
  const entries = new URLSearchParams(search).getAll("entry");
  return entries.length === 1 && entries[0] === "website";
}

export function readWebsiteDraft(): WebsiteDraft | null {
  if (!isWebsiteDraftEntry(window.location.search)) return null;
  try {
    const stored = window.sessionStorage.getItem(websiteDraftKey);
    if (!stored) return null;
    const record: unknown = JSON.parse(stored);
    if (record === null || typeof record !== "object"
      || !("text" in record) || !("createdAt" in record)) return null;

    const { text, createdAt } = record;
    const scope = "scope" in record ? record.scope : null;
    if (scope !== null && (typeof scope !== "string" || !scopePattern.test(scope))) return null;
    if (scope === null && "scope" in record) return null;
    if (Object.keys(record).length !== (scope === null ? 2 : 3)
      || typeof text !== "string" || text.length > maxDraftLength
      || (scope === null && (!text || text !== text.trim()))
      || typeof createdAt !== "number" || !Number.isSafeInteger(createdAt) || createdAt < 0) return null;
    const age = Date.now() - createdAt;
    return age >= 0 && age < maxDraftAgeMs ? { text, stored, expiresAt: createdAt + maxDraftAgeMs, scope } : null;
  } catch {
    return null;
  }
}

export function retainWebsiteDraft(draft: WebsiteDraft, scope: string, text = draft.text): WebsiteDraft | null {
  if (!scopePattern.test(scope) || (draft.scope !== null && draft.scope !== scope)
    || text.length > maxDraftLength || readWebsiteDraft()?.stored !== draft.stored) return null;
  const stored = JSON.stringify({ text, createdAt: draft.expiresAt - maxDraftAgeMs, scope });
  try {
    window.sessionStorage.setItem(websiteDraftKey, stored);
    return { ...draft, text, scope, stored };
  } catch {
    return null;
  }
}

export function finishWebsiteDraft(draft: WebsiteDraft): void {
  try {
    const stored = window.sessionStorage.getItem(websiteDraftKey);
    if (stored !== null && stored !== draft.stored) return;
    if (stored !== null) window.sessionStorage.removeItem(websiteDraftKey);
  } catch {
    // Removing the entry marker also prevents ordinary reload from replaying the draft.
  }
  try {
    const url = new URL(window.location.href);
    if (!isWebsiteDraftEntry(url.search)) return;
    // Keep the spelling and order of the other parameters as they arrived.
    const parts = url.search.slice(1).split("&");
    url.search = parts.filter((part) => new URLSearchParams(`?${part}`).get("entry") !== "website").join("&");
    window.history.replaceState(window.history.state, "", url);
  } catch {
    // The transferred text remains editable when URL replacement is unavailable.
  }
}
