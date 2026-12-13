const websiteDraftKey = "ask-paige.public-draft.v1";
const maxDraftAgeMs = 30 * 60 * 1000;
const maxDraftLength = 8_000;

export interface WebsiteDraft {
  text: string;
  stored: string;
  expiresAt: number;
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
    if (record === null || typeof record !== "object" || Object.keys(record).length !== 2
      || !("text" in record) || !("createdAt" in record)) return null;

    const { text, createdAt } = record;
    if (typeof text !== "string" || text.length === 0 || text.length > maxDraftLength || text !== text.trim()
      || typeof createdAt !== "number" || !Number.isSafeInteger(createdAt) || createdAt < 0) return null;
    const age = Date.now() - createdAt;
    return age >= 0 && age < maxDraftAgeMs ? { text, stored, expiresAt: createdAt + maxDraftAgeMs } : null;
  } catch {
    return null;
  }
}

export function finishWebsiteDraft(draft: WebsiteDraft): void {
  try {
    if (window.sessionStorage.getItem(websiteDraftKey) === draft.stored) {
      window.sessionStorage.removeItem(websiteDraftKey);
    }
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
